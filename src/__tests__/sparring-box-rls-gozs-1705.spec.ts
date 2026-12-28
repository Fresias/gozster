import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { crearDbMigrada, MEMBRESIAS_SIN_TRIGGER } from "./helpers/pglite-migrada";

// GOZS-1705: `sparring_box` guarda rounds y sensación (1..5) por reserva de una clase de Boxeo.
// RLS: el alumno ve y edita lo suyo; su entrenador lo lee (solo lectura); otro entrenador u otro
// alumno no lo ven. La fecha sale de la clase, no del cliente.

const ADMIN = "00000000-0000-4000-8000-000000170500";
const COACH_A = "00000000-0000-4000-8000-000000170501";
const COACH_B = "00000000-0000-4000-8000-000000170502";
const ALUMNO_A = "00000000-0000-4000-8000-000000170511";
const ALUMNO_B = "00000000-0000-4000-8000-000000170512";

const CLASE_BOX = "00000000-0000-4000-8000-000000170521";
const CLASE_FUNCIONAL = "00000000-0000-4000-8000-000000170522";
const CLASE_BOX_FUTURA = "00000000-0000-4000-8000-000000170523";
const CLASE_BOX_CANCELADA = "00000000-0000-4000-8000-000000170524";

const R_A_BOX = "00000000-0000-4000-8000-000000170531";
const R_A_FUNCIONAL = "00000000-0000-4000-8000-000000170532";
const R_A_FUTURA = "00000000-0000-4000-8000-000000170533";
const R_A_CANCELADA = "00000000-0000-4000-8000-000000170534";
const R_B_BOX = "00000000-0000-4000-8000-000000170535";

let db: PGlite;

async function como<T>(uid: string, sql: string, params: unknown[] = []): Promise<T[]> {
  await db.exec("RESET ROLE");
  await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
    JSON.stringify({ sub: uid, role: "authenticated" }),
  ]);
  await db.exec("SET ROLE authenticated");
  try {
    return (await db.query<T>(sql, params)).rows;
  } finally {
    await db.exec("RESET ROLE");
  }
}

async function errorComo(uid: string, sql: string): Promise<string> {
  try {
    await como(uid, sql);
    return "";
  } catch (e) {
    return (e as { code?: string }).code ?? String(e);
  }
}

const insertar = (reserva: string, rounds: number, sensacion: number, extra = "") =>
  `INSERT INTO public.sparring_box (reserva_id, rounds, sensacion${extra ? ", fecha, alumno_id" : ""})
   VALUES ('${reserva}', ${rounds}, ${sensacion}${extra}) RETURNING id`;

describe("GOZS-1705: sparring_box (RLS y reglas de dominio)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      SET session_replication_role = replica;
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN}', 'admin@t1705'), ('${COACH_A}', 'ca@t1705'), ('${COACH_B}', 'cb@t1705'),
        ('${ALUMNO_A}', 'aa@t1705'), ('${ALUMNO_B}', 'ab@t1705');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
        ('${ADMIN}', 'admin@t1705', 'Admin', 'ADMIN', NULL),
        ('${COACH_A}', 'ca@t1705', 'Coach A', 'ENTRENADOR', NULL),
        ('${COACH_B}', 'cb@t1705', 'Coach B', 'ENTRENADOR', NULL),
        ('${ALUMNO_A}', 'aa@t1705', 'Alumno A', 'ALUMNO', '${COACH_A}'),
        ('${ALUMNO_B}', 'ab@t1705', 'Alumno B', 'ALUMNO', '${COACH_B}');
      INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, estado) VALUES
        ('${CLASE_BOX}', 'BOXEO', '2026-12-20T21:00:00Z', 60, 'PROGRAMADA'),
        ('${CLASE_FUNCIONAL}', 'FUNCIONAL', '2026-12-20T22:00:00Z', 60, 'PROGRAMADA'),
        ('${CLASE_BOX_FUTURA}', 'BOXEO', now() + interval '2 day', 60, 'PROGRAMADA'),
        ('${CLASE_BOX_CANCELADA}', 'BOXEO', '2026-12-19T21:00:00Z', 60, 'CANCELADA');
      INSERT INTO public.reservas (id, clase_id, alumno_id, estado) VALUES
        ('${R_A_BOX}', '${CLASE_BOX}', '${ALUMNO_A}', 'ANOTADO'),
        ('${R_A_FUNCIONAL}', '${CLASE_FUNCIONAL}', '${ALUMNO_A}', 'ANOTADO'),
        ('${R_A_FUTURA}', '${CLASE_BOX_FUTURA}', '${ALUMNO_A}', 'ANOTADO'),
        ('${R_A_CANCELADA}', '${CLASE_BOX_CANCELADA}', '${ALUMNO_A}', 'ANOTADO'),
        ('${R_B_BOX}', '${CLASE_BOX}', '${ALUMNO_B}', 'ANOTADO');
      SET session_replication_role = origin;
      ${MEMBRESIAS_SIN_TRIGGER}
    `);
  });

  afterAll(async () => {
    await db?.close();
  });

  it("el alumno registra su sparring de Boxeo: la fecha y el dueño salen de la clase, no del cliente", async () => {
    // Intenta fechar el sparring otro día y a nombre de otro alumno: el trigger lo pisa.
    await como(ALUMNO_A, insertar(R_A_BOX, 6, 4, `, '2020-01-01T00:00:00Z', '${ALUMNO_B}'`));
    const filas = await como<{ alumno_id: string; fecha: Date; rounds: number; sensacion: number }>(
      ALUMNO_A,
      "SELECT alumno_id, fecha, rounds, sensacion FROM public.sparring_box",
    );
    expect(filas).toHaveLength(1);
    expect(filas[0]!.alumno_id).toBe(ALUMNO_A);
    expect(new Date(filas[0]!.fecha).toISOString()).toBe("2026-12-20T21:00:00.000Z");
    expect(filas[0]!.rounds).toBe(6);
    expect(filas[0]!.sensacion).toBe(4);
  });

  it("el alumno edita su sparring (rounds y sensación)", async () => {
    await como(ALUMNO_A, `UPDATE public.sparring_box SET rounds = 8, sensacion = 2 WHERE reserva_id = '${R_A_BOX}'`);
    const filas = await como<{ rounds: number; sensacion: number }>(
      ALUMNO_A,
      "SELECT rounds, sensacion FROM public.sparring_box",
    );
    expect(filas).toEqual([{ rounds: 8, sensacion: 2 }]);
  });

  it("sensación fuera de 1..5 y rounds fuera de rango se rechazan (CHECK)", async () => {
    expect(await errorComo(ALUMNO_A, `UPDATE public.sparring_box SET sensacion = 6 WHERE reserva_id = '${R_A_BOX}'`)).toBe("23514");
    expect(await errorComo(ALUMNO_A, `UPDATE public.sparring_box SET sensacion = 0 WHERE reserva_id = '${R_A_BOX}'`)).toBe("23514");
    expect(await errorComo(ALUMNO_A, `UPDATE public.sparring_box SET rounds = 0 WHERE reserva_id = '${R_A_BOX}'`)).toBe("23514");
  });

  it("no hay sparring en clases que no son de Boxeo, futuras o canceladas", async () => {
    expect(await errorComo(ALUMNO_A, insertar(R_A_FUNCIONAL, 3, 3))).toBe("42501");
    expect(await errorComo(ALUMNO_A, insertar(R_A_FUTURA, 3, 3))).toBe("42501");
    expect(await errorComo(ALUMNO_A, insertar(R_A_CANCELADA, 3, 3))).toBe("42501");
  });

  it("un alumno no registra sparring sobre la reserva de otro", async () => {
    expect(await errorComo(ALUMNO_A, insertar(R_B_BOX, 3, 3))).toBe("42501");
  });

  it("cada alumno ve solo lo suyo; su entrenador lo lee y otro entrenador no", async () => {
    await como(ALUMNO_B, insertar(R_B_BOX, 4, 5));

    const deA = await como<{ alumno_id: string }>(ALUMNO_A, "SELECT alumno_id FROM public.sparring_box");
    const deB = await como<{ alumno_id: string }>(ALUMNO_B, "SELECT alumno_id FROM public.sparring_box");
    expect(deA.map((f) => f.alumno_id)).toEqual([ALUMNO_A]);
    expect(deB.map((f) => f.alumno_id)).toEqual([ALUMNO_B]);

    const coachA = await como<{ alumno_id: string }>(COACH_A, "SELECT alumno_id FROM public.sparring_box");
    const coachB = await como<{ alumno_id: string }>(COACH_B, "SELECT alumno_id FROM public.sparring_box");
    expect(coachA.map((f) => f.alumno_id)).toEqual([ALUMNO_A]);
    expect(coachB.map((f) => f.alumno_id)).toEqual([ALUMNO_B]);

    const admin = await como<{ n: number }>(ADMIN, "SELECT count(*)::int AS n FROM public.sparring_box");
    expect(admin[0]!.n).toBe(2);
  });

  it("el entrenador no edita, no crea ni borra sparrings (solo lectura)", async () => {
    const editadas = await como(
      COACH_A,
      `UPDATE public.sparring_box SET rounds = 1 WHERE reserva_id = '${R_A_BOX}' RETURNING id`,
    );
    expect(editadas).toHaveLength(0);
    expect(await errorComo(COACH_A, `DELETE FROM public.sparring_box WHERE reserva_id = '${R_A_BOX}'`)).toBe("42501");
    expect(await errorComo(ALUMNO_A, `DELETE FROM public.sparring_box WHERE reserva_id = '${R_A_BOX}'`)).toBe("42501");

    const filas = await como<{ rounds: number }>(ALUMNO_A, "SELECT rounds FROM public.sparring_box");
    expect(filas).toEqual([{ rounds: 8 }]);
  });
});

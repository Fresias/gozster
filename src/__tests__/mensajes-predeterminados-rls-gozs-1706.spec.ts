import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { type PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1706: `mensajes_predeterminados` del chat de Studio. Un entrenador nuevo arranca con 4;
// cada entrenador agrega, cambia y borra los suyos, y no ve ni toca los de otro. Un alumno no tiene.

const COACH_A = "00000000-0000-4000-8000-000000170601";
const COACH_B = "00000000-0000-4000-8000-000000170602";
const COACH_NUEVO = "00000000-0000-4000-8000-000000170603";
const ALUMNO = "00000000-0000-4000-8000-000000170611";

const INICIALES = [
  "¡Buen entrenamiento!",
  "¿Cómo te sentiste hoy?",
  "Recordá renovar tu cuota",
  "Te espero en la próxima clase",
];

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

const textos = (uid: string) =>
  como<{ texto: string }>(
    uid,
    "SELECT texto FROM public.mensajes_predeterminados ORDER BY orden, created_at",
  ).then((filas) => filas.map((f) => f.texto));

describe("GOZS-1706: mensajes_predeterminados (siembra y RLS)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    // Los perfiles se crean con triggers activos: es el alta real de un entrenador.
    await db.exec(`
      SET session_replication_role = replica;
      INSERT INTO auth.users (id, email) VALUES
        ('${COACH_A}', 'ca@t1706'), ('${COACH_B}', 'cb@t1706'),
        ('${COACH_NUEVO}', 'cn@t1706'), ('${ALUMNO}', 'al@t1706');
      SET session_replication_role = origin;
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
        ('${COACH_A}', 'ca@t1706', 'Coach A', 'ENTRENADOR', NULL),
        ('${COACH_B}', 'cb@t1706', 'Coach B', 'ENTRENADOR', NULL),
        ('${ALUMNO}', 'al@t1706', 'Alumno', 'ALUMNO', '${COACH_A}');
    `);
  });

  afterAll(async () => {
    await db?.close();
  });

  it("un entrenador nuevo arranca con los 4 mensajes en orden; un alumno no recibe ninguno", async () => {
    expect(await textos(COACH_A)).toEqual(INICIALES);
    expect(await textos(ALUMNO)).toEqual([]);
    const delAlumno = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.mensajes_predeterminados WHERE entrenador_id = '${ALUMNO}'`,
    );
    expect(delAlumno.rows[0]!.n).toBe(0);
  });

  it("un alumno promovido a entrenador arranca con los 4", async () => {
    // El cambio de rol lo hace un admin / service_role (fn_proteger_campos_perfil).
    await db.query(`SELECT set_config('request.jwt.claims', $1, false)`, [
      JSON.stringify({ role: "service_role" }),
    ]);
    await db.exec(`
      INSERT INTO public.perfiles (id, email, nombre_completo, rol) VALUES
        ('${COACH_NUEVO}', 'cn@t1706', 'Coach Nuevo', 'ALUMNO');
      UPDATE public.perfiles SET rol = 'ENTRENADOR' WHERE id = '${COACH_NUEVO}';
    `);
    expect(await textos(COACH_NUEVO)).toEqual(INICIALES);
  });

  it("el entrenador agrega, cambia y borra los suyos", async () => {
    await como(
      COACH_A,
      "INSERT INTO public.mensajes_predeterminados (texto, orden) VALUES ('Hoy toca piernas', 4)",
    );
    await como(
      COACH_A,
      "UPDATE public.mensajes_predeterminados SET texto = '¡Gran entrenamiento!' WHERE texto = '¡Buen entrenamiento!'",
    );
    await como(
      COACH_A,
      "DELETE FROM public.mensajes_predeterminados WHERE texto = 'Recordá renovar tu cuota'",
    );
    expect(await textos(COACH_A)).toEqual([
      "¡Gran entrenamiento!",
      "¿Cómo te sentiste hoy?",
      "Te espero en la próxima clase",
      "Hoy toca piernas",
    ]);
  });

  it("la lista es solo suya: otro entrenador no la ve, no la cambia ni la borra", async () => {
    const deB = await textos(COACH_B);
    expect(deB).toEqual(INICIALES);
    expect(deB).not.toContain("Hoy toca piernas");

    const cambiadas = await como<{ id: string }>(
      COACH_B,
      `UPDATE public.mensajes_predeterminados SET texto = 'pisado' WHERE entrenador_id = '${COACH_A}' RETURNING id`,
    );
    const borradas = await como<{ id: string }>(
      COACH_B,
      `DELETE FROM public.mensajes_predeterminados WHERE entrenador_id = '${COACH_A}' RETURNING id`,
    );
    expect(cambiadas).toHaveLength(0);
    expect(borradas).toHaveLength(0);
    expect(await textos(COACH_A)).toContain("Hoy toca piernas");

    // Ni cargarle un mensaje a otro ni quedarse con uno ajeno.
    expect(
      await errorComo(
        COACH_B,
        `INSERT INTO public.mensajes_predeterminados (entrenador_id, texto) VALUES ('${COACH_A}', 'intruso')`,
      ),
    ).toBe("42501");
    const [propio] = await como<{ id: string }>(
      COACH_B,
      "SELECT id FROM public.mensajes_predeterminados LIMIT 1",
    );
    expect(
      await errorComo(
        COACH_B,
        `UPDATE public.mensajes_predeterminados SET entrenador_id = '${COACH_A}' WHERE id = '${propio!.id}'`,
      ),
    ).toBe("42501");
  });

  it("un alumno no puede crear mensajes predeterminados", async () => {
    expect(
      await errorComo(ALUMNO, "INSERT INTO public.mensajes_predeterminados (texto) VALUES ('hola')"),
    ).toBe("42501");
  });

  it("un texto vacío no se guarda", async () => {
    expect(
      await errorComo(COACH_A, "INSERT INTO public.mensajes_predeterminados (texto) VALUES ('   ')"),
    ).toBe("23514");
  });

  it("si el entrenador borra todos, no vuelven a aparecer al cambiar otros datos del perfil", async () => {
    await como(COACH_B, "DELETE FROM public.mensajes_predeterminados");
    await db.exec(`UPDATE public.perfiles SET nombre_completo = 'Coach B2' WHERE id = '${COACH_B}'`);
    expect(await textos(COACH_B)).toEqual([]);
  });
});

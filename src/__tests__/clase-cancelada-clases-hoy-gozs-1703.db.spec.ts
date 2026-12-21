import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1703: una clase cancelada se ve tachada en la agenda, no desaparece. El bloque `clases_hoy`
// de `sync_studio` la tiene que traer (antes filtraba `estado <> 'CANCELADA'` y el cliente la
// borraba de la agenda de hoy). Cancelarla anula las reservas y avisa por chat a los anotados.

const uid = (grupo: number, n: number) =>
  `1703${grupo.toString(16).padStart(4, "0")}-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const COACH = uid(1, 1);
const ALUMNA = uid(2, 1);
const CLASE_CANCELADA = uid(3, 1);
const CLASE_PROGRAMADA = uid(3, 2);

let db: PGlite;

function como<T>(sub: string, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql, params);
  });
}

interface BloqueClasesHoy {
  dia: string;
  clases: Array<{ id: string; estado: string; motivo_cancelacion: string | null }>;
  reservas: Array<{ clase_id: string; estado: string }>;
}

beforeAll(async () => {
  db = await crearDbMigrada();
  const hoy23 = `((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + time '23:00') AT TIME ZONE 'America/Argentina/Buenos_Aires'`;
  const hoy22 = `((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date + time '22:00') AT TIME ZONE 'America/Argentina/Buenos_Aires'`;
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES ('${COACH}', 'coach1703@t'), ('${ALUMNA}', 'alumna1703@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta)
    VALUES
      ('${COACH}', 'coach1703@t', 'Coach 1703', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO'),
      ('${ALUMNA}', 'alumna1703@t', 'Alumna 1703', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO')
    ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;

    INSERT INTO public.clases (id, actividad, inicio, duracion_minutos, capacidad) VALUES
      ('${CLASE_CANCELADA}', 'FUNCIONAL', ${hoy23}, 60, 10),
      ('${CLASE_PROGRAMADA}', 'BOXEO', ${hoy22}, 60, 10);
    INSERT INTO public.clases_profesores (clase_id, profesor_id) VALUES ('${CLASE_CANCELADA}', '${COACH}');
    INSERT INTO public.reservas (clase_id, alumno_id, estado) VALUES ('${CLASE_CANCELADA}', '${ALUMNA}', 'ANOTADO');
  `);
}, 120_000);

afterAll(async () => {
  await db?.close();
});

describe("GOZS-1703 · clase cancelada en el bloque clases_hoy", () => {
  it("GIVEN alumnos anotados WHEN el entrenador cancela la clase THEN sus reservas pasan a ANULADO y reciben aviso por chat", async () => {
    const antes = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM public.mensajes m JOIN public.conversaciones c ON c.id = m.conversacion_id WHERE c.alumno_id = $1`,
      [ALUMNA],
    );
    await como(COACH, `SELECT * FROM public.cancelar_clase_con_aviso($1, 'Feriado', true)`, [CLASE_CANCELADA]);

    const reservas = await db.query<{ estado: string }>(`SELECT estado FROM public.reservas WHERE clase_id = $1`, [
      CLASE_CANCELADA,
    ]);
    expect(reservas.rows.map((r) => r.estado)).toEqual(["ANULADO"]);

    const despues = await db.query<{ n: number; contenido: string }>(
      `SELECT count(*) OVER ()::int AS n, m.contenido FROM public.mensajes m
         JOIN public.conversaciones c ON c.id = m.conversacion_id
        WHERE c.alumno_id = $1 ORDER BY m.created_at DESC LIMIT 1`,
      [ALUMNA],
    );
    expect(despues.rows[0]!.n).toBe(antes.rows[0]!.n + 1);
    expect(despues.rows[0]!.contenido).toContain("fue cancelada");
  });

  it("GIVEN una clase cancelada hoy WHEN el Studio pide clases_hoy THEN la trae como CANCELADA junto a la programada", async () => {
    const r = await como<{ res: { bloques: { clases_hoy: BloqueClasesHoy } } }>(
      COACH,
      `SELECT public.sync_studio($1::jsonb) AS res`,
      [JSON.stringify({ clases_hoy: null })],
    );
    const bloque = r.rows[0]!.res.bloques.clases_hoy;
    const porId = Object.fromEntries(bloque.clases.map((c) => [c.id, c]));
    expect(Object.keys(porId).sort()).toEqual([CLASE_CANCELADA, CLASE_PROGRAMADA].sort());
    expect(porId[CLASE_CANCELADA]).toMatchObject({ estado: "CANCELADA", motivo_cancelacion: "Feriado" });
    expect(porId[CLASE_PROGRAMADA]!.estado).toBe("PROGRAMADA");
    // La reserva anulada viaja con su estado: no ocupa cupo en el cliente (`ocupaCupo`).
    expect(bloque.reservas).toEqual([expect.objectContaining({ clase_id: CLASE_CANCELADA, estado: "ANULADO" })]);
  });
});

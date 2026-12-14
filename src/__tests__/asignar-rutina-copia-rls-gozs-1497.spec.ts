import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1497 (escenario trampa): «Asignar rutina» muestra rutinas de otros alumnos, pero solo de los
// alumnos del coach (lo garantiza RLS, no el filtro de UI), y asignar o «guardar también como
// plantilla» crea copias: editar una no cambia la otra.

const COACH_A = "00000000-0000-0000-0000-0000001497ca";
const COACH_B = "00000000-0000-0000-0000-0000001497cb";
const ANA = "00000000-0000-0000-0000-0000001497a1";
const JUAN = "00000000-0000-0000-0000-0000001497a2";
const BETO = "00000000-0000-0000-0000-0000001497b1"; // alumno de coach_B

const EJERCICIO = "14970000-0000-4000-8000-000000000001";
const PLAN_JUAN = "14970000-0000-4000-8000-0000000000a2";
const DIA_JUAN = "14970000-0000-4000-8000-0000000000d2";
const PLAN_BETO = "14970000-0000-4000-8000-0000000000b1";
const DIA_BETO = "14970000-0000-4000-8000-0000000000d3";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_A}', 'ca@t1497'), ('${COACH_B}', 'cb@t1497'),
    ('${ANA}', 'ana@t1497'), ('${JUAN}', 'juan@t1497'), ('${BETO}', 'beto@t1497');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, estado_membresia, profesor_asignado_id) VALUES
    ('${COACH_A}', 'ca@t1497', 'Coach A', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${COACH_B}', 'cb@t1497', 'Coach B', 'ENTRENADOR', 'ACTIVA', NULL),
    ('${ANA}', 'ana@t1497', 'Ana', 'ALUMNO', 'ACTIVA', '${COACH_A}'),
    ('${JUAN}', 'juan@t1497', 'Juan', 'ALUMNO', 'ACTIVA', '${COACH_A}'),
    ('${BETO}', 'beto@t1497', 'Beto', 'ALUMNO', 'ACTIVA', '${COACH_B}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
  INSERT INTO public.ejercicios (id, nombre) VALUES ('${EJERCICIO}', 'Sentadilla 1497');
  INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo) VALUES
    ('${PLAN_JUAN}', '${COACH_A}', '${JUAN}', 'Hipertrofia Juan', 'ACTIVO', 'DE_ALUMNO'),
    ('${PLAN_BETO}', '${COACH_B}', '${BETO}', 'Fuerza Beto', 'ACTIVO', 'DE_ALUMNO');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden) VALUES
    ('${DIA_JUAN}', '${PLAN_JUAN}', 'Día 1', 1), ('${DIA_BETO}', '${PLAN_BETO}', 'Día 1', 1);
  INSERT INTO public.ejercicios_en_rutina (dia_id, ejercicio_id, orden, series, repeticiones) VALUES
    ('${DIA_JUAN}', '${EJERCICIO}', 1, 3, '10'), ('${DIA_BETO}', '${EJERCICIO}', 1, 5, '5');
`;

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

/** Nombre del plan y series de su primer ejercicio, leídos sin RLS. */
async function estado(planId: string) {
  const r = await db.query<{ nombre: string; alumno_id: string | null; tipo: string; series: number }>(
    `SELECT p.nombre, p.alumno_id::text, p.tipo, e.series
     FROM public.planes_entrenamiento p
     JOIN public.dias_rutina d ON d.plan_id = p.id
     JOIN public.ejercicios_en_rutina e ON e.dia_id = d.id
     WHERE p.id = $1`,
    [planId],
  );
  return r.rows[0]!;
}

/** Edita el plan como lo haría el coach desde el constructor (nombre + series). */
async function editar(sub: string, planId: string, nombre: string, series: number) {
  await como(sub, `UPDATE public.planes_entrenamiento SET nombre = $2 WHERE id = $1`, [planId, nombre]);
  await como(
    sub,
    `UPDATE public.ejercicios_en_rutina SET series = $2
     WHERE dia_id IN (SELECT id FROM public.dias_rutina WHERE plan_id = $1)`,
    [planId, series],
  );
}

describe("GOZS-1497: asignar desde rutinas de alumnos y «guardar también como plantilla»", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  }, 120_000);

  it("(trampa) RLS: el coach solo ve rutinas de SUS alumnos; las de alumnos de otro coach no llegan al selector", async () => {
    const vistosA = await como<{ id: string }>(COACH_A, `SELECT id::text FROM public.planes_entrenamiento WHERE alumno_id IS NOT NULL`);
    expect(vistosA.rows.map((r) => r.id)).toEqual([PLAN_JUAN]);
    const vistosB = await como<{ id: string }>(COACH_B, `SELECT id::text FROM public.planes_entrenamiento WHERE alumno_id IS NOT NULL`);
    expect(vistosB.rows.map((r) => r.id)).toEqual([PLAN_BETO]);
    const diasAjenos = await como<{ n: number }>(
      COACH_A,
      `SELECT count(*)::int AS n FROM public.ejercicios_en_rutina WHERE dia_id = $1`,
      [DIA_BETO],
    );
    expect(diasAjenos.rows[0]!.n).toBe(0);
  });

  it("(trampa) aunque mande el id a mano, el coach no puede asignar la rutina de un alumno de otro coach", async () => {
    await expect(
      como(COACH_A, `SELECT public.asignar_rutina_a_alumno($1, $2)`, [PLAN_BETO, ANA]),
    ).rejects.toThrow(/No tienes permiso/);
  });

  let planAna = "";

  it("GIVEN asigno a Ana la rutina de Juan WHEN edito la de Ana THEN la de Juan no cambia", async () => {
    const r = await como<{ id: string }>(COACH_A, `SELECT public.asignar_rutina_a_alumno($1, $2)::text AS id`, [PLAN_JUAN, ANA]);
    planAna = r.rows[0]!.id;
    expect(planAna).not.toBe(PLAN_JUAN);
    expect(await estado(planAna)).toEqual({ nombre: "Hipertrofia Juan", alumno_id: ANA, tipo: "DE_ALUMNO", series: 3 });

    await editar(COACH_A, planAna, "Hipertrofia Ana", 4);
    expect(await estado(planAna)).toMatchObject({ nombre: "Hipertrofia Ana", series: 4 });
    expect(await estado(PLAN_JUAN)).toEqual({ nombre: "Hipertrofia Juan", alumno_id: JUAN, tipo: "DE_ALUMNO", series: 3 });
  });

  it("GIVEN «guardar también como plantilla» WHEN edito la plantilla THEN la rutina de Ana no cambia (y viceversa)", async () => {
    // Mismo payload que `guardarRutinaComoPlantilla` (lo que llama el constructor tras guardar la de Ana)
    const r = await como<{ id: string }>(COACH_A, `SELECT public.guardar_rutina($1::jsonb)::text AS id`, [
      JSON.stringify({ plan_id: planAna, como_plantilla: true, nombre: "Hipertrofia Ana (copia)", estado: "ACTIVO" }),
    ]);
    const plantilla = r.rows[0]!.id;
    expect(plantilla).not.toBe(planAna);
    expect(await estado(plantilla)).toEqual({ nombre: "Hipertrofia Ana (copia)", alumno_id: null, tipo: "PLANTILLA", series: 4 });
    // Entidades separadas: la de Ana sigue en su ficha
    expect(await estado(planAna)).toMatchObject({ alumno_id: ANA, tipo: "DE_ALUMNO" });

    await editar(COACH_A, plantilla, "Plantilla editada", 8);
    expect(await estado(planAna)).toEqual({ nombre: "Hipertrofia Ana", alumno_id: ANA, tipo: "DE_ALUMNO", series: 4 });

    await editar(COACH_A, planAna, "Hipertrofia Ana v2", 2);
    expect(await estado(plantilla)).toMatchObject({ nombre: "Plantilla editada", series: 8 });
  });

  it("la plantilla creada es del coach que la guardó: el otro coach no la ve", async () => {
    const n = await como<{ n: number }>(COACH_B, `SELECT count(*)::int AS n FROM public.planes_entrenamiento WHERE alumno_id IS NULL AND profesor_id = $1`, [COACH_A]);
    expect(n.rows[0]!.n).toBe(0);
  });
});

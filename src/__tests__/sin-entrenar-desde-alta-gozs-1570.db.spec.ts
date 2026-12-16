import { beforeAll, describe, expect, it } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1570 (B5 de T08b): "Sin entrenar +7 días" cuenta los días desde max(última sesión, fecha de alta).
// La fecha de alta es `perfiles.created_at` (la que el directorio ya usa para «Nuevos»).
// Una sola regla en el KPI (`obtener_kpis_negocio`), el filtro del directorio (`vista_alumnos`),
// sus contadores (`contar_alumnos`) y la pestaña «Inactivos».

const uid = (n: number) => `15700000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const COACH = uid(1);
const ALTA_2D = uid(2); // alta hace 2 días, nunca entrenó → no cuenta
const ALTA_10D = uid(3); // alta hace 10 días, nunca entrenó → cuenta
const ALTA_30D_SESION_3D = uid(4); // TRAMPA: alta hace 30 días, entrenó hace 3 → no cuenta
const ALTA_30D_SESION_10D = uid(5); // alta hace 30 días, entrenó hace 10 → cuenta

let db: PGlite;

function como<T>(sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify({ sub: COACH, role: "authenticated" }),
    ]);
    await tx.query(`SET LOCAL ROLE authenticated`);
    return tx.query<T>(sql);
  });
}

const idsKpi = async () =>
  [
    ...(
      await como<{ ids: string[] }>(
        `SELECT sin_entrenar_7d_ids AS ids FROM public.obtener_kpis_negocio(date_trunc('month', CURRENT_DATE)::date, CURRENT_DATE)`,
      )
    ).rows[0]!.ids,
  ].sort();

const idsDirectorio = async (filtro: object) =>
  (
    await como<{ v: { filas: { id: string }[] } }>(
      `SELECT public.vista_alumnos(NULL, 50, '${JSON.stringify(filtro)}'::jsonb) AS v`,
    )
  ).rows[0]!.v.filas
    .map((f) => f.id)
    .sort();

const conteo = async (filtro: object) =>
  (await como<{ c: { todos: number } }>(`SELECT public.contar_alumnos('${JSON.stringify(filtro)}'::jsonb) AS c`)).rows[0]!.c
    .todos;

beforeAll(async () => {
  db = await crearDbMigrada();
  await db.exec(`
    INSERT INTO auth.users (id, email) VALUES
      ('${COACH}', 'coach1570@t'), ('${ALTA_2D}', 'a1570@t'), ('${ALTA_10D}', 'b1570@t'),
      ('${ALTA_30D_SESION_3D}', 'c1570@t'), ('${ALTA_30D_SESION_10D}', 'd1570@t');
    INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia, estado_cuenta, created_at, ultimo_entreno_at) VALUES
      ('${COACH}', 'coach1570@t', 'Coach 1570', 'ENTRENADOR', NULL, 'ACTIVA', 'ACTIVO', now() - interval '90 days', NULL),
      ('${ALTA_2D}', 'a1570@t', 'A alta 2d', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', now() - interval '2 days', NULL),
      ('${ALTA_10D}', 'b1570@t', 'B alta 10d', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', now() - interval '10 days', NULL),
      ('${ALTA_30D_SESION_3D}', 'c1570@t', 'C alta 30d sesion 3d', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', now() - interval '30 days', now() - interval '3 days'),
      ('${ALTA_30D_SESION_10D}', 'd1570@t', 'D alta 30d sesion 10d', 'ALUMNO', '${COACH}', 'ACTIVA', 'ACTIVO', now() - interval '30 days', now() - interval '10 days')
    ON CONFLICT (id) DO UPDATE SET
      rol = EXCLUDED.rol, nombre_completo = EXCLUDED.nombre_completo,
      profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia,
      estado_cuenta = EXCLUDED.estado_cuenta, created_at = EXCLUDED.created_at,
      ultimo_entreno_at = EXCLUDED.ultimo_entreno_at;
  `);
}, 120_000);

describe("GOZS-1570 · «Sin entrenar +7 días» desde max(última sesión, alta) (PGlite)", () => {
  const ESPERADOS = [ALTA_10D, ALTA_30D_SESION_10D].sort();

  it("GIVEN alta hace 2 días sin entrenar WHEN el coach abre /studio THEN no cuenta en el KPI, el filtro, el contador ni «Inactivos»", async () => {
    expect(await idsKpi()).not.toContain(ALTA_2D);
    expect(await idsDirectorio({ pestana: "activos", sin_entrenar: true })).not.toContain(ALTA_2D);
    expect(await idsDirectorio({ pestana: "inactivos" })).not.toContain(ALTA_2D);
  });

  it("GIVEN alta hace 10 días sin entrenar WHEN el coach abre /studio THEN sí cuenta", async () => {
    expect(await idsKpi()).toContain(ALTA_10D);
    expect(await idsDirectorio({ pestana: "activos", sin_entrenar: true })).toContain(ALTA_10D);
    expect(await idsDirectorio({ pestana: "inactivos" })).toContain(ALTA_10D);
  });

  it("TRAMPA: alta hace 30 días con sesión hace 3 días no cuenta (la regla es max(sesión, alta), no solo el alta)", async () => {
    expect(await idsKpi()).not.toContain(ALTA_30D_SESION_3D);
    expect(await idsDirectorio({ pestana: "activos", sin_entrenar: true })).not.toContain(ALTA_30D_SESION_3D);
    expect(await idsDirectorio({ pestana: "inactivos" })).not.toContain(ALTA_30D_SESION_3D);
    // Y una sesión vieja sobre un alta vieja sí cuenta.
    expect(await idsKpi()).toContain(ALTA_30D_SESION_10D);
  });

  it("GIVEN cualquier alumno WHEN se compara el KPI con el filtro del directorio THEN es el mismo conjunto", async () => {
    const kpi = await idsKpi();
    expect(kpi).toEqual(ESPERADOS);
    expect(await idsDirectorio({ pestana: "activos", sin_entrenar: true })).toEqual(kpi);
    expect(await conteo({ pestana: "activos", sin_entrenar: true })).toBe(kpi.length);
    expect(await idsDirectorio({ pestana: "inactivos" })).toEqual(kpi);
    expect(await conteo({ pestana: "inactivos" })).toBe(kpi.length);
  });
});

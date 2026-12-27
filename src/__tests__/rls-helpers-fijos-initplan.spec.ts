import * as fs from "node:fs";
import * as path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { aplicarMigracion, crearDbMigrada, listarMigraciones, MEMBRESIAS_SIN_TRIGGER, MIGRATIONS_DIR, STUBS } from "./helpers/pglite-migrada";

/**
 * T-02 del roadmap de rendimiento (P-20): los helpers de RLS que no dependen de la fila
 * (`es_admin()`, `es_entrenador_o_admin()`, `tiene_acceso_financiero()`) van envueltos en
 * `(SELECT …)` para que Postgres los resuelva una vez por consulta (InitPlan) y no por fila.
 */
const MIGRACION = "20261214120000_rls_helpers_fijos_initplan.sql";
const HELPERS_FIJOS = ["es_admin", "es_entrenador_o_admin", "tiene_acceso_financiero"];
// `pg_get_expr` deja la forma envuelta como `( SELECT private.es_admin() AS es_admin)`.
const SIN_ENVOLVER = new RegExp(`(?<!SELECT\\s)\\b(?:private|public)\\.(?:${HELPERS_FIJOS.join("|")})\\(\\)`);
const ENVUELTA = /\( SELECT ((?:private|public)\.\w+\(\)) AS \w+\)/g;

interface Politica {
  tablename: string;
  policyname: string;
  cmd: string;
  roles: string;
  permissive: string;
  qual: string | null;
  with_check: string | null;
}

async function leerPoliticas(db: PGlite): Promise<Politica[]> {
  // Con search_path vacío `pg_get_expr` califica todos los nombres: la comparación no depende del entorno.
  await db.exec("SET search_path = ''");
  const res = await db.query<Politica>(`
    SELECT tablename, policyname, cmd, roles::text AS roles, permissive, qual, with_check
    FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename, policyname`);
  await db.exec("RESET search_path");
  return res.rows;
}

/** Quita el envoltorio `(SELECT helper())` y normaliza espacios, para comparar la lógica. */
function sinEnvoltorio(expr: string | null): string | null {
  return expr === null ? null : expr.replace(ENVUELTA, "$1").replace(/\s+/g, " ");
}

async function como<T>(db: PGlite, uid: string, fn: () => Promise<T>): Promise<T> {
  await db.exec("BEGIN");
  try {
    await db.exec(
      `SELECT set_config('request.jwt.claims', '{"sub":"${uid}","role":"authenticated"}', true); SET LOCAL ROLE authenticated;`,
    );
    return await fn();
  } finally {
    await db.exec("ROLLBACK");
  }
}

const ADMIN = "00000000-0000-4000-8000-0000000000a1";
const COACH_A = "00000000-0000-4000-8000-0000000000c1";
const COACH_B = "00000000-0000-4000-8000-0000000000c2";
const ALUMNO_A = "00000000-0000-4000-8000-0000000000e1";
const ALUMNO_B = "00000000-0000-4000-8000-0000000000e2";

describe("T-02: helpers fijos de RLS envueltos en (SELECT …)", () => {
  let db: PGlite;

  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(`
      SET session_replication_role = replica;
      INSERT INTO auth.users (id, email) VALUES
        ('${ADMIN}', 'admin@t02.test'), ('${COACH_A}', 'a@t02.test'), ('${COACH_B}', 'b@t02.test'),
        ('${ALUMNO_A}', 'ea@t02.test'), ('${ALUMNO_B}', 'eb@t02.test');
      INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
        ('${ADMIN}', 'admin@t02.test', 'Admin', 'ADMIN', NULL),
        ('${COACH_A}', 'a@t02.test', 'Coach A', 'ENTRENADOR', NULL),
        ('${COACH_B}', 'b@t02.test', 'Coach B', 'ENTRENADOR', NULL),
        ('${ALUMNO_A}', 'ea@t02.test', 'Alumno A', 'ALUMNO', '${COACH_A}'),
        ('${ALUMNO_B}', 'eb@t02.test', 'Alumno B', 'ALUMNO', '${COACH_B}');
      INSERT INTO public.registro_sesiones (id, alumno_id, estado) VALUES
        ('00000000-0000-4000-8000-00000000f0a1', '${ALUMNO_A}', 'COMPLETADA'),
        ('00000000-0000-4000-8000-00000000f0b1', '${ALUMNO_B}', 'COMPLETADA');
      ${MEMBRESIAS_SIN_TRIGGER}
      SET session_replication_role = origin;
    `);
  }, 120_000);

  afterAll(async () => {
    await db?.close();
  });

  it("GIVEN las policies vigentes WHEN se listan THEN ningún helper fijo se llama fuera de (SELECT …)", async () => {
    const politicas = await leerPoliticas(db);
    expect(politicas.length).toBeGreaterThanOrEqual(100);
    const sinEnvolver = politicas
      .filter((p) => SIN_ENVOLVER.test(p.qual ?? "") || SIN_ENVOLVER.test(p.with_check ?? ""))
      .map((p) => `${p.tablename}.${p.policyname}`);
    expect(sinEnvolver).toEqual([]);
  });

  it("TRAMPA: GIVEN el esquema anterior WHEN se aplica la migración THEN cada policy conserva comando, roles y predicado (solo cambia el envoltorio)", async () => {
    const previa = await PGlite.create({ extensions: { pgcrypto } });
    try {
      await previa.exec(STUBS);
      for (const archivo of listarMigraciones().filter((f) => f < MIGRACION)) {
        await aplicarMigracion(previa, fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
      }
      const antes = await leerPoliticas(previa);
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
      await aplicarMigracion(previa, sql);
      // Idempotente: reaplicarla no falla ni cambia nada.
      await aplicarMigracion(previa, sql);
      const despues = await leerPoliticas(previa);

      expect(despues.map((p) => [p.tablename, p.policyname, p.cmd, p.roles, p.permissive])).toEqual(
        antes.map((p) => [p.tablename, p.policyname, p.cmd, p.roles, p.permissive]),
      );
      const distintas = antes.filter((a, i) => {
        const d = despues[i]!;
        return sinEnvoltorio(a.qual) !== sinEnvoltorio(d.qual) || sinEnvoltorio(a.with_check) !== sinEnvoltorio(d.with_check);
      });
      expect(distintas.map((p) => `${p.tablename}.${p.policyname}`)).toEqual([]);
      // La migración tocó algo: antes había helpers fijos sin envolver.
      expect(antes.some((p) => SIN_ENVOLVER.test(p.qual ?? "") || SIN_ENVOLVER.test(p.with_check ?? ""))).toBe(true);
    } finally {
      await previa.close();
    }
  }, 180_000);

  it("GIVEN un admin WHEN lee cobros y perfiles THEN el plan resuelve es_admin() como InitPlan y no en el filtro por fila", async () => {
    for (const tabla of ["cobros", "perfiles"]) {
      const plan = await como(db, ADMIN, async () =>
        (await db.query<{ "QUERY PLAN": string }>(`EXPLAIN (COSTS OFF) SELECT * FROM public.${tabla}`)).rows
          .map((r) => r["QUERY PLAN"])
          .join("\n"),
      );
      expect(plan).toMatch(/InitPlan/);
      const filtros = plan.split("\n").filter((l) => /Filter:/.test(l)).join("\n");
      expect(filtros).not.toMatch(/es_admin\(\)/);
      expect(filtros).not.toMatch(/es_entrenador_o_admin\(\)/);
    }
  });

  it("TRAMPA: GIVEN dos entrenadores WHEN cada uno lee perfiles y sesiones THEN solo ve lo de sus alumnos; el alumno solo lo propio y el admin todo", async () => {
    const ids = async (uid: string, tabla: string, col: string) =>
      como(db, uid, async () =>
        (await db.query<{ v: string }>(`SELECT ${col}::text AS v FROM public.${tabla} ORDER BY 1`)).rows.map((r) => r.v),
      );
    const propios = [ADMIN, COACH_A, COACH_B, ALUMNO_A, ALUMNO_B];
    const soloFixture = (v: string[]) => v.filter((id) => propios.includes(id));

    expect(soloFixture(await ids(COACH_A, "perfiles", "id"))).toEqual([COACH_A, ALUMNO_A].sort());
    expect(soloFixture(await ids(COACH_B, "perfiles", "id"))).toEqual([COACH_B, ALUMNO_B].sort());
    expect(await ids(ALUMNO_A, "perfiles", "id")).toEqual([ALUMNO_A]);
    expect(soloFixture(await ids(ADMIN, "perfiles", "id"))).toEqual([...propios].sort());

    expect(await ids(COACH_A, "registro_sesiones", "alumno_id")).toEqual([ALUMNO_A]);
    expect(await ids(COACH_B, "registro_sesiones", "alumno_id")).toEqual([ALUMNO_B]);
    expect(await ids(ALUMNO_B, "registro_sesiones", "alumno_id")).toEqual([ALUMNO_B]);
    expect(await ids(ADMIN, "registro_sesiones", "alumno_id")).toEqual([ALUMNO_A, ALUMNO_B]);
  });
});

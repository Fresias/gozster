import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import * as fs from "node:fs";
import * as path from "node:path";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";
import { TABLAS } from "../../scripts/backup-restore-gozs.mjs";

// GOZS-1117: consentimiento de datos (Ley 25.326). RLS append-only sobre PGlite migrada.

const MIGRACION = "20261209100000_consentimientos_datos.sql";

const COACH_1 = "00000000-0000-0000-0000-00000000c0a1";
const COACH_2 = "00000000-0000-0000-0000-00000000c0a2";
const ALUMNO_A = "00000000-0000-0000-0000-00000000000a";
const ALUMNO_B = "00000000-0000-0000-0000-00000000000b";

type Rol = "anon" | "authenticated" | "service_role";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH_1}', 'coach1@test.local'),
    ('${COACH_2}', 'coach2@test.local'),
    ('${ALUMNO_A}', 'alumno-a@test.local'),
    ('${ALUMNO_B}', 'alumno-b@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH_1}', 'coach1@test.local', 'Coach Uno', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${COACH_2}', 'coach2@test.local', 'Coach Dos', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALUMNO_A}', 'alumno-a@test.local', 'Alumno A', 'ALUMNO', '${COACH_1}', 'ACTIVA'),
    ('${ALUMNO_B}', 'alumno-b@test.local', 'Alumno B', 'ALUMNO', '${COACH_2}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
`;

let db: PGlite;

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

const INSERTAR = `INSERT INTO public.consentimientos_datos
  (user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at, user_agent)
  VALUES ($1, '2026-12-v1', true, $2, $3, 'vitest') RETURNING id`;

describe("GOZS-1117: consentimientos_datos (RLS append-only)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  });

  it("la migración es nueva, posterior a la última del commit base e idempotente", async () => {
    expect(MIGRACION > "20261204030000_kpis_alumnos_al_dia_con_contratacion_vigente.sql").toBe(true);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();
  });

  it("GIVEN A y B con consentimiento WHEN A consulta THEN solo ve sus filas (no las de B)", async () => {
    const original = "2026-12-01T10:00:00.000Z";
    await como("authenticated", ALUMNO_A, INSERTAR, [ALUMNO_A, false, original]);
    await como("authenticated", ALUMNO_B, INSERTAR, [ALUMNO_B, true, original]);

    const filasA = await como<{ user_id: string; acepta_datos_salud: boolean; aceptado_at: Date }>(
      "authenticated",
      ALUMNO_A,
      `SELECT user_id, acepta_datos_salud, aceptado_at FROM public.consentimientos_datos`,
    );
    expect(filasA.rows.map((r) => r.user_id)).toEqual([ALUMNO_A]);
    expect(filasA.rows[0]!.acepta_datos_salud).toBe(false);
    // El timestamp offline original se conserva tal cual.
    expect(new Date(filasA.rows[0]!.aceptado_at).toISOString()).toBe(original);
  });

  it("A no puede insertar a nombre de B", async () => {
    await expect(
      como("authenticated", ALUMNO_A, INSERTAR, [ALUMNO_B, false, new Date().toISOString()]),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("A no puede hacer update ni delete, ni siquiera de sus propias filas", async () => {
    await expect(
      como("authenticated", ALUMNO_A, `UPDATE public.consentimientos_datos SET acepta_datos_salud = true`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      como("authenticated", ALUMNO_A, `DELETE FROM public.consentimientos_datos`),
    ).rejects.toMatchObject({ code: "42501" });
    const total = await db.query<{ n: number }>(`SELECT count(*)::int n FROM public.consentimientos_datos`);
    expect(total.rows[0]!.n).toBe(2);
  });

  it("el coach ve las filas de sus alumnos y no las de otros", async () => {
    const r = await como<{ user_id: string }>(
      "authenticated",
      COACH_1,
      `SELECT user_id FROM public.consentimientos_datos`,
    );
    expect(r.rows.map((x) => x.user_id)).toEqual([ALUMNO_A]);
  });

  it("anon no accede", async () => {
    await expect(
      como("anon", null, `SELECT * FROM public.consentimientos_datos`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("rechaza datos de salud sin tratamiento y aceptado_at en el futuro", async () => {
    await expect(
      como(
        "authenticated",
        ALUMNO_A,
        `INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud)
         VALUES ($1, '2026-12-v1', false, true)`,
        [ALUMNO_A],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      como("authenticated", ALUMNO_A, INSERTAR, [ALUMNO_A, false, "2099-01-01T00:00:00Z"]),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("la revocación es una fila nueva con revocado_at", async () => {
    await como(
      "authenticated",
      ALUMNO_A,
      `INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, revocado_at)
       VALUES ($1, '2026-12-v1', false, false, now())`,
      [ALUMNO_A],
    );
    const r = await como<{ revocado: boolean }>(
      "authenticated",
      ALUMNO_A,
      `SELECT revocado_at IS NOT NULL AS revocado FROM public.consentimientos_datos
       WHERE user_id = $1 ORDER BY aceptado_at DESC LIMIT 1`,
      [ALUMNO_A],
    );
    expect(r.rows[0]!.revocado).toBe(true);
  });

  it("backup/restore: la tabla está en TABLAS y en la whitelist de restaurar_filas_respaldo", async () => {
    expect(TABLAS.some((t: { nombre: string }) => t.nombre === "consentimientos_datos")).toBe(true);
    const fuente = await db.query<{ src: string }>(
      `SELECT prosrc AS src FROM pg_proc WHERE proname = 'restaurar_filas_respaldo'`,
    );
    expect(fuente.rows[0]!.src).toContain("'consentimientos_datos'");
  });
});

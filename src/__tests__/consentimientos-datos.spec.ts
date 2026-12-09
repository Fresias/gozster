import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import * as fs from "node:fs";
import * as path from "node:path";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

const MIGRACION = "20261209120000_consentimientos_datos.sql";
const VERSION = "2026-12-v1";

const ADMIN = "00000000-0000-0000-0000-0000000000ad";
const COACH_1 = "00000000-0000-0000-0000-00000000c0a1";
const COACH_2 = "00000000-0000-0000-0000-00000000c0a2";
const ALUMNO_A = "00000000-0000-0000-0000-00000000000a";
const ALUMNO_B = "00000000-0000-0000-0000-00000000000b";

type Rol = "anon" | "authenticated" | "service_role";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${ADMIN}', 'admin@test.local'),
    ('${COACH_1}', 'coach1@test.local'),
    ('${COACH_2}', 'coach2@test.local'),
    ('${ALUMNO_A}', 'alumno-a@test.local'),
    ('${ALUMNO_B}', 'alumno-b@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${ADMIN}', 'admin@test.local', 'Admin General', 'ADMIN', NULL, 'ACTIVA'),
    ('${COACH_1}', 'coach1@test.local', 'Coach Uno', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${COACH_2}', 'coach2@test.local', 'Coach Dos', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALUMNO_A}', 'alumno-a@test.local', 'Alumno A', 'ALUMNO', '${COACH_1}', 'ACTIVA'),
    ('${ALUMNO_B}', 'alumno-b@test.local', 'Alumno B', 'ALUMNO', '${COACH_2}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;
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

const INSERT_PROPIO = `
  INSERT INTO public.consentimientos_datos (version, acepta_tratamiento, acepta_datos_salud, user_agent)
  VALUES ($1, $2, $3, 'vitest') RETURNING id, user_id, aceptado_at`;

describe("GOZS-1117: consentimientos_datos (Ley 25.326) — RLS e historial inmutable", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
  });

  it("la migración es nueva, posterior a la última del commit base, e idempotente", async () => {
    expect(MIGRACION > "20261204030000_kpis_alumnos_al_dia_con_contratacion_vigente.sql").toBe(true);
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, MIGRACION), "utf-8");
    await expect(aplicarMigracion(db, sql)).resolves.toBeUndefined();
  });

  it("existe el índice (user_id, aceptado_at desc) y RLS está activo", async () => {
    const idx = await db.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename = 'consentimientos_datos' AND indexname = 'idx_consentimientos_datos_user_aceptado'`,
    );
    expect(idx.rows[0]?.indexdef).toMatch(/\(user_id, aceptado_at DESC\)/);

    const rls = await db.query<{ relrowsecurity: boolean }>(
      `SELECT relrowsecurity FROM pg_class WHERE oid = 'public.consentimientos_datos'::regclass`,
    );
    expect(rls.rows[0]!.relrowsecurity).toBe(true);
  });

  it("GIVEN la pantalla de consentimiento WHEN acepta solo tratamiento THEN inserta su fila con acepta_datos_salud = false y user_id = auth.uid()", async () => {
    const r = await como<{ user_id: string }>("authenticated", ALUMNO_A, INSERT_PROPIO, [VERSION, true, false]);
    expect(r.rows[0]!.user_id).toBe(ALUMNO_A);

    const fila = await como<{ acepta_datos_salud: boolean; acepta_tratamiento: boolean }>(
      "authenticated",
      ALUMNO_A,
      `SELECT acepta_tratamiento, acepta_datos_salud FROM public.consentimientos_datos WHERE version = $1`,
      [VERSION],
    );
    expect(fila.rows).toEqual([{ acepta_tratamiento: true, acepta_datos_salud: false }]);
  });

  it("GIVEN una aceptación offline WHEN se sincroniza (y se reintenta) THEN conserva el aceptado_at original sin duplicar", async () => {
    const id = "11111111-1111-4111-8111-111111111111";
    const original = "2026-12-01T10:00:00.000Z";
    const sql = `
      INSERT INTO public.consentimientos_datos (id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at)
      VALUES ($1, $2, true, true, $3) ON CONFLICT (id) DO NOTHING`;
    await como("authenticated", ALUMNO_B, sql, [id, VERSION, original]);
    await como("authenticated", ALUMNO_B, sql, [id, VERSION, original]);

    const r = await como<{ n: number; aceptado_at: string }>(
      "authenticated",
      ALUMNO_B,
      `SELECT count(*)::int AS n, max(aceptado_at) AS aceptado_at FROM public.consentimientos_datos WHERE id = $1`,
      [id],
    );
    expect(r.rows[0]!.n).toBe(1);
    expect(new Date(r.rows[0]!.aceptado_at).toISOString()).toBe(original);
  });

  it("GIVEN el alumno A WHEN consulta consentimientos_datos THEN no ve filas de B ni puede insertar a nombre de B", async () => {
    const lecturaA = await como<{ user_id: string }>(
      "authenticated",
      ALUMNO_A,
      `SELECT user_id FROM public.consentimientos_datos`,
    );
    expect(lecturaA.rows.length).toBeGreaterThan(0);
    expect(lecturaA.rows.every((r) => r.user_id === ALUMNO_A)).toBe(true);

    await expect(
      como(
        "authenticated",
        ALUMNO_A,
        `INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud) VALUES ($1, $2, true, true)`,
        [ALUMNO_B, VERSION],
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("GIVEN el alumno A WHEN intenta UPDATE o DELETE (propias o ajenas) THEN 42501; anon no tiene acceso", async () => {
    for (const sql of [
      `UPDATE public.consentimientos_datos SET acepta_datos_salud = true WHERE user_id = '${ALUMNO_A}'`,
      `DELETE FROM public.consentimientos_datos WHERE user_id = '${ALUMNO_A}'`,
      `DELETE FROM public.consentimientos_datos WHERE user_id = '${ALUMNO_B}'`,
    ]) {
      await expect(como("authenticated", ALUMNO_A, sql)).rejects.toMatchObject({ code: "42501" });
    }
    await expect(
      como("authenticated", COACH_1, `DELETE FROM public.consentimientos_datos WHERE user_id = '${ALUMNO_A}'`),
    ).rejects.toMatchObject({ code: "42501" });

    await expect(como("anon", null, `SELECT * FROM public.consentimientos_datos`)).rejects.toMatchObject({
      code: "42501",
    });
    await expect(
      como(
        "anon",
        null,
        `INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud) VALUES ('${ALUMNO_A}', 'x', true, false)`,
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("GIVEN un coach WHEN consulta THEN ve solo los consentimientos de sus alumnos; ADMIN ve todos", async () => {
    const coach1 = await como<{ user_id: string }>("authenticated", COACH_1, `SELECT user_id FROM public.consentimientos_datos`);
    expect(new Set(coach1.rows.map((r) => r.user_id))).toEqual(new Set([ALUMNO_A]));

    const coach2 = await como<{ user_id: string }>("authenticated", COACH_2, `SELECT user_id FROM public.consentimientos_datos`);
    expect(new Set(coach2.rows.map((r) => r.user_id))).toEqual(new Set([ALUMNO_B]));

    const admin = await como<{ user_id: string }>("authenticated", ADMIN, `SELECT user_id FROM public.consentimientos_datos`);
    expect(new Set(admin.rows.map((r) => r.user_id))).toEqual(new Set([ALUMNO_A, ALUMNO_B]));
  });

  it("la revocación es una fila nueva; las combinaciones incoherentes se rechazan (23514)", async () => {
    await como(
      "authenticated",
      ALUMNO_A,
      `INSERT INTO public.consentimientos_datos (version, acepta_tratamiento, acepta_datos_salud, revocado_at)
       VALUES ($1, false, false, now())`,
      [VERSION],
    );
    const historial = await como<{ revocado: boolean }>(
      "authenticated",
      ALUMNO_A,
      `SELECT revocado_at IS NOT NULL AS revocado FROM public.consentimientos_datos
       WHERE version = $1 ORDER BY aceptado_at DESC`,
      [VERSION],
    );
    expect(historial.rows.map((r) => r.revocado)).toEqual([true, false]);

    // Salud sin tratamiento
    await expect(como("authenticated", ALUMNO_A, INSERT_PROPIO, [VERSION, false, true])).rejects.toMatchObject({
      code: "23514",
    });
    // Sin tratamiento y sin revocar
    await expect(como("authenticated", ALUMNO_A, INSERT_PROPIO, [VERSION, false, false])).rejects.toMatchObject({
      code: "23514",
    });
    // Versión vacía
    await expect(como("authenticated", ALUMNO_A, INSERT_PROPIO, [" ", true, false])).rejects.toMatchObject({
      code: "23514",
    });
  });

  it("restaurar_filas_respaldo acepta consentimientos_datos solo para service_role", async () => {
    const res = await como<{ n: number }>(
      "service_role",
      null,
      `SELECT public.restaurar_filas_respaldo('consentimientos_datos', '[]'::jsonb) AS n`,
    );
    expect(res.rows[0]!.n).toBe(0);

    await expect(
      como("authenticated", ALUMNO_A, `SELECT public.restaurar_filas_respaldo('consentimientos_datos', '[]'::jsonb)`),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

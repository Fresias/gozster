import { describe, it, expect, beforeAll } from "vitest";
import { type PGlite, type Transaction } from "@electric-sql/pglite";
import * as fs from "node:fs";
import * as path from "node:path";
import { aplicarMigracion, crearDbMigrada, MIGRATIONS_DIR } from "./helpers/pglite-migrada";

// GOZS-1117: consentimientos_datos (Ley 25.326). RLS: el titular inserta/lee lo suyo,
// sin UPDATE/DELETE; el coach asignado lee; la revocación va por RPC acotada.
const NEW_MIGRATION = "20261209120000_consentimientos_datos.sql";

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-00000000c0ad";
const ALUMNO_A = "00000000-0000-0000-0000-00000000000a";
const ALUMNO_B = "00000000-0000-0000-0000-00000000000b";
const FILA_B = "00000000-0000-0000-0000-0000000cb001";
const VERSION = "2026-12-v1";

type Rol = "anon" | "authenticated" | "service_role";

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}', 'coach@test.local'),
    ('${OTRO_COACH}', 'otro-coach@test.local'),
    ('${ALUMNO_A}', 'alumno-a@test.local'),
    ('${ALUMNO_B}', 'alumno-b@test.local');

  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id, estado_membresia) VALUES
    ('${COACH}', 'coach@test.local', 'Coach Principal', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${OTRO_COACH}', 'otro-coach@test.local', 'Otro Coach', 'ENTRENADOR', NULL, 'ACTIVA'),
    ('${ALUMNO_A}', 'alumno-a@test.local', 'Alumno A', 'ALUMNO', '${COACH}', 'ACTIVA'),
    ('${ALUMNO_B}', 'alumno-b@test.local', 'Alumno B', 'ALUMNO', '${OTRO_COACH}', 'ACTIVA')
  ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email, nombre_completo = EXCLUDED.nombre_completo, rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id, estado_membresia = EXCLUDED.estado_membresia;

  INSERT INTO public.consentimientos_datos (id, user_id, version, acepta_tratamiento, acepta_datos_salud)
  VALUES ('${FILA_B}', '${ALUMNO_B}', '${VERSION}', true, true);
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

const INSERT = `INSERT INTO public.consentimientos_datos (id, user_id, version, acepta_tratamiento, acepta_datos_salud, aceptado_at, user_agent)
  VALUES ($1, $2, $3, $4, $5, COALESCE($6::timestamptz, now()), 'vitest') RETURNING id, aceptado_at`;

describe("GOZS-1117 · consentimientos_datos (PGlite)", () => {
  beforeAll(async () => {
    db = await crearDbMigrada();
    await db.exec(SEED);
    // Idempotencia de la migración
    await aplicarMigracion(db, fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
  }, 60_000);

  it("el alumno inserta su aceptación y conserva el aceptado_at original de la cola offline", async () => {
    const offline = "2026-12-01T10:00:00.000Z";
    const r = await como<{ aceptado_at: Date }>("authenticated", ALUMNO_A, INSERT, [
      "11111111-1111-4111-8111-111111111111", ALUMNO_A, VERSION, true, false, offline,
    ]);
    expect(new Date(r.rows[0]!.aceptado_at).toISOString()).toBe(offline);
  });

  it("no puede insertar a nombre de otro, ni en el futuro, ni ya revocado, ni salud sin tratamiento", async () => {
    await expect(
      como("authenticated", ALUMNO_A, INSERT, ["11111111-1111-4111-8111-111111111112", ALUMNO_B, VERSION, true, true, null]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      como("authenticated", ALUMNO_A, INSERT, [
        "11111111-1111-4111-8111-111111111113", ALUMNO_A, VERSION, true, true, "2999-01-01T00:00:00Z",
      ]),
    ).rejects.toThrow(/row-level security/);
    await expect(
      como(
        "authenticated",
        ALUMNO_A,
        `INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, revocado_at)
         VALUES ($1, $2, true, true, now())`,
        [ALUMNO_A, VERSION],
      ),
    ).rejects.toThrow(/row-level security/);
    await expect(
      como("authenticated", ALUMNO_A, INSERT, ["11111111-1111-4111-8111-111111111114", ALUMNO_A, VERSION, false, true, null]),
    ).rejects.toThrow(/consentimientos_datos_salud_requiere_tratamiento/);
  });

  it("el alumno A no ve filas de B", async () => {
    const r = await como<{ user_id: string }>("authenticated", ALUMNO_A, `SELECT user_id FROM public.consentimientos_datos`);
    expect(r.rows.length).toBeGreaterThan(0);
    expect(r.rows.every((f) => f.user_id === ALUMNO_A)).toBe(true);
  });

  it("el titular no puede hacer update ni delete de sus filas", async () => {
    await expect(
      como("authenticated", ALUMNO_B, `UPDATE public.consentimientos_datos SET acepta_datos_salud = false WHERE id = $1`, [FILA_B]),
    ).rejects.toThrow(/permission denied/);
    await expect(
      como("authenticated", ALUMNO_B, `DELETE FROM public.consentimientos_datos WHERE id = $1`, [FILA_B]),
    ).rejects.toThrow(/permission denied/);
    const r = await db.query<{ acepta_datos_salud: boolean }>(
      `SELECT acepta_datos_salud FROM public.consentimientos_datos WHERE id = $1`,
      [FILA_B],
    );
    expect(r.rows[0]!.acepta_datos_salud).toBe(true);
  });

  it("el coach ve solo los consentimientos de sus alumnos asignados", async () => {
    const r = await como<{ user_id: string }>("authenticated", COACH, `SELECT DISTINCT user_id FROM public.consentimientos_datos`);
    expect(r.rows.map((f) => f.user_id)).toEqual([ALUMNO_A]);
    const otro = await como<{ user_id: string }>("authenticated", OTRO_COACH, `SELECT DISTINCT user_id FROM public.consentimientos_datos`);
    expect(otro.rows.map((f) => f.user_id)).toEqual([ALUMNO_B]);
  });

  it("anon no accede a la tabla ni a la revocación", async () => {
    await expect(como("anon", null, `SELECT 1 FROM public.consentimientos_datos`)).rejects.toThrow(/permission denied/);
    await expect(como("anon", null, `SELECT public.revocar_consentimiento_datos()`)).rejects.toThrow(/permission denied/);
  });

  it("una nueva versión se registra como fila nueva y la vigente es la última por versión", async () => {
    await como("authenticated", ALUMNO_A, INSERT, ["11111111-1111-4111-8111-111111111115", ALUMNO_A, "2027-01-v2", true, true, null]);
    const vigente = (v: string) =>
      como<{ id: string }>(
        "authenticated",
        ALUMNO_A,
        `SELECT id FROM public.consentimientos_datos
         WHERE user_id = $1 AND version = $2 AND revocado_at IS NULL AND acepta_tratamiento
         ORDER BY aceptado_at DESC LIMIT 1`,
        [ALUMNO_A, v],
      );
    expect((await vigente("2027-01-v2")).rows).toHaveLength(1);
    expect((await vigente("2027-02-v3")).rows).toHaveLength(0);
  });

  it("revocar_consentimiento_datos marca solo las filas vigentes del propio usuario", async () => {
    const r = await como<{ n: number }>("authenticated", ALUMNO_A, `SELECT public.revocar_consentimiento_datos() AS n`);
    expect(r.rows[0]!.n).toBe(2);
    const filas = await db.query<{ user_id: string; revocado_at: Date | null }>(
      `SELECT user_id, revocado_at FROM public.consentimientos_datos`,
    );
    for (const f of filas.rows) {
      if (f.user_id === ALUMNO_A) expect(f.revocado_at).not.toBeNull();
      else expect(f.revocado_at).toBeNull();
    }
    const otraVez = await como<{ n: number }>("authenticated", ALUMNO_A, `SELECT public.revocar_consentimiento_datos() AS n`);
    expect(otraVez.rows[0]!.n).toBe(0);
  });

  it("la tabla entra en la whitelist de restaurar_filas_respaldo", async () => {
    const fila = {
      id: "11111111-1111-4111-8111-111111111199",
      user_id: ALUMNO_B,
      version: VERSION,
      acepta_tratamiento: true,
      acepta_datos_salud: false,
      aceptado_at: "2026-12-02T00:00:00Z",
      user_agent: null,
      revocado_at: null,
    };
    const r = await como<{ n: number }>(
      "service_role",
      null,
      `SELECT public.restaurar_filas_respaldo('consentimientos_datos', $1::jsonb) AS n`,
      [JSON.stringify([fila])],
    );
    expect(r.rows[0]!.n).toBe(1);
  });
});

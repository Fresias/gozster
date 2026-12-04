import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// GOZS-1117 (Refs #856): RLS de public.consentimientos_datos sobre Postgres real (PGlite).

const MIGRATIONS_DIR = path.resolve(__dirname, "../../supabase/migrations");

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-0000000000c2";
const ALUMNO_A = "00000000-0000-0000-0000-00000000000a";
const ALUMNO_B = "00000000-0000-0000-0000-00000000000b";

type Rol = "anon" | "authenticated" | "service_role";

const SUPABASE_STUBS = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  CREATE SCHEMA auth;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, instance_id uuid, aud text, role text, email text, encrypted_password text, email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now());
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
    SELECT (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role' $$;
  GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
  GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
`;

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}','coach@t'),('${OTRO_COACH}','c2@t'),('${ALUMNO_A}','a@t'),('${ALUMNO_B}','b@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
    ('${COACH}','coach@t','Coach','ENTRENADOR',NULL),
    ('${OTRO_COACH}','c2@t','Otro coach','ENTRENADOR',NULL),
    ('${ALUMNO_A}','a@t','Alumno A','ALUMNO','${COACH}'),
    ('${ALUMNO_B}','b@t','Alumno B','ALUMNO','${OTRO_COACH}')
  ON CONFLICT (id) DO UPDATE SET rol = EXCLUDED.rol, profesor_asignado_id = EXCLUDED.profesor_asignado_id;
`;

let db: PGlite;

async function aplicarMigracion(sql: string) {
  const inicio = sql.search(/^BEGIN;/m);
  if (inicio > 0) {
    await db.exec(sql.slice(0, inicio));
    await db.exec(sql.slice(inicio));
  } else {
    await db.exec(sql);
  }
}

function como<T>(rol: Rol, sub: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql, params);
  });
}

const insertar = (sub: string, userId: string, trat = true, salud = false, extra = "") =>
  como("authenticated", sub, `
    INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud${extra ? ", aceptado_at" : ""})
    VALUES ('${userId}', '2026-12-v1', ${trat}, ${salud}${extra ? `, '${extra}'` : ""})`);

const DENEGADO = /row-level security|permission denied|violates check|No autenticado/;

describe("GOZS-1117: RLS de consentimientos_datos (Ley 25.326)", () => {
  beforeAll(async () => {
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUBS);
    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    for (const archivo of archivos) {
      await aplicarMigracion(fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
      if (archivo === "20261204120000_consentimientos_datos.sql") {
        // Idempotencia
        await aplicarMigracion(fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
      }
    }
    await db.exec(SEED);
  }, 90_000);

  it("alumno inserta su consentimiento y lo lee, conservando el aceptado_at original (offline)", async () => {
    await insertar(ALUMNO_A, ALUMNO_A, true, false, "2026-12-01T10:00:00Z");
    const r = await como<{ acepta_datos_salud: boolean; epoch: number }>(
      "authenticated", ALUMNO_A,
      `SELECT acepta_datos_salud, extract(epoch FROM aceptado_at)::int AS epoch FROM public.consentimientos_datos`
    );
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.acepta_datos_salud).toBe(false);
    expect(r.rows[0]?.epoch).toBe(Date.parse("2026-12-01T10:00:00Z") / 1000);
  });

  it("alumno no puede insertar a nombre de otro usuario", async () => {
    await expect(insertar(ALUMNO_A, ALUMNO_B)).rejects.toThrow(DENEGADO);
  });

  it("alumno no puede insertar una fila ya revocada", async () => {
    await expect(
      como("authenticated", ALUMNO_A,
        `INSERT INTO public.consentimientos_datos (user_id, version, acepta_tratamiento, acepta_datos_salud, revocado_at)
         VALUES ('${ALUMNO_A}', 'v', true, false, now())`)
    ).rejects.toThrow(DENEGADO);
  });

  it("no se puede consentir datos de salud sin consentir el tratamiento", async () => {
    await expect(insertar(ALUMNO_A, ALUMNO_A, false, true)).rejects.toThrow(DENEGADO);
  });

  it("alumno B no ve filas de A", async () => {
    const r = await como("authenticated", ALUMNO_B, `SELECT 1 FROM public.consentimientos_datos`);
    expect(r.rows).toHaveLength(0);
  });

  it("alumno no puede hacer UPDATE ni DELETE directos", async () => {
    await expect(
      como("authenticated", ALUMNO_A, `UPDATE public.consentimientos_datos SET acepta_datos_salud = true`)
    ).rejects.toThrow(DENEGADO);
    await expect(
      como("authenticated", ALUMNO_A, `DELETE FROM public.consentimientos_datos`)
    ).rejects.toThrow(DENEGADO);
  });

  it("anon no tiene acceso", async () => {
    await expect(como("anon", null, `SELECT 1 FROM public.consentimientos_datos`)).rejects.toThrow(DENEGADO);
    await expect(insertar("00000000-0000-0000-0000-000000000000", ALUMNO_A)).rejects.toThrow(DENEGADO);
  });

  it("el coach asignado lee los consentimientos de su alumno; otro coach no", async () => {
    const propio = await como("authenticated", COACH, `SELECT 1 FROM public.consentimientos_datos`);
    expect(propio.rows).toHaveLength(1);
    const ajeno = await como("authenticated", OTRO_COACH, `SELECT 1 FROM public.consentimientos_datos`);
    expect(ajeno.rows).toHaveLength(0);
  });

  it("revocar_consentimiento_datos marca solo las filas del propio usuario", async () => {
    await insertar(ALUMNO_B, ALUMNO_B, true, true);
    const r = await como<{ n: number }>("authenticated", ALUMNO_A, `SELECT public.revocar_consentimiento_datos() AS n`);
    expect(r.rows[0]?.n).toBe(1);
    const filas = await como<{ user_id: string; revocado: boolean }>(
      "service_role", null,
      `SELECT user_id, revocado_at IS NOT NULL AS revocado FROM public.consentimientos_datos ORDER BY user_id`
    );
    expect(filas.rows).toEqual([
      { user_id: ALUMNO_A, revocado: true },
      { user_id: ALUMNO_B, revocado: false },
    ]);
  });

  it("revocar requiere sesión", async () => {
    await expect(como("anon", null, `SELECT public.revocar_consentimiento_datos()`)).rejects.toThrow(DENEGADO);
  });
});

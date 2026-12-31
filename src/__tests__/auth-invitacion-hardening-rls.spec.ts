import { describe, it, expect, beforeAll } from "vitest";
import * as fs from "fs";
import * as path from "path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

// Issue #49: pruebas RLS ejecutadas sobre Postgres real (PGlite) con todas las
// migraciones aplicadas y stubs mínimos de Supabase (roles y auth.uid()/auth.role()).

const MIGRATIONS_DIR = path.resolve(__dirname, "../../supabase/migrations");
const NEW_MIGRATION = "20261018000000_auth_invitacion_hardening_rls.sql";

const COACH = "00000000-0000-0000-0000-00000000c0ac";
const OTRO_COACH = "00000000-0000-0000-0000-0000000000c2";
const ALUMNO_A = "00000000-0000-0000-0000-00000000000a";
const ALUMNO_B = "00000000-0000-0000-0000-00000000000b";
const NUEVO = "00000000-0000-0000-0000-00000000000e";
// GOZS-1766 (ADR-008 §2.6): membresía y baja las gestiona el head coach (ADMIN → HEAD_COACH).
const HEAD = "00000000-0000-0000-0000-0000000000d1";
const ITEM_RUTINA_A = "00000000-0000-0000-0000-0000000b0001";
const EJERCICIO_2 = "00000000-0000-0000-0000-0000000e0002";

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

// Políticas que existen en el proyecto en vivo pero no en las migraciones
const DRIFT_EN_VIVO = `
  CREATE POLICY "drift_anon_perfiles" ON public.perfiles FOR SELECT TO anon USING (true);
  CREATE POLICY "drift_anon_planes" ON public.planes_entrenamiento FOR SELECT TO anon USING (true);
  CREATE POLICY "drift_public_ejercicios" ON public.ejercicios FOR SELECT USING (true);
`;

const SEED = `
  INSERT INTO auth.users (id, email) VALUES
    ('${COACH}','coach@t'),('${OTRO_COACH}','c2@t'),('${HEAD}','head@t'),('${ALUMNO_A}','a@t'),('${ALUMNO_B}','b@t'),('${NUEVO}','n@t');
  INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id) VALUES
    ('${COACH}','coach@t','Coach','ENTRENADOR',NULL),
    ('${OTRO_COACH}','c2@t','Otro coach','ENTRENADOR',NULL),
    ('${HEAD}','head@t','Head coach','ADMIN',NULL),
    ('${ALUMNO_A}','a@t','Alumno A','ALUMNO','${COACH}'),
    ('${ALUMNO_B}','b@t','Alumno B','ALUMNO','${OTRO_COACH}');
  INSERT INTO public.ejercicios (id, nombre, creado_por) VALUES
    ('00000000-0000-0000-0000-0000000e0001','Sentadilla','${COACH}'),('${EJERCICIO_2}','Prensa','${COACH}');
  INSERT INTO public.planes_entrenamiento (id, nombre, alumno_id, profesor_id)
    VALUES ('00000000-0000-0000-0000-0000000f0001','Plan A','${ALUMNO_A}','${COACH}');
  INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
    VALUES ('00000000-0000-0000-0000-0000000d0001','00000000-0000-0000-0000-0000000f0001','Día 1',1);
  INSERT INTO public.ejercicios_en_rutina (id, dia_id, ejercicio_id, orden, series, repeticiones)
    VALUES ('${ITEM_RUTINA_A}','00000000-0000-0000-0000-0000000d0001','00000000-0000-0000-0000-0000000e0001',1,3,'10');
  INSERT INTO public.habitos_registros (alumno_id, pasos) VALUES ('${ALUMNO_A}', 1000), ('${ALUMNO_B}', 2000);
`;

let db: PGlite;
let politicasAntes: string[] = [];
let politicasDespues: string[] = [];
let anonPerfilesAntes = 0;

async function aplicarMigracion(sql: string) {
  // Statements previos a BEGIN (ALTER TYPE ... ADD VALUE) requieren su propia transacción
  const inicio = sql.search(/^BEGIN;/m);
  if (inicio > 0) {
    await db.exec(sql.slice(0, inicio));
    await db.exec(sql.slice(inicio));
  } else {
    await db.exec(sql);
  }
}

async function politicas(): Promise<string[]> {
  const r = await db.query<{ p: string }>(
    `SELECT tablename || '.' || policyname AS p FROM pg_policies WHERE schemaname = 'public' ORDER BY 1`
  );
  return r.rows.map((x) => x.p);
}

function como<T>(rol: Rol, sub: string | null, sql: string) {
  return db.transaction(async (tx: Transaction) => {
    await tx.query(`SELECT set_config('request.jwt.claims', $1, true)`, [
      JSON.stringify(sub ? { sub, role: rol } : { role: rol }),
    ]);
    await tx.query(`SET LOCAL ROLE ${rol}`);
    return tx.query<T>(sql);
  });
}

async function contar(rol: Rol, sub: string | null, tabla: string): Promise<number> {
  const r = await como<{ n: number }>(rol, sub, `SELECT count(*)::int AS n FROM public.${tabla}`);
  return r.rows[0]?.n ?? -1;
}

const DENEGADO = /row-level security|permission denied|Solo|No autorizado/;

describe("Issue #49: hardening de RLS y alta de alumnos por invitación", () => {
  beforeAll(async () => {
    // Bootstrap propio: inyecta DRIFT_EN_VIVO y captura políticas previas antes de la migración 20261018000000.
    db = new PGlite({ extensions: { pgcrypto } });
    await db.exec(SUPABASE_STUBS);

    const archivos = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
    for (const archivo of archivos) {
      if (archivo === NEW_MIGRATION) {
        await db.exec(DRIFT_EN_VIVO);
        await db.exec(SEED);
        politicasAntes = await politicas();
        anonPerfilesAntes = await contar("anon", null, "perfiles");
      }
      await aplicarMigracion(fs.readFileSync(path.join(MIGRATIONS_DIR, archivo), "utf-8"));
      if (archivo === NEW_MIGRATION) {
        // Idempotencia, y foto de políticas antes de que migraciones posteriores
        // (p. ej. la poda de tablas de GOZS-720) cambien el esquema.
        await aplicarMigracion(fs.readFileSync(path.join(MIGRATIONS_DIR, NEW_MIGRATION), "utf-8"));
        politicasDespues = await politicas();
      }
    }
  }, 60_000);

  describe("1. Limpieza de políticas inseguras (drift en vivo)", () => {
    it("reproduce el hallazgo de auditoría: anon leía perfiles antes del fix", () => {
      expect(anonPerfilesAntes).toBe(5); // los 5 perfiles sembrados (GOZS-1766 sumó al head coach)
    });

    it("elimina sólo el drift anónimo y las políticas USING (true) de habitos/nutricion", async () => {
      const eliminadas = politicasAntes.filter((p) => !politicasDespues.includes(p)).sort();
      expect(eliminadas).toEqual([
        "ejercicios.drift_public_ejercicios",
        "habitos_registros.habitos_escritura_autenticada",
        "habitos_registros.habitos_lectura_autenticada",
        "nutricion_registros.nutricion_escritura_autenticada",
        "nutricion_registros.nutricion_lectura_autenticada",
        "perfiles.drift_anon_perfiles",
        "planes_entrenamiento.drift_anon_planes",
      ]);
    });

    it("no queda ninguna política para anon ni con USING/WITH CHECK (true)", async () => {
      const r = await db.query(
        `SELECT 1 FROM pg_policies WHERE schemaname = 'public'
           AND ('anon' = ANY (roles) OR ((qual = 'true' OR with_check = 'true') AND roles <> '{org_definer}'))`
      );
      expect(r.rows).toHaveLength(0);
      // GOZS-1765: las únicas USING (true) son las de org_definer (dueño de las RPC SECURITY DEFINER,
      // NOLOGIN y sin BYPASSRLS), una por tabla y exactamente con ese nombre.
      const def = await db.query<{ ok: boolean }>(
        `SELECT bool_and(roles = '{org_definer}' AND permissive = 'PERMISSIVE' AND policyname = left(tablename, 50) || '_org_definer') AS ok
         FROM pg_policies WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true')`
      );
      expect(def.rows[0]!.ok).toBe(true);
      const login = await db.query<{ rolcanlogin: boolean; rolbypassrls: boolean; rolsuper: boolean }>(
        `SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'org_definer'`
      );
      expect(login.rows).toEqual([{ rolcanlogin: false, rolbypassrls: false, rolsuper: false }]);
    });
  });

  describe("2. Rol anónimo (clave publishable sin sesión)", () => {
    it.each([
      "perfiles",
      "ejercicios",
      "planes_entrenamiento",
      "dias_rutina",
      "ejercicios_en_rutina",
      "registro_sesiones",
      "registro_series",
      "conversaciones",
      "mensajes",
      "alertas_entrenador",
      "alumno_historial_dolor",
    ])("no ve filas en %s (42501)", async (tabla) => {
      await expect(contar("anon", null, tabla)).rejects.toMatchObject({ code: "42501" });
    });

    it("no puede ejecutar quick_swap_ejercicio (REVOKE)", async () => {
      await expect(
        como("anon", null, `SELECT public.quick_swap_ejercicio('${ITEM_RUTINA_A}','${EJERCICIO_2}')`)
      ).rejects.toThrow(/permission denied for function/);
    });
  });

  describe("3. Alumno autenticado", () => {
    it("ve sólo su perfil y su plan", async () => {
      expect(await contar("authenticated", ALUMNO_A, "perfiles")).toBe(1);
      expect(await contar("authenticated", ALUMNO_A, "planes_entrenamiento")).toBe(1);
    });

    it("puede editar datos no privilegiados de su perfil", async () => {
      await expect(
        como("authenticated", ALUMNO_A, `UPDATE public.perfiles SET nombre_completo = 'A editado' WHERE id = '${ALUMNO_A}'`)
      ).resolves.toBeDefined();
    });

    it.each([
      ["rol = 'ADMIN'"],
      ["rol = 'ENTRENADOR'"],
      ["estado_membresia = 'BAJA'"],
      [`profesor_asignado_id = '${OTRO_COACH}'`],
      ["fecha_baja = now()"],
    ])("NO puede auto-modificar %s", async (cambio) => {
      await expect(
        como("authenticated", ALUMNO_A, `UPDATE public.perfiles SET ${cambio} WHERE id = '${ALUMNO_A}'`)
      ).rejects.toThrow(DENEGADO);
    });

    it("un usuario sin perfil no puede auto-crearse un perfil ADMIN o ENTRENADOR", async () => {
      for (const rol of ["ADMIN", "ENTRENADOR"]) {
        await expect(
          como("authenticated", NUEVO, `INSERT INTO public.perfiles (id, email, nombre_completo, rol) VALUES ('${NUEVO}','n@t','N','${rol}')`)
        ).rejects.toThrow(DENEGADO);
      }
    });
  });

  describe("4. Entrenador", () => {
    it("ve su perfil y a sus alumnos, no a los de otro entrenador", async () => {
      const r = await como<{ id: string }>("authenticated", COACH, `SELECT id FROM public.perfiles`);
      const ids = r.rows.map((x) => x.id);
      expect(ids).toEqual(expect.arrayContaining([COACH, ALUMNO_A]));
      expect(ids).not.toContain(ALUMNO_B);
    });

    it("GOZS-1766: NO gestiona membresía ni baja de su alumno, aunque tenga permiso financiero", async () => {
      await db.exec(`UPDATE public.perfiles SET acceso_financiero = true WHERE id = '${COACH}'`);
      await expect(
        como("authenticated", COACH, `UPDATE public.perfiles SET estado_membresia = 'INACTIVA', fecha_baja = now() WHERE id = '${ALUMNO_A}'`)
      ).rejects.toMatchObject({ code: "42501" });
      const r = await db.query<{ estado_membresia: string; fecha_baja: string | null }>(
        `SELECT estado_membresia, fecha_baja FROM public.perfiles WHERE id = '${ALUMNO_A}'`
      );
      expect(r.rows[0]).toEqual({ estado_membresia: "ACTIVA", fecha_baja: null });
    });

    it("GOZS-1766: el head coach gestiona membresía y baja del alumno", async () => {
      await expect(
        como("authenticated", HEAD, `UPDATE public.perfiles SET estado_membresia = 'INACTIVA', fecha_baja = now() WHERE id = '${ALUMNO_A}' RETURNING id`)
      ).resolves.toMatchObject({ rows: [{ id: ALUMNO_A }] });
    });

    it("NO puede cambiar roles (ni el de su alumno ni el propio)", async () => {
      for (const id of [ALUMNO_A, COACH]) {
        await expect(
          como("authenticated", COACH, `UPDATE public.perfiles SET rol = 'ADMIN' WHERE id = '${id}'`)
        ).rejects.toThrow(DENEGADO);
      }
    });

    it("NO modifica alumnos de otro entrenador", async () => {
      const r = await como("authenticated", COACH, `UPDATE public.perfiles SET estado_membresia = 'BAJA' WHERE id = '${ALUMNO_B}' RETURNING id`);
      expect(r.rows).toHaveLength(0);
    });

    it("ejecuta quick_swap en la rutina de su alumno", async () => {
      await expect(
        como("authenticated", COACH, `SELECT public.quick_swap_ejercicio('${ITEM_RUTINA_A}','${EJERCICIO_2}')`)
      ).resolves.toBeDefined();
    });
  });

  describe("5. service_role (Edge Function alta-alumno-directa)", () => {
    it("crea el perfil ALUMNO vinculado al entrenador y queda visible para ambos", async () => {
      await como(
        "service_role",
        null,
        `INSERT INTO public.perfiles (id, email, nombre_completo, rol, profesor_asignado_id)
         VALUES ('${NUEVO}','n@t','Nuevo','ALUMNO','${COACH}')
         ON CONFLICT (id) DO UPDATE SET profesor_asignado_id = EXCLUDED.profesor_asignado_id`
      );
      const visibleCoach = await como("authenticated", COACH, `SELECT 1 FROM public.perfiles WHERE id = '${NUEVO}'`);
      expect(visibleCoach.rows).toHaveLength(1);
      expect(await contar("authenticated", NUEVO, "perfiles")).toBe(1);
    });
  });
});

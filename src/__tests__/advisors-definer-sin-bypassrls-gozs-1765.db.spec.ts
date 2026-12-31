import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { crearDbMigrada } from "./helpers/pglite-migrada";

// GOZS-1765 · lote 2 (decisión de Gabriel 2026-12-28): guardián para que no se reabra el agujero.
// Una función SECURITY DEFINER expuesta a authenticated cuyo dueño tiene BYPASSRLS (o es superusuario)
// saltea las RESTRICTIVE por org: solo se aceptan los helpers de identidad, que deciden quién es el
// llamante y su org. Toda función nueva tiene que ser de org_definer.

/** Helpers de identidad: leen membresías y platform_admins sin RLS a propósito (ADR-008 §2.4). */
const IDENTIDAD = [
  "es_admin", "es_coach_de", "es_entrenador_de", "es_entrenador_financiero_de", "es_entrenador_o_admin",
  "es_head_coach", "es_superadmin", "fijar_organizacion_activa", "mi_organizacion", "mi_rol_org", "mis_alumnos",
  "mis_alumnos_finanzas", "org_de_perfil", "org_gozs", "org_por_defecto", "org_tiene_feature", "tiene_acceso_financiero",
  // GOZS-1826: identidad de sesión para lo que corre como org_definer (sin USAGE en auth).
  "rol_actual", "sin_usuario", "uid_actual",
].sort();

const EXPUESTAS_CON_BYPASS = `
  SELECT DISTINCT p.proname FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles o ON o.oid = p.proowner
  WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f' AND p.prosecdef
    AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
    AND has_function_privilege('authenticated', p.oid, 'EXECUTE')
    AND (o.rolbypassrls OR o.rolsuper)
  ORDER BY 1`;

let db: PGlite;

beforeAll(async () => {
  db = await crearDbMigrada();
}, 120_000);

describe("GOZS-1765 · guardián: ninguna DEFINER expuesta con dueño BYPASSRLS fuera de la identidad", () => {
  it("org_definer no inicia sesión ni saltea RLS ni es superusuario", async () => {
    const r = await db.query<{ rolcanlogin: boolean; rolbypassrls: boolean; rolsuper: boolean }>(
      `SELECT rolcanlogin, rolbypassrls, rolsuper FROM pg_roles WHERE rolname = 'org_definer'`,
    );
    expect(r.rows).toEqual([{ rolcanlogin: false, rolbypassrls: false, rolsuper: false }]);
  });

  it("las únicas DEFINER expuestas a authenticated con dueño BYPASSRLS son los helpers de identidad", async () => {
    const r = await db.query<{ proname: string }>(EXPUESTAS_CON_BYPASS);
    expect(r.rows.map((x) => x.proname)).toEqual(IDENTIDAD);
  });

  it("TRAMPA: una DEFINER nueva expuesta y de postgres hace fallar el guardián", async () => {
    await db.exec(`
      CREATE FUNCTION public.zz_definer_nueva_1765() RETURNS int LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$ SELECT 1 $$;
      GRANT EXECUTE ON FUNCTION public.zz_definer_nueva_1765() TO authenticated;
    `);
    try {
      const r = await db.query<{ proname: string }>(EXPUESTAS_CON_BYPASS);
      expect(r.rows.map((x) => x.proname)).toContain("zz_definer_nueva_1765");
      expect(r.rows.map((x) => x.proname)).not.toEqual(IDENTIDAD);
    } finally {
      await db.exec(`DROP FUNCTION public.zz_definer_nueva_1765()`);
    }
  });

  it("toda tabla con RLS de public y private tiene la política permisiva de org_definer (salvo la config de plataforma)", async () => {
    const r = await db.query<{ t: string }>(`
      SELECT n.nspname || '.' || c.relname AS t
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'private') AND c.relkind = 'r' AND c.relrowsecurity
        AND (n.nspname, c.relname) NOT IN (('private', 'plataforma_config'), ('private', 'superadmin_org_activa'))
        AND NOT EXISTS (
          SELECT 1 FROM pg_policies p
          WHERE p.schemaname = n.nspname AND p.tablename = c.relname AND p.roles = '{org_definer}'
            AND p.permissive = 'PERMISSIVE' AND p.cmd = 'ALL'
        )
      ORDER BY 1`);
    expect(r.rows).toEqual([]);
  });

  it("cada RESTRICTIVE por org de authenticated tiene su clon para org_definer", async () => {
    const r = await db.query<{ p: string }>(`
      SELECT a.tablename || '.' || a.policyname AS p FROM pg_policies a
      WHERE a.schemaname = 'public' AND a.permissive = 'RESTRICTIVE' AND a.roles = '{authenticated}'
        AND coalesce(a.qual, '') || coalesce(a.with_check, '') LIKE '%mi_organizacion()%'
        AND NOT EXISTS (
          SELECT 1 FROM pg_policies d
          WHERE d.schemaname = 'public' AND d.tablename = a.tablename AND d.roles = '{org_definer}'
            AND d.permissive = 'RESTRICTIVE' AND d.cmd = a.cmd AND d.policyname = left(a.policyname, 58) || '_def'
        )
      ORDER BY 1`);
    expect(r.rows).toEqual([]);
  });

  it("las tablas de private con alumno_id tienen su RESTRICTIVE por org para org_definer", async () => {
    const r = await db.query<{ t: string }>(`
      SELECT c.relname AS t FROM pg_class c
      WHERE c.relnamespace = 'private'::regnamespace AND c.relkind = 'r' AND c.relrowsecurity
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'alumno_id' AND NOT a.attisdropped)
        AND NOT EXISTS (
          SELECT 1 FROM pg_policies p WHERE p.schemaname = 'private' AND p.tablename = c.relname
            AND p.roles = '{org_definer}' AND p.permissive = 'RESTRICTIVE'
        )`);
    expect(r.rows).toEqual([]);
  });
});

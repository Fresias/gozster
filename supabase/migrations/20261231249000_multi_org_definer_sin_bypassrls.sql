-- ============================================================================
-- GOZS-1765 · Multi-org 4/9, lote 2: funciones SECURITY DEFINER sin BYPASSRLS.
-- Decisión de Gabriel (2026-12-28), anotada en ADR-008 §2.4: opción A.
--
-- Problema: las funciones SECURITY DEFINER corren como `postgres`, que tiene BYPASSRLS. Saltean las
-- políticas RESTRICTIVE por org del lote 1, y desde el lote 1 es_admin() vale true para todo
-- HEAD_COACH: una RPC que solo chequea es_admin() le devolvería a una org los datos de otra.
--
-- Solución: un rol dueño `org_definer` (NOLOGIN, sin BYPASSRLS ni superusuario).
--   1) org_definer tiene en cada tabla con RLS de public y private una política permisiva
--      `<tabla>_org_definer` USING (true): sigue salteando la RLS por rol, como hoy.
--   2) Cada RESTRICTIVE por org del lote 1 (TO authenticated) se clona TO org_definer como
--      `<política>_def`, con la misma expresión. Con un usuario en sesión, la función solo ve y
--      escribe filas de la org activa de quien la llama (o las propias del alumno).
--      private.sin_usuario(): sin auth.uid() y sin rol anon (pg_cron, service_role, migraciones)
--      no hay org que aplicar y la función ve todo, como hoy.
--      Tablas de private con alumno_id (directorio_alumnos_resumen, marcas_*): RESTRICTIVE por la
--      org del alumno.
--   3) Toda función SECURITY DEFINER no-trigger de public/private ejecutable por authenticated pasa a
--      ser de org_definer, salvo:
--        - los helpers de identidad (deciden quién es el llamante y su org; leen membresías y
--          platform_admins sin RLS a propósito);
--        - restaurar_filas_respaldo y rls_auto_enable (DDL; solo service_role/postgres).
--      También las DEFINER internas que esas funciones llaman (no ejecutables por authenticated),
--      para que una función de org_definer no pueda saltear el filtro a través de otra.
--   4) private.es_profesor_de_clase y puede_gestionar_clases_fijas: su atajo es_admin() devolvía
--      true sin leer ninguna tabla; ahora exige que la clase o el alumno sean de mi org.
--   5) Privilegios: org_definer recibe los GRANT de tablas, secuencias y funciones de public y private
--      (también los futuros, por default privileges). CREATE en los schemas solo mientras dura el
--      cambio de dueño.
--
-- Test guardián (advisors-definer-sin-bypassrls-gozs-1765): falla si una función DEFINER expuesta a
-- authenticated es de un rol con BYPASSRLS o superusuario fuera de la lista de identidad, o si una
-- tabla con RLS no tiene la política de org_definer.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- Rol dueño
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'org_definer') THEN
    CREATE ROLE org_definer NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
  END IF;
END
$$;
-- quien migra (postgres) tiene que poder asignarle funciones
GRANT org_definer TO CURRENT_USER;

GRANT USAGE ON SCHEMA public, private, auth TO org_definer;
DO $$
DECLARE
  v_f regprocedure;
BEGIN
  FOR v_f IN SELECT p.oid::regprocedure FROM pg_proc p
             WHERE p.pronamespace = 'auth'::regnamespace AND p.proname IN ('uid', 'role', 'jwt', 'email') LOOP
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO org_definer', v_f);
  END LOOP;
  IF to_regnamespace('extensions') IS NOT NULL THEN
    EXECUTE 'GRANT USAGE ON SCHEMA extensions TO org_definer';
  END IF;
END
$$;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public, private TO org_definer;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public, private TO org_definer;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, private TO org_definer;
-- Config de plataforma: solo la leen los helpers de identidad (postgres).
REVOKE ALL ON private.plataforma_config, private.superadmin_org_activa FROM org_definer;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, private GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO org_definer;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, private GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO org_definer;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, private GRANT EXECUTE ON FUNCTIONS TO org_definer;

-- Sin usuario en sesión (pg_cron, service_role, migraciones): no hay org que aplicar.
CREATE OR REPLACE FUNCTION private.sin_usuario()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NULL AND COALESCE((SELECT auth.role()), '') <> 'anon';
$$;
REVOKE ALL ON FUNCTION private.sin_usuario() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.sin_usuario() TO authenticated, service_role, org_definer;

-- ---------------------------------------------------------------------------
-- Políticas de org_definer
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_nombre text;
  v_using text;
  v_check text;
BEGIN
  -- 1) Permisiva USING (true) en toda tabla con RLS de public y private (salvo la config de plataforma).
  FOR r IN
    SELECT n.nspname AS esquema, c.relname AS tabla
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname IN ('public', 'private') AND c.relkind = 'r' AND c.relrowsecurity
      AND (n.nspname, c.relname) NOT IN (('private', 'plataforma_config'), ('private', 'superadmin_org_activa'))
  LOOP
    v_nombre := left(r.tabla, 50) || '_org_definer';
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_nombre, r.esquema, r.tabla);
    EXECUTE format('CREATE POLICY %I ON %I.%I FOR ALL TO org_definer USING (true) WITH CHECK (true)',
      v_nombre, r.esquema, r.tabla);
  END LOOP;

  -- 2) Clon TO org_definer de cada RESTRICTIVE por org del lote 1.
  FOR r IN
    SELECT schemaname AS esquema, tablename AS tabla, policyname AS politica, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public' AND permissive = 'RESTRICTIVE' AND roles = '{authenticated}'
      AND coalesce(qual, '') || coalesce(with_check, '') LIKE '%mi_organizacion()%'
  LOOP
    v_nombre := left(r.politica, 58) || '_def';
    v_using := CASE WHEN r.qual IS NULL THEN '' ELSE format(' USING ((SELECT private.sin_usuario()) OR (%s))', r.qual) END;
    v_check := CASE WHEN r.with_check IS NULL THEN '' ELSE format(' WITH CHECK ((SELECT private.sin_usuario()) OR (%s))', r.with_check) END;
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I.%I', v_nombre, r.esquema, r.tabla);
    EXECUTE format('CREATE POLICY %I ON %I.%I AS RESTRICTIVE FOR %s TO org_definer%s%s',
      v_nombre, r.esquema, r.tabla, r.cmd, v_using, v_check);
  END LOOP;

  -- 2b) Tablas de private con alumno_id: la org del alumno.
  FOR r IN
    SELECT c.relname AS tabla
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'private' AND c.relkind = 'r' AND c.relrowsecurity
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'alumno_id' AND NOT a.attisdropped)
  LOOP
    v_nombre := left(r.tabla, 46) || '_aislamiento_org_def';
    EXECUTE format('DROP POLICY IF EXISTS %I ON private.%I', v_nombre, r.tabla);
    EXECUTE format(
      'CREATE POLICY %I ON private.%I AS RESTRICTIVE FOR ALL TO org_definer '
      'USING ((SELECT private.sin_usuario()) OR alumno_id = (SELECT auth.uid()) '
      'OR private.org_de_perfil(alumno_id) = (SELECT private.mi_organizacion())) '
      'WITH CHECK ((SELECT private.sin_usuario()) OR alumno_id = (SELECT auth.uid()) '
      'OR private.org_de_perfil(alumno_id) = (SELECT private.mi_organizacion()))',
      v_nombre, r.tabla);
  END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 4) Helpers booleanos con atajo es_admin(): exigen mi org
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.es_profesor_de_clase(p_clase_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (
      public.es_admin()
      AND EXISTS (SELECT 1 FROM public.clases c
                  WHERE c.id = p_clase_id AND c.organizacion_id = (SELECT private.mi_organizacion()))
    )
    OR EXISTS (
      SELECT 1 FROM public.clases_profesores
      WHERE clase_id = p_clase_id AND profesor_id = auth.uid()
    );
$$;

CREATE OR REPLACE FUNCTION public.puede_gestionar_clases_fijas(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND (
    p_alumno_id = auth.uid()
    OR (public.es_admin() AND private.org_de_perfil(p_alumno_id) = (SELECT private.mi_organizacion()))
    OR EXISTS (
      SELECT 1 FROM public.perfiles
      WHERE id = p_alumno_id AND profesor_asignado_id = auth.uid()
    )
  );
$$;

-- ---------------------------------------------------------------------------
-- 3) Cambio de dueño
-- ---------------------------------------------------------------------------
GRANT CREATE ON SCHEMA public, private TO org_definer;
DO $$
DECLARE
  c_identidad CONSTANT text[] := ARRAY[
    'es_admin', 'es_entrenador_o_admin', 'es_entrenador_de', 'es_entrenador_financiero_de',
    'mis_alumnos', 'mis_alumnos_finanzas', 'tiene_acceso_financiero', 'es_superadmin', 'mi_organizacion',
    'mi_rol_org', 'es_head_coach', 'es_coach_de', 'org_tiene_feature', 'org_de_perfil', 'org_gozs',
    'org_por_defecto', 'rol_usuario_de_org', 'rol_org_de_usuario', 'fijar_organizacion_activa',
    'restaurar_filas_respaldo', 'rls_auto_enable'
  ];
  v_f regprocedure;
  v_n int := 0;
BEGIN
  FOR v_f IN
    SELECT p.oid::regprocedure
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    JOIN pg_roles o ON o.oid = p.proowner
    WHERE n.nspname IN ('public', 'private') AND p.prokind = 'f' AND p.prosecdef
      AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype)
      AND NOT (p.proname = ANY (c_identidad))
      AND (o.rolbypassrls OR o.rolsuper)
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO org_definer', v_f);
    v_n := v_n + 1;
  END LOOP;
  RAISE NOTICE 'GOZS-1765: funciones SECURITY DEFINER pasadas a org_definer=%', v_n;
END
$$;
REVOKE CREATE ON SCHEMA public, private FROM org_definer;

COMMIT;

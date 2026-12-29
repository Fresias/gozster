-- ============================================================================
-- GOZS-1826 · Multi-org: org_definer no tiene USAGE en el schema auth.
--
-- Problema: en Supabase el dueño de `auth` es supabase_admin y `postgres` tiene USAGE sin opción de
-- grant. El `GRANT USAGE ON SCHEMA auth TO org_definer` de 249000 solo dejó un WARNING. Todo lo que
-- corre como org_definer y llama a auth.uid() / auth.role() falla con 42501 "permission denied for
-- schema auth":
--   - los cuerpos de las funciones de org_definer (obtener_kpis_negocio, evaluar_vencimientos_...);
--   - las RESTRICTIVE `_def` (y private.sin_usuario(), que era INVOKER);
--   - las funciones INVOKER y los triggers que una función de org_definer llama o dispara;
--   - los DEFAULT auth.uid() de columnas en las que escribe una función de org_definer.
-- Desde el 28/12 eso rompe en dev los crons diarios y RPC de Studio y de la Athlete App.
--
-- Solución (aprobada por el PM en GOZS-1825): helpers de identidad con dueño postgres, que sí tiene
-- USAGE en auth. Delegan en auth.uid() / auth.role(), así que leen los mismos claims de la sesión y
-- devuelven lo mismo. Toda referencia a auth.uid() / auth.role() que corre como org_definer pasa a
-- usarlos. Se reescribe desde el catálogo, así cubre lo que exista al aplicarse en cada entorno.
--
-- No se revoca el USAGE en auth: en Supabase org_definer nunca lo tuvo, y el test trampa se lo saca a
-- PGlite en su setup para reproducir dev.
--
-- Guardián (org-definer-sin-auth-gozs-1826): falla si una función de org_definer, una INVOKER, una
-- política de org_definer o un DEFAULT de public/private vuelve a referenciar auth. directo.
-- ============================================================================
BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Helpers de identidad (dueño: quien migra, postgres)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.uid_actual()
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT auth.uid() $$;

CREATE OR REPLACE FUNCTION private.rol_actual()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT auth.role() $$;

-- Sin usuario en sesión (pg_cron, service_role, migraciones). Antes INVOKER: dentro de una función de
-- org_definer corría como org_definer y no podía leer auth.
CREATE OR REPLACE FUNCTION private.sin_usuario()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NULL AND COALESCE((SELECT auth.role()), '') <> 'anon';
$$;

REVOKE ALL ON FUNCTION private.uid_actual(), private.rol_actual(), private.sin_usuario() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.uid_actual(), private.rol_actual(), private.sin_usuario()
  TO authenticated, service_role, org_definer;

-- ---------------------------------------------------------------------------
-- 2) Reescritura de lo que corre como org_definer
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_def text;
  v_using text;
  v_check text;
  v_fn int := 0;
  v_pol int := 0;
  v_dflt int := 0;
BEGIN
  -- 2a) Funciones de public y private que corren como org_definer: las de org_definer y las INVOKER
  --     (una función de org_definer las puede llamar, o disparar si son triggers). Se excluyen las
  --     INVOKER que anon puede ejecutar: anon no tiene USAGE en private.
  FOR r IN
    SELECT p.oid
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public', 'private') AND p.prokind IN ('f', 'p')
      AND (p.proowner = 'org_definer'::regrole
           OR (NOT p.prosecdef AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')))
      AND NOT EXISTS (SELECT 1 FROM pg_depend d
                      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
      AND pg_get_functiondef(p.oid) ~ 'auth\.(uid|role)\(\)'
  LOOP
    v_def := pg_get_functiondef(r.oid);
    v_def := regexp_replace(v_def, 'auth\.uid\(\)', 'private.uid_actual()', 'g');
    v_def := regexp_replace(v_def, 'auth\.role\(\)', 'private.rol_actual()', 'g');
    EXECUTE v_def;
    v_fn := v_fn + 1;
  END LOOP;

  -- 2b) Políticas de org_definer (las RESTRICTIVE `_def`).
  FOR r IN
    SELECT schemaname AS esquema, tablename AS tabla, policyname AS politica, qual, with_check
    FROM pg_policies
    WHERE schemaname IN ('public', 'private') AND 'org_definer' = ANY (roles)
      AND coalesce(qual, '') || coalesce(with_check, '') ~ 'auth\.(uid|role)\(\)'
  LOOP
    v_using := CASE WHEN r.qual IS NULL THEN '' ELSE format(' USING (%s)',
      regexp_replace(regexp_replace(r.qual, 'auth\.uid\(\)', 'private.uid_actual()', 'g'),
                     'auth\.role\(\)', 'private.rol_actual()', 'g')) END;
    v_check := CASE WHEN r.with_check IS NULL THEN '' ELSE format(' WITH CHECK (%s)',
      regexp_replace(regexp_replace(r.with_check, 'auth\.uid\(\)', 'private.uid_actual()', 'g'),
                     'auth\.role\(\)', 'private.rol_actual()', 'g')) END;
    EXECUTE format('ALTER POLICY %I ON %I.%I%s%s', r.politica, r.esquema, r.tabla, v_using, v_check);
    v_pol := v_pol + 1;
  END LOOP;

  -- 2c) DEFAULT auth.uid() en columnas de public y private (una función de org_definer que inserta sin
  --     la columna evalúa el DEFAULT como org_definer).
  FOR r IN
    SELECT n.nspname AS esquema, c.relname AS tabla, a.attname AS columna, pg_get_expr(ad.adbin, ad.adrelid) AS expr
    FROM pg_attrdef ad
    JOIN pg_class c ON c.oid = ad.adrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = ad.adrelid AND a.attnum = ad.adnum
    WHERE n.nspname IN ('public', 'private') AND c.relkind IN ('r', 'p')
      AND pg_get_expr(ad.adbin, ad.adrelid) ~ 'auth\.(uid|role)\(\)'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ALTER COLUMN %I SET DEFAULT %s', r.esquema, r.tabla, r.columna,
      regexp_replace(regexp_replace(r.expr, 'auth\.uid\(\)', 'private.uid_actual()', 'g'),
                     'auth\.role\(\)', 'private.rol_actual()', 'g'));
    v_dflt := v_dflt + 1;
  END LOOP;

  RAISE NOTICE 'GOZS-1826: funciones=% políticas=% defaults=% reescritos a los helpers de identidad',
    v_fn, v_pol, v_dflt;
END
$$;

COMMIT;

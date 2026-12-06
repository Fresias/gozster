-- ============================================================================
-- GOZSter: Sincronización perfiles.rol → auth.users.raw_app_meta_data.rol (JWT)
-- Archivo: supabase/migrations/20261203150000_sync_perfiles_rol_a_jwt.sql
-- Multica Issue: GOZS-1075 (Padre: GOZS-1073, Refs #808)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- Complementa trg_auth_users_sync_rol_app_metadata (20261124050000, sentido
-- auth.users → perfiles). Sin bucles: cada lado escribe solo si el valor del
-- otro IS DISTINCT FROM el propio.
--
-- 1) fn_sync_perfiles_rol_a_app_metadata + trigger AFTER UPDATE OF rol ON
--    public.perfiles: copia el rol a raw_app_meta_data.rol. Si el rol baja de
--    ENTRENADOR/ADMIN a ALUMNO, revoca sesiones y refresh tokens del usuario
--    (el access_token vigente vence con jwt_expiry = 3600 s y no se renueva).
-- 2) fn_completar_rol_app_metadata + trigger BEFORE INSERT OR UPDATE OF
--    raw_app_meta_data ON auth.users: si falta raw_app_meta_data.rol (o es
--    inválido) lo completa con perfiles.rol o 'ALUMNO' (default de
--    handle_new_user), para que el primer JWT ya traiga el rol.
-- 3) Backfill idempotente de filas desalineadas (como 20261202180000).
-- ============================================================================

BEGIN;

-- 1. perfiles.rol → auth.users.raw_app_meta_data.rol (+ revocación al degradar)
CREATE OR REPLACE FUNCTION public.fn_sync_perfiles_rol_a_app_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  UPDATE auth.users u
  SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
                          || jsonb_build_object('rol', NEW.rol::text)
  WHERE u.id = NEW.id
    AND (u.raw_app_meta_data ->> 'rol') IS DISTINCT FROM NEW.rol::text;

  IF OLD.rol::text IN ('ENTRENADOR', 'ADMIN') AND NEW.rol::text = 'ALUMNO' THEN
    -- auth.refresh_tokens.user_id es VARCHAR; las filas con session_id caen por
    -- ON DELETE CASCADE al borrar auth.sessions. to_regclass evita fallar donde
    -- el esquema auth no las tenga (stubs de tests).
    IF to_regclass('auth.refresh_tokens') IS NOT NULL THEN
      UPDATE auth.refresh_tokens
      SET revoked = true, updated_at = now()
      WHERE user_id = NEW.id::text
        AND revoked IS DISTINCT FROM true;
    END IF;
    IF to_regclass('auth.sessions') IS NOT NULL THEN
      DELETE FROM auth.sessions WHERE user_id = NEW.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_sync_perfiles_rol_a_app_metadata() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_perfiles_sync_rol_app_metadata ON public.perfiles;
CREATE TRIGGER trg_perfiles_sync_rol_app_metadata
  AFTER UPDATE OF rol ON public.perfiles
  FOR EACH ROW
  WHEN (NEW.rol IS DISTINCT FROM OLD.rol)
  EXECUTE FUNCTION public.fn_sync_perfiles_rol_a_app_metadata();

-- 2. Completar raw_app_meta_data.rol cuando falte (alta y reescrituras de Auth)
CREATE OR REPLACE FUNCTION public.fn_completar_rol_app_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  v_rol TEXT;
BEGIN
  IF upper(btrim(COALESCE(NEW.raw_app_meta_data ->> 'rol', ''))) IN ('ADMIN', 'ENTRENADOR', 'ALUMNO') THEN
    RETURN NEW;
  END IF;

  SELECT p.rol::text INTO v_rol FROM public.perfiles p WHERE p.id = NEW.id;

  NEW.raw_app_meta_data := COALESCE(NEW.raw_app_meta_data, '{}'::jsonb)
                           || jsonb_build_object('rol', COALESCE(v_rol, 'ALUMNO'));
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.fn_completar_rol_app_metadata() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_auth_users_completar_rol_app_metadata ON auth.users;
CREATE TRIGGER trg_auth_users_completar_rol_app_metadata
  BEFORE INSERT OR UPDATE OF raw_app_meta_data ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_completar_rol_app_metadata();

-- 3. Backfill idempotente: perfiles.rol manda
UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
                        || jsonb_build_object('rol', p.rol::text)
FROM public.perfiles p
WHERE p.id = u.id
  AND p.rol IS NOT NULL
  AND (u.raw_app_meta_data ->> 'rol') IS DISTINCT FROM p.rol::text;

COMMIT;

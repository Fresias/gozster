-- ============================================================================
-- GOZSter: Backfill de perfiles.rol en auth.users.raw_app_meta_data
-- Archivo: supabase/migrations/20261202180000_backfill_rol_app_metadata.sql
-- Multica Issue: GOZS-1056 (Padre: GOZS-1055, Refs #795)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- Garantiza que todos los usuarios existentes (incluidos históricos creados
-- antes de que el alta escribiera raw_app_meta_data.rol) tengan su rol real
-- de public.perfiles reflejado en auth.users.raw_app_meta_data->>'rol',
-- habilitando la validación zero-RTT en src/middleware.ts vía getClaims()
-- sin consultas redundantes a public.perfiles.
--
-- Interacción con trg_auth_users_sync_rol_app_metadata:
-- El trigger AFTER UPDATE OF raw_app_meta_data actualiza public.perfiles solo
-- cuando perfiles.rol IS DISTINCT FROM v_rol; al copiar exactamente
-- perfiles.rol::text no produce loops ni modifica roles existentes.
-- ============================================================================

BEGIN;

UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
                        || jsonb_build_object('rol', p.rol::text)
FROM public.perfiles p
WHERE p.id = u.id
  AND p.rol IS NOT NULL
  AND (u.raw_app_meta_data ->> 'rol') IS DISTINCT FROM p.rol::text;

COMMIT;

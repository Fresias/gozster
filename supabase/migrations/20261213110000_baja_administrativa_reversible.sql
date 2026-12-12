-- ============================================================================
-- GOZSter: Baja administrativa reversible (ADR-001)
-- Archivo: supabase/migrations/20261213110000_baja_administrativa_reversible.sql
-- Multica Issue: GOZS-1374 (decisión de GOZS-1234)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- La baja es `estado_cuenta = BAJA_ADMINISTRATIVA` + `fecha_baja`; no borra nada.
-- La autorización ya existe y no cambia: la UPDATE de perfiles pasa por RLS
-- (`perfiles_update_propio_o_entrenador`) y por el guard `fn_proteger_campos_perfil`,
-- que solo deja tocar cuenta, membresía y baja al entrenador financiero del alumno.
--
-- 1) fn_sellar_fecha_baja_administrativa (trigger BEFORE UPDATE OF estado_cuenta,
--    corre antes del guard por orden alfabético): al dar de baja sella fecha_baja y
--    pasa la membresía a BAJA; al reactivar limpia fecha_baja y vuelve a ACTIVA.
--    Así los KPIs vigentes (activos = membresía ACTIVA; perdidos del mes =
--    membresía BAJA/INACTIVA con fecha_baja en el mes) reflejan la baja sin tocarlos.
-- 2) perfiles.estado_cuenta → auth.users.raw_app_meta_data.estado_cuenta (JWT):
--    el proxy de /athlete lo lee de los claims sin consultar perfiles. Al dar de baja
--    se revocan sesiones y refresh tokens (mismo patrón que la degradación de rol).
-- 3) ejercicios_en_rutina: el alumno de baja no lee su plan (igual que VENCIDA).
-- 4) Backfill del claim para cuentas que ya no están activas.
-- ============================================================================

BEGIN;

-- 1. Baja y reactivación alinean fecha_baja y membresía
CREATE OR REPLACE FUNCTION public.fn_sellar_fecha_baja_administrativa()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.estado_cuenta IS NOT DISTINCT FROM OLD.estado_cuenta THEN
    RETURN NEW;
  END IF;

  IF NEW.estado_cuenta = 'BAJA_ADMINISTRATIVA' THEN
    -- Una fecha explícita del que actualiza se respeta; si no, la baja es ahora.
    IF NEW.fecha_baja IS NULL OR NEW.fecha_baja IS NOT DISTINCT FROM OLD.fecha_baja THEN
      NEW.fecha_baja := now();
    END IF;
    IF NEW.estado_membresia::text NOT IN ('BAJA', 'INACTIVA') THEN
      NEW.estado_membresia := 'BAJA';
    END IF;
  ELSIF OLD.estado_cuenta = 'BAJA_ADMINISTRATIVA' THEN
    NEW.fecha_baja := NULL;
    IF NEW.estado_membresia::text = 'BAJA' THEN
      NEW.estado_membresia := 'ACTIVA';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- 2. estado_cuenta → claim del JWT (+ revocación de sesiones al dar de baja)
CREATE OR REPLACE FUNCTION public.fn_sync_estado_cuenta_a_app_metadata()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
BEGIN
  UPDATE auth.users u
  SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
                          || jsonb_build_object('estado_cuenta', NEW.estado_cuenta)
  WHERE u.id = NEW.id
    AND (u.raw_app_meta_data ->> 'estado_cuenta') IS DISTINCT FROM NEW.estado_cuenta;

  IF NEW.estado_cuenta = 'BAJA_ADMINISTRATIVA' THEN
    -- El access_token vigente vence con jwt_expiry y no se renueva; el próximo login
    -- trae el claim y el proxy lo manda a /login?baja=1.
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

REVOKE ALL ON FUNCTION public.fn_sync_estado_cuenta_a_app_metadata() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_perfiles_sync_estado_cuenta_app_metadata ON public.perfiles;
CREATE TRIGGER trg_perfiles_sync_estado_cuenta_app_metadata
  AFTER UPDATE OF estado_cuenta ON public.perfiles
  FOR EACH ROW
  WHEN (NEW.estado_cuenta IS DISTINCT FROM OLD.estado_cuenta)
  EXECUTE FUNCTION public.fn_sync_estado_cuenta_a_app_metadata();

-- 3. El alumno de baja no lee los ejercicios de su plan (mismo lugar que VENCIDA)
ALTER POLICY "ejercicios_en_rutina_select_acceso_plan" ON public.ejercicios_en_rutina
  USING ((EXISTS ( SELECT 1
   FROM (dias_rutina d
     JOIN planes_entrenamiento p ON ((p.id = d.plan_id)))
  WHERE ((d.id = ejercicios_en_rutina.dia_id) AND (((p.alumno_id = (SELECT auth.uid())) AND (NOT (EXISTS ( SELECT 1
           FROM perfiles perf
          WHERE ((perf.id = (SELECT auth.uid())) AND ((perf.estado_membresia = 'VENCIDA'::estado_membresia) OR (perf.estado_cuenta = 'BAJA_ADMINISTRATIVA'::text))))))) OR (p.profesor_id = (SELECT auth.uid())) OR ((p.alumno_id IS NULL) AND plan_compartido_conmigo(p.id)) OR ((p.alumno_id IS NOT NULL) AND es_entrenador_de(p.alumno_id)) OR es_admin())))));

-- 4. Backfill idempotente del claim (las cuentas activas no lo necesitan: ausente = activa)
UPDATE auth.users u
SET raw_app_meta_data = COALESCE(u.raw_app_meta_data, '{}'::jsonb)
                        || jsonb_build_object('estado_cuenta', p.estado_cuenta)
FROM public.perfiles p
WHERE p.id = u.id
  AND p.estado_cuenta <> 'ACTIVO'
  AND (u.raw_app_meta_data ->> 'estado_cuenta') IS DISTINCT FROM p.estado_cuenta;

COMMIT;

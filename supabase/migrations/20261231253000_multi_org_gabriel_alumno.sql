-- ============================================================================
-- GOZS-1764 (corrección) · Gabriel es ALUMNO de Gonzalo en GOZS, además de superadmin.
-- Decisión de Gabriel (2026-12-27). El backfill 20261231247000 ya está en develop y en dev y lo
-- dejó como COACH: esta migración corrige solo su membresía. Idempotente.
--
-- - Gabriel = el único perfil ADMIN distinto de Gonzalo, y tiene que ser el de platform_admins.
--   Más de 1 o desacuerdo con platform_admins → aborta. 0 → no hace nada (base nueva de
--   CI/PGlite/local, donde el único ADMIN es el Gonzalo sembrado por 20261103180000).
-- - organizacion_miembros: rol ALUMNO, ve_finanzas false. perfiles.profesor_asignado_id = Gonzalo.
-- - perfiles.rol (ADMIN) y tambien_entrena NO se tocan acá: el espejo de rol es GOZS-1765. Con
--   rol ADMIN, tambien_entrena = true es lo que hoy lo cuenta como alumno (public.es_alumno) en
--   KPIs, directorio, ranking y cobros y le abre la Athlete App; apagarlo antes del espejo lo
--   sacaría de todo eso. Se apaga junto con el espejo, cuando perfiles.rol pase a ALUMNO.
-- - Acceso total: la bandera platform_admins, no el rol en la org (sin cambios).
-- Rollback: UPDATE organizacion_miembros SET rol = 'COACH' WHERE perfil_id = <Gabriel>.
-- ============================================================================
BEGIN;

DO $$
DECLARE
  c_gonzalo CONSTANT uuid := 'f4819866-b758-424e-90b2-555b7887c601';
  v_n int;
  v_gabriel uuid;
BEGIN
  SELECT count(*) INTO v_n FROM public.perfiles WHERE rol = 'ADMIN' AND id <> c_gonzalo;
  IF v_n = 0 THEN
    RAISE NOTICE 'GOZS-1764: no hay un ADMIN distinto de Gonzalo (base nueva); sin cambios';
    RETURN;
  ELSIF v_n > 1 THEN
    RAISE EXCEPTION 'GOZS-1764: se esperaba exactamente 1 perfil ADMIN para Gabriel y hay %', v_n;
  END IF;
  SELECT id INTO v_gabriel FROM public.perfiles WHERE rol = 'ADMIN' AND id <> c_gonzalo;

  IF NOT EXISTS (SELECT 1 FROM public.platform_admins WHERE user_id = v_gabriel)
     OR (SELECT count(*) FROM public.platform_admins) <> 1 THEN
    RAISE EXCEPTION 'GOZS-1764: el único ADMIN no coincide con el único superadmin de platform_admins';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.perfiles WHERE id = c_gonzalo) THEN
    RAISE EXCEPTION 'GOZS-1764: no existe el perfil de Gonzalo (%)', c_gonzalo;
  END IF;

  UPDATE public.organizacion_miembros
  SET rol = 'ALUMNO', ve_finanzas = false
  WHERE perfil_id = v_gabriel AND (rol <> 'ALUMNO' OR ve_finanzas);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'GOZS-1764: membresía de Gabriel pasada a ALUMNO (% fila)', v_n;

  UPDATE public.perfiles
  SET profesor_asignado_id = c_gonzalo
  WHERE id = v_gabriel AND profesor_asignado_id IS DISTINCT FROM c_gonzalo;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RAISE NOTICE 'GOZS-1764: profesor de Gabriel = Gonzalo (% fila cambiada)', v_n;
END
$$;

COMMIT;

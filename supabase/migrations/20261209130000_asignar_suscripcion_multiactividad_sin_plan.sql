-- ============================================================================
-- GOZSter: asignar_suscripcion_y_cobro acepta alta multiactividad sin plan
-- (GOZS-1094 A1)
-- Archivo: supabase/migrations/20261209130000_asignar_suscripcion_multiactividad_sin_plan.sql
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- El alta de alumno con 2+ actividades (p. ej. Funcional + Rutinas Online) y
-- sin plan envía p_plan_id = NULL y p_actividad = NULL. La RPC respondía 22023
-- ("Indicá un plan o una actividad") y se perdía el cobro inicial.
--
-- Ahora, si no hay plan ni actividad, la RPC toma las actividades que el alumno
-- ya tiene en alumno_actividades (el alta las guarda antes de llamar a la RPC):
--   * crea la contratación VIGENTE con actividad NULL (abarca varias) y
--     tipo_servicio PRESENCIAL si alguna es FUNCIONAL/BOXEO, si no ASESORIA_ONLINE;
--   * no toca alumno_actividades;
--   * sigue exigiendo monto (no hay plan del cual tomar precio).
-- Si el alumno no tiene actividades, mantiene el 22023.
--
-- Se reescribe el cuerpo vigente (igual que GOZS-758) para conservar la
-- autorización financiera y no duplicar la función entera. Firma sin cambios:
-- GRANT/REVOKE existentes se mantienen.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_patron CONSTANT TEXT :=
    'IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN\s+'
    || 'RAISE EXCEPTION ''Indicá un plan o una actividad para asignar la suscripción''\s+'
    || 'USING ERRCODE = ''22023'';\s+'
    || 'END IF;';
  c_nuevo CONSTANT TEXT := $body$IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN
    -- GOZS-1094: alta multiactividad sin plan, usa las actividades ya guardadas.
    SELECT CASE
             WHEN count(*) = 0 THEN NULL
             WHEN bool_or(aa.actividad IN ('FUNCIONAL', 'BOXEO')) THEN 'PRESENCIAL'
             ELSE 'ASESORIA_ONLINE'
           END
      INTO v_tipo_servicio
    FROM public.alumno_actividades aa
    WHERE aa.alumno_id = p_alumno_id;

    IF v_tipo_servicio IS NULL THEN
      RAISE EXCEPTION 'Indicá un plan o una actividad para asignar la suscripción'
        USING ERRCODE = '22023';
    END IF;
  END IF;$body$;
  v_def TEXT;
  v_nueva TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1094' IN v_def) > 0 THEN
    RETURN; -- ya aplicada
  END IF;

  v_nueva := regexp_replace(v_def, c_patron, c_nuevo);
  IF v_nueva = v_def THEN
    RAISE EXCEPTION 'GOZS-1094: % no contiene la validación esperada de plan/actividad', c_firma;
  END IF;

  EXECUTE v_nueva;
END;
$$;

COMMIT;

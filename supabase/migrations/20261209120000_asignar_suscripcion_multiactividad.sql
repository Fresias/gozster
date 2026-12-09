-- ============================================================================
-- GOZSter: asignar_suscripcion_y_cobro acepta altas multiactividad sin plan
-- (Eval F7 · GOZS-1306, requerimiento GOZS-1094 A1)
--
-- El alta de alumno con 2+ actividades (p. ej. Funcional + Rutinas Online) y
-- sin plan llamaba la RPC con p_plan_id NULL y p_actividad NULL y fallaba con
-- 22023 ("Indicá un plan o una actividad"), perdiendo el cobro inicial.
--
-- Ahora, si no hay plan ni actividad pero el alumno ya tiene actividades
-- habilitadas en alumno_actividades, la RPC crea una contratación sin
-- actividad única (actividad NULL, como un plan de 2 actividades) y el cobro.
-- El tipo de servicio es PRESENCIAL si alguna actividad es FUNCIONAL/BOXEO y
-- ASESORIA_ONLINE si solo hay RUTINAS. Sin actividades sigue fallando con 22023.
--
-- Se reescribe solo el guard del cuerpo vigente (que ya incluye el chequeo
-- financiero de GOZS-758) para no duplicar la función; falla si el guard no
-- está. Idempotente: si ya fue reemplazado, no hace nada.
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_viejo CONSTANT TEXT := $old$  IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN
    RAISE EXCEPTION 'Indicá un plan o una actividad para asignar la suscripción'
      USING ERRCODE = '22023';
  END IF;$old$;
  c_nuevo CONSTANT TEXT := $new$  IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN
    -- GOZS-1306: alta multiactividad sin plan; cubre las actividades ya habilitadas.
    IF NOT EXISTS (SELECT 1 FROM public.alumno_actividades WHERE alumno_id = p_alumno_id) THEN
      RAISE EXCEPTION 'Indicá un plan o una actividad para asignar la suscripción'
        USING ERRCODE = '22023';
    END IF;
    v_tipo_servicio := CASE
      WHEN EXISTS (
        SELECT 1 FROM public.alumno_actividades
        WHERE alumno_id = p_alumno_id AND actividad IN ('FUNCIONAL', 'BOXEO')
      ) THEN 'PRESENCIAL'
      ELSE 'ASESORIA_ONLINE'
    END;
  END IF;$new$;
  v_def TEXT;
BEGIN
  -- Normaliza CRLF por si la migración original se aplicó desde un checkout Windows.
  v_def := replace(pg_get_functiondef(c_firma::regprocedure), chr(13), '');
  IF position('GOZS-1306' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(c_viejo IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1306: % no contiene el guard esperado de plan/actividad', c_firma;
  END IF;
  EXECUTE replace(v_def, c_viejo, c_nuevo);
END;
$$;

-- CREATE OR REPLACE conserva los privilegios; se reafirman por claridad.
REVOKE ALL ON FUNCTION public.asignar_suscripcion_y_cobro(
  UUID, UUID, TEXT, NUMERIC, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, INT, BOOLEAN
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_suscripcion_y_cobro(
  UUID, UUID, TEXT, NUMERIC, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, INT, BOOLEAN
) TO authenticated, service_role;

-- ============================================================================
-- GOZSter: asignar_suscripcion_y_cobro acepta alta multiactividad sin plan
-- Archivo: supabase/migrations/20261209120000_asignar_suscripcion_multiactividad_sin_plan.sql
-- Multica Issue: GOZS-1094 (eval GOZS-1307)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- Problema: el alta de alumno con 2 actividades (p. ej. Funcional + Rutinas
-- Online) y monto manual, sin plan de catálogo que las cubra, llama a la RPC con
-- p_plan_id = NULL y p_actividad = NULL. La RPC exigía plan o actividad y
-- respondía 22023 (HTTP 400): se perdía la contratación y el cobro inicial.
--
-- Cambio: si no hay plan ni actividad pero sí un monto explícito, se crea una
-- contratación sin actividad única (actividad NULL) con ese precio pactado y su
-- cobro. Las actividades del alumno ya las sincroniza el alta en
-- alumno_actividades y la RPC no las toca en este caso. El tipo de servicio
-- sale de esas actividades: PRESENCIAL si hay alguna presencial (o ninguna
-- registrada), ASESORIA_ONLINE si solo tiene RUTINAS.
--
-- Se reescribe el cuerpo vigente (que ya usa es_entrenador_financiero_de desde
-- GOZS-758) en lugar de duplicarlo; falla si el texto esperado no está.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_guarda_vieja CONSTANT TEXT := 'IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN';
  c_guarda_nueva CONSTANT TEXT := 'IF p_plan_id IS NULL AND v_actividad_norm IS NULL AND p_monto IS NULL THEN';
  c_ancla_tipo CONSTANT TEXT := '  -- Si no es adicional, pausar contrataciones activas previas';
  c_bloque_tipo CONSTANT TEXT :=
    E'  -- Multiactividad sin plan (GOZS-1094): tipo de servicio según las actividades del alumno\n'
    '  IF v_tipo_servicio IS NULL THEN\n'
    '    v_tipo_servicio := CASE\n'
    '      WHEN EXISTS (\n'
    '        SELECT 1 FROM public.alumno_actividades aa\n'
    '        WHERE aa.alumno_id = p_alumno_id AND aa.actividad IN (''FUNCIONAL'', ''BOXEO'')\n'
    '      ) OR NOT EXISTS (\n'
    '        SELECT 1 FROM public.alumno_actividades aa WHERE aa.alumno_id = p_alumno_id\n'
    '      ) THEN ''PRESENCIAL''\n'
    '      ELSE ''ASESORIA_ONLINE''\n'
    '    END;\n'
    '  END IF;\n\n';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position(c_guarda_nueva IN v_def) > 0 THEN
    RETURN; -- ya aplicada
  END IF;
  IF position(c_guarda_vieja IN v_def) = 0 OR position(c_ancla_tipo IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1094: % no contiene la guarda o el ancla esperadas', c_firma;
  END IF;

  v_def := replace(v_def, c_guarda_vieja, c_guarda_nueva);
  v_def := replace(v_def, c_ancla_tipo, c_bloque_tipo || c_ancla_tipo);
  EXECUTE v_def;
END;
$$;

REVOKE ALL ON FUNCTION public.asignar_suscripcion_y_cobro(
  UUID, UUID, TEXT, NUMERIC, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, INT, BOOLEAN
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_suscripcion_y_cobro(
  UUID, UUID, TEXT, NUMERIC, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, INT, BOOLEAN
) TO authenticated, service_role;

COMMIT;

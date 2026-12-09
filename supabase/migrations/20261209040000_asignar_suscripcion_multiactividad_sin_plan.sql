-- ============================================================================
-- GOZSter: asignar_suscripcion_y_cobro acepta alta multiactividad sin plan
-- ============================================================================
-- Alta de alumno con 2+ actividades (p. ej. Funcional + Rutinas Online) y sin
-- plan: el modal guarda alumno_actividades por su cuenta y llama a la RPC con
-- p_plan_id = NULL y p_actividad = NULL y un monto explícito. La RPC lo
-- rechazaba con 22023 y se perdía el cobro inicial.
--
-- Cambio: sin plan ni actividad, alcanza con un p_monto explícito. Se crea la
-- contratación (PRESENCIAL, actividad NULL, como un plan de varias
-- actividades) y el cobro; alumno_actividades no se toca. Sin plan, actividad
-- ni monto sigue fallando con 22023.
--
-- Se reescribe el cuerpo vigente (ya con la regla financiera de GOZS-758) en
-- lugar de duplicarlo. Idempotente: si el cuerpo ya tiene el cambio, no hace
-- nada; si no encuentra el texto esperado, falla.
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_guard_viejo CONSTANT TEXT := 'IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN';
  c_guard_nuevo CONSTANT TEXT := 'IF p_plan_id IS NULL AND v_actividad_norm IS NULL AND p_monto IS NULL THEN';
  c_tipo_viejo CONSTANT TEXT := 'v_tipo_servicio TEXT;';
  c_tipo_nuevo CONSTANT TEXT := 'v_tipo_servicio TEXT := ''PRESENCIAL'';';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position(c_guard_nuevo IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_guard_viejo IN v_def) = 0 OR position(c_tipo_viejo IN v_def) = 0 THEN
    RAISE EXCEPTION 'asignar_suscripcion_y_cobro: el cuerpo vigente no tiene el texto esperado';
  END IF;

  v_def := replace(v_def, c_guard_viejo, c_guard_nuevo);
  v_def := replace(v_def, c_tipo_viejo, c_tipo_nuevo);
  EXECUTE v_def;
END;
$$;

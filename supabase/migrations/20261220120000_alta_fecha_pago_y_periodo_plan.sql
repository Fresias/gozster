-- ============================================================================
-- GOZS-1493: Alta — fecha de pago editable (pasada) y vencimiento desde la
-- fecha que vencía, con el período del plan.
--
-- 1. asignar_suscripcion_y_cobro gana una sobrecarga con p_fecha_pago (NULL =
--    hoy en America/Argentina/Buenos_Aires). La contratación arranca ese día
--    (fecha_inicio, dia_vencimiento, período y vencimiento de la cuota) y
--    vence fecha_pago + duración del plan (Postgres ancla a fin de mes:
--    2026-01-31 + 1 mes = 2026-02-28). Una fecha futura se rechaza (22023).
--    El estado sale de la fecha (una fecha de pago vieja puede dejarla
--    POR_VENCER o VENCIDA), no queda VIGENTE a ciegas.
--    La firma de 11 parámetros se conserva (las migraciones previas la
--    parchean por regprocedure): la sobrecarga fija la fecha en un GUC local
--    de la transacción (gozster.fecha_pago) y la llama. p_fecha_pago no tiene
--    DEFAULT, así una llamada sin ella sigue resolviendo a la de 11 parámetros
--    y ninguna llamada por nombre queda ambigua.
-- 2. registrar_pago (GOZS-1485) y renovar_contratacion corrían fecha_fin un
--    mes fijo desde la fecha que vencía; ahora corren la duración del plan
--    (planes_membresia.duracion_meses, 1 sin plan), conservando el anclaje.
--
-- Mismo patrón que 20261212150000 / 20261219120000: se reescribe el cuerpo
-- vigente con replace(), falla si un anclaje no existe y es idempotente por la
-- marca GOZS-1493.
-- ============================================================================

-- 1a. La RPC del alta toma la fecha de pago de la transacción ----------------
DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_hoy_old CONSTANT TEXT := 'v_hoy DATE := (now() AT TIME ZONE c_tz)::date;';
  c_hoy_new CONSTANT TEXT :=
'v_hoy DATE := COALESCE( -- GOZS-1493: fecha de pago (la fija la sobrecarga con p_fecha_pago)
    NULLIF(current_setting(''gozster.fecha_pago'', true), '''')::date,
    (now() AT TIME ZONE c_tz)::date
  );';
  c_periodo_old CONSTANT TEXT := 'v_periodo DATE := date_trunc(''month'', (now() AT TIME ZONE c_tz)::date)::date;';
  c_periodo_new CONSTANT TEXT := 'v_periodo DATE := date_trunc(''month'', v_hoy)::date;';
  c_dia_old CONSTANT TEXT := 'v_dia_vencimiento INT := EXTRACT(DAY FROM (now() AT TIME ZONE c_tz)::date)::INT;';
  c_dia_new CONSTANT TEXT := 'v_dia_vencimiento INT := EXTRACT(DAY FROM v_hoy)::INT;';
  c_validacion_old CONSTANT TEXT :=
'  IF p_alumno_id IS NULL THEN';
  c_validacion_new CONSTANT TEXT :=
'  IF v_hoy > (now() AT TIME ZONE c_tz)::date THEN
    RAISE EXCEPTION ''La fecha de pago no puede ser futura'' USING ERRCODE = ''22023'';
  END IF;

  IF p_alumno_id IS NULL THEN';
  c_estado_old CONSTANT TEXT :=
'    ''VIGENTE'',
    v_dia_vencimiento,';
  c_estado_new CONSTANT TEXT :=
'    public.fn_estado_contratacion_por_fecha(v_fecha_fin, 5),
    v_dia_vencimiento,';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1493' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_hoy_old IN v_def) = 0
     OR position(c_periodo_old IN v_def) = 0
     OR position(c_dia_old IN v_def) = 0
     OR position(c_validacion_old IN v_def) = 0
     OR position(c_estado_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1493: % no contiene los anclajes esperados', c_firma;
  END IF;

  v_def := replace(v_def, c_hoy_old, c_hoy_new);
  v_def := replace(v_def, c_periodo_old, c_periodo_new);
  v_def := replace(v_def, c_dia_old, c_dia_new);
  v_def := replace(v_def, c_validacion_old, c_validacion_new);
  v_def := replace(v_def, c_estado_old, c_estado_new);
  EXECUTE v_def;
END;
$$;

-- 1b. Sobrecarga con p_fecha_pago. SECURITY INVOKER: los permisos los valida la
--     RPC de 11 parámetros, que es la que escribe.
CREATE OR REPLACE FUNCTION public.asignar_suscripcion_y_cobro(
  p_fecha_pago DATE,
  p_alumno_id UUID,
  p_plan_id UUID DEFAULT NULL,
  p_actividad TEXT DEFAULT NULL,
  p_monto NUMERIC DEFAULT NULL,
  p_pagado BOOLEAN DEFAULT false,
  p_medio_pago TEXT DEFAULT 'TRANSFERENCIA',
  p_es_adicional BOOLEAN DEFAULT true,
  p_concepto TEXT DEFAULT NULL,
  p_nota TEXT DEFAULT NULL,
  p_veces_por_semana INT DEFAULT NULL,
  p_pase_libre BOOLEAN DEFAULT false
)
RETURNS TABLE (
  contratacion_id UUID,
  cobro_id UUID,
  pago_id UUID,
  estado_cobro TEXT,
  monto NUMERIC,
  concepto TEXT
)
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('gozster.fecha_pago', COALESCE(p_fecha_pago::text, ''), true);
  RETURN QUERY SELECT * FROM public.asignar_suscripcion_y_cobro(
    p_alumno_id => p_alumno_id,
    p_plan_id => p_plan_id,
    p_actividad => p_actividad,
    p_monto => p_monto,
    p_pagado => p_pagado,
    p_medio_pago => p_medio_pago,
    p_es_adicional => p_es_adicional,
    p_concepto => p_concepto,
    p_nota => p_nota,
    p_veces_por_semana => p_veces_por_semana,
    p_pase_libre => p_pase_libre
  );
  PERFORM set_config('gozster.fecha_pago', '', true);
END;
$$;

REVOKE ALL ON FUNCTION public.asignar_suscripcion_y_cobro(
  DATE, UUID, UUID, TEXT, NUMERIC, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, INT, BOOLEAN
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_suscripcion_y_cobro(
  DATE, UUID, UUID, TEXT, NUMERIC, BOOLEAN, TEXT, BOOLEAN, TEXT, TEXT, INT, BOOLEAN
) TO authenticated, service_role;

-- 2a. registrar_pago corre la duración del plan --------------------------------
DO $$
DECLARE
  c_firma CONSTANT TEXT := 'public.registrar_pago(uuid,numeric,text,text)';
  c_decl_old CONSTANT TEXT := '  v_monto_lista NUMERIC;';
  c_decl_new CONSTANT TEXT := '  v_monto_lista NUMERIC;
  v_meses_plan INT := 1; -- GOZS-1493: período del plan';
  c_calc_old CONSTANT TEXT :=
'  -- GOZS-1485: la cuota del ciclo vigente corre la vigencia desde la fecha que vencía';
  c_calc_new CONSTANT TEXT :=
'  SELECT COALESCE(pm.duracion_meses, 1) INTO v_meses_plan
  FROM public.contrataciones c
  LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
  WHERE c.id = v_cobro.contratacion_id;
  v_meses_plan := COALESCE(v_meses_plan, 1);

  -- GOZS-1485: la cuota del ciclo vigente corre la vigencia desde la fecha que vencía';
  c_mes_old CONSTANT TEXT := '+ INTERVAL ''1 month'')::date';
  c_mes_new CONSTANT TEXT := '+ make_interval(months => v_meses_plan))::date';
  c_fin_old CONSTANT TEXT := '+ INTERVAL ''2 month'' - INTERVAL ''1 day''';
  c_fin_new CONSTANT TEXT := '+ make_interval(months => v_meses_plan + 1) - INTERVAL ''1 day''';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1493' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_decl_old IN v_def) = 0
     OR position(c_calc_old IN v_def) = 0
     OR position(c_mes_old IN v_def) = 0
     OR position(c_fin_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1493: % no contiene los anclajes esperados', c_firma;
  END IF;

  v_def := replace(v_def, c_decl_old, c_decl_new);
  v_def := replace(v_def, c_calc_old, c_calc_new);
  v_def := replace(v_def, c_mes_old, c_mes_new);
  v_def := replace(v_def, c_fin_old, c_fin_new);
  EXECUTE v_def;
END;
$$;

-- 2b. renovar_contratacion corre la duración del plan --------------------------
DO $$
DECLARE
  c_firma CONSTANT TEXT := 'public.renovar_contratacion(uuid,numeric,text,text)';
  c_old CONSTANT TEXT := 'v_mes_siguiente := (v_periodo + INTERVAL ''1 month'')::date;';
  c_new CONSTANT TEXT :=
'v_mes_siguiente := (v_periodo + make_interval(months => COALESCE(
    (SELECT pm.duracion_meses FROM public.planes_membresia pm WHERE pm.id = v_contratacion.plan_membresia_id),
    1
  )))::date; -- GOZS-1493: período del plan';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1493' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1493: % no contiene el anclaje esperado', c_firma;
  END IF;

  EXECUTE replace(v_def, c_old, c_new);
END;
$$;

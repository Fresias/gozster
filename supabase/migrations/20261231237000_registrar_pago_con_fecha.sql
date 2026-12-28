-- ============================================================================
-- Cobros: la «Fecha de cobro» de «Registrar pago» no se guardaba. registrar_pago
-- no la recibía y pagos.confirmado_at quedaba con el momento de la carga, así que
-- un pago de otro día (o de otro mes) contaba en los ingresos del día equivocado.
--
-- Mismo patrón que 20261220120000 (GOZS-1493): una sobrecarga con p_fecha_pago la
-- fija en una variable de la transacción y llama a la RPC de 4 parámetros, que es
-- la que valida permisos y escribe. La firma vigente no cambia: sin fecha, o con la
-- de hoy, confirmado_at sigue siendo now(). Otro día se guarda al mediodía de
-- Argentina, para que el día civil no se corra. Una fecha futura se rechaza (22023).
--
-- No corrige pagos ya cargados: la fecha elegida no quedó guardada en ningún lado.
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT := 'public.registrar_pago(uuid,numeric,text,text)';
  c_decl_old CONSTANT TEXT := '  v_monto_lista NUMERIC;';
  c_decl_new CONSTANT TEXT := '  v_monto_lista NUMERIC;
  -- Fecha de cobro: la fija la sobrecarga con p_fecha_pago
  v_hoy_ar DATE := (now() AT TIME ZONE ''America/Argentina/Buenos_Aires'')::date;
  v_fecha_cobro DATE := COALESCE(NULLIF(current_setting(''gozster.fecha_cobro'', true), '''')::date, v_hoy_ar);';
  c_validacion_old CONSTANT TEXT := '  IF p_monto IS NULL OR p_monto <= 0 THEN';
  c_validacion_new CONSTANT TEXT := '  IF v_fecha_cobro > v_hoy_ar THEN
    RAISE EXCEPTION ''La fecha de cobro no puede ser futura'' USING ERRCODE = ''22023'';
  END IF;

  IF p_monto IS NULL OR p_monto <= 0 THEN';
  c_confirmado_old CONSTANT TEXT := '    auth.uid(),
    now()
  );';
  c_confirmado_new CONSTANT TEXT := '    auth.uid(),
    CASE
      WHEN v_fecha_cobro = v_hoy_ar THEN now()
      ELSE (v_fecha_cobro + TIME ''12:00'') AT TIME ZONE ''America/Argentina/Buenos_Aires''
    END
  );';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('gozster.fecha_cobro' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_decl_old IN v_def) = 0
    OR position(c_validacion_old IN v_def) = 0
    OR position(c_confirmado_old IN v_def) = 0
  THEN
    RAISE EXCEPTION 'Fecha de cobro: % no contiene los anclajes esperados', c_firma;
  END IF;

  v_def := replace(v_def, c_decl_old, c_decl_new);
  v_def := replace(v_def, c_validacion_old, c_validacion_new);
  v_def := replace(v_def, c_confirmado_old, c_confirmado_new);
  EXECUTE v_def;
END;
$$;

-- SECURITY INVOKER: los permisos los valida la RPC de 4 parámetros.
CREATE OR REPLACE FUNCTION public.registrar_pago(
  p_cobro_id UUID,
  p_monto NUMERIC,
  p_metodo TEXT,
  p_nota TEXT,
  p_fecha_pago DATE
)
RETURNS public.cobros
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_cobro public.cobros%ROWTYPE;
BEGIN
  PERFORM set_config('gozster.fecha_cobro', COALESCE(p_fecha_pago::text, ''), true);
  SELECT * INTO v_cobro FROM public.registrar_pago(
    p_cobro_id => p_cobro_id,
    p_monto => p_monto,
    p_metodo => p_metodo,
    p_nota => p_nota
  );
  PERFORM set_config('gozster.fecha_cobro', '', true);
  RETURN v_cobro;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_pago(UUID, NUMERIC, TEXT, TEXT, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_pago(UUID, NUMERIC, TEXT, TEXT, DATE) TO authenticated, service_role;

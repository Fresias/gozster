-- ============================================================================
-- Cobros: la «Fecha de cobro» aceptaba cualquier fecha pasada.
--
-- 20261231237000 rechaza una fecha futura, pero un año mal tipeado («0026») se guardaba: la
-- cuota quedaba PAGADA con un pago que no entra en ningún total (los indicadores filtran por
-- confirmado_at) y un pago no se puede editar ni anular desde la app.
--
-- Piso: un año hacia atrás, en hora de Argentina. Mismo patrón que 20261231237000: se parcha
-- el cuerpo vigente de la RPC de 4 parámetros, que es la que valida y escribe.
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT := 'public.registrar_pago(uuid,numeric,text,text)';
  c_old CONSTANT TEXT := '    RAISE EXCEPTION ''La fecha de cobro no puede ser futura'' USING ERRCODE = ''22023'';
  END IF;';
  c_new CONSTANT TEXT := '    RAISE EXCEPTION ''La fecha de cobro no puede ser futura'' USING ERRCODE = ''22023'';
  END IF;
  IF v_fecha_cobro < (v_hoy_ar - INTERVAL ''1 year'')::date THEN
    RAISE EXCEPTION ''La fecha de cobro no puede ser de hace más de un año'' USING ERRCODE = ''22023'';
  END IF;';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('hace más de un año' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'Piso de la fecha de cobro: % no contiene el anclaje esperado', c_firma;
  END IF;

  EXECUTE replace(v_def, c_old, c_new);
END;
$$;

-- ============================================================================
-- GOZS-1485: Cobros — «Vence» quedaba en el primer ciclo o en la fecha de alta.
--
-- Una cuota pagada vence cuando termina la vigencia de su contratación
-- (contrataciones.fecha_fin, GOZS-1423). renovar_contratacion corre esa fecha,
-- pero registrar_pago (el «Registrar pago» de Cobros) no: al pagar la cuota del
-- ciclo que generó el job diario (vence en fecha_fin), la vigencia quedaba en
-- esa misma fecha, Cobros seguía mostrando el vencimiento ya pagado y el job no
-- generaba la cuota siguiente (el período ya existía).
--
-- Cambio quirúrgico, mismo patrón que 20261212150000 (replace() sobre el cuerpo
-- vigente, falla si el anclaje no existe, idempotente por la marca GOZS-1485):
-- si la cuota pagada vence en o después de fecha_fin, fecha_fin pasa al
-- dia_vencimiento del mes siguiente contado desde la fecha que vencía (misma
-- aritmética que renovar_contratacion). Una cuota anterior (la del alta) no la
-- mueve. Una contratación EN_PAUSA no se reactiva.
--
-- Backfill: contrataciones cuya última cuota pagada ya vencía en o después de
-- fecha_fin (pagadas con registrar_pago antes de este cambio) reciben la misma
-- corrección una sola vez; después la condición deja de cumplirse.
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT := 'public.registrar_pago(uuid,numeric,text,text)';
  c_anclaje CONSTANT TEXT :=
'  WHERE id = v_cobro.id
  RETURNING * INTO v_cobro;';
  c_nuevo CONSTANT TEXT :=
'  WHERE id = v_cobro.id
  RETURNING * INTO v_cobro;

  -- GOZS-1485: la cuota del ciclo vigente corre la vigencia desde la fecha que vencía
  UPDATE public.contrataciones ct
  SET
    fecha_fin = (date_trunc(''month'', v_cobro.fecha_vencimiento::timestamp) + INTERVAL ''1 month'')::date + (
      LEAST(
        ct.dia_vencimiento,
        EXTRACT(DAY FROM (date_trunc(''month'', v_cobro.fecha_vencimiento::timestamp) + INTERVAL ''2 month'' - INTERVAL ''1 day''))::INT
      ) - 1
    ),
    estado = public.fn_estado_contratacion_por_fecha(
      (date_trunc(''month'', v_cobro.fecha_vencimiento::timestamp) + INTERVAL ''1 month'')::date + (
        LEAST(
          ct.dia_vencimiento,
          EXTRACT(DAY FROM (date_trunc(''month'', v_cobro.fecha_vencimiento::timestamp) + INTERVAL ''2 month'' - INTERVAL ''1 day''))::INT
        ) - 1
      ),
      ct.dias_aviso_previo
    )
  WHERE ct.id = v_cobro.contratacion_id
    AND ct.estado <> ''EN_PAUSA''
    AND ct.fecha_fin IS NOT NULL
    AND v_cobro.fecha_vencimiento >= ct.fecha_fin;';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1485' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_anclaje IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1485: % no contiene el anclaje esperado', c_firma;
  END IF;

  EXECUTE replace(v_def, c_anclaje, c_nuevo);
END;
$$;

-- Backfill (una vez por contratación: después fecha_fin queda después de la cuota pagada)
WITH ultima_pagada AS (
  SELECT cb.contratacion_id, max(cb.fecha_vencimiento) AS vence
  FROM public.cobros cb
  WHERE cb.estado = 'PAGADO'
  GROUP BY cb.contratacion_id
),
nueva AS (
  SELECT
    ct.id,
    (date_trunc('month', up.vence::timestamp) + INTERVAL '1 month')::date + (
      LEAST(
        ct.dia_vencimiento,
        EXTRACT(DAY FROM (date_trunc('month', up.vence::timestamp) + INTERVAL '2 month' - INTERVAL '1 day'))::INT
      ) - 1
    ) AS fecha_fin
  FROM public.contrataciones ct
  JOIN ultima_pagada up ON up.contratacion_id = ct.id
  WHERE ct.estado <> 'EN_PAUSA'
    AND ct.fecha_fin IS NOT NULL
    AND up.vence >= ct.fecha_fin
)
UPDATE public.contrataciones ct
SET
  fecha_fin = nueva.fecha_fin,
  estado = public.fn_estado_contratacion_por_fecha(nueva.fecha_fin, ct.dias_aviso_previo)
FROM nueva
WHERE ct.id = nueva.id;

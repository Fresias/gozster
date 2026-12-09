-- ============================================================================
-- GOZS-1101: v_estado_alumno y obtener_kpis_negocio leen los cobros reales.
--
-- B-N2: un alumno dado de alta hoy con su cuota inicial PENDIENTE (vence hoy)
--   figuraba 'AL_DIA' porque la vista solo contaba cobros con vencimiento < hoy.
--   Ahora un cobro PENDIENTE no vencido lo deja en 'PENDIENTE' (al_dia = false).
-- B-N1: los montos de cobranza de los KPIs se estimaban con el precio del plan
--   (INNER JOIN planes_membresia) y descartaban las contrataciones sin plan.
--   Ahora suman public.cobros impagos; la estimación por contrato queda solo
--   para contrataciones sin ningún cobro (datos previos a los cobros reales) y
--   usa precio_pactado cuando no hay plan.
--
-- Idempotente (CREATE OR REPLACE con la misma forma). Las columnas públicas de
-- la vista y la firma, permisos y privacidad de la RPC no cambian.
-- ============================================================================

-- 1. v_estado_alumno ----------------------------------------------------------
CREATE OR REPLACE VIEW public.v_estado_alumno
WITH (security_invoker = true)
AS
WITH hoy AS (
  SELECT ((now() AT TIME ZONE 'America/Argentina/Buenos_Aires'::text))::date AS d
), referencia AS (
  SELECT DISTINCT ON (c.alumno_id) c.alumno_id,
    c.id,
    c.estado,
    c.fecha_fin,
    c.dias_aviso_previo
  FROM public.contrataciones c
  ORDER BY c.alumno_id, c.fecha_fin DESC, c.created_at DESC
), deuda AS (
  SELECT cb.alumno_id,
    (count(*) FILTER (WHERE cb.estado <> 'PAGADO'::text AND cb.fecha_vencimiento < hoy.d))::integer AS cobros_vencidos,
    (count(*) FILTER (WHERE cb.estado = 'PENDIENTE'::text AND cb.fecha_vencimiento >= hoy.d))::integer AS cobros_pendientes,
    min(cb.fecha_vencimiento) FILTER (WHERE cb.estado <> 'PAGADO'::text AND cb.fecha_vencimiento < hoy.d) AS primer_vencimiento_impago
  FROM public.cobros cb, hoy
  WHERE cb.estado <> 'PAGADO'::text
  GROUP BY cb.alumno_id
), estado AS (
  SELECT p.id AS alumno_id,
    p.profesor_asignado_id,
    r.id AS contratacion_id,
    r.estado AS estado_contratacion,
    r.fecha_fin AS fecha_vencimiento,
    COALESCE(d.cobros_vencidos, 0) AS cobros_vencidos,
    d.primer_vencimiento_impago,
    CASE
      WHEN (r.id IS NULL) THEN 'SIN_CONTRATACION'::text
      WHEN (r.estado = 'EN_PAUSA'::text) THEN 'EN_PAUSA'::text
      WHEN ((COALESCE(d.cobros_vencidos, 0) > 0) OR (r.estado = 'VENCIDA'::text) OR (r.fecha_fin < hoy.d)) THEN 'VENCIDA'::text
      WHEN ((r.estado = 'PENDIENTE_RENOVACION'::text) OR (COALESCE(d.cobros_pendientes, 0) > 0)) THEN 'PENDIENTE'::text
      WHEN ((r.fecha_fin - hoy.d) <= r.dias_aviso_previo) THEN 'POR_VENCER'::text
      ELSE 'AL_DIA'::text
    END AS estado
  FROM (((public.perfiles p
    CROSS JOIN hoy)
    LEFT JOIN referencia r ON ((r.alumno_id = p.id)))
    LEFT JOIN deuda d ON ((d.alumno_id = p.id)))
  WHERE ((p.rol = 'ALUMNO'::rol_usuario) OR (r.id IS NOT NULL))
    AND (public.es_admin() OR NOT COALESCE(p.profesor_apoyo_id = (SELECT auth.uid()) AND NOT p.apoyo_acceso_financiero, false))
)
SELECT alumno_id,
  profesor_asignado_id,
  contratacion_id,
  estado_contratacion,
  fecha_vencimiento,
  cobros_vencidos,
  primer_vencimiento_impago,
  estado,
  (estado = ANY (ARRAY['AL_DIA'::text, 'POR_VENCER'::text])) AS al_dia
FROM estado;

-- 2. obtener_kpis_negocio -----------------------------------------------------
-- Cobranza:
--   * corte = min(p_hasta, hoy AR): un cobro impago vence si fecha_vencimiento < corte
--     (mismo criterio que v_estado_alumno) y está por vencer si vence entre el
--     corte y p_hasta.
--   * Contrataciones sin ningún cobro: estimación anterior (fecha_fin vs p_hasta),
--     con precio_pactado o, si falta, precio del plan / duración.
-- Alumnos al día: activos que no son morosos ni tienen un cobro pendiente en el período
-- (una contratación sin cobros que vence en p_hasta sigue contando como al día, igual
-- que POR_VENCER en v_estado_alumno).
CREATE OR REPLACE FUNCTION public.obtener_kpis_negocio(p_desde DATE, p_hasta DATE)
RETURNS TABLE (
  ingresos NUMERIC,
  ingresos_6m NUMERIC[],
  ingresos_periodo_anterior NUMERIC,
  cobranza_esperada NUMERIC,
  cobranza_pendiente_monto NUMERIC,
  cobranza_vencidas_cant BIGINT,
  sin_entrenar_7d_ids UUID[],
  activos_fin BIGINT,
  altas BIGINT,
  bajas BIGINT,
  ingresos_presencial NUMERIC,
  ingresos_online NUMERIC,
  cobranza_vencida_monto NUMERIC,
  cobranza_por_vencer_monto NUMERIC,
  alumnos_al_dia BIGINT,
  alumnos_morosos BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_tz CONSTANT TEXT := 'America/Argentina/Buenos_Aires';
  v_mes_ant DATE;
  v_corte DATE;
  v_es_admin BOOLEAN;
  v_ingresos NUMERIC := NULL;
  v_ingresos_anterior NUMERIC := NULL;
  v_ingresos_6m NUMERIC[] := NULL;
  v_ingresos_presencial NUMERIC := NULL;
  v_ingresos_online NUMERIC := NULL;
  v_pendiente NUMERIC := NULL;
  v_vencida_monto NUMERIC := NULL;
  v_por_vencer_monto NUMERIC := NULL;
  v_esperada NUMERIC := NULL;
  v_vencidas_cant BIGINT;
  v_activos_fin BIGINT;
  v_altas BIGINT;
  v_bajas BIGINT;
  v_alumnos_morosos BIGINT;
  v_alumnos_pendientes BIGINT;
  v_alumnos_al_dia BIGINT;
  v_sin_entrenar UUID[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.es_entrenador_o_admin() THEN
    RAISE EXCEPTION 'Solo un administrador o entrenador puede consultar los KPIs de negocio'
      USING ERRCODE = '42501';
  END IF;

  IF p_desde IS NULL OR p_hasta IS NULL OR p_desde > p_hasta THEN
    RAISE EXCEPTION 'Período inválido: p_desde y p_hasta son obligatorios y p_desde <= p_hasta'
      USING ERRCODE = '22023';
  END IF;

  v_es_admin := public.es_admin();
  v_mes_ant := (date_trunc('month', p_desde) - INTERVAL '1 month')::date;
  v_corte := LEAST(p_hasta, (now() AT TIME ZONE v_tz)::date);

  -- Cuotas impagas de alumnos activos: cobros reales + contrataciones sin cobros.
  -- Los conteos son visibles para ADMIN y ENTRENADOR; los montos solo se exponen a ADMIN.
  WITH cuotas AS (
    SELECT cb.alumno_id, cb.monto, cb.fecha_vencimiento < v_corte AS vencida, true AS es_cobro
    FROM public.cobros cb
    JOIN public.perfiles a ON a.id = cb.alumno_id
    WHERE a.rol = 'ALUMNO'
      AND a.estado_membresia = 'ACTIVA'
      AND (
        (cb.estado <> 'PAGADO' AND cb.fecha_vencimiento < v_corte)
        OR (cb.estado = 'PENDIENTE' AND cb.fecha_vencimiento >= v_corte AND cb.fecha_vencimiento <= p_hasta)
      )
    UNION ALL
    SELECT
      c.alumno_id,
      COALESCE(
        c.precio_pactado,
        public.precio_vigente(c.plan_membresia_id, c.fecha_fin) / NULLIF(pm.duracion_meses, 0),
        0
      ),
      c.fecha_fin < p_hasta,
      false
    FROM public.contrataciones c
    LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
    JOIN public.perfiles a ON a.id = c.alumno_id
    WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
      AND c.fecha_fin <= p_hasta
      AND a.rol = 'ALUMNO'
      AND a.estado_membresia = 'ACTIVA'
      AND NOT EXISTS (SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id)
  ), por_alumno AS (
    SELECT q.alumno_id, bool_or(q.vencida) AS moroso, bool_or(q.es_cobro AND NOT q.vencida) AS cobro_pendiente
    FROM cuotas q
    GROUP BY q.alumno_id
  )
  SELECT
    (SELECT count(*) FROM cuotas q WHERE q.vencida),
    (SELECT count(*) FROM por_alumno pa WHERE pa.moroso),
    (SELECT count(*) FROM por_alumno pa WHERE NOT pa.moroso AND pa.cobro_pendiente),
    (SELECT COALESCE(SUM(q.monto), 0) FROM cuotas q WHERE q.vencida),
    (SELECT COALESCE(SUM(q.monto), 0) FROM cuotas q WHERE NOT q.vencida)
  INTO v_vencidas_cant, v_alumnos_morosos, v_alumnos_pendientes, v_vencida_monto, v_por_vencer_monto;

  IF NOT v_es_admin THEN
    v_vencida_monto := NULL;
    v_por_vencer_monto := NULL;
  END IF;

  -- Alumnos activos al fin del período
  SELECT count(*) INTO v_activos_fin
  FROM public.perfiles p
  WHERE p.rol = 'ALUMNO'
    AND (p.created_at AT TIME ZONE v_tz)::date <= p_hasta
    AND (
      p.estado_membresia = 'ACTIVA'
      OR (
        p.estado_membresia IN ('INACTIVA', 'BAJA')
        AND (p.fecha_baja AT TIME ZONE v_tz)::date > p_hasta
      )
    );

  v_alumnos_al_dia := GREATEST(0, v_activos_fin - v_alumnos_morosos - v_alumnos_pendientes);

  -- Alumnos sin entrenar hace más de 7 días
  SELECT COALESCE(array_agg(p.id ORDER BY p.id), ARRAY[]::uuid[]) INTO v_sin_entrenar
  FROM public.perfiles p
  WHERE p.rol = 'ALUMNO'
    AND p.estado_membresia = 'ACTIVA'
    AND (p.ultimo_entreno_at IS NULL OR p.ultimo_entreno_at < now() - INTERVAL '7 days');

  -- Altas del mes (primera contratación en el período)
  SELECT count(*) INTO v_altas
  FROM (
    SELECT c.alumno_id, min(c.fecha_inicio) AS primera
    FROM public.contrataciones c
    GROUP BY c.alumno_id
  ) pc
  WHERE pc.primera BETWEEN p_desde AND p_hasta;

  -- Bajas del mes
  SELECT count(*) INTO v_bajas
  FROM public.perfiles p
  WHERE p.rol = 'ALUMNO'
    AND p.estado_membresia IN ('INACTIVA', 'BAJA')
    AND (p.fecha_baja AT TIME ZONE v_tz)::date BETWEEN p_desde AND p_hasta;

  -- 2. Métricas monetarias (solo calculadas y expuestas si es ADMIN)
  IF v_es_admin THEN
    SELECT COALESCE(SUM(pg.monto), 0) INTO v_ingresos
    FROM public.pagos pg
    WHERE pg.estado = 'CONFIRMADO'
      AND (pg.confirmado_at AT TIME ZONE v_tz)::date BETWEEN p_desde AND p_hasta;

    -- Desglose canal presencial vs online
    SELECT
      COALESCE(SUM(CASE
        WHEN c.tipo_servicio = 'ASESORIA_ONLINE' AND c.actividad IS NULL THEN 0
        WHEN pm.nombre ~* 'rutina|online' THEN 0
        WHEN c.actividad = 'RUTINAS' THEN 0
        ELSE pg.monto
      END), 0),
      COALESCE(SUM(CASE
        WHEN c.tipo_servicio = 'ASESORIA_ONLINE' AND c.actividad IS NULL THEN pg.monto
        WHEN pm.nombre ~* 'rutina|online' THEN pg.monto
        WHEN c.actividad = 'RUTINAS' THEN pg.monto
        ELSE 0
      END), 0)
    INTO v_ingresos_presencial, v_ingresos_online
    FROM public.pagos pg
    LEFT JOIN public.contrataciones c ON c.id = pg.contratacion_id
    LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
    WHERE pg.estado = 'CONFIRMADO'
      AND (pg.confirmado_at AT TIME ZONE v_tz)::date BETWEEN p_desde AND p_hasta;

    v_pendiente := v_vencida_monto + v_por_vencer_monto;
    v_esperada := v_ingresos + v_pendiente;

    -- Ingresos periodo anterior
    SELECT COALESCE(SUM(pg.monto), 0) INTO v_ingresos_anterior
    FROM public.pagos pg
    WHERE pg.estado = 'CONFIRMADO'
      AND date_trunc('month', pg.confirmado_at AT TIME ZONE v_tz)::date = v_mes_ant;

    -- Serie de los últimos 6 meses
    SELECT array_agg(COALESCE(m.total, 0) ORDER BY mes.inicio) INTO v_ingresos_6m
    FROM (
      SELECT (date_trunc('month', p_hasta) - make_interval(months => n))::date AS inicio
      FROM generate_series(5, 0, -1) AS n
    ) mes
    LEFT JOIN LATERAL (
      SELECT SUM(pg.monto) AS total
      FROM public.pagos pg
      WHERE pg.estado = 'CONFIRMADO'
        AND date_trunc('month', pg.confirmado_at AT TIME ZONE v_tz)::date = mes.inicio
    ) m ON true;
  END IF;

  RETURN QUERY
  SELECT
    v_ingresos,
    v_ingresos_6m,
    v_ingresos_anterior,
    v_esperada,
    v_pendiente,
    v_vencidas_cant,
    v_sin_entrenar,
    v_activos_fin,
    v_altas,
    v_bajas,
    v_ingresos_presencial,
    v_ingresos_online,
    v_vencida_monto,
    v_por_vencer_monto,
    v_alumnos_al_dia,
    v_alumnos_morosos;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.obtener_kpis_negocio(DATE, DATE) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_kpis_negocio(DATE, DATE) TO authenticated;

-- GOZS-1644 (OPT-14): KPIs de negocio en una pasada por pagos e índice por confirmado_at.
--
-- `obtener_kpis_negocio` recorría `public.pagos` 9 veces por llamada (ingresos, desglose
-- presencial/online, período anterior y un LATERAL por cada mes de la serie de 6) y filtraba con
-- `(confirmado_at AT TIME ZONE tz)::date`, que ningún índice puede usar. Ahora hace un solo SELECT con
-- agregados filtrados y compara la columna sin transformar contra límites ya convertidos a instante.
--
-- Misma firma, mismas 16 columnas en el mismo orden, mismo SECURITY DEFINER, STABLE y search_path.
-- El cuerpo de partida es el vigente (`pg_get_functiondef` con todas las migraciones aplicadas, que
-- incluye los parches dinámicos de 20261227120000, 20261229050000 y 20261229080000); solo cambia el
-- bloque monetario que lee `pagos`. Lo cubre src/__tests__/kpis-negocio-una-pasada.db.spec.ts.
--
-- Índice: parcial sobre pagos confirmados. Con la tabla chica el planificador no lo usa todavía; empieza
-- a pagar con decenas de miles de pagos. No podarlo por `idx_scan = 0` (T-32). Si se aplica con la tabla
-- ya grande, conviene construirlo antes con CREATE INDEX CONCURRENTLY fuera de la transacción.
--
-- Reversible: CREATE OR REPLACE con el cuerpo anterior y DROP INDEX public.idx_pagos_confirmado_at.

CREATE INDEX IF NOT EXISTS idx_pagos_confirmado_at
  ON public.pagos (confirmado_at)
  INCLUDE (monto, contratacion_id)
  WHERE estado = 'CONFIRMADO';

CREATE OR REPLACE FUNCTION public.obtener_kpis_negocio(p_desde date, p_hasta date)
 RETURNS TABLE(ingresos numeric, ingresos_6m numeric[], ingresos_periodo_anterior numeric, cobranza_esperada numeric, cobranza_pendiente_monto numeric, cobranza_vencidas_cant bigint, sin_entrenar_7d_ids uuid[], activos_fin bigint, altas bigint, bajas bigint, ingresos_presencial numeric, ingresos_online numeric, cobranza_vencida_monto numeric, cobranza_por_vencer_monto numeric, alumnos_al_dia bigint, alumnos_morosos bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_tz CONSTANT TEXT := 'America/Argentina/Buenos_Aires';
  v_hoy DATE := (now() AT TIME ZONE v_tz)::date;
  v_corte DATE;
  v_mes_ant DATE;
  v_es_admin BOOLEAN;
  -- OPT-14: límites de día civil ya convertidos a instante, para comparar contra pagos.confirmado_at
  -- sin transformar la columna (así el índice idx_pagos_confirmado_at sirve). Día civil de v_tz
  -- [d1, d2] equivale a [d1 00:00, (d2 + 1) 00:00) en v_tz. La equivalencia es exacta porque
  -- Buenos Aires no tiene horario de verano desde 2009; si v_tz cambiara a una zona con cambios de
  -- hora, solo diferiría si un cambio cae justo en la medianoche local.
  v_desde_ts TIMESTAMPTZ;
  v_hasta_ts TIMESTAMPTZ;
  v_mes_ant_ts TIMESTAMPTZ;
  v_mes_ant_fin_ts TIMESTAMPTZ;
  v_mes0 DATE;          -- primer mes de la serie de 6 (el mes de p_hasta menos 5)
  v_lim TIMESTAMPTZ[];  -- 7 límites: inicio de cada uno de los 6 meses y fin del último
  v_min_ts TIMESTAMPTZ;
  v_max_ts TIMESTAMPTZ;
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

  v_es_admin := public.tiene_acceso_financiero();
  v_mes_ant := (date_trunc('month', p_desde) - INTERVAL '1 month')::date;
  -- Corte efectivo para distinguir vencido (< v_corte) vs por vencer (>= v_corte AND <= p_hasta).
  -- Si p_hasta es fin de mes futuro, evita clasificar como vencido un cobro con vencimiento hoy o posterior.
  v_corte := LEAST(p_hasta, v_hoy);

  -- 1. Métricas operativas no monetarias (visibles para ADMIN y ENTRENADOR)
  -- Cantidad de cuotas/cobros vencidos (cobros reales + contrataciones legacy sin cobros)
  SELECT
    (
      SELECT count(*)
      FROM public.cobros cb
      JOIN public.perfiles a ON a.id = cb.alumno_id
      WHERE cb.estado IN ('PENDIENTE', 'VENCIDO')
        AND (
          (cb.estado = 'VENCIDO' AND cb.fecha_vencimiento <= p_hasta)
          OR cb.fecha_vencimiento < v_corte
        )
        AND public.es_alumno(a.rol, a.tambien_entrena)
        AND a.estado_membresia IN ('ACTIVA')
    )
    +
    (
      SELECT count(*)
      FROM public.contrataciones c
      JOIN public.perfiles a ON a.id = c.alumno_id
      WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
        AND c.fecha_fin < v_corte
        AND public.es_alumno(a.rol, a.tambien_entrena)
        AND a.estado_membresia IN ('ACTIVA')
        AND NOT EXISTS (
          SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id
        )
    )
  INTO v_vencidas_cant;

  -- Alumnos morosos (alumnos activos con al menos un cobro o cuota vencida)
  SELECT count(DISTINCT alumno_id) INTO v_alumnos_morosos
  FROM (
    SELECT cb.alumno_id
    FROM public.cobros cb
    JOIN public.perfiles a ON a.id = cb.alumno_id
    WHERE cb.estado IN ('PENDIENTE', 'VENCIDO')
      AND (
        (cb.estado = 'VENCIDO' AND cb.fecha_vencimiento <= p_hasta)
        OR cb.fecha_vencimiento < v_corte
      )
      AND public.es_alumno(a.rol, a.tambien_entrena)
      AND a.estado_membresia IN ('ACTIVA')
    UNION
    SELECT c.alumno_id
    FROM public.contrataciones c
    JOIN public.perfiles a ON a.id = c.alumno_id
    WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
      AND c.fecha_fin < v_corte
      AND public.es_alumno(a.rol, a.tambien_entrena)
      AND a.estado_membresia IN ('ACTIVA')
      AND NOT EXISTS (
        SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id
      )
  ) morosos;

  -- Alumnos activos al fin del período
  SELECT count(*) INTO v_activos_fin
  FROM public.perfiles p
  WHERE public.es_alumno(p.rol, p.tambien_entrena)
    AND (p.created_at AT TIME ZONE v_tz)::date <= p_hasta
    AND (
      p.estado_membresia IN ('ACTIVA')
      OR (
        p.estado_membresia IN ('INACTIVA', 'BAJA')
        AND (p.fecha_baja AT TIME ZONE v_tz)::date > p_hasta
      )
    );

  -- Alumnos al día (GOZS-1109 B-1): alumnos activos al fin del período con
  -- contratación de referencia vigente (excluye Sin plan, En pausa, Vencida y
  -- Pendiente de renovación) y sin ningún cobro impago (PENDIENTE / VENCIDO).
  WITH ref_contratacion AS (
    SELECT DISTINCT ON (c.alumno_id)
      c.alumno_id,
      c.estado,
      c.fecha_fin
    FROM public.contrataciones c
    ORDER BY c.alumno_id, c.fecha_fin DESC, c.created_at DESC
  )
  SELECT count(*) INTO v_alumnos_al_dia
  FROM public.perfiles p
  JOIN ref_contratacion r ON r.alumno_id = p.id
  WHERE public.es_alumno(p.rol, p.tambien_entrena)
    AND (p.created_at AT TIME ZONE v_tz)::date <= p_hasta
    AND (
      p.estado_membresia IN ('ACTIVA')
      OR (
        p.estado_membresia IN ('INACTIVA', 'BAJA')
        AND (p.fecha_baja AT TIME ZONE v_tz)::date > p_hasta
      )
    )
    AND r.estado IN ('VIGENTE', 'POR_VENCER')
    AND r.fecha_fin >= v_corte
    AND NOT EXISTS (
      SELECT 1
      FROM public.cobros cb
      WHERE cb.alumno_id = p.id
        AND cb.estado <> 'PAGADO'
    );

  -- Alumnos sin entrenar hace más de 7 días
  SELECT COALESCE(array_agg(p.id ORDER BY p.id), ARRAY[]::uuid[]) INTO v_sin_entrenar
  FROM public.perfiles p
  WHERE public.es_alumno(p.rol, p.tambien_entrena)
    AND p.estado_membresia IN ('ACTIVA')
    AND (GREATEST(p.ultimo_entreno_at, p.created_at) < now() - INTERVAL '7 days')
    -- GOZS-1561: solo alumnos visibles para quien consulta
    AND (public.es_admin() OR p.profesor_asignado_id = auth.uid() OR p.profesor_apoyo_id = auth.uid());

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
  WHERE public.es_alumno(p.rol, p.tambien_entrena)
    AND p.estado_membresia IN ('INACTIVA', 'BAJA')
    AND (p.fecha_baja AT TIME ZONE v_tz)::date BETWEEN p_desde AND p_hasta;

  -- 2. Métricas monetarias (solo calculadas y expuestas si es ADMIN)
  IF v_es_admin THEN
    -- OPT-14: una sola pasada por pagos con agregados filtrados. Reemplaza 9 recorridos
    -- (ingresos, desglose presencial/online, período anterior y los 6 meses de la serie).
    v_desde_ts := p_desde::timestamp AT TIME ZONE v_tz;
    v_hasta_ts := (p_hasta + 1)::timestamp AT TIME ZONE v_tz;
    v_mes_ant_ts := v_mes_ant::timestamp AT TIME ZONE v_tz;
    v_mes_ant_fin_ts := ((v_mes_ant + INTERVAL '1 month')::date)::timestamp AT TIME ZONE v_tz;
    v_mes0 := (date_trunc('month', p_hasta) - make_interval(months => 5))::date;
    SELECT array_agg(((v_mes0 + make_interval(months => n))::date)::timestamp AT TIME ZONE v_tz ORDER BY n)
      INTO v_lim
    FROM generate_series(0, 6) AS n;
    v_min_ts := LEAST(v_desde_ts, v_mes_ant_ts, v_lim[1]);
    v_max_ts := GREATEST(v_hasta_ts, v_mes_ant_fin_ts, v_lim[7]);

    SELECT
      COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_desde_ts AND pg.confirmado_at < v_hasta_ts), 0),
      COALESCE(SUM(CASE
        WHEN c.tipo_servicio = 'ASESORIA_ONLINE' AND c.actividad IS NULL THEN 0
        WHEN pm.nombre ~* 'rutina|online' THEN 0
        WHEN c.actividad = 'RUTINAS' THEN 0
        ELSE pg.monto
      END) FILTER (WHERE pg.confirmado_at >= v_desde_ts AND pg.confirmado_at < v_hasta_ts), 0),
      COALESCE(SUM(CASE
        WHEN c.tipo_servicio = 'ASESORIA_ONLINE' AND c.actividad IS NULL THEN pg.monto
        WHEN pm.nombre ~* 'rutina|online' THEN pg.monto
        WHEN c.actividad = 'RUTINAS' THEN pg.monto
        ELSE 0
      END) FILTER (WHERE pg.confirmado_at >= v_desde_ts AND pg.confirmado_at < v_hasta_ts), 0),
      COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_mes_ant_ts AND pg.confirmado_at < v_mes_ant_fin_ts), 0),
      ARRAY[
        COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_lim[1] AND pg.confirmado_at < v_lim[2]), 0),
        COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_lim[2] AND pg.confirmado_at < v_lim[3]), 0),
        COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_lim[3] AND pg.confirmado_at < v_lim[4]), 0),
        COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_lim[4] AND pg.confirmado_at < v_lim[5]), 0),
        COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_lim[5] AND pg.confirmado_at < v_lim[6]), 0),
        COALESCE(SUM(pg.monto) FILTER (WHERE pg.confirmado_at >= v_lim[6] AND pg.confirmado_at < v_lim[7]), 0)
      ]
    INTO v_ingresos, v_ingresos_presencial, v_ingresos_online, v_ingresos_anterior, v_ingresos_6m
    FROM public.pagos pg
    LEFT JOIN public.contrataciones c ON c.id = pg.contratacion_id
    LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
    WHERE pg.estado = 'CONFIRMADO'
      AND pg.confirmado_at >= v_min_ts
      AND pg.confirmado_at < v_max_ts;

    -- Cobranza vencida (monto): cobros reales vencidos + contrataciones legacy sin cobros
    SELECT
      COALESCE((
        SELECT SUM(cb.monto)
        FROM public.cobros cb
        JOIN public.perfiles a ON a.id = cb.alumno_id
        WHERE cb.estado IN ('PENDIENTE', 'VENCIDO')
          AND (
            (cb.estado = 'VENCIDO' AND cb.fecha_vencimiento <= p_hasta)
            OR cb.fecha_vencimiento < v_corte
          )
          AND public.es_alumno(a.rol, a.tambien_entrena)
          AND a.estado_membresia IN ('ACTIVA')
      ), 0)
      +
      COALESCE((
        SELECT SUM(
          CASE
            WHEN c.plan_membresia_id IS NOT NULL AND pm.duracion_meses IS NOT NULL AND pm.duracion_meses > 0
              THEN COALESCE(public.precio_vigente(c.plan_membresia_id, c.fecha_fin) / pm.duracion_meses, c.precio_pactado, 0)
            ELSE COALESCE(c.precio_pactado, 0)
          END
        )
        FROM public.contrataciones c
        LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
        JOIN public.perfiles a ON a.id = c.alumno_id
        WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
          AND c.fecha_fin < v_corte
          AND public.es_alumno(a.rol, a.tambien_entrena)
          AND a.estado_membresia IN ('ACTIVA')
          AND NOT EXISTS (
            SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id
          )
      ), 0)
    INTO v_vencida_monto;

    -- Cobranza por vencer / pendiente (monto): cobros reales pendientes + contrataciones legacy sin cobros
    SELECT
      COALESCE((
        SELECT SUM(cb.monto)
        FROM public.cobros cb
        JOIN public.perfiles a ON a.id = cb.alumno_id
        WHERE cb.estado = 'PENDIENTE'
          AND cb.fecha_vencimiento >= v_corte
          AND cb.fecha_vencimiento <= p_hasta
          AND public.es_alumno(a.rol, a.tambien_entrena)
          AND a.estado_membresia IN ('ACTIVA')
      ), 0)
      +
      COALESCE((
        SELECT SUM(
          CASE
            WHEN c.plan_membresia_id IS NOT NULL AND pm.duracion_meses IS NOT NULL AND pm.duracion_meses > 0
              THEN COALESCE(public.precio_vigente(c.plan_membresia_id, c.fecha_fin) / pm.duracion_meses, c.precio_pactado, 0)
            ELSE COALESCE(c.precio_pactado, 0)
          END
        )
        FROM public.contrataciones c
        LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
        JOIN public.perfiles a ON a.id = c.alumno_id
        WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
          AND c.fecha_fin >= v_corte
          AND c.fecha_fin <= p_hasta
          AND public.es_alumno(a.rol, a.tambien_entrena)
          AND a.estado_membresia IN ('ACTIVA')
          AND NOT EXISTS (
            SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id
          )
      ), 0)
    INTO v_por_vencer_monto;

    v_pendiente := v_vencida_monto + v_por_vencer_monto;
    v_esperada := v_ingresos + v_pendiente;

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
$function$
;

REVOKE ALL ON FUNCTION public.obtener_kpis_negocio(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_kpis_negocio(date, date) TO authenticated;

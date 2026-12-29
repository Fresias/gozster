-- GOZS-1768 · Multi-org 7/9: finanzas por rol y catálogo de ejercicios por org (ADR-008 §2.5, §2.7, §2.8).
--
-- Reglas de Gabriel (2026-12-28):
--  · HEAD_COACH (y el superadmin en la org elegida) ve y opera las finanzas de toda su org.
--  · COACH: finanzas solo si un head coach le habilita `organizacion_miembros.ve_finanzas`, en solo lectura y
--    solo sobre sus alumnos asignados (titular o apoyo). Los KPIs se recalculan sobre ese conjunto.
--    No hay permiso intermedio de edición: registrar pagos, crear cobros o contrataciones, programar o cancelar
--    precios y borrar clases o feriados queda para el head coach (hallazgo #5 de la auditoría).
--  · Una sola fuente de verdad: los permisos leen `ve_finanzas`; `perfiles.acceso_financiero` queda como espejo
--    de compatibilidad, sincronizado en las dos direcciones (hallazgo #12).
--  · Coach sin baja ni modificación también por funciones SECURITY DEFINER (org_definer): cierra la excepción
--    que GOZS-1766 dejó anotada para las RPC de membresía y arancel (hallazgo #6).
--  · Catálogo de plataforma (`ejercicios.organizacion_id IS NULL`): solo lo ve una org con la feature
--    CATALOGO_EJERCICIOS habilitada por el superadmin; sin ella, sus rutinas y registros ya cargados siguen
--    mostrando los ejercicios que usan (hallazgo #11). Solo lectura para las orgs (sin cambios: escribe el superadmin).
--
-- Idempotente: CREATE OR REPLACE, DROP ... IF EXISTS y reemplazos anclados que se saltean si ya se aplicaron.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Helpers de finanzas
-- ---------------------------------------------------------------------------
-- Leer finanzas: head coach, o COACH activo con ve_finanzas en su membresía (fuente única).
CREATE OR REPLACE FUNCTION private.tiene_acceso_financiero()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT private.es_head_coach() OR (
    private.mi_rol_org() = 'COACH'::public.rol_organizacion
    AND EXISTS (
      SELECT 1
      FROM public.organizacion_miembros m
      WHERE m.perfil_id = (SELECT auth.uid())
        AND m.organizacion_id = private.mi_organizacion()
        AND m.estado = 'ACTIVO'
        AND m.ve_finanzas
    )
  );
$$;
COMMENT ON FUNCTION private.tiene_acceso_financiero() IS
  'GOZS-1768: lectura de finanzas. Head coach (toda la org) o COACH con organizacion_miembros.ve_finanzas (solo sus asignados, ver mis_alumnos_finanzas).';

-- Alumnos cuyas finanzas ve un COACH habilitado: solo sus asignados (se elimina el «auxiliar del admin»).
CREATE OR REPLACE FUNCTION private.mis_alumnos_finanzas()
RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT a.id
  FROM private.mis_alumnos() AS a(id)
  WHERE (SELECT private.tiene_acceso_financiero());
$$;

-- Operar finanzas de un alumno (registrar pago, asignar suscripción y cobro, renovar, extender): solo head coach
-- de la org del alumno. Lo usan solo RPC de escritura; el nombre se conserva para no reescribir sus cuerpos.
CREATE OR REPLACE FUNCTION private.es_entrenador_financiero_de(p_alumno_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT private.es_head_coach()
     AND private.org_de_perfil(p_alumno_id) = private.mi_organizacion();
$$;
COMMENT ON FUNCTION private.es_entrenador_financiero_de(uuid) IS
  'GOZS-1768: escritura financiera sobre un alumno. Solo head coach de su org (el COACH con ve_finanzas solo lee).';

-- ---------------------------------------------------------------------------
-- 2) Escrituras financieras: solo head coach (políticas)
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS cobros_insert_entrenador_o_admin ON public.cobros;
CREATE POLICY cobros_insert_entrenador_o_admin ON public.cobros FOR INSERT TO authenticated
  WITH CHECK (estado = 'PENDIENTE' AND (SELECT private.es_admin()));

DROP POLICY IF EXISTS contrataciones_insert_entrenador_o_admin ON public.contrataciones;
CREATE POLICY contrataciones_insert_entrenador_o_admin ON public.contrataciones FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_admin()));

DROP POLICY IF EXISTS contrataciones_update_entrenador_o_admin ON public.contrataciones;
CREATE POLICY contrataciones_update_entrenador_o_admin ON public.contrataciones FOR UPDATE TO authenticated
  USING ((SELECT private.es_admin()))
  WITH CHECK ((SELECT private.es_admin()));

DROP POLICY IF EXISTS planes_membresia_insert_financiero ON public.planes_membresia;
CREATE POLICY planes_membresia_insert_financiero ON public.planes_membresia FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_admin()));
DROP POLICY IF EXISTS planes_membresia_update_financiero ON public.planes_membresia;
CREATE POLICY planes_membresia_update_financiero ON public.planes_membresia FOR UPDATE TO authenticated
  USING ((SELECT private.es_admin()))
  WITH CHECK ((SELECT private.es_admin()));
DROP POLICY IF EXISTS planes_membresia_delete_financiero ON public.planes_membresia;
CREATE POLICY planes_membresia_delete_financiero ON public.planes_membresia FOR DELETE TO authenticated
  USING ((SELECT private.es_admin()));

DROP POLICY IF EXISTS planes_membresia_precios_insert_financiero ON public.planes_membresia_precios;
CREATE POLICY planes_membresia_precios_insert_financiero ON public.planes_membresia_precios FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.es_admin()));

-- Historial de aplicación de precios: es de toda la org (no tiene alumno), así que es del head coach.
DROP POLICY IF EXISTS planes_precios_aplicacion_select_financiero ON public.planes_precios_aplicacion;
CREATE POLICY planes_precios_aplicacion_select_financiero ON public.planes_precios_aplicacion FOR SELECT TO authenticated
  USING ((SELECT private.es_admin()));

DROP POLICY IF EXISTS clases_delete_admin_financiero ON public.clases;
CREATE POLICY clases_delete_admin_financiero ON public.clases FOR DELETE TO authenticated
  USING ((SELECT private.es_admin()));
DROP POLICY IF EXISTS clases_horario_delete_admin_financiero ON public.clases_horario;
CREATE POLICY clases_horario_delete_admin_financiero ON public.clases_horario FOR DELETE TO authenticated
  USING ((SELECT private.es_admin()));
DROP POLICY IF EXISTS feriados_delete_admin_financiero ON public.feriados;
CREATE POLICY feriados_delete_admin_financiero ON public.feriados FOR DELETE TO authenticated
  USING ((SELECT private.es_admin()));

-- ---------------------------------------------------------------------------
-- 3) RPC de aranceles y directorio: reemplazos anclados (mismo dueño y permisos)
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  v_def text;
BEGIN
  FOR r IN
    SELECT * FROM (VALUES
      -- Programar o cancelar precios y ver su impacto: solo head coach.
      ('public.impacto_precio_plan(uuid,numeric,date)',
        'NOT COALESCE((SELECT private.tiene_acceso_financiero()), false)', 'NOT COALESCE((SELECT private.es_admin()), false)'),
      ('public.cancelar_precio_programado(uuid)',
        'NOT COALESCE((SELECT private.tiene_acceso_financiero()), false)', 'NOT COALESCE((SELECT private.es_admin()), false)'),
      -- Directorio: la cuota la ve quien tiene acceso financiero según ve_finanzas, no perfiles.acceso_financiero.
      ('private.leer_directorio_alumnos_seguro()',
        'COALESCE(p.acceso_financiero, false)', 'COALESCE((SELECT private.tiene_acceso_financiero()), false)')
    ) AS t(firma, viejo, nuevo)
  LOOP
    v_def := pg_get_functiondef(r.firma::regprocedure);
    IF position(r.nuevo IN v_def) > 0 AND position(r.viejo IN v_def) = 0 THEN
      CONTINUE; -- ya aplicado
    END IF;
    IF position(r.viejo IN v_def) = 0 THEN
      RAISE EXCEPTION 'GOZS-1768: % no contiene el anclaje esperado', r.firma;
    END IF;
    EXECUTE replace(v_def, r.viejo, r.nuevo);
  END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4) KPIs de negocio: head coach toda la org; COACH solo sus asignados (montos solo con ve_finanzas)
-- ---------------------------------------------------------------------------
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
  -- GOZS-1768: el head coach (o el superadmin en la org elegida) cuenta toda la org; el COACH, solo sus
  -- alumnos asignados (titular o apoyo), también en las métricas no monetarias.
  v_todo BOOLEAN;
  v_ids UUID[];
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
  v_todo := COALESCE(public.es_admin(), false);
  IF NOT v_todo THEN
    SELECT COALESCE(array_agg(p.id), ARRAY[]::uuid[]) INTO v_ids
    FROM public.perfiles p
    WHERE p.profesor_asignado_id = auth.uid() OR p.profesor_apoyo_id = auth.uid();
  END IF;
  v_mes_ant := (date_trunc('month', p_desde) - INTERVAL '1 month')::date;
  -- Las personas (activos, al día, altas y bajas) se cuentan hasta v_corte: nadie es alta o baja antes de hora.
  -- Corte efectivo para distinguir vencido (< v_corte) vs por vencer (>= v_corte AND <= p_hasta).
  -- Si p_hasta es fin de mes futuro, evita clasificar como vencido un cobro con vencimiento hoy o posterior.
  v_corte := LEAST(p_hasta, v_hoy);

  -- 1. Métricas operativas no monetarias (visibles para ADMIN y ENTRENADOR)
  -- La deuda (cuotas, morosos y montos) cuenta a todos menos INACTIVA y BAJA: PENDIENTE y VENCIDA siguen.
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
        AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
        AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
    )
    +
    (
      SELECT count(*)
      FROM public.contrataciones c
      JOIN public.perfiles a ON a.id = c.alumno_id
      WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
        AND c.fecha_fin < v_corte
        AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
        AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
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
      AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
      AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
    UNION
    SELECT c.alumno_id
    FROM public.contrataciones c
    JOIN public.perfiles a ON a.id = c.alumno_id
    WHERE c.estado IN ('VIGENTE', 'POR_VENCER', 'PENDIENTE_RENOVACION', 'VENCIDA')
      AND c.fecha_fin < v_corte
      AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
      AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
      AND NOT EXISTS (
        SELECT 1 FROM public.cobros cb WHERE cb.contratacion_id = c.id
      )
  ) morosos;

  -- Alumnos activos al fin del período, o a hoy si el período no terminó
  SELECT count(*) INTO v_activos_fin
  FROM public.perfiles p
  WHERE public.es_alumno(p.rol, p.tambien_entrena) AND (v_todo OR p.id = ANY(v_ids))
    AND (p.created_at AT TIME ZONE v_tz)::date <= v_corte
    AND (
      p.estado_membresia IN ('ACTIVA')
      OR (
        p.estado_membresia IN ('INACTIVA', 'BAJA')
        AND (p.fecha_baja AT TIME ZONE v_tz)::date > v_corte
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
  WHERE public.es_alumno(p.rol, p.tambien_entrena) AND (v_todo OR p.id = ANY(v_ids))
    AND (p.created_at AT TIME ZONE v_tz)::date <= v_corte
    AND (
      p.estado_membresia IN ('ACTIVA')
      OR (
        p.estado_membresia IN ('INACTIVA', 'BAJA')
        AND (p.fecha_baja AT TIME ZONE v_tz)::date > v_corte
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
  WHERE public.es_alumno(p.rol, p.tambien_entrena) AND (v_todo OR p.id = ANY(v_ids))
    AND p.estado_membresia IN ('ACTIVA')
    -- GOZS-1561: solo alumnos visibles para quien consulta (GOZS-1768: v_todo / v_ids)
    AND (GREATEST(p.ultimo_entreno_at, p.created_at) < now() - INTERVAL '7 days');

  -- Altas del mes (primera contratación en el período)
  SELECT count(*) INTO v_altas
  FROM (
    SELECT c.alumno_id, min(c.fecha_inicio) AS primera
    FROM public.contrataciones c
    WHERE v_todo OR c.alumno_id = ANY(v_ids)
    GROUP BY c.alumno_id
  ) pc
  WHERE pc.primera BETWEEN p_desde AND v_corte;

  -- Bajas del mes
  SELECT count(*) INTO v_bajas
  FROM public.perfiles p
  WHERE public.es_alumno(p.rol, p.tambien_entrena) AND (v_todo OR p.id = ANY(v_ids))
    AND p.estado_membresia IN ('INACTIVA', 'BAJA')
    AND (p.fecha_baja AT TIME ZONE v_tz)::date BETWEEN p_desde AND v_corte;

  -- 2. Métricas monetarias: head coach (toda la org) o COACH con ve_finanzas (solo sus asignados)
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
      AND (v_todo OR pg.alumno_id = ANY(v_ids))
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
          AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
          AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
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
          AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
          AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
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
          AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
          AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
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
          AND public.es_alumno(a.rol, a.tambien_entrena) AND (v_todo OR a.id = ANY(v_ids))
          AND a.estado_membresia NOT IN ('INACTIVA', 'BAJA')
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
$function$;

-- ---------------------------------------------------------------------------
-- 5) ve_finanzas: fuente única, RPC del head coach y espejo con perfiles.acceso_financiero
-- ---------------------------------------------------------------------------
-- El head coach (o el superadmin en la org elegida) habilita o quita finanzas a un COACH activo de su org.
-- DEFINER con dueño org_definer: organizacion_miembros solo deja escribir al superadmin por RLS.
CREATE OR REPLACE FUNCTION public.fijar_ve_finanzas_coach(p_perfil_id uuid, p_habilitado boolean)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_m public.organizacion_miembros%ROWTYPE;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR NOT private.es_head_coach() THEN
    RAISE EXCEPTION 'Solo un head coach habilita finanzas a un coach' USING ERRCODE = '42501';
  END IF;
  IF p_perfil_id IS NULL OR p_habilitado IS NULL THEN
    RAISE EXCEPTION 'Faltan datos: coach y habilitado' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_m FROM public.organizacion_miembros m
   WHERE m.perfil_id = p_perfil_id AND m.organizacion_id = private.mi_organizacion()
   FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Persona inexistente' USING ERRCODE = 'P0002';
  END IF;
  IF v_m.rol <> 'COACH' OR v_m.estado <> 'ACTIVO' THEN
    RAISE EXCEPTION 'Las finanzas en solo lectura se habilitan solo a un coach activo' USING ERRCODE = '22023';
  END IF;
  UPDATE public.organizacion_miembros SET ve_finanzas = p_habilitado, updated_at = now()
   WHERE id = v_m.id AND ve_finanzas IS DISTINCT FROM p_habilitado;
END;
$$;
-- Dueño org_definer (GOZS-1765 lote 2): CREATE en el schema solo mientras dura el cambio (GOZS-1816).
GRANT CREATE ON SCHEMA public TO org_definer;
ALTER FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean) OWNER TO org_definer;
REVOKE CREATE ON SCHEMA public FROM org_definer;
REVOKE ALL ON FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fijar_ve_finanzas_coach(uuid, boolean) TO authenticated, service_role;

-- Membresía → perfil (compatibilidad: sync_studio, UI vieja y triggers que todavía leen perfiles).
CREATE OR REPLACE FUNCTION private.espejar_ve_finanzas_a_perfil()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF current_setting('gozster.espejo_finanzas', true) = 'on' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('gozster.espejo_finanzas', 'on', true);
  UPDATE public.perfiles SET acceso_financiero = (NEW.rol = 'COACH' AND NEW.ve_finanzas)
   WHERE id = NEW.perfil_id AND acceso_financiero IS DISTINCT FROM (NEW.rol = 'COACH' AND NEW.ve_finanzas);
  PERFORM set_config('gozster.espejo_finanzas', 'off', true);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.espejar_ve_finanzas_a_perfil() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_organizacion_miembros_espejo_finanzas ON public.organizacion_miembros;
CREATE TRIGGER trg_organizacion_miembros_espejo_finanzas AFTER UPDATE OF ve_finanzas ON public.organizacion_miembros
  FOR EACH ROW WHEN (NEW.ve_finanzas IS DISTINCT FROM OLD.ve_finanzas)
  EXECUTE FUNCTION private.espejar_ve_finanzas_a_perfil();

-- Perfil → membresía: el interruptor viejo de la ficha (perfiles.acceso_financiero, que
-- fn_proteger_acceso_financiero ya restringe al head coach) sigue llegando a la fuente única.
CREATE OR REPLACE FUNCTION private.espejar_acceso_financiero_a_membresia()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF current_setting('gozster.espejo_finanzas', true) = 'on' THEN
    RETURN NEW;
  END IF;
  PERFORM set_config('gozster.espejo_finanzas', 'on', true);
  UPDATE public.organizacion_miembros
     SET ve_finanzas = COALESCE(NEW.acceso_financiero, false), updated_at = now()
   WHERE perfil_id = NEW.id AND rol = 'COACH' AND ve_finanzas IS DISTINCT FROM COALESCE(NEW.acceso_financiero, false);
  PERFORM set_config('gozster.espejo_finanzas', 'off', true);
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.espejar_acceso_financiero_a_membresia() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_perfiles_espejo_acceso_financiero ON public.perfiles;
CREATE TRIGGER trg_perfiles_espejo_acceso_financiero AFTER UPDATE OF acceso_financiero ON public.perfiles
  FOR EACH ROW WHEN (NEW.acceso_financiero IS DISTINCT FROM OLD.acceso_financiero)
  EXECUTE FUNCTION private.espejar_acceso_financiero_a_membresia();

-- El espejo viene de una escritura de membresía que la RLS ya limitó (superadmin o RPC del head coach).
-- Se reconoce por current_user: los triggers de espejo son SECURITY DEFINER del dueño de la migración, así que
-- adentro current_user no es authenticated/anon/org_definer. No se usa una GUC, que la sesión puede fijar o
-- dejar sin definir (NULL hacía que el NOT (...) no disparara el RAISE: QA ronda 1).
CREATE OR REPLACE FUNCTION public.fn_proteger_acceso_financiero()
RETURNS trigger LANGUAGE plpgsql SET search_path = 'public'
AS $$
BEGIN
  IF (
    (TG_OP = 'INSERT' AND NEW.acceso_financiero)
    OR (TG_OP = 'UPDATE' AND NEW.acceso_financiero IS DISTINCT FROM OLD.acceso_financiero)
    -- El permiso por alumno retirado tampoco se puede volver a encender.
    OR NEW.apoyo_acceso_financiero
  ) AND NOT COALESCE(
    auth.role() IS NULL OR auth.role() = 'service_role' OR public.es_admin()
    OR current_user NOT IN ('authenticated', 'anon', 'org_definer'),
    false
  ) THEN
    RAISE EXCEPTION 'Solo un administrador puede otorgar o revocar el permiso financiero'
      USING ERRCODE = '42501';
  END IF;

  -- El permiso solo tiene sentido en un ENTRENADOR (el ADMIN ya ve todo).
  IF NEW.rol IS DISTINCT FROM 'ENTRENADOR'::rol_usuario THEN
    NEW.acceso_financiero := false;
  END IF;
  -- Permiso por alumno retirado.
  NEW.apoyo_acceso_financiero := false;
  RETURN NEW;
END;
$$;

-- Alinear filas que ya divergían (fuente: ve_finanzas).
DO $$
BEGIN
  PERFORM set_config('gozster.espejo_finanzas', 'on', true);
  UPDATE public.perfiles p SET acceso_financiero = (m.rol = 'COACH' AND m.ve_finanzas)
    FROM public.organizacion_miembros m
   WHERE m.perfil_id = p.id AND p.acceso_financiero IS DISTINCT FROM (m.rol = 'COACH' AND m.ve_finanzas);
  PERFORM set_config('gozster.espejo_finanzas', 'off', true);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6) Coach sin baja ni modificación administrativa también dentro de funciones DEFINER (org_definer)
-- ---------------------------------------------------------------------------
-- GOZS-1766 cubría current_user = 'authenticated' (escrituras directas e INVOKER). Dentro de una RPC
-- org_definer (membresía, arancel) el coach llegaba igual a la cuenta, la membresía, la baja, el vencimiento,
-- el mail, el rol o el permiso financiero de su alumno. Ahí se bloquean esas columnas; el resto de lo que
-- esas RPC ya validan (peso y sexo del ranking, transferencia de chat del titular) sigue igual.
-- Sin usuario en sesión (pg_cron) o service_role no aplica.
CREATE OR REPLACE FUNCTION private.coach_solo_entrenamiento_en_perfiles()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  c_entrenamiento CONSTANT text[] := ARRAY[
    'nivel_vista_alumno', 'peso_corporal_kg', 'sexo', 'ultimo_entreno_at', 'cuestionario_requerido', 'updated_at'
  ];
  c_administrativas CONSTANT text[] := ARRAY[
    'estado_cuenta', 'estado_membresia', 'fecha_baja', 'fecha_vencimiento_cuota', 'email', 'rol',
    'acceso_financiero', 'apoyo_acceso_financiero'
  ];
BEGIN
  IF current_user NOT IN ('authenticated', 'org_definer') OR (SELECT auth.uid()) IS NULL
     OR NEW.id = (SELECT auth.uid()) THEN
    RETURN NEW;
  END IF;
  IF private.mi_rol_org() IS DISTINCT FROM 'COACH'::public.rol_organizacion THEN
    RETURN NEW;
  END IF;
  IF current_user = 'org_definer' THEN
    IF EXISTS (
      SELECT 1 FROM unnest(c_administrativas) AS k
      WHERE (to_jsonb(NEW) -> k) IS DISTINCT FROM (to_jsonb(OLD) -> k)
    ) THEN
      RAISE EXCEPTION 'Un coach no da de baja ni modifica los datos de un alumno' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF (to_jsonb(NEW) - c_entrenamiento) IS DISTINCT FROM (to_jsonb(OLD) - c_entrenamiento) THEN
    RAISE EXCEPTION 'Un coach no da de baja ni modifica los datos de un alumno' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.coach_solo_entrenamiento_en_perfiles() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7) Catálogo de plataforma condicionado por la feature CATALOGO_EJERCICIOS
-- ---------------------------------------------------------------------------
-- Ejercicios de la org: siempre. Catálogo (organizacion_id IS NULL): superadmin, org con la feature, o ejercicio
-- ya usado en una rutina o un registro visibles para quien consulta (las rutinas cargadas no se rompen).
DROP POLICY IF EXISTS ejercicios_aislamiento_org_select ON public.ejercicios;
CREATE POLICY ejercicios_aislamiento_org_select ON public.ejercicios AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    organizacion_id = (SELECT private.mi_organizacion())
    OR (organizacion_id IS NULL AND (
      (SELECT private.es_superadmin())
      OR (SELECT private.org_tiene_feature('CATALOGO_EJERCICIOS'))
      OR EXISTS (SELECT 1 FROM public.ejercicios_en_rutina er WHERE er.ejercicio_id = ejercicios.id)
      OR EXISTS (SELECT 1 FROM public.registro_series rs WHERE rs.ejercicio_id = ejercicios.id)
    ))
  );

DROP POLICY IF EXISTS ejercicios_aislamiento_org_select_def ON public.ejercicios;
CREATE POLICY ejercicios_aislamiento_org_select_def ON public.ejercicios AS RESTRICTIVE FOR SELECT TO org_definer
  USING (
    (SELECT private.sin_usuario())
    OR organizacion_id = (SELECT private.mi_organizacion())
    OR (organizacion_id IS NULL AND (
      (SELECT private.es_superadmin())
      OR (SELECT private.org_tiene_feature('CATALOGO_EJERCICIOS'))
      OR EXISTS (SELECT 1 FROM public.ejercicios_en_rutina er WHERE er.ejercicio_id = ejercicios.id)
      OR EXISTS (SELECT 1 FROM public.registro_series rs WHERE rs.ejercicio_id = ejercicios.id)
    ))
  );

COMMIT;

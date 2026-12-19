-- OPT-12 (GOZS-1657): ingresos de Cobros agregados en el servidor.
--
-- Cobros bajaba todas las páginas de `vista_pagos` del período (1 viaje en serie cada 100 pagos) para
-- dibujar el gráfico anual y sumar "semana" y "trimestre". Esta función devuelve los mismos totales
-- agrupados por (mes, categoría) y, si se pide, por día: 1 viaje, unos 4 KB.
--
-- Reglas (las mismas del cliente, `src/lib/kpi-anual.ts` y `mapearCobrosDataset`):
--   * Solo pagos CONFIRMADO. Monto: monto_cobrado (o monto).
--   * Fecha: día civil AR de coalesce(confirmado_at, created_at). Filtra y agrupa por esa fecha.
--   * Categoría: BOXEO si la actividad es BOXEO/BOX o el nombre del plan contiene BOX; si no, FUNCIONAL
--     si la actividad es FUNCIONAL o el nombre contiene FUNCIONAL; si no, RUTINAS. Actividad:
--     contrataciones.actividad, o RUTINAS si tipo_servicio = ASESORIA_ONLINE. Nombre: plan o "Membresía".
--
-- SECURITY INVOKER: aplica la RLS de pagos, contrataciones y planes_membresia, igual que vista_pagos
-- (un entrenador sin acceso financiero recibe `meses: []`). Sin tablas ni índices nuevos.
--
-- Contrato:
--   kpi_ingresos_mensuales(p_desde date, p_hasta date, p_detalle_dias_desde date DEFAULT NULL) ->
--     { desde, hasta, anio_ultimo_pago,
--       meses: [{ mes, categoria, total, cantidad, cantidad_positivos }],
--       dias:  [{ dia, total, cantidad }] }          -- dias solo desde p_detalle_dias_desde
--   p_desde y p_hasta incluidos (días civiles AR).
-- Idempotente: CREATE OR REPLACE.

BEGIN;

CREATE OR REPLACE FUNCTION public.kpi_ingresos_mensuales(
  p_desde date,
  p_hasta date,
  p_detalle_dias_desde date DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH pagos_periodo AS (
    SELECT
      p.id,
      p.created_at,
      (coalesce(p.confirmado_at, p.created_at) AT TIME ZONE 'America/Argentina/Buenos_Aires')::date AS dia,
      coalesce(p.monto_cobrado, p.monto) AS monto,
      upper(btrim(coalesce(
        c.actividad::text,
        CASE WHEN c.tipo_servicio::text = 'ASESORIA_ONLINE' THEN 'RUTINAS' END,
        ''
      ))) AS act,
      upper(btrim(coalesce(pm.nombre, 'Membresía'))) AS serv
    FROM public.pagos p
    LEFT JOIN public.contrataciones c ON c.id = p.contratacion_id
    LEFT JOIN public.planes_membresia pm ON pm.id = c.plan_membresia_id
    WHERE p.estado = 'CONFIRMADO'
      AND coalesce(p.confirmado_at, p.created_at)
        >= (p_desde::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
      AND coalesce(p.confirmado_at, p.created_at)
        < ((p_hasta + 1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
  ),
  categorizados AS (
    SELECT
      id,
      created_at,
      dia,
      monto,
      CASE
        WHEN act IN ('BOXEO', 'BOX') OR strpos(serv, 'BOX') > 0 THEN 'BOXEO'
        WHEN act = 'FUNCIONAL' OR strpos(serv, 'FUNCIONAL') > 0 THEN 'FUNCIONAL'
        ELSE 'RUTINAS'
      END AS categoria
    FROM pagos_periodo
  ),
  meses AS (
    SELECT
      date_trunc('month', dia)::date AS mes,
      categoria,
      sum(monto) AS total,
      count(*) AS cantidad,
      count(*) FILTER (WHERE monto > 0) AS cantidad_positivos
    FROM categorizados
    GROUP BY 1, 2
  ),
  dias AS (
    SELECT dia, sum(monto) AS total, count(*) AS cantidad
    FROM categorizados
    WHERE p_detalle_dias_desde IS NOT NULL AND dia >= p_detalle_dias_desde
    GROUP BY dia
  )
  SELECT jsonb_build_object(
    'desde', p_desde,
    'hasta', p_hasta,
    -- Año del gráfico: el del pago creado más recientemente (el cliente tomaba el primero de la lista
    -- ordenada por created_at desc).
    'anio_ultimo_pago', (
      SELECT extract(year FROM c.dia)::int
      FROM categorizados c
      ORDER BY c.created_at DESC, c.id DESC
      LIMIT 1
    ),
    'meses', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
        'mes', m.mes,
        'categoria', m.categoria,
        'total', m.total,
        'cantidad', m.cantidad,
        'cantidad_positivos', m.cantidad_positivos
      ) ORDER BY m.mes, m.categoria)
      FROM meses m
    ), '[]'::jsonb),
    'dias', coalesce((
      SELECT jsonb_agg(jsonb_build_object('dia', d.dia, 'total', d.total, 'cantidad', d.cantidad) ORDER BY d.dia)
      FROM dias d
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.kpi_ingresos_mensuales(date, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.kpi_ingresos_mensuales(date, date, date) TO authenticated, service_role;

COMMENT ON FUNCTION public.kpi_ingresos_mensuales(date, date, date) IS
  'OPT-12 (GOZS-1657): ingresos confirmados por (mes, categoría) y por día, con la RLS del usuario (SECURITY INVOKER).';

COMMIT;

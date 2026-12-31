-- ============================================================================
-- Métricas · «Alumnos que siguen»: permanencia de las altas de un mes, mes a mes.
-- Archivo: supabase/migrations/20261231268000_metricas_permanencia_cohorte.sql
-- Idempotente (CREATE OR REPLACE + REVOKE/GRANT). No crea tablas ni toca funciones existentes.
--
-- public.obtener_permanencia_cohortes(p_actividad) devuelve una fila chica por cohorte: los 12
-- últimos meses CERRADOS de alta (el mes en curso todavía suma altas y no entra), cada uno con
-- sus altas y cuántos siguen al cierre de cada uno de los meses siguientes ya cerrados, hasta 6.
--
-- Definiciones (calendario del gimnasio, America/Argentina/Buenos_Aires):
--   - Alta: el alumno entra a la cohorte del mes de perfiles.created_at.
--   - «Sigue» en el mes k: no estaba dado de baja al cierre del mes k después del alta. Dado de
--     baja = membresía INACTIVA o BAJA con fecha_baja, el mismo criterio que
--     obtener_kpis_negocio y obtener_metricas_retencion.
--   - meses_cumplidos: meses ya cerrados después del alta (0 a 6). `siguen` trae un conteo por
--     cada uno; una cohorte con menos de 6 es incompleta y la pantalla lo dice.
--
-- Límites del dato (no hay foto mensual de membresías; se revisaron todas las tablas):
--   - perfiles.fecha_baja es el estado ACTUAL. La reactivación la borra
--     (fn_sellar_fecha_baja_administrativa): quien se fue y volvió cuenta como que siguió.
--   - La actividad del filtro también es la de hoy (private.directorio_alumnos_resumen), no la
--     que tenía en el alta.
--   - Una persona movida a otra organización deja de contar en la cohorte de la anterior.
--
-- Seguridad:
--   - SECURITY INVOKER, como obtener_alumnos_estancados: lee perfiles con la RLS de quien
--     llama. La RESTRICTIVE por organización (ADR-008 §2.4) impide ver otra organización.
--   - Además filtra la cartera de forma explícita, como obtener_kpis_negocio (GOZS-1768): el
--     head coach cuenta toda su organización; el coach, solo sus asignados (titular o apoyo;
--     su propia fila no cuenta aunque también entrene). Un alumno recibe 42501.
--   - No recibe fechas, rol ni organización del cliente: los deriva de la sesión y de now().
--     p_actividad es una lista cerrada (NULL = todas).
--   - La actividad sale de private.leer_directorio_alumnos_seguro(), que ya enmascara las
--     actividades derivadas de contrataciones a quien no ve finanzas (GOZS-1412).
--   - Identidad por private.uid_actual() (GOZS-1826: nada de auth.uid() directo).
--
-- Rollback: DROP FUNCTION IF EXISTS public.obtener_permanencia_cohortes(text);
-- ============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.obtener_permanencia_cohortes(p_actividad text DEFAULT NULL)
RETURNS TABLE (cohorte date, meses_cumplidos integer, altas integer, siguen integer[])
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_tz CONSTANT text := 'America/Argentina/Buenos_Aires';
  v_uid uuid := private.uid_actual();
  v_rol public.rol_organizacion := private.mi_rol_org();
  v_todo boolean;
  v_mes_actual date;      -- primer día del mes en curso
  v_desde date;           -- primer día de la cohorte más vieja (12 meses cerrados)
  v_desde_ts timestamptz; -- los mismos límites como instante, para comparar created_at sin transformarla
  v_hasta_ts timestamptz;
  v_ids uuid[];           -- alumnos con la actividad pedida (solo si se filtra)
BEGIN
  IF v_uid IS NULL OR v_rol IS NULL OR v_rol NOT IN ('HEAD_COACH', 'COACH') THEN
    RAISE EXCEPTION 'Solo un head coach o un coach puede consultar la permanencia de alumnos'
      USING ERRCODE = '42501';
  END IF;
  IF p_actividad IS NOT NULL AND p_actividad NOT IN ('FUNCIONAL', 'BOXEO', 'RUTINAS') THEN
    RAISE EXCEPTION 'Actividad inválida: se espera FUNCIONAL, BOXEO, RUTINAS o NULL (todas)'
      USING ERRCODE = '22023';
  END IF;

  v_todo := v_rol = 'HEAD_COACH';
  v_mes_actual := date_trunc('month', now() AT TIME ZONE v_tz)::date;
  v_desde := (v_mes_actual - interval '12 months')::date;
  v_desde_ts := v_desde::timestamp AT TIME ZONE v_tz;
  v_hasta_ts := v_mes_actual::timestamp AT TIME ZONE v_tz;

  IF p_actividad IS NOT NULL THEN
    SELECT COALESCE(array_agg(d.alumno_id), ARRAY[]::uuid[]) INTO v_ids
    FROM private.leer_directorio_alumnos_seguro() d
    WHERE p_actividad = ANY (d.actividades);
  END IF;

  RETURN QUERY
  WITH meses AS (
    -- g.i = 0 es la cohorte más vieja; la 11 es el mes anterior al actual (0 meses cumplidos).
    SELECT (v_desde + make_interval(months => g.i))::date AS inicio,
           LEAST(6, 11 - g.i) AS cumplidos
    FROM generate_series(0, 11) AS g(i)
  ),
  cartera AS (
    SELECT date_trunc('month', p.created_at AT TIME ZONE v_tz)::date AS inicio,
           CASE
             WHEN p.estado_membresia IN ('INACTIVA', 'BAJA') AND p.fecha_baja IS NOT NULL
               THEN (p.fecha_baja AT TIME ZONE v_tz)::date
           END AS baja
    FROM public.perfiles p
    WHERE public.es_alumno(p.rol, p.tambien_entrena)
      AND (v_todo OR p.profesor_asignado_id = v_uid OR p.profesor_apoyo_id = v_uid)
      AND p.created_at >= v_desde_ts
      AND p.created_at < v_hasta_ts
      AND (p_actividad IS NULL OR p.id = ANY (v_ids))
  ),
  conteos AS (
    -- Sigue en el mes k quien no tiene baja o la tiene después del cierre de ese mes
    -- (el cierre del mes k es el primer día del mes k + 1 desde el alta).
    SELECT c.inicio,
           count(*) AS n,
           count(*) FILTER (WHERE c.baja IS NULL OR c.baja >= (c.inicio + interval '2 months')::date) AS s1,
           count(*) FILTER (WHERE c.baja IS NULL OR c.baja >= (c.inicio + interval '3 months')::date) AS s2,
           count(*) FILTER (WHERE c.baja IS NULL OR c.baja >= (c.inicio + interval '4 months')::date) AS s3,
           count(*) FILTER (WHERE c.baja IS NULL OR c.baja >= (c.inicio + interval '5 months')::date) AS s4,
           count(*) FILTER (WHERE c.baja IS NULL OR c.baja >= (c.inicio + interval '6 months')::date) AS s5,
           count(*) FILTER (WHERE c.baja IS NULL OR c.baja >= (c.inicio + interval '7 months')::date) AS s6
    FROM cartera c
    GROUP BY c.inicio
  )
  SELECT m.inicio,
         m.cumplidos,
         COALESCE(c.n, 0)::integer,
         (ARRAY[COALESCE(c.s1, 0), COALESCE(c.s2, 0), COALESCE(c.s3, 0),
                COALESCE(c.s4, 0), COALESCE(c.s5, 0), COALESCE(c.s6, 0)]::integer[])[1:m.cumplidos]
  FROM meses m
  LEFT JOIN conteos c ON c.inicio = m.inicio
  ORDER BY m.inicio;
END;
$$;

COMMENT ON FUNCTION public.obtener_permanencia_cohortes(text) IS
  'Métricas · «Alumnos que siguen»: por cada uno de los 12 últimos meses cerrados de alta, las altas y cuántos siguen (sin baja) al cierre de cada mes siguiente ya cerrado, hasta 6. SECURITY INVOKER + cartera explícita: head coach toda su organización, coach solo sus asignados (titular o apoyo). Límite: fecha_baja es el estado actual (quien se fue y volvió cuenta como que siguió) y la actividad del filtro es la de hoy.';

REVOKE ALL ON FUNCTION public.obtener_permanencia_cohortes(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_permanencia_cohortes(text) TO authenticated, service_role;

COMMIT;

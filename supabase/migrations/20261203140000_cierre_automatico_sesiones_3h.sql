-- ============================================================================
-- GOZSter: Cierre automático de sesiones EN_CURSO tras 3 h sin series
-- Archivo: supabase/migrations/20261203140000_cierre_automatico_sesiones_3h.sql
-- Multica Issue: GOZS-1075 (Padre: GOZS-1073, Refs #808)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- 1) registro_sesiones.cierre_automatico (BOOLEAN NOT NULL DEFAULT false): la
--    escribe el cliente (cola offline) o esta función; enviar-push la lee para
--    agregar la leyenda «Cierre automático tras 3 horas de inactividad».
-- 2) cerrar_sesiones_inactivas(): pasa a COMPLETADA toda sesión EN_CURSO con al
--    menos una serie completada cuya última serie tenga >= 3 h. finalizada_at =
--    última serie; duracion_minutos = primera → última serie en [0, 480].
--    Los triggers de COMPLETADA (volumen, ultimo_entreno_at, push al coach)
--    se disparan normalmente.
-- 3) reclamar_push_pendientes(): devuelve además cierre_automatico de la sesión.
-- 4) Backfill de sesiones huérfanas en DEV/PROD SIN push al coach (se borran
--    de push_cola solo las filas generadas por este backfill, antes del COMMIT).
-- 5) pg_cron 'gozster_cerrar_sesiones_inactivas' cada 15 minutos (se omite con
--    NOTICE si pg_cron no existe, p. ej. PGlite en tests).
-- ============================================================================

BEGIN;

-- 1. Columna de marca
ALTER TABLE public.registro_sesiones
  ADD COLUMN IF NOT EXISTS cierre_automatico BOOLEAN NOT NULL DEFAULT false;

-- 2. Función de cierre (devuelve las sesiones cerradas en esta ejecución)
CREATE OR REPLACE FUNCTION public.cerrar_sesiones_inactivas()
RETURNS TABLE (sesion_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  RETURN QUERY
  WITH actividad AS (
    SELECT rs.sesion_id AS sid,
           MIN(COALESCE(rs.updated_at, rs.created_at)) AS primera_serie_at,
           MAX(COALESCE(rs.updated_at, rs.created_at)) AS ultima_serie_at
    FROM public.registro_series rs
    JOIN public.registro_sesiones s ON s.id = rs.sesion_id
    WHERE s.estado = 'EN_CURSO'
      AND rs.completada = true
    GROUP BY rs.sesion_id
    HAVING MAX(COALESCE(rs.updated_at, rs.created_at)) <= now() - INTERVAL '3 hours'
  )
  UPDATE public.registro_sesiones s
  SET estado = 'COMPLETADA',
      finalizada_at = a.ultima_serie_at,
      duracion_minutos = LEAST(480, GREATEST(0,
        ROUND(EXTRACT(EPOCH FROM (a.ultima_serie_at - a.primera_serie_at)) / 60.0)::INT)),
      cierre_automatico = true
  FROM actividad a
  WHERE s.id = a.sid
    AND s.estado = 'EN_CURSO'
  RETURNING s.id;
END;
$$;

REVOKE ALL ON FUNCTION public.cerrar_sesiones_inactivas() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cerrar_sesiones_inactivas() TO service_role;

-- 3. enviar-push necesita saber si la sesión se cerró automáticamente
DROP FUNCTION IF EXISTS public.reclamar_push_pendientes(INT);
CREATE FUNCTION public.reclamar_push_pendientes(p_limite INT DEFAULT 100)
RETURNS TABLE (id UUID, destinatario_id UUID, tipo TEXT, cierre_automatico BOOLEAN)
LANGUAGE sql
SET search_path = public, pg_temp
AS $$
  UPDATE public.push_cola c
  SET enviado_at = now()
  WHERE c.id IN (
    SELECT p.id FROM public.push_cola p
    WHERE p.enviado_at IS NULL
    ORDER BY p.created_at
    LIMIT GREATEST(p_limite, 0)
    FOR UPDATE SKIP LOCKED
  )
  RETURNING c.id, c.destinatario_id, c.tipo,
    COALESCE((SELECT s.cierre_automatico FROM public.registro_sesiones s WHERE s.id = c.sesion_id), false);
$$;

REVOKE ALL ON FUNCTION public.reclamar_push_pendientes(INT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reclamar_push_pendientes(INT) TO service_role;

-- 4. Backfill histórico sin spam: cerrar huérfanas y descartar su push pendiente
DO $$
DECLARE
  v_ids UUID[];
BEGIN
  SELECT COALESCE(array_agg(c.sesion_id), '{}') INTO v_ids
  FROM public.cerrar_sesiones_inactivas() c;

  DELETE FROM public.push_cola
  WHERE tipo = 'SESION_COMPLETADA'
    AND enviado_at IS NULL
    AND sesion_id = ANY (v_ids);

  RAISE NOTICE 'GOZS-1075 backfill: % sesiones EN_CURSO huérfanas cerradas sin push', cardinality(v_ids);
END;
$$;

-- 5. Agenda pg_cron cada 15 minutos (idempotente: unschedule previo)
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;

  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'gozster_cerrar_sesiones_inactivas';

  PERFORM cron.schedule(
    'gozster_cerrar_sesiones_inactivas',
    '*/15 * * * *',
    'SELECT count(*) FROM public.cerrar_sesiones_inactivas()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): agendar cerrar_sesiones_inactivas a mano', SQLERRM;
END;
$$;

COMMIT;

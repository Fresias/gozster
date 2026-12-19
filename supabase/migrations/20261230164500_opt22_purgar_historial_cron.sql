-- ============================================================================
-- GOZS-1645 (OPT-22): retención de 7 días del historial de pg_cron.
-- cron.job_run_details crecía sin tope (~1.540 filas/día, ~100 MB/año; el job de
-- cada minuto aporta el 93 %). Un job diario borra las corridas de más de p_dias.
-- Idempotente; sin pg_cron (PGlite, local) la función devuelve 0 y no se agenda.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;

-- coalesce(end_time, start_time): una corrida colgada en 'running' (end_time nulo)
-- también se purga por su inicio; con solo end_time quedaría para siempre.
CREATE OR REPLACE FUNCTION private.purgar_historial_cron(p_dias integer DEFAULT 7)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_borradas integer;
BEGIN
  IF to_regclass('cron.job_run_details') IS NULL THEN
    RETURN 0;
  END IF;

  DELETE FROM cron.job_run_details d
  WHERE coalesce(d.end_time, d.start_time)
        < now() - make_interval(days => greatest(coalesce(p_dias, 7), 1));
  GET DIAGNOSTICS v_borradas = ROW_COUNT;
  RETURN v_borradas;
END;
$$;

REVOKE ALL ON FUNCTION private.purgar_historial_cron(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.purgar_historial_cron(integer) TO service_role;

DO $$
BEGIN
  IF to_regclass('cron.job') IS NULL THEN
    RAISE NOTICE 'pg_cron no disponible: agendar gozster_purgar_historial_cron a mano';
    RETURN;
  END IF;

  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'gozster_purgar_historial_cron';

  PERFORM cron.schedule(
    'gozster_purgar_historial_cron',
    '30 4 * * *',
    'SELECT private.purgar_historial_cron()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): agendar gozster_purgar_historial_cron a mano', SQLERRM;
END;
$$;

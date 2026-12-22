-- ============================================================================
-- GOZS-1709: el resumen del directorio se recalcula a las 00:00 de Argentina.
--
-- `private.directorio_alumnos_resumen.cuota` depende de la fecha de hoy en
-- Argentina, pero el job corría a las 06:45 UTC (03:45 AR): de 00:00 a 03:45
-- `vista_alumnos.cuota` iba un día atrasada respecto de `v_estado_alumno`.
--
-- Horario nuevo: 03:00 UTC = 00:00 AR (UTC-3, sin horario de verano). Reemplaza
-- al de 20261229020000. No depende del orden con los otros jobs:
--   * `gozster_job_diario_contrataciones` (06:05 UTC) escribe `contrataciones` y
--     `cobros`, y los triggers `trg_dir_*` recalculan a los alumnos afectados.
--   * `gozster_reconciliar_marcas` (06:40 UTC) solo toca tablas de marcas, que el
--     resumen no lee.
--
-- Idempotente: `cron.schedule` con nombre reprograma el job si ya existe. Sin
-- pg_cron (PGlite, local) no se agenda.
-- ============================================================================

BEGIN;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.schedule(
      'gozster_reconciliar_directorio_alumnos',
      '0 3 * * *',
      $cron$SELECT private.reconciliar_directorio_alumnos();$cron$
    );
  END IF;
END $$;

COMMENT ON FUNCTION private.reconciliar_directorio_alumnos() IS
  'GOZS-1541/1709: recálculo completo de private.directorio_alumnos_resumen. Job pg_cron gozster_reconciliar_directorio_alumnos a las 03:00 UTC (00:00 de Argentina), cuando cambia el día que define la cuota.';

-- Si esto se aplica entre las 00:00 y las 03:45 AR, la corrida vieja de hoy ya no
-- ocurre y la nueva recién es mañana: se recalcula ahora para no saltear el día.
SELECT private.reconciliar_directorio_alumnos();

COMMIT;

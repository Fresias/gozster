-- ============================================================================
-- GOZS-1064 (GH #787): guarda de plausibilidad para registro_sesiones.duracion_minutos
-- 1) Saneamiento previo genérico y seguro (DEV y PROD): valores anómalos
--    (> 480 min o < 0) pasan a NULL sin borrar sesiones ni hardcodear usuarios.
-- 2) Reemplazo idempotente del CHECK previo sobre duracion_minutos por
--    chk_registro_sesiones_duracion_plausible: NULL o [0, 480] (máx. 8 horas).
-- Migración estrictamente append-only e idempotente.
-- ============================================================================

BEGIN;

-- 1. Saneamiento previo genérico para que el CHECK nunca falle ante filas históricas anómalas
UPDATE public.registro_sesiones
SET duracion_minutos = NULL
WHERE duracion_minutos > 480
   OR duracion_minutos < 0;

-- 2. Reemplazar de forma idempotente el CHECK anterior sobre duracion_minutos y aplicar la guarda [0, 480]
DO $$
DECLARE
  v_con RECORD;
  v_attnum SMALLINT;
BEGIN
  SELECT a.attnum
  INTO v_attnum
  FROM pg_attribute a
  WHERE a.attrelid = 'public.registro_sesiones'::regclass
    AND a.attname = 'duracion_minutos'
    AND NOT a.attisdropped;

  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    WHERE c.conrelid = 'public.registro_sesiones'::regclass
      AND c.contype = 'c'
      AND c.conname <> 'chk_registro_sesiones_duracion_plausible'
      AND c.conkey = ARRAY[v_attnum]
  LOOP
    EXECUTE format(
      'ALTER TABLE public.registro_sesiones DROP CONSTRAINT IF EXISTS %I',
      v_con.conname
    );
  END LOOP;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.registro_sesiones'::regclass
      AND conname = 'chk_registro_sesiones_duracion_plausible'
  ) THEN
    ALTER TABLE public.registro_sesiones
      ADD CONSTRAINT chk_registro_sesiones_duracion_plausible
      CHECK (duracion_minutos IS NULL OR (duracion_minutos >= 0 AND duracion_minutos <= 480));
  END IF;
END;
$$;

COMMIT;

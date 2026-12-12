-- ============================================================================
-- GOZS-1436 (T-03, ADR-006): registro propio de Web Vitals (DEC-4, sin Speed Insights).
-- 1) Tabla public.web_vitals SIN user_id ni ningún dato personal: superficie, ruta normalizada
--    (sin query ni ids; los CHECK lo imponen también en la base), métrica, valor, rating,
--    tipo de navegación, SHA del build y created_at.
-- 2) RLS: INSERT solo para authenticated; ningún cliente puede leer (sin SELECT).
-- 3) Retención de 90 días: public.purgar_web_vitals() + pg_cron diario (se omite con
--    NOTICE si pg_cron no existe, p. ej. PGlite en tests).
-- Idempotente.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.web_vitals (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  superficie TEXT NOT NULL
    CONSTRAINT web_vitals_superficie CHECK (superficie IN ('studio', 'athlete')),
  ruta TEXT NOT NULL
    CONSTRAINT web_vitals_ruta CHECK (
      char_length(ruta) BETWEEN 1 AND 200
      AND left(ruta, 1) = '/'
      AND strpos(ruta, '?') = 0
      AND strpos(ruta, '#') = 0
      AND ruta !~* '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
    ),
  metrica TEXT NOT NULL
    CONSTRAINT web_vitals_metrica CHECK (metrica IN ('LCP', 'INP', 'TTFB', 'CLS')),
  valor DOUBLE PRECISION NOT NULL
    CONSTRAINT web_vitals_valor CHECK (valor >= 0 AND valor < 600000),
  rating TEXT
    CONSTRAINT web_vitals_rating CHECK (rating IN ('good', 'needs-improvement', 'poor')),
  tipo_navegacion TEXT
    CONSTRAINT web_vitals_tipo_navegacion CHECK (char_length(tipo_navegacion) <= 32),
  build_sha TEXT
    CONSTRAINT web_vitals_build_sha CHECK (char_length(build_sha) <= 64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.web_vitals IS
  'GOZS-1436: Web Vitals de usuarios reales (RUM). Sin datos personales. Retención 90 días.';

-- La purga y las lecturas de M-06 filtran por fecha.
CREATE INDEX IF NOT EXISTS web_vitals_created_at_idx ON public.web_vitals (created_at);

ALTER TABLE public.web_vitals ENABLE ROW LEVEL SECURITY;

-- Solo INSERT para authenticated; anon y authenticated no leen, no editan ni borran.
REVOKE ALL ON public.web_vitals FROM PUBLIC, anon, authenticated;
GRANT INSERT ON public.web_vitals TO authenticated;

DROP POLICY IF EXISTS web_vitals_insert_authenticated ON public.web_vitals;
CREATE POLICY web_vitals_insert_authenticated
  ON public.web_vitals
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) IS NOT NULL);

-- Retención: borra lo que tiene más de 90 días y devuelve cuántas filas borró.
CREATE OR REPLACE FUNCTION public.purgar_web_vitals()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  borradas INTEGER;
BEGIN
  DELETE FROM public.web_vitals WHERE created_at < now() - interval '90 days';
  GET DIAGNOSTICS borradas = ROW_COUNT;
  RETURN borradas;
END;
$$;

REVOKE ALL ON FUNCTION public.purgar_web_vitals() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;

  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname = 'gozster_purgar_web_vitals';

  PERFORM cron.schedule(
    'gozster_purgar_web_vitals',
    '23 4 * * *',
    'SELECT public.purgar_web_vitals()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): agendar purgar_web_vitals a mano', SQLERRM;
END;
$$;

COMMIT;

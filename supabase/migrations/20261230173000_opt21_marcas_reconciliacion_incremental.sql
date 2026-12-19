-- ============================================================================
-- GOZS-1650 (OPT-21): reconciliación de marcas incremental con marca de agua.
-- La reconciliación nocturna de private.marcas_alumno_ejercicio (GOZS-1452) recalculaba todos los
-- pares (alumno, ejercicio) y su costo crecía con el historial completo de series. Ahora:
--   * todas las noches (03:40 de Buenos Aires) corre la incremental: solo los pares con actividad
--     desde la última corrida que terminó bien, menos un margen de 1 hora;
--   * los domingos (04:10 de Buenos Aires) corre la completa (decisión de Gabriel: semanal);
--   * las dos se pueden disparar a mano con service_role:
--       SELECT * FROM private.marcas_reconciliar();               -- completa
--       SELECT * FROM private.marcas_reconciliar_incremental();   -- incremental
-- No cambia qué es una marca ni la regla de comparación ni los triggers: reutiliza
-- private.marcas_calcular_par, private.marcas_comparable, private.marcas_guardar y
-- private.marcas_bloquear_alumno tal como están. Idempotente.
-- ============================================================================

CREATE SCHEMA IF NOT EXISTS private;

-- 1. Estado de la reconciliacion (una sola fila) ---------------------------------------------------
CREATE TABLE IF NOT EXISTS private.marcas_reconciliacion_estado (
  unica boolean PRIMARY KEY DEFAULT true CHECK (unica),
  -- Marca de agua: inicio de la ultima corrida (incremental o completa) que termino bien.
  desde timestamptz,
  incremental_at timestamptz,
  incremental_diferencias integer,
  completa_at timestamptz,
  completa_diferencias integer
);

ALTER TABLE private.marcas_reconciliacion_estado ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.marcas_reconciliacion_estado FROM PUBLIC, anon, authenticated;
GRANT SELECT ON private.marcas_reconciliacion_estado TO service_role;

-- La rama "resumen escrito hace poco" del alcance incremental filtra por esta columna.
CREATE INDEX IF NOT EXISTS idx_marcas_alumno_ejercicio_actualizado_at
  ON private.marcas_alumno_ejercicio (actualizado_at);

-- 2. Nucleo comun: reconcilia los pares del alcance pedido -----------------------------------------
-- p_desde NULL: todos los pares (lo que hace hoy private.marcas_reconciliar).
-- p_desde con valor: solo los pares (alumno, ejercicio) con actividad desde ese instante:
--   a) series escritas o editadas (registro_series.updated_at; el trigger handle_updated_at lo fija
--      en el servidor en cada UPDATE y el DEFAULT now() en cada INSERT),
--   b) series de sesiones tocadas (cambio de estado o de fecha: registro_sesiones.updated_at),
--   c) resumenes que los triggers escribieron (marcas_alumno_ejercicio.actualizado_at); cubre los
--      borrados de series, que no dejan fila con updated_at.
-- El cuerpo del bucle es el de la funcion actual, sin cambios.
CREATE OR REPLACE FUNCTION private.marcas_reconciliar_alcance(p_desde timestamptz, p_corregir boolean DEFAULT true)
RETURNS TABLE (alumno_id uuid, ejercicio_id uuid, tipo text, guardada jsonb, calculada jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  p record;
  c private.marcas_alumno_ejercicio;
  g private.marcas_alumno_ejercicio;
  v_hay boolean;
  v_tipo text;
  v_intento integer;
BEGIN
  FOR p IN
    SELECT x.a, x.e FROM (
      SELECT s.alumno_id AS a, s.ejercicio_id AS e
      FROM public.registro_series s
      WHERE p_desde IS NULL OR s.updated_at >= p_desde
      UNION
      SELECT s.alumno_id, s.ejercicio_id
      FROM public.registro_sesiones se
      JOIN public.registro_series s ON s.sesion_id = se.id
      WHERE p_desde IS NOT NULL AND se.updated_at >= p_desde
      UNION
      SELECT m.alumno_id, m.ejercicio_id
      FROM private.marcas_alumno_ejercicio m
      WHERE p_desde IS NULL OR m.actualizado_at >= p_desde
    ) x
    ORDER BY x.a, x.e
  LOOP
    -- Primera pasada sin lock; si difiere y hay que corregir, se repite bajo el lock del alumno.
    FOR v_intento IN 1 .. CASE WHEN p_corregir THEN 2 ELSE 1 END LOOP
      IF v_intento = 2 THEN
        PERFORM private.marcas_bloquear_alumno(p.a);
      END IF;
      c := private.marcas_calcular_par(p.a, p.e);
      SELECT * INTO g FROM private.marcas_alumno_ejercicio m WHERE m.alumno_id = p.a AND m.ejercicio_id = p.e;
      v_hay := FOUND;
      v_tipo := CASE
        WHEN c.ultima_serie_id IS NULL AND c.mejor_serie_id IS NULL THEN CASE WHEN v_hay THEN 'sobrante' END
        WHEN NOT v_hay THEN 'faltante'
        WHEN private.marcas_comparable(g) IS DISTINCT FROM private.marcas_comparable(c) THEN 'distinta'
      END;
      EXIT WHEN v_tipo IS NULL;
    END LOOP;
    CONTINUE WHEN v_tipo IS NULL;

    alumno_id := p.a;
    ejercicio_id := p.e;
    tipo := v_tipo;
    guardada := CASE WHEN v_hay THEN private.marcas_comparable(g) END;
    calculada := CASE WHEN v_tipo <> 'sobrante' THEN private.marcas_comparable(c) END;
    RETURN NEXT;

    IF p_corregir THEN
      INSERT INTO private.marcas_reconciliacion (alumno_id, ejercicio_id, tipo, guardada, calculada)
      VALUES (p.a, p.e, v_tipo, guardada, calculada);
      PERFORM private.marcas_guardar(c);
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_reconciliar_alcance(timestamptz, boolean) FROM PUBLIC, anon, authenticated;

-- 3. Completa: misma firma y mismo resultado que hoy; ademas mueve la marca de agua ---------------
CREATE OR REPLACE FUNCTION private.marcas_reconciliar(p_corregir boolean DEFAULT true)
RETURNS TABLE (alumno_id uuid, ejercicio_id uuid, tipo text, guardada jsonb, calculada jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inicio timestamptz := clock_timestamp();
  v_dif integer := 0;
BEGIN
  FOR alumno_id, ejercicio_id, tipo, guardada, calculada IN
    SELECT r.alumno_id, r.ejercicio_id, r.tipo, r.guardada, r.calculada
    FROM private.marcas_reconciliar_alcance(NULL, p_corregir) r
  LOOP
    v_dif := v_dif + 1;
    RETURN NEXT;
  END LOOP;

  IF p_corregir THEN
    INSERT INTO private.marcas_reconciliacion_estado AS e (unica, desde, completa_at, completa_diferencias)
    VALUES (true, v_inicio, clock_timestamp(), v_dif)
    ON CONFLICT (unica) DO UPDATE SET
      desde = EXCLUDED.desde,
      completa_at = EXCLUDED.completa_at,
      completa_diferencias = EXCLUDED.completa_diferencias;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_reconciliar(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.marcas_reconciliar(boolean) TO service_role;

-- 4. Incremental: desde la marca de agua menos un margen -------------------------------------------
-- El margen cubre las transacciones que estaban abiertas cuando empezo la corrida anterior: su
-- updated_at es el now() de su inicio y puede ser anterior a la marca. Repetir pares es inocuo.
-- Sin marca de agua (primera corrida) hace una reconciliacion completa.
-- p_desde solo existe para pruebas y para reprocesar a mano un periodo.
CREATE OR REPLACE FUNCTION private.marcas_reconciliar_incremental(
  p_corregir boolean DEFAULT true,
  p_margen interval DEFAULT interval '1 hour',
  p_desde timestamptz DEFAULT NULL
)
RETURNS TABLE (alumno_id uuid, ejercicio_id uuid, tipo text, guardada jsonb, calculada jsonb)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_inicio timestamptz := clock_timestamp();
  v_desde timestamptz;
  v_dif integer := 0;
BEGIN
  v_desde := coalesce(p_desde, (SELECT e.desde - p_margen FROM private.marcas_reconciliacion_estado e));

  IF v_desde IS NULL THEN
    RETURN QUERY SELECT * FROM private.marcas_reconciliar(p_corregir);
    RETURN;
  END IF;

  FOR alumno_id, ejercicio_id, tipo, guardada, calculada IN
    SELECT r.alumno_id, r.ejercicio_id, r.tipo, r.guardada, r.calculada
    FROM private.marcas_reconciliar_alcance(v_desde, p_corregir) r
  LOOP
    v_dif := v_dif + 1;
    RETURN NEXT;
  END LOOP;

  IF p_corregir AND p_desde IS NULL THEN
    UPDATE private.marcas_reconciliacion_estado e SET
      desde = v_inicio,
      incremental_at = clock_timestamp(),
      incremental_diferencias = v_dif;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION private.marcas_reconciliar_incremental(boolean, interval, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.marcas_reconciliar_incremental(boolean, interval, timestamptz) TO service_role;

-- 5. Crons: incremental todas las noches, completa una vez por semana -----------------------------
-- Mismo patrón que 20261217120000_marcas_incrementales.sql. Se omite con NOTICE si pg_cron no
-- existe (PGlite, local).
DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron;

  PERFORM cron.unschedule(jobid)
  FROM cron.job
  WHERE jobname IN ('gozster_reconciliar_marcas', 'gozster_reconciliar_marcas_completa');

  -- Mismo nombre y misma hora que hoy (03:40 de Buenos Aires): ahora corre la incremental.
  PERFORM cron.schedule(
    'gozster_reconciliar_marcas',
    '40 6 * * *',
    'SELECT count(*) FROM private.marcas_reconciliar_incremental()'
  );

  -- Completa: domingos 04:10 de Buenos Aires. Lejos de los otros jobs diarios (04:23 a 06:45 UTC).
  PERFORM cron.schedule(
    'gozster_reconciliar_marcas_completa',
    '10 7 * * 0',
    'SELECT count(*) FROM private.marcas_reconciliar()'
  );
EXCEPTION WHEN OTHERS THEN
  RAISE NOTICE 'pg_cron no disponible (%): agendar las dos reconciliaciones a mano', SQLERRM;
END;
$$;

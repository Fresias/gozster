-- ============================================================================
-- GOZS-1590: la disposición del canvas de la ficha del alumno persiste por entrenador en la DB.
--
-- Hasta ahora vivía solo en localStorage (`gozster_canvas_layout_v2_<coachId>`): se perdía al
-- cambiar de PC. Una fila por entrenador; vale para todos sus alumnos.
--
-- `layout` guarda la forma v2 que ya usa la ficha (leftColumn, rightColumn, order, collapsed,
-- feedRail, visible). El CHECK lo limita a un objeto chico para que no sirva de almacén libre.
--
-- `id` existe solo por el contrato del respaldo (`restaurar_filas_respaldo` usa ON CONFLICT (id));
-- la clave de negocio es `entrenador_id` (UNIQUE, destino del upsert).
--
-- RLS: cada usuario lee, crea y actualiza solo su propia fila. Sin DELETE ni acceso para `anon`.
-- Idempotente.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.canvas_layout_entrenador (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entrenador_id uuid NOT NULL UNIQUE REFERENCES auth.users (id) ON DELETE CASCADE,
  layout jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT canvas_layout_entrenador_layout_objeto_chico
    CHECK (jsonb_typeof(layout) = 'object' AND pg_column_size(layout) <= 8192)
);

COMMENT ON TABLE public.canvas_layout_entrenador IS
  'GOZS-1590: disposición del canvas de la ficha del alumno, una fila por entrenador.';

ALTER TABLE public.canvas_layout_entrenador ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.canvas_layout_entrenador FROM anon;
REVOKE ALL ON public.canvas_layout_entrenador FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.canvas_layout_entrenador TO authenticated;

DROP POLICY IF EXISTS canvas_layout_entrenador_select ON public.canvas_layout_entrenador;
CREATE POLICY canvas_layout_entrenador_select ON public.canvas_layout_entrenador
  FOR SELECT TO authenticated
  USING (entrenador_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS canvas_layout_entrenador_insert ON public.canvas_layout_entrenador;
CREATE POLICY canvas_layout_entrenador_insert ON public.canvas_layout_entrenador
  FOR INSERT TO authenticated
  WITH CHECK (entrenador_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS canvas_layout_entrenador_update ON public.canvas_layout_entrenador;
CREATE POLICY canvas_layout_entrenador_update ON public.canvas_layout_entrenador
  FOR UPDATE TO authenticated
  USING (entrenador_id = (SELECT auth.uid()))
  WITH CHECK (entrenador_id = (SELECT auth.uid()));

-- Respaldo: la tabla nueva se suma a la lista de restaurables. Cuerpo copiado de la versión vigente
-- (20261217120000_marcas_incrementales.sql); el único cambio es 'canvas_layout_entrenador'.
CREATE OR REPLACE FUNCTION public.restaurar_filas_respaldo(p_tabla TEXT, p_filas JSONB)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_insertadas INT;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Solo service_role puede restaurar respaldos'
      USING ERRCODE = '42501';
  END IF;

  IF p_tabla NOT IN (
    'perfiles', 'ejercicios', 'ejercicios_relaciones', 'ejercicios_escaleras_progresion',
    'ejercicios_sustitutos_molestia', 'ejercicios_avisos_bloque',
    'planes_entrenamiento', 'dias_rutina',
    'ejercicios_en_rutina', 'registro_sesiones', 'registro_series', 'conversaciones',
    'mensajes', 'push_suscripciones', 'push_cola', 'alertas_entrenador',
    'alumno_historial_dolor', 'alumno_cuestionario_inicial', 'feriados', 'errores_app',
    'planes_membresia', 'planes_membresia_precios',
    'contrataciones', 'alumno_actividades', 'cobros', 'pagos',
    'auditoria_cambios', 'sustituciones_ejercicios', 'clases_horario', 'clases_fijas',
    'clases', 'clases_profesores', 'reservas', 'feedback_clase', 'logros_racha',
    'planes_compartidos', 'consentimientos_datos', 'web_vitals', 'canvas_layout_entrenador'
  ) THEN
    RAISE EXCEPTION 'Tabla no restaurable: %', p_tabla
      USING ERRCODE = '22023';
  END IF;

  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RAISE EXCEPTION 'p_filas debe ser un array JSON'
      USING ERRCODE = '22023';
  END IF;

  EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', p_tabla);
  IF p_tabla = 'registro_series' THEN
    ALTER TABLE public.registro_series ENABLE TRIGGER trg_registro_series_00_fijar_alumno;
  END IF;
  EXECUTE format(
    'INSERT INTO public.%1$I SELECT * FROM jsonb_populate_recordset(NULL::public.%1$I, $1) ON CONFLICT (id) DO NOTHING',
    p_tabla
  ) USING p_filas;
  GET DIAGNOSTICS v_insertadas = ROW_COUNT;
  EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', p_tabla);

  IF p_tabla = 'registro_series' THEN
    PERFORM private.marcas_recalcular_par(x.alumno_id, x.ejercicio_id)
    FROM (
      SELECT DISTINCT s.alumno_id, s.ejercicio_id
      FROM public.registro_series s
      WHERE s.id IN (SELECT (e ->> 'id')::uuid FROM jsonb_array_elements(p_filas) AS e)
    ) x;
  END IF;

  RETURN v_insertadas;
END;
$$;

REVOKE ALL ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) TO service_role;

COMMIT;

-- GOZS-1705: registro de sparring para alumnos de Boxeo.
--
-- Una fila por reserva de una clase de Boxeo ya iniciada: cantidad de rounds y sensación (1..5).
-- La fecha y el dueño salen de la reserva y de la clase (trigger), no del cliente: el alumno no
-- puede fechar un sparring en otro día ni cargarlo a nombre de otro.
--
-- RLS:
--   * SELECT: el alumno, lo suyo; el entrenador, lo de sus alumnos (`private.mis_alumnos()`); el admin, todo.
--   * INSERT / UPDATE: solo el alumno dueño, sobre su reserva ANOTADO de una clase BOXEO PROGRAMADA ya
--     iniciada. El entrenador no escribe (solo lectura en la ficha). Nadie borra.
-- Idempotente: IF NOT EXISTS, CREATE OR REPLACE y DROP ... IF EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS public.sparring_box (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reserva_id UUID NOT NULL UNIQUE REFERENCES public.reservas(id) ON DELETE CASCADE,
  alumno_id UUID NOT NULL REFERENCES public.perfiles(id) ON DELETE CASCADE,
  fecha TIMESTAMPTZ NOT NULL,
  rounds SMALLINT NOT NULL CHECK (rounds BETWEEN 1 AND 30),
  sensacion SMALLINT NOT NULL CHECK (sensacion BETWEEN 1 AND 5),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sparring_box_alumno_fecha ON public.sparring_box (alumno_id, fecha DESC);
CREATE INDEX IF NOT EXISTS idx_sparring_box_updated_at ON public.sparring_box (updated_at);

-- Dueño y fecha salen de la reserva, pise lo que pise el cliente. Reserva inexistente: 23503 (como la FK),
-- que la cola offline trata como rechazo permanente.
CREATE OR REPLACE FUNCTION private.sparring_box_fijar_reserva()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_alumno uuid;
  v_inicio timestamptz;
BEGIN
  SELECT r.alumno_id, c.inicio
    INTO v_alumno, v_inicio
  FROM public.reservas r
  JOIN public.clases c ON c.id = r.clase_id
  WHERE r.id = NEW.reserva_id;

  IF v_alumno IS NULL THEN
    RAISE EXCEPTION 'La reserva del sparring no existe' USING ERRCODE = '23503';
  END IF;

  NEW.alumno_id := v_alumno;
  NEW.fecha := v_inicio;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.sparring_box_fijar_reserva() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS trg_sparring_box_00_fijar_reserva ON public.sparring_box;
CREATE TRIGGER trg_sparring_box_00_fijar_reserva
  BEFORE INSERT OR UPDATE ON public.sparring_box
  FOR EACH ROW EXECUTE FUNCTION private.sparring_box_fijar_reserva();

DROP TRIGGER IF EXISTS trg_sparring_box_updated_at ON public.sparring_box;
CREATE TRIGGER trg_sparring_box_updated_at
  BEFORE UPDATE ON public.sparring_box
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.sparring_box ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sparring_box_select ON public.sparring_box;
CREATE POLICY sparring_box_select ON public.sparring_box
  FOR SELECT TO authenticated
  USING (
    alumno_id = (SELECT auth.uid())
    OR alumno_id IN (SELECT private.mis_alumnos())
    OR (SELECT private.es_admin())
  );

DROP POLICY IF EXISTS sparring_box_insert_alumno ON public.sparring_box;
CREATE POLICY sparring_box_insert_alumno ON public.sparring_box
  FOR INSERT TO authenticated
  WITH CHECK (
    alumno_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.reservas r
      JOIN public.clases c ON c.id = r.clase_id
      WHERE r.id = reserva_id
        AND r.alumno_id = (SELECT auth.uid())
        AND r.estado = 'ANOTADO'
        AND c.actividad = 'BOXEO'
        AND c.estado = 'PROGRAMADA'
        AND c.inicio <= now()
    )
  );

DROP POLICY IF EXISTS sparring_box_update_alumno ON public.sparring_box;
CREATE POLICY sparring_box_update_alumno ON public.sparring_box
  FOR UPDATE TO authenticated
  USING (alumno_id = (SELECT auth.uid()))
  WITH CHECK (
    alumno_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.reservas r
      JOIN public.clases c ON c.id = r.clase_id
      WHERE r.id = reserva_id
        AND r.alumno_id = (SELECT auth.uid())
        AND r.estado = 'ANOTADO'
        AND c.actividad = 'BOXEO'
        AND c.estado = 'PROGRAMADA'
        AND c.inicio <= now()
    )
  );

REVOKE ALL ON public.sparring_box FROM anon;
REVOKE DELETE, TRUNCATE ON public.sparring_box FROM authenticated;
GRANT SELECT, INSERT, UPDATE ON public.sparring_box TO authenticated;
GRANT ALL ON public.sparring_box TO service_role;

-- Respaldo: la tabla nueva se suma a la lista de restaurables. Cuerpo copiado de la versión vigente
-- (20261229090000_canvas_layout_entrenador.sql); el único cambio es 'sparring_box'.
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
    'planes_compartidos', 'consentimientos_datos', 'web_vitals', 'canvas_layout_entrenador',
    'sparring_box'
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

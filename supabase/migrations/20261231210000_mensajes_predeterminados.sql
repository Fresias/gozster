-- GOZS-1706: mensajes predeterminados del chat de Studio, editables por cada entrenador.
--
-- Una fila por mensaje. Cada entrenador (o admin) ve, crea, cambia y borra solo los suyos.
-- Un entrenador nuevo arranca con 4 mensajes (trigger sobre `perfiles`); los entrenadores que ya
-- existen y no tienen ninguno reciben los mismos 4 al aplicar esta migración. Si después los
-- borra todos, no vuelven: la siembra corre solo al pasar a ENTRENADOR/ADMIN.
--
-- RLS: entrenador_id = auth.uid() en las cuatro operaciones (solo staff puede insertar).
-- Idempotente: IF NOT EXISTS, CREATE OR REPLACE y DROP ... IF EXISTS.

BEGIN;

CREATE TABLE IF NOT EXISTS public.mensajes_predeterminados (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entrenador_id UUID NOT NULL DEFAULT auth.uid() REFERENCES public.perfiles(id) ON DELETE CASCADE,
  texto TEXT NOT NULL CHECK (char_length(btrim(texto)) BETWEEN 1 AND 500),
  orden INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mensajes_predeterminados_entrenador_orden
  ON public.mensajes_predeterminados (entrenador_id, orden);

DROP TRIGGER IF EXISTS trg_mensajes_predeterminados_updated_at ON public.mensajes_predeterminados;
CREATE TRIGGER trg_mensajes_predeterminados_updated_at
  BEFORE UPDATE ON public.mensajes_predeterminados
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.mensajes_predeterminados ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS mensajes_predeterminados_select ON public.mensajes_predeterminados;
CREATE POLICY mensajes_predeterminados_select ON public.mensajes_predeterminados
  FOR SELECT TO authenticated
  USING (entrenador_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS mensajes_predeterminados_insert ON public.mensajes_predeterminados;
CREATE POLICY mensajes_predeterminados_insert ON public.mensajes_predeterminados
  FOR INSERT TO authenticated
  WITH CHECK (
    entrenador_id = (SELECT auth.uid())
    AND (SELECT public.es_entrenador_o_admin())
  );

DROP POLICY IF EXISTS mensajes_predeterminados_update ON public.mensajes_predeterminados;
CREATE POLICY mensajes_predeterminados_update ON public.mensajes_predeterminados
  FOR UPDATE TO authenticated
  USING (entrenador_id = (SELECT auth.uid()))
  WITH CHECK (entrenador_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS mensajes_predeterminados_delete ON public.mensajes_predeterminados;
CREATE POLICY mensajes_predeterminados_delete ON public.mensajes_predeterminados
  FOR DELETE TO authenticated
  USING (entrenador_id = (SELECT auth.uid()));

REVOKE ALL ON public.mensajes_predeterminados FROM anon;
REVOKE TRUNCATE ON public.mensajes_predeterminados FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mensajes_predeterminados TO authenticated;
GRANT ALL ON public.mensajes_predeterminados TO service_role;

-- Siembra los 4 mensajes iniciales si el entrenador todavía no tiene ninguno.
CREATE OR REPLACE FUNCTION private.sembrar_mensajes_predeterminados(p_entrenador uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  INSERT INTO public.mensajes_predeterminados (entrenador_id, texto, orden)
  SELECT p_entrenador, v.texto, v.orden
  FROM (VALUES
    ('¡Buen entrenamiento!', 0),
    ('¿Cómo te sentiste hoy?', 1),
    ('Recordá renovar tu cuota', 2),
    ('Te espero en la próxima clase', 3)
  ) AS v(texto, orden)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.mensajes_predeterminados m WHERE m.entrenador_id = p_entrenador
  );
$$;

REVOKE ALL ON FUNCTION private.sembrar_mensajes_predeterminados(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION private.perfiles_sembrar_mensajes_predeterminados()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.rol IN ('ENTRENADOR', 'ADMIN')
     AND (TG_OP = 'INSERT' OR OLD.rol IS DISTINCT FROM NEW.rol) THEN
    PERFORM private.sembrar_mensajes_predeterminados(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION private.perfiles_sembrar_mensajes_predeterminados() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_perfiles_sembrar_mensajes_predeterminados ON public.perfiles;
CREATE TRIGGER trg_perfiles_sembrar_mensajes_predeterminados
  AFTER INSERT OR UPDATE OF rol ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION private.perfiles_sembrar_mensajes_predeterminados();

-- Entrenadores existentes: arrancan con los mismos 4 (solo quienes no tienen ninguno).
SELECT private.sembrar_mensajes_predeterminados(p.id)
FROM public.perfiles p
WHERE p.rol IN ('ENTRENADOR', 'ADMIN');

-- Respaldo: la tabla nueva se suma a la lista de restaurables. Cuerpo copiado de la versión vigente
-- (20261231200000_sparring_box.sql); el único cambio es 'mensajes_predeterminados'.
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
    'sparring_box', 'mensajes_predeterminados'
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

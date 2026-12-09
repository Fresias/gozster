-- GOZS-1117: consentimiento expreso para el tratamiento de datos personales y de salud
-- (Ley 25.326 arts. 6, 7 y 12). Registro append-only: el alumno inserta y lee sus filas;
-- no hay UPDATE ni DELETE. La revocación es una fila nueva con `revocado_at`.
-- Idempotente.

BEGIN;

CREATE TABLE IF NOT EXISTS public.consentimientos_datos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  version TEXT NOT NULL CHECK (length(btrim(version)) BETWEEN 1 AND 40),
  acepta_tratamiento BOOLEAN NOT NULL,
  acepta_datos_salud BOOLEAN NOT NULL,
  aceptado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent TEXT NULL CHECK (user_agent IS NULL OR length(user_agent) <= 512),
  revocado_at TIMESTAMPTZ NULL,
  -- Datos de salud sin tratamiento no tienen sentido: el segundo depende del primero.
  CONSTRAINT consentimientos_datos_salud_requiere_tratamiento
    CHECK (NOT acepta_datos_salud OR acepta_tratamiento),
  -- La aceptación offline conserva su timestamp original, pero no puede venir del futuro.
  CONSTRAINT consentimientos_datos_aceptado_at_no_futuro
    CHECK (aceptado_at <= now() + interval '5 minutes')
);

COMMENT ON TABLE public.consentimientos_datos IS
  'GOZS-1117: registro append-only del consentimiento (Ley 25.326). Vigente = última fila del usuario para la versión, sin revocado_at.';

CREATE INDEX IF NOT EXISTS idx_consentimientos_datos_user_aceptado
  ON public.consentimientos_datos (user_id, aceptado_at DESC);

ALTER TABLE public.consentimientos_datos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "consentimientos_datos_select_propio_o_entrenador" ON public.consentimientos_datos;
CREATE POLICY "consentimientos_datos_select_propio_o_entrenador"
  ON public.consentimientos_datos
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.es_entrenador_de(user_id)
  );

DROP POLICY IF EXISTS "consentimientos_datos_insert_propio" ON public.consentimientos_datos;
CREATE POLICY "consentimientos_datos_insert_propio"
  ON public.consentimientos_datos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
  );

REVOKE ALL ON public.consentimientos_datos FROM PUBLIC, anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.consentimientos_datos FROM authenticated;
GRANT SELECT, INSERT ON public.consentimientos_datos TO authenticated;

-- Backup/restore: whitelist en paridad con TABLAS de scripts/backup-restore-gozs.mjs.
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
    'perfiles', 'ejercicios', 'planes_entrenamiento', 'dias_rutina',
    'ejercicios_en_rutina', 'registro_sesiones', 'registro_series', 'conversaciones',
    'mensajes', 'push_suscripciones', 'push_cola', 'alertas_entrenador',
    'alumno_historial_dolor', 'alumno_cuestionario_inicial', 'feriados', 'errores_app',
    'planes_membresia', 'planes_membresia_precios',
    'contrataciones', 'alumno_actividades', 'cobros', 'pagos',
    'auditoria_cambios', 'sustituciones_ejercicios', 'clases_horario', 'clases_fijas', 'clases', 'clases_profesores', 'reservas', 'feedback_clase', 'logros_racha', 'planes_compartidos',
    'consentimientos_datos'
  ) THEN
    RAISE EXCEPTION 'Tabla no restaurable: %', p_tabla
      USING ERRCODE = '22023';
  END IF;

  IF p_filas IS NULL OR jsonb_typeof(p_filas) <> 'array' THEN
    RAISE EXCEPTION 'p_filas debe ser un array JSON'
      USING ERRCODE = '22023';
  END IF;

  EXECUTE format('ALTER TABLE public.%I DISABLE TRIGGER USER', p_tabla);
  EXECUTE format(
    'INSERT INTO public.%1$I SELECT * FROM jsonb_populate_recordset(NULL::public.%1$I, $1) ON CONFLICT (id) DO NOTHING',
    p_tabla
  ) USING p_filas;
  GET DIAGNOSTICS v_insertadas = ROW_COUNT;
  EXECUTE format('ALTER TABLE public.%I ENABLE TRIGGER USER', p_tabla);

  RETURN v_insertadas;
END;
$$;

REVOKE ALL ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.restaurar_filas_respaldo(TEXT, JSONB) TO service_role;

COMMIT;

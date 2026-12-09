-- ============================================================================
-- GOZSter: Consentimiento expreso de tratamiento de datos (`consentimientos_datos`)
-- Archivo: supabase/migrations/20261209120000_consentimientos_datos.sql
-- Multica Issue: GOZS-1117 (Ley 25.326 arts. 6, 7 y 12)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
--
-- Historial inmutable: cada aceptación o revocación es una fila nueva.
-- Vigente para una versión = fila más reciente de (user_id, version) con
-- acepta_tratamiento = true y revocado_at IS NULL.
-- La cola offline manda su propio `id` (uuid) y `aceptado_at` original, y
-- reintenta con INSERT ... ON CONFLICT (id) DO NOTHING (no requiere UPDATE).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. TABLA: public.consentimientos_datos
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.consentimientos_datos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  version TEXT NOT NULL CHECK (length(btrim(version)) > 0),
  acepta_tratamiento BOOLEAN NOT NULL,
  acepta_datos_salud BOOLEAN NOT NULL,
  aceptado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent TEXT,
  revocado_at TIMESTAMPTZ,
  -- Los datos de salud son opcionales pero dependen del tratamiento.
  CONSTRAINT ck_consentimientos_salud_requiere_tratamiento
    CHECK (NOT acepta_datos_salud OR acepta_tratamiento),
  -- Una fila sin tratamiento solo tiene sentido como revocación.
  CONSTRAINT ck_consentimientos_sin_tratamiento_es_revocacion
    CHECK (acepta_tratamiento OR revocado_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_consentimientos_datos_user_aceptado
  ON public.consentimientos_datos (user_id, aceptado_at DESC);

-- ============================================================================
-- 2. ROW LEVEL SECURITY: public.consentimientos_datos
--    - Alumno: lee e inserta únicamente sus propias filas. Sin UPDATE/DELETE.
--    - Coach: lee las filas de sus alumnos (vínculo unificado es_entrenador_de).
--    - Admin (responsable de la plataforma): lectura global.
--    - Anon: sin acceso.
-- ============================================================================

ALTER TABLE public.consentimientos_datos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "consentimientos_datos_select_titular_entrenador_admin" ON public.consentimientos_datos;
CREATE POLICY "consentimientos_datos_select_titular_entrenador_admin"
  ON public.consentimientos_datos
  FOR SELECT
  TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.es_entrenador_de(user_id)
    OR public.es_admin()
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
GRANT ALL ON public.consentimientos_datos TO service_role;

-- ============================================================================
-- 3. RESPALDO: public.consentimientos_datos pasa a ser restaurable
--    (whitelist en paridad con TABLAS de scripts/backup-restore-gozs.mjs)
-- ============================================================================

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

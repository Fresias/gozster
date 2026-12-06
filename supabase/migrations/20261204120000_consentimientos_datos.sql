-- ============================================================================
-- GOZSter: Consentimiento informado de datos personales y de salud (Ley 25.326)
-- Archivo: supabase/migrations/20261204120000_consentimientos_datos.sql
-- Multica Issue: GOZS-1117 (Épica GOZS-1116 · GitHub #856)
-- Append-only e idempotente para PostgreSQL 15+ / Supabase.
-- Aceptar = insertar una fila. Revocar = RPC acotado (única vía de UPDATE).
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.consentimientos_datos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  version TEXT NOT NULL CHECK (length(btrim(version)) > 0),
  acepta_tratamiento BOOLEAN NOT NULL,
  acepta_datos_salud BOOLEAN NOT NULL,
  aceptado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent TEXT,
  revocado_at TIMESTAMPTZ,
  -- Los datos de salud no pueden consentirse sin consentir el tratamiento base.
  CONSTRAINT ck_consentimientos_salud_requiere_tratamiento
    CHECK (acepta_tratamiento OR NOT acepta_datos_salud)
);

CREATE INDEX IF NOT EXISTS idx_consentimientos_datos_user_aceptado
  ON public.consentimientos_datos (user_id, aceptado_at DESC);

-- ============================================================================
-- RLS: el usuario solo inserta/lee lo propio; sin UPDATE/DELETE directos.
-- Coach lee los de sus alumnos; admin lectura global; anon sin acceso.
-- ============================================================================

ALTER TABLE public.consentimientos_datos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "consentimientos_datos_select" ON public.consentimientos_datos;
CREATE POLICY "consentimientos_datos_select"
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
    AND revocado_at IS NULL
  );

REVOKE ALL ON public.consentimientos_datos FROM PUBLIC, anon;
REVOKE UPDATE, DELETE ON public.consentimientos_datos FROM authenticated;
GRANT SELECT, INSERT ON public.consentimientos_datos TO authenticated;
GRANT ALL ON public.consentimientos_datos TO service_role;

-- ============================================================================
-- RPC: revocar_consentimiento_datos()
-- SECURITY DEFINER acotado: solo marca revocado_at en las filas vigentes del
-- propio usuario (auth.uid()). No permite tocar ningún otro campo ni usuario.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.revocar_consentimiento_datos()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_n INTEGER;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  UPDATE public.consentimientos_datos
     SET revocado_at = now()
   WHERE user_id = v_uid
     AND revocado_at IS NULL;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

REVOKE ALL ON FUNCTION public.revocar_consentimiento_datos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revocar_consentimiento_datos() TO authenticated, service_role;

-- ============================================================================
-- Respaldo: whitelist de restaurar_filas_respaldo en paridad con TABLAS del script.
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
    'auditoria_cambios', 'sustituciones_ejercicios', 'clases_horario', 'clases_fijas', 'clases', 'clases_profesores', 'reservas', 'feedback_clase', 'logros_racha', 'planes_compartidos', 'consentimientos_datos'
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

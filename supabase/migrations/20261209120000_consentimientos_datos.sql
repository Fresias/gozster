-- GOZS-1117: consentimiento expreso para el tratamiento de datos (Ley 25.326 arts. 6, 7 y 12).
-- Append-only e idempotente.
-- 1) consentimientos_datos: una fila por aceptación (versionada). El alumno solo inserta y lee
--    las suyas; sin UPDATE/DELETE. El coach (es_entrenador_de) y el admin leen.
-- 2) revocar_consentimiento_datos(): RPC SECURITY DEFINER acotada a auth.uid() que marca
--    revocado_at en las filas vigentes del propio usuario.
-- 3) restaurar_filas_respaldo: whitelist en paridad con TABLAS de scripts/backup-restore-gozs.mjs.

BEGIN;

-- 1. Tabla
CREATE TABLE IF NOT EXISTS public.consentimientos_datos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  acepta_tratamiento BOOLEAN NOT NULL,
  acepta_datos_salud BOOLEAN NOT NULL,
  aceptado_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent TEXT,
  revocado_at TIMESTAMPTZ,
  CONSTRAINT consentimientos_datos_version_no_vacia CHECK (btrim(version) <> ''),
  -- Salud es un consentimiento adicional: no existe sin el de tratamiento.
  CONSTRAINT consentimientos_datos_salud_requiere_tratamiento CHECK (acepta_tratamiento OR NOT acepta_datos_salud),
  CONSTRAINT consentimientos_datos_revocado_posterior CHECK (revocado_at IS NULL OR revocado_at >= aceptado_at)
);

COMMENT ON TABLE public.consentimientos_datos IS
  'Consentimientos de tratamiento de datos (Ley 25.326). Append-only para el titular; la revocación usa revocar_consentimiento_datos().';

CREATE INDEX IF NOT EXISTS idx_consentimientos_datos_user_aceptado
  ON public.consentimientos_datos (user_id, aceptado_at DESC);

ALTER TABLE public.consentimientos_datos ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.consentimientos_datos FROM anon;
REVOKE UPDATE, DELETE, TRUNCATE ON public.consentimientos_datos FROM authenticated;
GRANT SELECT, INSERT ON public.consentimientos_datos TO authenticated;

-- 2. Políticas
DROP POLICY IF EXISTS "consentimientos_datos_select" ON public.consentimientos_datos;
CREATE POLICY "consentimientos_datos_select" ON public.consentimientos_datos
  FOR SELECT TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    OR public.es_entrenador_de(user_id)
    OR public.es_admin()
  );

-- aceptado_at lo puede fijar el cliente (aceptación offline sincronizada después),
-- pero no en el futuro (5 min de tolerancia de reloj) ni ya revocado.
DROP POLICY IF EXISTS "consentimientos_datos_insert_propio" ON public.consentimientos_datos;
CREATE POLICY "consentimientos_datos_insert_propio" ON public.consentimientos_datos
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND revocado_at IS NULL
    AND aceptado_at <= now() + interval '5 minutes'
  );

-- 3. Revocación acotada al propio usuario
CREATE OR REPLACE FUNCTION public.revocar_consentimiento_datos()
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_revocadas INT;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Sesión requerida' USING ERRCODE = '42501';
  END IF;

  UPDATE public.consentimientos_datos
  SET revocado_at = greatest(now(), aceptado_at)
  WHERE user_id = v_uid
    AND revocado_at IS NULL;
  GET DIAGNOSTICS v_revocadas = ROW_COUNT;

  RETURN v_revocadas;
END;
$$;

REVOKE ALL ON FUNCTION public.revocar_consentimiento_datos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.revocar_consentimiento_datos() TO authenticated;

-- 4. Respaldo: la tabla nueva entra en la whitelist de restauración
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

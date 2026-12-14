-- Migration: 20261221120000_cuestionario_inicial_obligatorio.sql
-- GOZS-1495: cuestionario inicial obligatorio cuando el coach lo pide en el alta.
-- 1. perfiles.cuestionario_requerido: lo prende el entrenador (o admin); el alumno no puede apagarlo.
-- 2. alumno_cuestionario_inicial: columnas de las preguntas nuevas (objetivo "otro", minutos por sesión,
--    lesiones sí/no + zonas, lugar) con CHECK en el borde de la base.
-- 3. El alumno escribe su cuestionario una sola vez: INSERT propio (UNIQUE alumno_id) y UPDATE solo admin.

BEGIN;

-- ============================================================================
-- 1. perfiles.cuestionario_requerido
-- ============================================================================

ALTER TABLE public.perfiles
  ADD COLUMN IF NOT EXISTS cuestionario_requerido BOOLEAN NOT NULL DEFAULT false;

-- Solo el entrenador del alumno (o admin / service_role) cambia la bandera. Sin esto el alumno podría
-- apagarla con un UPDATE sobre su propio perfil (perfiles_update_propio_o_entrenador lo deja) y saltear
-- el cuestionario.
CREATE OR REPLACE FUNCTION public.fn_proteger_cuestionario_requerido()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.cuestionario_requerido IS NOT DISTINCT FROM OLD.cuestionario_requerido THEN
    RETURN NEW;
  END IF;
  IF auth.role() IS NULL OR auth.role() = 'service_role' OR (SELECT private.es_admin()) THEN
    RETURN NEW;
  END IF;
  IF OLD.id <> auth.uid() AND OLD.id IN (SELECT private.mis_alumnos()) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Solo el entrenador del alumno puede pedir el cuestionario inicial'
    USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_proteger_cuestionario_requerido ON public.perfiles;
CREATE TRIGGER trg_proteger_cuestionario_requerido
  BEFORE UPDATE OF cuestionario_requerido ON public.perfiles
  FOR EACH ROW EXECUTE FUNCTION public.fn_proteger_cuestionario_requerido();

-- ============================================================================
-- 2. Preguntas nuevas del cuestionario
-- ============================================================================

ALTER TABLE public.alumno_cuestionario_inicial
  ADD COLUMN IF NOT EXISTS objetivo_detalle TEXT,
  ADD COLUMN IF NOT EXISTS minutos_por_sesion INT,
  ADD COLUMN IF NOT EXISTS tiene_lesiones BOOLEAN,
  ADD COLUMN IF NOT EXISTS zonas_lesion TEXT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS lugar_entrenamiento TEXT,
  ADD COLUMN IF NOT EXISTS lugar_detalle TEXT;

-- NOT VALID: rige para filas nuevas sin revalidar las respuestas del cuestionario opcional anterior.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cuestionario_dias_semana') THEN
    ALTER TABLE public.alumno_cuestionario_inicial
      ADD CONSTRAINT chk_cuestionario_dias_semana
      CHECK (dias_disponibles_semana IS NULL OR dias_disponibles_semana BETWEEN 1 AND 7) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cuestionario_minutos_sesion') THEN
    ALTER TABLE public.alumno_cuestionario_inicial
      ADD CONSTRAINT chk_cuestionario_minutos_sesion
      CHECK (minutos_por_sesion IS NULL OR minutos_por_sesion BETWEEN 10 AND 300) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cuestionario_lesiones_con_zona') THEN
    ALTER TABLE public.alumno_cuestionario_inicial
      ADD CONSTRAINT chk_cuestionario_lesiones_con_zona
      CHECK (tiene_lesiones IS NOT TRUE OR cardinality(zonas_lesion) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cuestionario_zonas_lesion') THEN
    ALTER TABLE public.alumno_cuestionario_inicial
      ADD CONSTRAINT chk_cuestionario_zonas_lesion
      CHECK (zonas_lesion <@ ARRAY[
        'CUELLO', 'HOMBRO', 'CODO', 'MUNECA_MANO', 'ESPALDA_ALTA',
        'LUMBAR', 'CADERA', 'RODILLA', 'TOBILLO_PIE', 'OTRA'
      ]::TEXT[]) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cuestionario_lugar') THEN
    ALTER TABLE public.alumno_cuestionario_inicial
      ADD CONSTRAINT chk_cuestionario_lugar
      CHECK (lugar_entrenamiento IS NULL OR lugar_entrenamiento IN ('GYM', 'CASA', 'OTRO')) NOT VALID;
  END IF;
END $$;

-- ============================================================================
-- 3. RLS: una sola escritura del alumno; no se edita después
-- ============================================================================

-- INSERT queda como estaba (alumno_id = auth.uid() o admin) y UNIQUE(alumno_id) impide un segundo envío.
-- UPDATE pasa a ser solo de admin: el alumno ya no modifica lo enviado y el coach nunca lo escribió.
ALTER POLICY "alumno_cuestionario_inicial_update" ON public.alumno_cuestionario_inicial
  USING ((SELECT private.es_admin()))
  WITH CHECK ((SELECT private.es_admin()));

COMMIT;

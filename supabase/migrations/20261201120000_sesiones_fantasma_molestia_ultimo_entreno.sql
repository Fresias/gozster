-- ============================================================================
-- GOZS-1029 (GH #769):
-- 1) registrar_molestia(): al crear registro_sesiones previa, insertar estado = 'EN_CURSO'
--    para no disparar ultimo_entreno_at ni push SESION_COMPLETADA sin entrenamiento real.
-- 2) fn_actualizar_ultimo_entreno(): usar GREATEST(..., COALESCE(NEW.fecha, now()))
--    para no pisar entrenamientos recientes ni marcar cargas históricas como "hoy".
-- 3) Limpieza idempotente de sesiones fantasma vacías con dia_sugerido_id IS NOT NULL
--    y recálculo de perfiles.ultimo_entreno_at solo para los alumnos afectados.
-- Migración estrictamente append-only e idempotente.
-- ============================================================================

BEGIN;

-- 1. Corregir public.registrar_molestia(...) para insertar estado = 'EN_CURSO'
CREATE OR REPLACE FUNCTION public.registrar_molestia(
  p_id UUID,
  p_sesion_id UUID,
  p_ejercicio_id UUID,
  p_zona TEXT,
  p_eva INT,
  p_dia_id UUID DEFAULT NULL,
  p_ejercicio_en_rutina_id UUID DEFAULT NULL,
  p_numero_serie INT DEFAULT NULL,
  p_momento TEXT DEFAULT NULL,
  p_sintomas TEXT[] DEFAULT '{}',
  p_notas TEXT DEFAULT NULL
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_alumno UUID := auth.uid();
  v_dueno UUID;
  v_alarma BOOLEAN := coalesce(array_length(p_sintomas, 1), 0) > 0 OR p_eva >= 10;
BEGIN
  IF v_alumno IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_eva IS NULL OR p_eva NOT BETWEEN 1 AND 10 THEN
    RAISE EXCEPTION 'EVA fuera de rango' USING ERRCODE = '23514';
  END IF;
  IF p_zona IS NULL OR p_zona NOT IN ('HOMBRO','RODILLA','LUMBAR','CODO','CUELLO','CADERA','TOBILLO','OTRO') THEN
    RAISE EXCEPTION 'Zona inválida' USING ERRCODE = '23514';
  END IF;

  -- La sesión puede no existir todavía (molestia antes de la primera serie): se crea en curso, siempre del alumno.
  INSERT INTO public.registro_sesiones (id, alumno_id, dia_id, estado)
  VALUES (p_sesion_id, v_alumno, p_dia_id, 'EN_CURSO')
  ON CONFLICT (id) DO NOTHING;

  SELECT alumno_id INTO v_dueno FROM public.registro_sesiones WHERE id = p_sesion_id;
  IF v_dueno IS DISTINCT FROM v_alumno THEN
    RAISE EXCEPTION 'Sesión ajena' USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.alumno_historial_dolor (
    id, alumno_id, ejercicio_id, zona_articular, eva, momento_aparicion,
    es_sintoma_alarma, sintomas_alarma, notas_alumno, estado, fecha_reporte,
    sesion_id, ejercicio_en_rutina_id, numero_serie
  ) VALUES (
    p_id, v_alumno, p_ejercicio_id, p_zona, p_eva, p_momento,
    v_alarma, coalesce(p_sintomas, '{}'), NULLIF(btrim(p_notas), ''), 'PENDIENTE', current_date,
    p_sesion_id, p_ejercicio_en_rutina_id, p_numero_serie
  ) ON CONFLICT (id) DO NOTHING;
  -- severidad: la deriva fn_derivar_severidad_dolor desde eva. Alerta al coach: trigger existente.

  IF p_numero_serie IS NOT NULL THEN
    PERFORM set_config('app.skip_serie_pain_alert', 'true', true);
    UPDATE public.registro_series
       SET pain_reported = true,
           pain_notes = concat_ws(' · ', p_zona, p_eva || '/10', NULLIF(btrim(p_notas), ''))
     WHERE sesion_id = p_sesion_id
       AND ejercicio_id = p_ejercicio_id
       AND numero_serie = p_numero_serie;
    PERFORM set_config('app.skip_serie_pain_alert', 'false', true);
  END IF;

  RETURN p_id;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_molestia(UUID,UUID,UUID,TEXT,INT,UUID,UUID,INT,TEXT,TEXT[],TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_molestia(UUID,UUID,UUID,TEXT,INT,UUID,UUID,INT,TEXT,TEXT[],TEXT) TO authenticated;

-- 2. Corregir public.fn_actualizar_ultimo_entreno() usando GREATEST(..., COALESCE(NEW.fecha, now()))
CREATE OR REPLACE FUNCTION public.fn_actualizar_ultimo_entreno()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.estado IS DISTINCT FROM 'COMPLETADA' THEN
    UPDATE public.perfiles
    SET ultimo_entreno_at = GREATEST(
          COALESCE(ultimo_entreno_at, '-infinity'::timestamptz),
          COALESCE(NEW.fecha, now())
        ),
        updated_at = now()
    WHERE id = NEW.alumno_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_actualizar_ultimo_entreno ON public.registro_sesiones;
CREATE TRIGGER trg_actualizar_ultimo_entreno
  AFTER INSERT OR UPDATE OF estado ON public.registro_sesiones
  FOR EACH ROW
  WHEN (NEW.estado = 'COMPLETADA')
  EXECUTE FUNCTION public.fn_actualizar_ultimo_entreno();

REVOKE ALL ON FUNCTION public.fn_actualizar_ultimo_entreno() FROM PUBLIC, anon, authenticated;

-- 3. Limpieza idempotente de sesiones fantasma previas + recálculo de ultimo_entreno_at
DO $$
DECLARE
  v_afectados UUID[];
BEGIN
  WITH eliminadas AS (
    DELETE FROM public.registro_sesiones rs
    WHERE rs.dia_sugerido_id IS NOT NULL
      AND rs.duracion_minutos IS NULL
      AND rs.volumen_total_kg = 0
      AND NOT EXISTS (
        SELECT 1
        FROM public.registro_series s
        WHERE s.sesion_id = rs.id
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.alumno_historial_dolor d
        WHERE d.sesion_id = rs.id
      )
    RETURNING rs.alumno_id
  )
  SELECT array_agg(DISTINCT alumno_id)
  INTO v_afectados
  FROM eliminadas;

  IF v_afectados IS NOT NULL THEN
    UPDATE public.perfiles p
    SET ultimo_entreno_at = (
          SELECT max(s.fecha)
          FROM public.registro_sesiones s
          WHERE s.alumno_id = p.id
            AND s.estado = 'COMPLETADA'
        ),
        updated_at = now()
    WHERE p.id = ANY(v_afectados);
  END IF;
END;
$$;

COMMIT;

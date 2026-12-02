-- ============================================================================
-- GOZS-1038 (GH #775): una sesión nunca queda COMPLETADA por omisión.
-- 1) registrar_marca_funcional(): inserta estado = 'COMPLETADA' explícito
--    (mismo comportamiento que hoy, ya sin depender del DEFAULT).
-- 2) registro_sesiones.estado: DEFAULT 'EN_CURSO'. Un insert sin estado
--    (p. ej. series sueltas de la cola offline) ya no dispara push al coach
--    ni ultimo_entreno_at; solo la finalización explícita lo hace.
-- trg_notificar_sesion_completada / trg_actualizar_ultimo_entreno ya actúan solo
-- en la transición a COMPLETADA (OLD.estado IS DISTINCT FROM 'COMPLETADA') y
-- push_cola tiene índice único (destinatario_id, sesion_id): sin cambios.
-- Sin backfill de datos existentes. Append-only e idempotente.
-- ============================================================================

BEGIN;

-- 1. registrar_marca_funcional(): estado explícito (antes de cambiar el DEFAULT)
CREATE OR REPLACE FUNCTION public.registrar_marca_funcional(
  p_alumno_id UUID,
  p_ejercicio_id UUID,
  p_peso_kg NUMERIC,
  p_reps INTEGER,
  p_fecha DATE DEFAULT CURRENT_DATE,
  p_clase_id UUID DEFAULT NULL,
  p_peso_corporal_kg NUMERIC DEFAULT NULL,
  p_sexo TEXT DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_sesion_id UUID;
  v_fecha TIMESTAMPTZ;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.es_admin() OR public.es_entrenador_de(p_alumno_id)) THEN
    RAISE EXCEPTION 'Solo el entrenador del alumno o un admin puede registrar marcas' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.alumno_actividades
    WHERE alumno_id = p_alumno_id AND actividad = 'FUNCIONAL'
  ) THEN
    RAISE EXCEPTION 'El alumno no tiene Funcional habilitado' USING ERRCODE = '22023';
  END IF;
  IF p_peso_kg IS NULL OR p_peso_kg <= 0 OR p_peso_kg > 1000 THEN
    RAISE EXCEPTION 'peso_kg fuera de rango (0-1000]' USING ERRCODE = '22023';
  END IF;
  IF p_reps IS NULL OR p_reps < 1 OR p_reps > 100 THEN
    RAISE EXCEPTION 'reps fuera de rango [1-100]' USING ERRCODE = '22023';
  END IF;
  IF p_fecha IS NULL OR p_fecha > CURRENT_DATE THEN
    RAISE EXCEPTION 'fecha inválida' USING ERRCODE = '22023';
  END IF;
  IF p_peso_corporal_kg IS NOT NULL AND (p_peso_corporal_kg < 20 OR p_peso_corporal_kg > 500) THEN
    RAISE EXCEPTION 'peso_corporal_kg fuera de rango [20-500]' USING ERRCODE = '22023';
  END IF;
  IF p_sexo IS NOT NULL AND p_sexo NOT IN ('M', 'F') THEN
    RAISE EXCEPTION 'sexo debe ser M o F' USING ERRCODE = '22023';
  END IF;
  IF p_clase_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.clases WHERE id = p_clase_id AND actividad = 'FUNCIONAL'
  ) THEN
    RAISE EXCEPTION 'La clase no existe o no es de Funcional' USING ERRCODE = '22023';
  END IF;

  IF p_peso_corporal_kg IS NOT NULL OR p_sexo IS NOT NULL THEN
    UPDATE public.perfiles
    SET peso_corporal_kg = COALESCE(p_peso_corporal_kg, peso_corporal_kg),
        sexo = COALESCE(p_sexo, sexo)
    WHERE id = p_alumno_id;
  END IF;

  -- Mediodía UTC: evita que el cast ::date de v_prs cambie el día.
  v_fecha := (p_fecha + TIME '12:00') AT TIME ZONE 'UTC';

  SELECT id INTO v_sesion_id
  FROM public.registro_sesiones
  WHERE alumno_id = p_alumno_id
    AND dia_id IS NULL
    AND fecha = v_fecha
    AND clase_id IS NOT DISTINCT FROM p_clase_id
  ORDER BY created_at
  LIMIT 1;

  IF v_sesion_id IS NULL THEN
    INSERT INTO public.registro_sesiones (alumno_id, fecha, clase_id, estado)
    VALUES (p_alumno_id, v_fecha, p_clase_id, 'COMPLETADA')
    RETURNING id INTO v_sesion_id;
  END IF;

  INSERT INTO public.registro_series (sesion_id, ejercicio_id, numero_serie, peso_kg, reps_hechas, completada, set_type)
  VALUES (v_sesion_id, p_ejercicio_id, 1, p_peso_kg, p_reps, true, 'NORMAL')
  ON CONFLICT (sesion_id, ejercicio_id, numero_serie)
  DO UPDATE SET peso_kg = EXCLUDED.peso_kg, reps_hechas = EXCLUDED.reps_hechas, completada = true;

  RETURN v_sesion_id;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_marca_funcional(UUID, UUID, NUMERIC, INTEGER, DATE, UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_marca_funcional(UUID, UUID, NUMERIC, INTEGER, DATE, UUID, NUMERIC, TEXT) TO authenticated, service_role;

-- 2. Default seguro: toda sesión nace EN_CURSO salvo que se indique lo contrario
ALTER TABLE public.registro_sesiones
  ALTER COLUMN estado SET DEFAULT 'EN_CURSO';

COMMIT;

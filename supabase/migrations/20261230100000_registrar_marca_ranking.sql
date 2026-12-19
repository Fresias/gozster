-- ============================================================================
-- GOZS-1588: Ranking por actividad e inscripción automática desde el récord.
--
-- `registrar_marca_ranking()` guarda la marca de un alumno en el ranking de una actividad
-- (FUNCIONAL, BOXEO o RUTINAS = "Plan"). Si el alumno existe pero no tiene la actividad, en la
-- misma transacción:
--   1. lo inscribe en el plan x1 mensual de esa actividad (el de menor precio distinto de $0;
--      para RUTINAS, el plan mensual online), con `asignar_suscripcion_y_cobro` (que exige
--      acceso financiero al alumno, igual que el alta);
--   2. la primera cuota queda becada: cobro de $0 liquidado con la nota
--      "Beca · Agregado directamente por ranking" (mismo criterio que la beca del alta, GOZS-1584);
--   3. `precio_pactado` queda con el precio del plan: desde el segundo mes se cobra el x1 normal.
-- Una persona que no es alumno no puede recibir marcas. Un alumno que ya tiene la actividad no
-- genera ninguna suscripción.
--
-- SECURITY DEFINER como `registrar_marca_funcional`: la RLS de `registro_sesiones` y
-- `registro_series` solo deja escribir al propio alumno. Los permisos se validan adentro
-- (entrenador del alumno o admin; la inscripción, además, entrenador financiero).
-- Append-only e idempotente.
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.registrar_marca_ranking(
  p_alumno_id UUID,
  p_ejercicio_id UUID,
  p_actividad TEXT,
  p_peso_kg NUMERIC,
  p_reps INTEGER,
  p_fecha DATE DEFAULT CURRENT_DATE,
  p_clase_id UUID DEFAULT NULL,
  p_peso_corporal_kg NUMERIC DEFAULT NULL,
  p_sexo TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_actividad TEXT := NULLIF(upper(btrim(p_actividad)), '');
  v_plan public.planes_membresia%ROWTYPE;
  v_contratacion_id UUID := NULL;
  v_sesion_id UUID;
  v_fecha TIMESTAMPTZ;
  v_inscripto BOOLEAN := false;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF NOT (public.es_admin() OR public.es_entrenador_de(p_alumno_id)) THEN
    RAISE EXCEPTION 'Solo el entrenador del alumno o un admin puede registrar marcas' USING ERRCODE = '42501';
  END IF;
  IF v_actividad IS NULL OR v_actividad NOT IN ('FUNCIONAL', 'BOXEO', 'RUTINAS') THEN
    RAISE EXCEPTION 'Actividad inválida: debe ser FUNCIONAL, BOXEO o RUTINAS' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.perfiles p
    WHERE p.id = p_alumno_id AND public.es_alumno(p.rol, p.tambien_entrena)
  ) THEN
    RAISE EXCEPTION 'Solo se cargan récords de alumnos: primero dalo de alta' USING ERRCODE = 'P0002';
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
    SELECT 1 FROM public.clases c WHERE c.id = p_clase_id AND c.actividad::text = v_actividad
  ) THEN
    RAISE EXCEPTION 'La clase no existe o no es de esa actividad' USING ERRCODE = '22023';
  END IF;

  -- Inscripción automática: solo si el alumno no tiene la actividad.
  IF NOT EXISTS (
    SELECT 1 FROM public.alumno_actividades aa
    WHERE aa.alumno_id = p_alumno_id AND aa.actividad::text = v_actividad
  ) THEN
    SELECT pm.* INTO v_plan
    FROM public.planes_membresia pm
    WHERE pm.activo
      AND pm.precio > 0
      AND pm.duracion_meses = 1
      AND COALESCE(pm.cantidad_actividades, 1) = 1
      AND CASE v_actividad
            WHEN 'FUNCIONAL' THEN pm.nombre ~* 'funcional' AND pm.nombre !~* 'boxeo' AND pm.limite_semanal = 1
            WHEN 'BOXEO' THEN pm.nombre ~* 'boxeo' AND pm.nombre !~* 'funcional' AND pm.limite_semanal = 1
            ELSE pm.nombre ~* 'rutina|online|asesor' AND pm.nombre !~* 'funcional|boxeo'
          END
    ORDER BY pm.precio, pm.created_at, pm.id
    LIMIT 1;

    IF v_plan.id IS NULL THEN
      RAISE EXCEPTION 'No hay un plan % x1 mensual activo con precio para inscribir al alumno',
        CASE v_actividad WHEN 'FUNCIONAL' THEN 'Funcional' WHEN 'BOXEO' THEN 'Boxeo' ELSE 'online' END
        USING ERRCODE = 'P0002';
    END IF;

    SELECT r.contratacion_id INTO v_contratacion_id
    FROM public.asignar_suscripcion_y_cobro(
      p_alumno_id => p_alumno_id,
      p_plan_id => v_plan.id,
      p_actividad => v_actividad,
      p_monto => 0,
      p_pagado => true,
      p_medio_pago => 'OTRO',
      p_es_adicional => true,
      p_concepto => v_plan.nombre,
      p_nota => 'Beca · Agregado directamente por ranking',
      p_veces_por_semana => NULL,
      p_pase_libre => false
    ) r;

    -- La cuota becada no cambia el arancel: las siguientes salen de precio_pactado.
    UPDATE public.contrataciones SET precio_pactado = v_plan.precio WHERE id = v_contratacion_id;
    v_inscripto := true;
  END IF;

  IF p_peso_corporal_kg IS NOT NULL OR p_sexo IS NOT NULL THEN
    UPDATE public.perfiles
    SET peso_corporal_kg = COALESCE(p_peso_corporal_kg, peso_corporal_kg),
        sexo = COALESCE(p_sexo, sexo)
    WHERE id = p_alumno_id;
  END IF;

  -- Mediodía UTC: evita que el cast ::date de v_prs cambie el día.
  v_fecha := (p_fecha + TIME '12:00') AT TIME ZONE 'UTC';

  SELECT rs.id INTO v_sesion_id
  FROM public.registro_sesiones rs
  WHERE rs.alumno_id = p_alumno_id
    AND rs.dia_id IS NULL
    AND rs.fecha = v_fecha
    AND rs.clase_id IS NOT DISTINCT FROM p_clase_id
  ORDER BY rs.created_at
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

  RETURN jsonb_build_object(
    'sesion_id', v_sesion_id,
    'inscripto', v_inscripto,
    'contratacion_id', v_contratacion_id,
    'plan_nombre', CASE WHEN v_inscripto THEN v_plan.nombre END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_marca_ranking(UUID, UUID, TEXT, NUMERIC, INTEGER, DATE, UUID, NUMERIC, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.registrar_marca_ranking(UUID, UUID, TEXT, NUMERIC, INTEGER, DATE, UUID, NUMERIC, TEXT) TO authenticated, service_role;

COMMIT;

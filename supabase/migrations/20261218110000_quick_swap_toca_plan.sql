-- GOZS-1443 (T-13, ADR-006): quick_swap_ejercicio avisa por Realtime.
--
-- El cambio rápido de ejercicio desde las alertas de dolor actualiza ejercicios_en_rutina, que no está
-- publicada. La Athlete App escucha solo planes_entrenamiento (20261218100000), así que la RPC ahora
-- también toca la fila del plan, igual que guardar_rutina en cada guardado. Es la definición vigente
-- (20261123130000_limpiar_columnas_sin_uso.sql, §4) sin otros cambios que el paso 8b.

CREATE OR REPLACE FUNCTION public.quick_swap_ejercicio(
  p_ejercicio_en_rutina_id UUID,
  p_nuevo_ejercicio_id UUID,
  p_alerta_id UUID DEFAULT NULL,
  p_motivo TEXT DEFAULT NULL
)
RETURNS public.ejercicios_en_rutina
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item_id UUID;
  v_old_ejercicio_id UUID;
  v_plan_id UUID;
  v_alumno_id UUID;
  v_plan_profesor_id UUID;
  v_caller_role TEXT;
  v_new_nombre TEXT;
  v_swap_note TEXT;
  v_responsable_id UUID;
  v_reporte_id UUID;
  v_rutina_item public.ejercicios_en_rutina%ROWTYPE;
BEGIN
  -- 1. Validar que exista el ejercicio en rutina y capturar relaciones de control
  SELECT er.id, er.ejercicio_id, pe.id, pe.alumno_id, pe.profesor_id
  INTO v_item_id, v_old_ejercicio_id, v_plan_id, v_alumno_id, v_plan_profesor_id
  FROM public.ejercicios_en_rutina er
  JOIN public.dias_rutina dr ON dr.id = er.dia_id
  JOIN public.planes_entrenamiento pe ON pe.id = dr.plan_id
  WHERE er.id = p_ejercicio_en_rutina_id;

  IF v_item_id IS NULL THEN
    RAISE EXCEPTION 'Ejercicio en rutina no encontrado con ID: %', p_ejercicio_en_rutina_id
      USING ERRCODE = '22023';
  END IF;

  -- 2. Validar que exista el nuevo ejercicio en el catálogo
  SELECT nombre INTO v_new_nombre
  FROM public.ejercicios
  WHERE id = p_nuevo_ejercicio_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Nuevo ejercicio no encontrado con ID: %', p_nuevo_ejercicio_id
      USING ERRCODE = '22023';
  END IF;

  -- 3. SEGURIDAD ESTRICTA (ADR-002):
  -- Rechazar con 42501 si quien invoca es ALUMNO (el alumno NO puede elegir ni ejecutar el reemplazo)
  IF auth.uid() IS NOT NULL THEN
    SELECT rol INTO v_caller_role
    FROM public.perfiles
    WHERE id = auth.uid();

    IF v_caller_role = 'ALUMNO' OR auth.uid() = v_alumno_id THEN
      RAISE EXCEPTION 'Operación no permitida: el alumno no puede elegir ni ejecutar la sustitución de ejercicios'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Validar permisos de modificación: solo entrenador asignado, dueño del plan, admin o service_role
  IF NOT (
    public.es_admin()
    OR auth.role() = 'service_role'
    OR (auth.uid() IS NOT NULL AND auth.uid() = v_plan_profesor_id)
    OR (auth.uid() IS NOT NULL AND v_alumno_id IS NOT NULL AND public.es_entrenador_de(v_alumno_id))
  ) THEN
    RAISE EXCEPTION 'No autorizado para modificar la rutina de este alumno'
      USING ERRCODE = '42501';
  END IF;

  -- 4. Determinar responsable_id de la sustitución
  v_responsable_id := COALESCE(auth.uid(), v_plan_profesor_id);

  -- 5. Vincular reporte de dolor si existe pendiente
  IF v_alumno_id IS NOT NULL AND v_old_ejercicio_id IS NOT NULL THEN
    SELECT id INTO v_reporte_id
    FROM public.alumno_historial_dolor
    WHERE alumno_id = v_alumno_id
      AND ejercicio_id = v_old_ejercicio_id
      AND estado IN ('PENDIENTE', 'ACTIVO')
    ORDER BY created_at DESC
    LIMIT 1;
  END IF;

  -- 6. REGISTRO ESTRUCTURADO: Guardar fila en public.sustituciones_ejercicios ANTES de actualizar la rutina
  INSERT INTO public.sustituciones_ejercicios (
    plan_id,
    ejercicio_en_rutina_id,
    ejercicio_original_id,
    ejercicio_sustituto_id,
    reporte_dolor_id,
    motivo,
    responsable_id,
    created_at
  ) VALUES (
    v_plan_id,
    p_ejercicio_en_rutina_id,
    v_old_ejercicio_id,
    p_nuevo_ejercicio_id,
    v_reporte_id,
    p_motivo,
    v_responsable_id,
    now()
  );

  -- 7. Construir nota explicativa de sustitución
  v_swap_note := 'Sustituido por ' || v_new_nombre ||
    CASE WHEN p_motivo IS NOT NULL AND TRIM(p_motivo) <> '' THEN ' (Motivo: ' || TRIM(p_motivo) || ')' ELSE '' END;

  -- 8. Actualizar ejercicios_en_rutina para la rutina vigente
  -- (Inmutabilidad total: registro_sesiones y registro_series completadas permanecen 100% inmutables)
  UPDATE public.ejercicios_en_rutina
  SET ejercicio_id = p_nuevo_ejercicio_id,
      notas = CASE
        WHEN notas IS NULL OR TRIM(notas) = '' THEN v_swap_note
        ELSE notas || E'\n' || v_swap_note
      END,
      updated_at = now()
  WHERE id = p_ejercicio_en_rutina_id
  RETURNING * INTO v_rutina_item;

  -- 8b. GOZS-1443 (T-13): tocar la fila del plan para que Realtime avise al alumno («tu plan cambió»).
  -- El árbol no se publica; la señal es planes_entrenamiento (handle_updated_at mueve updated_at).
  UPDATE public.planes_entrenamiento
  SET updated_at = now()
  WHERE id = v_plan_id;

  -- 9. Actualizar alerta correspondiente si existe
  IF p_alerta_id IS NOT NULL THEN
    UPDATE public.alertas_entrenador
    SET estado = 'ATENDIDO',
        accion_tomada = COALESCE(p_motivo, 'Sustitución por ' || v_new_nombre),
        resuelto_por = v_responsable_id,
        resuelto_at = now(),
        updated_at = now()
    WHERE id = p_alerta_id;
  ELSIF v_alumno_id IS NOT NULL AND v_old_ejercicio_id IS NOT NULL THEN
    UPDATE public.alertas_entrenador
    SET estado = 'ATENDIDO',
        accion_tomada = COALESCE(p_motivo, 'Sustitución por ' || v_new_nombre),
        resuelto_por = v_responsable_id,
        resuelto_at = now(),
        updated_at = now()
    WHERE id = (
      SELECT id
      FROM public.alertas_entrenador
      WHERE alumno_id = v_alumno_id
        AND ejercicio_id = v_old_ejercicio_id
        AND estado = 'PENDIENTE'
      ORDER BY created_at DESC
      LIMIT 1
    );
  END IF;

  -- 10. Actualizar caso en alumno_historial_dolor a ATENDIDO si aplica
  IF v_reporte_id IS NOT NULL THEN
    UPDATE public.alumno_historial_dolor
    SET estado = 'ATENDIDO',
        notas_profesor = CASE
          WHEN notas_profesor IS NULL OR TRIM(notas_profesor) = ''
            THEN 'Sustituido por ' || v_new_nombre || COALESCE(' (Motivo: ' || p_motivo || ')', '')
          ELSE notas_profesor || E'\nSustituido por ' || v_new_nombre
        END,
        updated_at = now()
    WHERE id = v_reporte_id;
  END IF;

  RETURN v_rutina_item;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.quick_swap_ejercicio(UUID, UUID, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.quick_swap_ejercicio(UUID, UUID, UUID, TEXT) TO authenticated, service_role;

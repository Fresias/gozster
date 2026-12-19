-- GOZS-1656 · OPT-08: clases fijas en lote y edición de perfil del alumno en una transacción.
-- Solo agrega dos funciones nuevas. No modifica asignar_clase_fija, renovar_contratacion,
-- asignar_suscripcion_y_cobro ni configurar_tambien_entrena.
--
-- 1) asignar_clases_fijas(alumno, horarios[]): varias clases fijas en un viaje. Reusa
--    public.asignar_clase_fija (permisos, horario activo, membresía GZ004, actividad GZ003, tope GZ002,
--    candado de la contratación). Cada horario corre en su subtransacción: uno que falla no deshace los
--    demás. Idempotente: un horario que ya era clase fija (GZ008) vuelve en `asignadas` con
--    `ya_estaba = true`. 42501 (sin permiso sobre el alumno) corta toda la llamada.
--    SECURITY INVOKER: la escritura la autoriza asignar_clase_fija (DEFINER) y la lectura de vuelta pasa
--    por la política clases_fijas_select_alumno_o_staff.
--
-- 2) actualizar_perfil_alumno(alumno, cambios): reemplaza las hasta 4 escrituras en serie de la ficha.
--    Todo o nada. SECURITY INVOKER: cada escritura pasa por la misma RLS que hoy
--    (perfiles_update_propio_o_entrenador, alumno_actividades_*_staff,
--    contrataciones_update_entrenador_o_admin). 0 filas tocadas = sin permiso (42501).
CREATE OR REPLACE FUNCTION public.asignar_clases_fijas(p_alumno_id uuid, p_horario_ids uuid[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_horario uuid;
  v_id uuid;
  v_asignadas jsonb := '[]'::jsonb;
  v_fallidas jsonb := '[]'::jsonb;
  v_ya boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_alumno_id IS NULL THEN
    RAISE EXCEPTION 'Falta el alumno' USING ERRCODE = '22023';
  END IF;
  IF coalesce(cardinality(p_horario_ids), 0) > 30 THEN
    RAISE EXCEPTION 'Demasiados horarios en una sola llamada' USING ERRCODE = '22023';
  END IF;

  FOR v_horario IN
    SELECT h FROM unnest(coalesce(p_horario_ids, '{}'::uuid[])) WITH ORDINALITY AS t(h, n)
    WHERE h IS NOT NULL
    GROUP BY h ORDER BY min(n)
  LOOP
    v_ya := false;
    BEGIN
      v_id := public.asignar_clase_fija(v_horario, p_alumno_id);
    EXCEPTION
      WHEN SQLSTATE 'GZ008' THEN
        v_ya := true;
        SELECT cf.id INTO v_id FROM public.clases_fijas cf
        WHERE cf.alumno_id = p_alumno_id AND cf.horario_id = v_horario;
      WHEN SQLSTATE '42501' THEN
        RAISE; -- sin permiso sobre el alumno: falla toda la llamada, igual para todos los horarios
      WHEN OTHERS THEN
        v_fallidas := v_fallidas || jsonb_build_object(
          'horario_id', v_horario, 'code', SQLSTATE, 'message', SQLERRM);
        CONTINUE;
    END;
    v_asignadas := v_asignadas || (
      SELECT jsonb_build_object(
               'id', cf.id, 'alumno_id', cf.alumno_id, 'horario_id', cf.horario_id,
               'created_at', cf.created_at, 'ya_estaba', v_ya)
      FROM public.clases_fijas cf WHERE cf.id = v_id);
  END LOOP;

  RETURN jsonb_build_object('asignadas', v_asignadas, 'fallidas', v_fallidas);
END;
$$;
REVOKE ALL ON FUNCTION public.asignar_clases_fijas(uuid, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_clases_fijas(uuid, uuid[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.actualizar_perfil_alumno(p_alumno_id uuid, p_cambios jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_p jsonb := p_cambios -> 'perfil';
  v_a jsonb := p_cambios -> 'actividades';
  v_ar jsonb := p_cambios -> 'arancel';
  v_extra text;
  v_perfil jsonb;
  v_contratacion jsonb;
  v_actividades jsonb;
  v_elegidas text[];
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;
  IF p_alumno_id IS NULL OR p_cambios IS NULL OR jsonb_typeof(p_cambios) <> 'object' THEN
    RAISE EXCEPTION 'Faltan datos: alumno y cambios' USING ERRCODE = '22023';
  END IF;

  IF v_p IS NOT NULL AND jsonb_typeof(v_p) = 'object' AND v_p <> '{}'::jsonb THEN
    SELECT k INTO v_extra FROM jsonb_object_keys(v_p) AS k
    WHERE k NOT IN ('nombre_completo', 'nombre_preferido', 'telefono', 'sexo', 'peso_corporal_kg',
                    'cuestionario_requerido')
    LIMIT 1;
    IF v_extra IS NOT NULL THEN
      RAISE EXCEPTION 'Campo de perfil no editable desde aquí: %', v_extra USING ERRCODE = '22023';
    END IF;

    UPDATE public.perfiles pf SET
      nombre_completo = CASE WHEN v_p ? 'nombre_completo' THEN v_p ->> 'nombre_completo' ELSE pf.nombre_completo END,
      nombre_preferido = CASE WHEN v_p ? 'nombre_preferido' THEN v_p ->> 'nombre_preferido' ELSE pf.nombre_preferido END,
      telefono = CASE WHEN v_p ? 'telefono' THEN v_p ->> 'telefono' ELSE pf.telefono END,
      sexo = CASE WHEN v_p ? 'sexo' THEN v_p ->> 'sexo' ELSE pf.sexo END,
      peso_corporal_kg = CASE WHEN v_p ? 'peso_corporal_kg' THEN (v_p ->> 'peso_corporal_kg')::numeric ELSE pf.peso_corporal_kg END,
      cuestionario_requerido = CASE WHEN v_p ? 'cuestionario_requerido' THEN (v_p ->> 'cuestionario_requerido')::boolean ELSE pf.cuestionario_requerido END
    WHERE pf.id = p_alumno_id
    RETURNING jsonb_build_object(
      'id', pf.id, 'nombre_completo', pf.nombre_completo, 'nombre_preferido', pf.nombre_preferido,
      'telefono', pf.telefono, 'sexo', pf.sexo, 'peso_corporal_kg', pf.peso_corporal_kg,
      'cuestionario_requerido', pf.cuestionario_requerido, 'updated_at', pf.updated_at)
    INTO v_perfil;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No tienes permiso para editar este alumno' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF v_a IS NOT NULL AND jsonb_typeof(v_a) = 'array' THEN
    -- Mismo criterio que alumno_actividades_*_staff. Sin esto, un entrenador ajeno que manda una lista
    -- vacía sobre un alumno sin actividades visibles para él pasaría el control de resultado de abajo.
    IF NOT ((SELECT private.es_admin())
            OR ((SELECT private.es_entrenador_o_admin())
                AND p_alumno_id IN (SELECT private.mis_alumnos()))) THEN
      RAISE EXCEPTION 'No tienes permiso para editar las actividades de este alumno' USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(array_agg(x.actividad), '{}'::text[]) INTO v_elegidas
    FROM jsonb_to_recordset(v_a) AS x(actividad text);

    INSERT INTO public.alumno_actividades (alumno_id, actividad, veces_por_semana, pase_libre, sin_dias_fijos)
    SELECT p_alumno_id, x.actividad, x.veces_por_semana, coalesce(x.pase_libre, false), coalesce(x.sin_dias_fijos, false)
    FROM jsonb_to_recordset(v_a) AS x(actividad text, veces_por_semana integer, pase_libre boolean, sin_dias_fijos boolean)
    ON CONFLICT (alumno_id, actividad) DO UPDATE
      SET veces_por_semana = EXCLUDED.veces_por_semana,
          pase_libre = EXCLUDED.pase_libre,
          sin_dias_fijos = EXCLUDED.sin_dias_fijos;

    DELETE FROM public.alumno_actividades aa
    WHERE aa.alumno_id = p_alumno_id AND NOT (aa.actividad = ANY (v_elegidas));

    -- La RLS de DELETE no da error si no deja borrar: se comprueba el resultado.
    IF (SELECT count(*) FROM public.alumno_actividades aa WHERE aa.alumno_id = p_alumno_id)
       <> (SELECT count(DISTINCT e) FROM unnest(v_elegidas) AS e) THEN
      RAISE EXCEPTION 'No tienes permiso para editar las actividades de este alumno' USING ERRCODE = '42501';
    END IF;

    SELECT coalesce(jsonb_agg(jsonb_build_object(
             'id', aa.id, 'alumno_id', aa.alumno_id, 'actividad', aa.actividad,
             'veces_por_semana', aa.veces_por_semana, 'pase_libre', aa.pase_libre,
             'sin_dias_fijos', aa.sin_dias_fijos, 'created_at', aa.created_at, 'updated_at', aa.updated_at)
           ORDER BY aa.created_at), '[]'::jsonb)
    INTO v_actividades
    FROM public.alumno_actividades aa WHERE aa.alumno_id = p_alumno_id;
  END IF;

  IF v_ar IS NOT NULL AND jsonb_typeof(v_ar) = 'object' THEN
    UPDATE public.contrataciones c
    SET precio_pactado = (v_ar ->> 'precio')::numeric
    WHERE c.id = (v_ar ->> 'contratacion_id')::uuid
      AND c.alumno_id = p_alumno_id
    RETURNING jsonb_build_object('id', c.id, 'alumno_id', c.alumno_id, 'precio_pactado', c.precio_pactado,
                                 'updated_at', c.updated_at)
    INTO v_contratacion;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'No tienes permiso para cambiar el arancel de este alumno' USING ERRCODE = '42501';
    END IF;
  END IF;

  -- Cada clave vuelve solo si esa parte se pidio: el front fusiona lo que llega y no toca el resto.
  RETURN jsonb_strip_nulls(jsonb_build_object(
    'perfil', v_perfil, 'actividades', v_actividades, 'contratacion', v_contratacion));
END;
$$;
REVOKE ALL ON FUNCTION public.actualizar_perfil_alumno(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.actualizar_perfil_alumno(uuid, jsonb) TO authenticated, service_role;

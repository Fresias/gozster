-- ============================================================================
-- GOZS-1094 (Refs #827): Alta multi-actividad sin plan falla con 22023.
--
-- El modal "Alta de alumno" guarda primero las actividades en alumno_actividades
-- y luego llama a asignar_suscripcion_y_cobro con p_plan_id = NULL y
-- p_actividad = NULL cuando hay 2+ actividades (p. ej. Funcional + Rutinas
-- Online) sin un plan de membresía equivalente. La RPC rechazaba la llamada
-- ('Indicá un plan o una actividad', 22023) y se perdía el cobro inicial.
--
-- Cambio quirúrgico: se acepta plan y actividad nulos SOLO si el alumno ya tiene
-- actividades registradas. La contratación queda con actividad NULL (multi) y
-- tipo_servicio PRESENCIAL si incluye Funcional/Boxeo, si no ASESORIA_ONLINE.
-- alumno_actividades no se toca en ese caso (ya lo hizo el alta).
--
-- Mismo patrón que 20261123160000: se reescribe el cuerpo vigente con replace()
-- y falla si los anclajes ya no existen. Idempotente (marca GOZS-1094).
-- ============================================================================

DO $$
DECLARE
  c_firma CONSTANT TEXT :=
    'public.asignar_suscripcion_y_cobro(uuid,uuid,text,numeric,boolean,text,boolean,text,text,integer,boolean)';
  c_validacion_old CONSTANT TEXT :=
'  IF p_plan_id IS NULL AND v_actividad_norm IS NULL THEN
    RAISE EXCEPTION';
  c_validacion_new CONSTANT TEXT :=
'  IF p_plan_id IS NULL AND v_actividad_norm IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.alumno_actividades WHERE alumno_id = p_alumno_id) THEN
    RAISE EXCEPTION';
  c_resolucion_old CONSTANT TEXT :=
'      v_actividad_final := NULL;
    END IF;
  END IF;';
  c_resolucion_new CONSTANT TEXT :=
'      v_actividad_final := NULL;
    END IF;
  ELSE
    -- GOZS-1094: multi-actividad sin plan (actividades ya registradas en el alta)
    v_tipo_servicio := CASE
      WHEN EXISTS (
        SELECT 1 FROM public.alumno_actividades
        WHERE alumno_id = p_alumno_id AND actividad IN (''FUNCIONAL'', ''BOXEO'')
      ) THEN ''PRESENCIAL''
      ELSE ''ASESORIA_ONLINE''
    END;
    v_actividad_final := NULL;
  END IF;';
  v_def TEXT;
BEGIN
  v_def := pg_get_functiondef(c_firma::regprocedure);

  IF position('GOZS-1094' IN v_def) > 0 THEN
    RETURN;
  END IF;

  IF position(c_validacion_old IN v_def) = 0 OR position(c_resolucion_old IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1094: % no contiene los anclajes esperados', c_firma;
  END IF;

  v_def := replace(v_def, c_validacion_old, c_validacion_new);
  v_def := replace(v_def, c_resolucion_old, c_resolucion_new);
  EXECUTE v_def;
END;
$$;

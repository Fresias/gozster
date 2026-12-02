-- GOZS-1061 (Refs #788):
-- 1) Ampliar chk_eer_repeticiones_formato para aceptar rango con barra (X/Y con 1 <= X <= Y <= 100)
--    y dropset 'AL FALLO' (case-insensitive).
-- 2) Actualizar public.guardar_rutina (jsonb) para:
--    - Permitir edición in-place conservando plan_id incluso con sesiones registradas,
--      reconciliando dias_rutina y ejercicios_en_rutina por id para preservar FKs históricas
--      (registro_sesiones.dia_id / dia_sugerido_id, alumno_historial_dolor / sustituciones).
--    - Soportar modo plantilla reutilizable (como_plantilla: true) sin tocar el plan del alumno,
--      tanto con días editados en payload como clonando atómicamente desde v_plan_id.
--    - Persistir tags en planes_entrenamiento en UPDATE e INSERT.
-- Migración estrictamente append-only e idempotente.

BEGIN;

-- 1. Actualizar CHECK chk_eer_repeticiones_formato en ejercicios_en_rutina
DO $$
DECLARE
  v_expr CONSTANT TEXT := $c$
    repeticiones ~ '^\d{1,3}(-\d{1,3})*$'
    OR repeticiones ~ '^\d{1,2}x\d{1,3}$'
    OR (
      CASE
        WHEN repeticiones ~ '^\d{1,3}/\d{1,3}$' THEN
          split_part(repeticiones, '/', 1)::int BETWEEN 1 AND 100
          AND split_part(repeticiones, '/', 2)::int BETWEEN 1 AND 100
          AND split_part(repeticiones, '/', 1)::int <= split_part(repeticiones, '/', 2)::int
        ELSE false
      END
    )
    OR lower(btrim(repeticiones)) = 'al fallo'
  $c$;
  v_malas BIGINT;
BEGIN
  ALTER TABLE public.ejercicios_en_rutina
    DROP CONSTRAINT IF EXISTS chk_eer_repeticiones_formato;

  EXECUTE format(
    'ALTER TABLE public.ejercicios_en_rutina ADD CONSTRAINT chk_eer_repeticiones_formato CHECK (%s) NOT VALID',
    v_expr
  );

  EXECUTE format(
    'SELECT count(*) FROM public.ejercicios_en_rutina WHERE NOT COALESCE(%s, true)',
    v_expr
  ) INTO v_malas;

  IF v_malas = 0 THEN
    ALTER TABLE public.ejercicios_en_rutina
      VALIDATE CONSTRAINT chk_eer_repeticiones_formato;
  ELSE
    RAISE NOTICE 'GOZS-1061: % filas de ejercicios_en_rutina violan chk_eer_repeticiones_formato - corregirlas y ejecutar VALIDATE CONSTRAINT',
      v_malas;
  END IF;
END
$$;

-- 2. Actualizar public.guardar_rutina (misma firma jsonb y search_path = 'public')
CREATE OR REPLACE FUNCTION public.guardar_rutina (p_payload jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_plan_id UUID := NULLIF(p_payload #>> '{plan_id}', '')::UUID;
  v_como_nueva BOOLEAN := COALESCE((p_payload #>> '{como_nueva}')::BOOLEAN, false);
  v_como_plantilla BOOLEAN := COALESCE((p_payload #>> '{como_plantilla}')::BOOLEAN, false);
  v_en_sitio BOOLEAN;
  v_copiar_dias_de_origen BOOLEAN;
  v_alumno_id UUID := NULLIF(p_payload #>> '{alumno_id}', '')::UUID;
  v_nombre TEXT := NULLIF(TRIM(p_payload #>> '{nombre}'), '');
  v_plan public.planes_entrenamiento%ROWTYPE;
  v_estado public.estado_plan;
  v_estado_pedido TEXT := NULLIF(p_payload #>> '{estado}', '');
  v_tiene_tags BOOLEAN := (p_payload ? 'tags');
  v_tags TEXT[];
  v_nuevo_id UUID;
  v_orden_offset INTEGER;
  v_dias_conservados UUID[] := '{}'::UUID[];
  v_ejs_conservados UUID[];
  v_dia_id UUID;
  v_dia_id_raw TEXT;
  v_dia_id_candidato UUID;
  v_dia_nombre TEXT;
  v_ej_id UUID;
  v_ej_id_raw TEXT;
  v_ej_id_candidato UUID;
  v_dia JSONB;
  v_ej JSONB;
  r_dia RECORD;
  v_dia_n INTEGER := 0;
  v_ej_n INTEGER;
  v_ej_nombre TEXT;
  v_grupos_validos INTEGER[];
  v_es_ss BOOLEAN;
  v_restriccion TEXT;
BEGIN
  IF auth.uid() IS NULL OR NOT public.es_entrenador_o_admin() THEN
    RAISE EXCEPTION 'No tienes permiso para guardar rutinas' USING ERRCODE = 'GZ010';
  END IF;
  IF v_nombre IS NULL THEN
    RAISE EXCEPTION 'La rutina necesita un nombre' USING ERRCODE = 'GZ010';
  END IF;
  -- GOZS-323: tope de comentarios del plan, con mensaje humano antes de tocar nada
  IF char_length(p_payload #>> '{comentarios}') > 5000 THEN
    RAISE EXCEPTION 'Los comentarios de la rutina no pueden superar los 5000 caracteres'
      USING ERRCODE = 'GZ010';
  END IF;
  IF v_estado_pedido IS NOT NULL AND v_estado_pedido NOT IN ('BORRADOR', 'ACTIVO') THEN
    RAISE EXCEPTION 'Estado de rutina inválido' USING ERRCODE = 'GZ010';
  END IF;

  IF v_tiene_tags AND jsonb_typeof(p_payload -> 'tags') <> 'null' THEN
    IF jsonb_typeof(p_payload -> 'tags') <> 'array' THEN
      RAISE EXCEPTION 'Las etiquetas de la rutina deben ser una lista' USING ERRCODE = 'GZ010';
    END IF;
    SELECT COALESCE(array_agg(val), '{}'::TEXT[])
    INTO v_tags
    FROM jsonb_array_elements_text(p_payload -> 'tags') AS val;
  END IF;

  v_copiar_dias_de_origen := (
    v_como_plantilla
    AND v_plan_id IS NOT NULL
    AND (NOT (p_payload ? 'dias') OR jsonb_typeof(p_payload -> 'dias') = 'null')
  );

  IF NOT v_copiar_dias_de_origen THEN
    IF jsonb_typeof(p_payload -> 'dias') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_payload -> 'dias') = 0 THEN
      RAISE EXCEPTION 'La rutina necesita al menos un día' USING ERRCODE = 'GZ010';
    END IF;
  END IF;

  IF v_plan_id IS NOT NULL THEN
    IF v_como_plantilla THEN
      SELECT * INTO v_plan FROM public.planes_entrenamiento WHERE id = v_plan_id FOR SHARE;
    ELSE
      SELECT * INTO v_plan FROM public.planes_entrenamiento WHERE id = v_plan_id FOR UPDATE;
    END IF;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'La rutina que intentas guardar ya no existe' USING ERRCODE = 'GZ010';
    END IF;

    IF v_como_plantilla THEN
      IF NOT (
        public.es_admin()
        OR COALESCE(v_plan.profesor_id = auth.uid(), false)
        OR (v_plan.alumno_id IS NOT NULL AND public.es_entrenador_de(v_plan.alumno_id))
        OR (v_plan.alumno_id IS NULL AND public.plan_compartido_conmigo(v_plan.id))
      ) THEN
        RAISE EXCEPTION 'No tienes permiso para guardar esta rutina como plantilla' USING ERRCODE = 'GZ010';
      END IF;
      v_alumno_id := NULL;
    ELSE
      IF NOT (
        public.es_admin()
        OR COALESCE(v_plan.profesor_id = auth.uid(), false)
        OR (v_plan.alumno_id IS NOT NULL AND public.es_entrenador_de(v_plan.alumno_id))
      ) THEN
        RAISE EXCEPTION 'No tienes permiso para modificar esta rutina' USING ERRCODE = 'GZ010';
      END IF;
      v_alumno_id := v_plan.alumno_id;
    END IF;
  ELSIF v_como_plantilla THEN
    v_alumno_id := NULL;
  ELSIF v_alumno_id IS NOT NULL
        AND NOT (public.es_admin() OR public.es_entrenador_de(v_alumno_id)) THEN
    RAISE EXCEPTION 'Ese alumno no está asignado a tu cuenta' USING ERRCODE = 'GZ010';
  END IF;

  v_en_sitio := (v_plan_id IS NOT NULL AND NOT v_como_nueva AND NOT v_como_plantilla);

  IF v_en_sitio THEN
    -- GOZS-318: otra pestaña/dispositivo guardó después de que este cliente leyó la rutina
    IF NULLIF(p_payload #>> '{version}', '') IS NOT NULL
       AND v_plan.updated_at IS DISTINCT FROM (p_payload #>> '{version}')::TIMESTAMPTZ THEN
      RAISE EXCEPTION 'Esta rutina cambió en otra pestaña o dispositivo. Recarga para ver la última versión'
        USING ERRCODE = 'GZ011';
    END IF;

    BEGIN
      UPDATE public.planes_entrenamiento
      SET nombre = v_nombre,
          comentarios = p_payload #>> '{comentarios}',
          etiqueta = p_payload #>> '{etiqueta}',
          tags = CASE WHEN v_tags IS NOT NULL THEN v_tags ELSE tags END,
          estado = CASE WHEN v_plan.alumno_id IS NULL AND v_estado_pedido IS NOT NULL
                        THEN v_estado_pedido::public.estado_plan ELSE estado END
      WHERE id = v_plan_id;
    EXCEPTION
      WHEN check_violation THEN
        GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
        IF v_restriccion = 'chk_planes_entrenamiento_tags' THEN
          RAISE EXCEPTION 'Las etiquetas de la rutina no son válidas' USING ERRCODE = 'GZ010';
        END IF;
        RAISE;
    END;

    v_nuevo_id := v_plan_id;

    -- Desplazar orden temporalmente para reconciliar/reordenar días sin chocar con UNIQUE (plan_id, orden)
    SELECT GREATEST(COALESCE(MAX(orden), 0), jsonb_array_length(p_payload -> 'dias')) + 1000
    INTO v_orden_offset
    FROM public.dias_rutina
    WHERE plan_id = v_nuevo_id;

    UPDATE public.dias_rutina
    SET orden = orden + v_orden_offset
    WHERE plan_id = v_nuevo_id;
  ELSIF v_como_plantilla THEN
    v_estado := COALESCE(v_estado_pedido, 'ACTIVO')::public.estado_plan;

    BEGIN
      INSERT INTO public.planes_entrenamiento (
        profesor_id, alumno_id, nombre, comentarios, etiqueta, tags,
        tipo, plan_origen_id, estado, fecha_inicio, fecha_fin
      )
      VALUES (
        auth.uid(),
        NULL,
        v_nombre,
        CASE
          WHEN p_payload ? 'comentarios' THEN p_payload #>> '{comentarios}'
          WHEN v_plan_id IS NOT NULL THEN v_plan.comentarios
          ELSE NULL
        END,
        CASE
          WHEN p_payload ? 'etiqueta' THEN p_payload #>> '{etiqueta}'
          WHEN v_plan_id IS NOT NULL THEN v_plan.etiqueta
          ELSE NULL
        END,
        CASE
          WHEN v_tags IS NOT NULL THEN v_tags
          WHEN v_plan_id IS NOT NULL THEN COALESCE(v_plan.tags, '{}'::TEXT[])
          ELSE '{}'::TEXT[]
        END,
        'PLANTILLA',
        v_plan_id,
        v_estado,
        now(),
        NULL
      )
      RETURNING id INTO v_nuevo_id;
    EXCEPTION
      WHEN check_violation THEN
        GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
        IF v_restriccion = 'chk_planes_entrenamiento_tags' THEN
          RAISE EXCEPTION 'Las etiquetas de la rutina no son válidas' USING ERRCODE = 'GZ010';
        END IF;
        RAISE;
    END;
  ELSE
    -- plantilla nueva: BORRADOR salvo que el payload pida ACTIVO; plan de alumno nuevo: BORRADOR;
    -- versión nueva de un plan de alumno: hereda el estado de la anterior y su fecha_inicio, y si
    -- estaba ACTIVO la reemplaza (la anterior pasa a INACTIVO)
    v_estado := CASE
      WHEN v_alumno_id IS NULL THEN COALESCE(v_estado_pedido, 'BORRADOR')
      WHEN v_plan_id IS NOT NULL THEN v_plan.estado::TEXT
      ELSE 'BORRADOR'
    END::public.estado_plan;
    IF v_plan_id IS NOT NULL AND v_alumno_id IS NOT NULL AND v_plan.estado = 'ACTIVO' THEN
      -- serializa con asignar_rutina_a_alumno y respeta uq_planes_un_activo_por_alumno
      PERFORM 1 FROM public.perfiles WHERE id = v_alumno_id FOR UPDATE;
      UPDATE public.planes_entrenamiento
      SET estado = 'INACTIVO', fecha_fin = now()
      WHERE id = v_plan_id;
    END IF;
    BEGIN
      INSERT INTO public.planes_entrenamiento (
        profesor_id, alumno_id, nombre, comentarios, etiqueta, tags,
        tipo, plan_origen_id, estado, fecha_inicio
      )
      VALUES (
        auth.uid(),
        v_alumno_id,
        v_nombre,
        p_payload #>> '{comentarios}',
        p_payload #>> '{etiqueta}',
        CASE
          WHEN v_tags IS NOT NULL THEN v_tags
          WHEN v_plan_id IS NOT NULL THEN COALESCE(v_plan.tags, '{}'::TEXT[])
          ELSE '{}'::TEXT[]
        END,
        CASE WHEN v_alumno_id IS NULL THEN 'PLANTILLA' ELSE 'DE_ALUMNO' END,
        v_plan_id,
        v_estado,
        CASE
          WHEN v_plan_id IS NOT NULL
           AND v_como_nueva
           AND v_alumno_id IS NOT NULL
           AND v_plan.alumno_id = v_alumno_id
          THEN COALESCE(v_plan.fecha_inicio, now())
          ELSE now()
        END
      )
      RETURNING id INTO v_nuevo_id;
    EXCEPTION
      WHEN check_violation THEN
        GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
        IF v_restriccion = 'chk_planes_entrenamiento_tags' THEN
          RAISE EXCEPTION 'Las etiquetas de la rutina no son válidas' USING ERRCODE = 'GZ010';
        END IF;
        RAISE;
    END;
  END IF;

  IF v_copiar_dias_de_origen THEN
    FOR r_dia IN
      SELECT id, nombre, orden
      FROM public.dias_rutina
      WHERE plan_id = v_plan_id
      ORDER BY orden ASC
    LOOP
      INSERT INTO public.dias_rutina (plan_id, nombre, orden)
      VALUES (v_nuevo_id, r_dia.nombre, r_dia.orden)
      RETURNING id INTO v_dia_id;

      INSERT INTO public.ejercicios_en_rutina (
        dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos,
        rpe_objetivo, notas, es_superserie, grupo_superserie, tempo, tempo_activo,
        tipo_serie, force_rpe_required, tipo_medicion, tiempo_objetivo_segundos,
        es_unilateral
      )
      SELECT
        v_dia_id, e.ejercicio_id, e.orden, e.series, e.repeticiones, e.descanso_segundos,
        e.rpe_objetivo, e.notas, e.es_superserie, e.grupo_superserie, e.tempo, e.tempo_activo,
        e.tipo_serie, e.force_rpe_required, e.tipo_medicion, e.tiempo_objetivo_segundos,
        e.es_unilateral
      FROM public.ejercicios_en_rutina e
      WHERE e.dia_id = r_dia.id
      ORDER BY e.orden ASC;
    END LOOP;

    RETURN v_nuevo_id;
  END IF;

  FOR v_dia IN SELECT * FROM jsonb_array_elements(p_payload -> 'dias') LOOP
    v_dia_n := v_dia_n + 1;
    v_dia_nombre := COALESCE(NULLIF(TRIM(v_dia ->> 'nombre'), ''), 'Día ' || v_dia_n);
    v_dia_id := NULL;

    IF v_en_sitio THEN
      v_dia_id_raw := NULLIF(TRIM(v_dia ->> 'id'), '');
      IF v_dia_id_raw IS NOT NULL
         AND v_dia_id_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_dia_id_candidato := v_dia_id_raw::UUID;
      ELSE
        v_dia_id_candidato := NULL;
      END IF;

      IF v_dia_id_candidato IS NOT NULL AND NOT (v_dia_id_candidato = ANY(v_dias_conservados)) THEN
        UPDATE public.dias_rutina
        SET nombre = v_dia_nombre,
            orden = v_dia_n
        WHERE id = v_dia_id_candidato
          AND plan_id = v_nuevo_id
        RETURNING id INTO v_dia_id;
      END IF;
    END IF;

    IF v_dia_id IS NULL THEN
      INSERT INTO public.dias_rutina (plan_id, nombre, orden)
      VALUES (v_nuevo_id, v_dia_nombre, v_dia_n)
      RETURNING id INTO v_dia_id;
    END IF;

    v_dias_conservados := array_append(v_dias_conservados, v_dia_id);

    -- grupos de superserie válidos del día: los que tienen >= 2 ejercicios
    BEGIN
      SELECT COALESCE(array_agg(g), '{}') INTO v_grupos_validos
      FROM (
        SELECT (x ->> 'grupo_superserie')::INTEGER AS g
        FROM jsonb_array_elements(COALESCE(v_dia -> 'ejercicios', '[]'::JSONB)) x
        WHERE COALESCE((x ->> 'es_superserie')::BOOLEAN, false)
        GROUP BY 1 HAVING count(*) >= 2
      ) q;
    EXCEPTION WHEN OTHERS THEN
      v_grupos_validos := '{}'; -- valores mal formados: el INSERT/UPDATE de abajo da el mensaje humano
    END;

    v_ejs_conservados := '{}'::UUID[];
    v_ej_n := 0;
    FOR v_ej IN SELECT * FROM jsonb_array_elements(COALESCE(v_dia -> 'ejercicios', '[]'::JSONB)) LOOP
      v_ej_n := v_ej_n + 1;
      v_ej_nombre := COALESCE(NULLIF(v_ej ->> 'nombre', ''), 'ejercicio ' || v_ej_n);
      v_ej_id := NULL;
      BEGIN
        v_es_ss := COALESCE(
          COALESCE((v_ej ->> 'es_superserie')::BOOLEAN, false)
          AND (v_ej ->> 'grupo_superserie')::INTEGER = ANY (v_grupos_validos),
          false
        );
        -- el cast a UUID va dentro del bloque: un id mal formado también da mensaje humano
        v_ej_nombre := COALESCE(
          NULLIF(v_ej ->> 'nombre', ''),
          (SELECT e.nombre FROM public.ejercicios e WHERE e.id = (v_ej ->> 'ejercicio_id')::UUID),
          v_ej_nombre
        );

        IF v_en_sitio THEN
          v_ej_id_raw := NULLIF(TRIM(v_ej ->> 'id'), '');
          IF v_ej_id_raw IS NOT NULL
             AND v_ej_id_raw ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
            v_ej_id_candidato := v_ej_id_raw::UUID;
          ELSE
            v_ej_id_candidato := NULL;
          END IF;

          IF v_ej_id_candidato IS NOT NULL AND NOT (v_ej_id_candidato = ANY(v_ejs_conservados)) THEN
            UPDATE public.ejercicios_en_rutina
            SET ejercicio_id = (v_ej ->> 'ejercicio_id')::UUID,
                orden = v_ej_n,
                series = (v_ej ->> 'series')::INTEGER,
                repeticiones = v_ej ->> 'repeticiones',
                descanso_segundos = COALESCE((v_ej ->> 'descanso_segundos')::INTEGER, 90),
                rpe_objetivo = NULLIF(btrim(v_ej ->> 'rpe_objetivo'), ''),
                notas = v_ej ->> 'notas',
                es_superserie = v_es_ss,
                grupo_superserie = CASE WHEN v_es_ss THEN (v_ej ->> 'grupo_superserie')::INTEGER END,
                tempo = COALESCE(v_ej ->> 'tempo', '3-0-1-0'),
                tempo_activo = COALESCE((v_ej ->> 'tempo_activo')::BOOLEAN, false),
                tipo_serie = COALESCE(v_ej ->> 'tipo_serie', 'NORMAL'),
                force_rpe_required = COALESCE((v_ej ->> 'force_rpe_required')::BOOLEAN, false),
                tipo_medicion = COALESCE(v_ej ->> 'tipo_medicion', 'REPS'),
                tiempo_objetivo_segundos = (v_ej ->> 'tiempo_objetivo_segundos')::INTEGER,
                es_unilateral = COALESCE((v_ej ->> 'es_unilateral')::BOOLEAN, false)
            WHERE id = v_ej_id_candidato
              AND dia_id = v_dia_id
            RETURNING id INTO v_ej_id;
          END IF;
        END IF;

        IF v_ej_id IS NULL THEN
          INSERT INTO public.ejercicios_en_rutina (
            dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, rpe_objetivo,
            notas, es_superserie, grupo_superserie, tempo, tempo_activo, tipo_serie, force_rpe_required,
            tipo_medicion, tiempo_objetivo_segundos, es_unilateral
          )
          VALUES (
            v_dia_id,
            (v_ej ->> 'ejercicio_id')::UUID,
            v_ej_n,
            (v_ej ->> 'series')::INTEGER,
            v_ej ->> 'repeticiones',
            COALESCE((v_ej ->> 'descanso_segundos')::INTEGER, 90),
            NULLIF(btrim(v_ej ->> 'rpe_objetivo'), ''),
            v_ej ->> 'notas',
            v_es_ss,
            CASE WHEN v_es_ss THEN (v_ej ->> 'grupo_superserie')::INTEGER END,
            COALESCE(v_ej ->> 'tempo', '3-0-1-0'),
            COALESCE((v_ej ->> 'tempo_activo')::BOOLEAN, false),
            COALESCE(v_ej ->> 'tipo_serie', 'NORMAL'),
            COALESCE((v_ej ->> 'force_rpe_required')::BOOLEAN, false),
            COALESCE(v_ej ->> 'tipo_medicion', 'REPS'),
            (v_ej ->> 'tiempo_objetivo_segundos')::INTEGER,
            COALESCE((v_ej ->> 'es_unilateral')::BOOLEAN, false)
          )
          RETURNING id INTO v_ej_id;
        END IF;

        v_ejs_conservados := array_append(v_ejs_conservados, v_ej_id);
      EXCEPTION
        WHEN foreign_key_violation THEN
          RAISE EXCEPTION 'No se pudo guardar ''%'' (día %): el ejercicio ya no existe en el catálogo',
            v_ej_nombre, v_dia_n USING ERRCODE = 'GZ010';
        WHEN check_violation THEN
          -- GOZS-323 / GOZS-1061: dice qué valor falló en vez del mensaje genérico
          GET STACKED DIAGNOSTICS v_restriccion = CONSTRAINT_NAME;
          RAISE EXCEPTION 'No se pudo guardar ''%'' (día %): %', v_ej_nombre, v_dia_n,
            CASE v_restriccion
              WHEN 'chk_eer_repeticiones_formato' THEN 'las repeticiones deben ser como 10, 8-12, 8/12, 3x10 o AL FALLO'
              WHEN 'chk_eer_series_rango' THEN 'las series deben estar entre 1 y 20'
              WHEN 'chk_eer_descanso_rango' THEN 'el descanso debe estar entre 0 y 900 segundos'
              WHEN 'chk_eer_rpe_objetivo_rango' THEN 'el RPE objetivo debe estar entre 1 y 10'
              WHEN 'chk_eer_notas_largo' THEN 'las notas no pueden superar los 2000 caracteres'
              ELSE 'revisa series, repeticiones y demás valores'
            END USING ERRCODE = 'GZ010';
        WHEN OTHERS THEN
          RAISE EXCEPTION 'No se pudo guardar ''%'' (día %): revisa series, repeticiones y demás valores',
            v_ej_nombre, v_dia_n USING ERRCODE = 'GZ010';
      END;
    END LOOP;

    IF v_en_sitio THEN
      DELETE FROM public.ejercicios_en_rutina
      WHERE dia_id = v_dia_id
        AND NOT (id = ANY(v_ejs_conservados));
    END IF;
  END LOOP;

  IF v_en_sitio THEN
    DELETE FROM public.dias_rutina
    WHERE plan_id = v_nuevo_id
      AND NOT (id = ANY(v_dias_conservados));
  END IF;

  RETURN v_nuevo_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.guardar_rutina (jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guardar_rutina (jsonb) TO authenticated;

COMMIT;

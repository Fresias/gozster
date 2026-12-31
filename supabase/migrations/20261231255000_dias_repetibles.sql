-- GOZS-1711: días repetibles. El entrenador marca un día y el alumno lo hace cuando quiera, las veces que quiera.
--
-- dias_rutina.repetible (NOT NULL DEFAULT false) y las funciones que listan las columnas del día una por una:
--   guardar_rutina              guarda la marca; si el payload no la trae, el día existente conserva la suya.
--   clonar_plan_entrenamiento   la copia (la usa asignar_rutina_a_alumno).
--   copiar_dia_a_rutina         rearma todos los días del destino: sin la marca la borraría en los demás.
--   private.plan_con_arbol      la devuelve (guardar_rutina_con_arbol la hereda de acá y de guardar_rutina).
--   ficha_alumno                la devuelve en el árbol de rutinas.
-- Cada cuerpo es el vigente (20261221100000, 20261230211655, 20261231180000) más `repetible`; misma firma y permisos.
--
-- sync_alumno no cambia: manda la fila entera del día (to_jsonb) y su huella usa el updated_at del día y del plan,
-- que guardar_rutina sube con cada guardado (handle_updated_at).
-- restaurar_filas_respaldo no cambia: el valor por defecto para respaldos anteriores a la columna lo completan
-- scripts/backup-restore-gozs.mjs y scripts/restaurar-rutinas-respaldo.sql.
-- Idempotente.

BEGIN;

ALTER TABLE public.dias_rutina
  ADD COLUMN IF NOT EXISTS repetible boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.dias_rutina.repetible IS
  'GOZS-1711: true = el alumno puede hacer este día cuando quiera, las veces que quiera; queda fuera de la secuencia semanal.';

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
  v_repetible BOOLEAN;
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
      SELECT id, nombre, orden, repetible
      FROM public.dias_rutina
      WHERE plan_id = v_plan_id
      ORDER BY orden ASC
    LOOP
      INSERT INTO public.dias_rutina (plan_id, nombre, orden, repetible)
      VALUES (v_nuevo_id, r_dia.nombre, r_dia.orden, r_dia.repetible)
      RETURNING id INTO v_dia_id;

      INSERT INTO public.ejercicios_en_rutina (
        dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos,
        rpe_objetivo, notas, es_superserie, grupo_superserie, tempo, tempo_activo,
        tipo_serie, force_rpe_required, tipo_medicion, tiempo_objetivo_segundos,
        es_unilateral, descanso_max_segundos
      )
      SELECT
        v_dia_id, e.ejercicio_id, e.orden, e.series, e.repeticiones, e.descanso_segundos,
        e.rpe_objetivo, e.notas, e.es_superserie, e.grupo_superserie, e.tempo, e.tempo_activo,
        e.tipo_serie, e.force_rpe_required, e.tipo_medicion, e.tiempo_objetivo_segundos,
        e.es_unilateral, e.descanso_max_segundos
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
    -- GOZS-1711: sin la clave (app vieja en caché) queda NULL y el día existente conserva su marca
    v_repetible := CASE WHEN jsonb_typeof(v_dia -> 'repetible') = 'boolean'
                        THEN (v_dia ->> 'repetible')::BOOLEAN END;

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
            orden = v_dia_n,
            repetible = COALESCE(v_repetible, repetible)
        WHERE id = v_dia_id_candidato
          AND plan_id = v_nuevo_id
        RETURNING id INTO v_dia_id;
      END IF;
    END IF;

    IF v_dia_id IS NULL THEN
      INSERT INTO public.dias_rutina (plan_id, nombre, orden, repetible)
      VALUES (v_nuevo_id, v_dia_nombre, v_dia_n, COALESCE(v_repetible, false))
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
                es_unilateral = COALESCE((v_ej ->> 'es_unilateral')::BOOLEAN, false),
                descanso_max_segundos = (v_ej ->> 'descanso_max_segundos')::INTEGER
            WHERE id = v_ej_id_candidato
              AND dia_id = v_dia_id
            RETURNING id INTO v_ej_id;
          END IF;
        END IF;

        IF v_ej_id IS NULL THEN
          INSERT INTO public.ejercicios_en_rutina (
            dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, rpe_objetivo,
            notas, es_superserie, grupo_superserie, tempo, tempo_activo, tipo_serie, force_rpe_required,
            tipo_medicion, tiempo_objetivo_segundos, es_unilateral, descanso_max_segundos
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
            COALESCE((v_ej ->> 'es_unilateral')::BOOLEAN, false),
            (v_ej ->> 'descanso_max_segundos')::INTEGER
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
              WHEN 'chk_eer_repeticiones_formato' THEN 'las repeticiones deben ser como 10, 8-12, 8/12, 3x10 o AL FALLO (tiempo: 30 o 30/45 s, hasta 900)'
              WHEN 'chk_eer_series_rango' THEN 'las series deben estar entre 1 y 20'
              WHEN 'chk_eer_descanso_rango' THEN 'el descanso debe estar entre 0 y 900 segundos'
              WHEN 'chk_eer_descanso_max_rango' THEN 'el rango de descanso va de menor a mayor, hasta 900 segundos (ej. 60/90)'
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

CREATE OR REPLACE FUNCTION public.clonar_plan_entrenamiento(p_plan_id uuid, p_nuevo_nombre text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_plan_origen public.planes_entrenamiento%ROWTYPE;
  v_nuevo_plan_id UUID;
  v_nuevo_dia_id UUID;
  v_nombre_final TEXT;
  r_dia RECORD;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_plan_origen
  FROM public.planes_entrenamiento
  WHERE id = p_plan_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Plan de entrenamiento no encontrado con ID: %', p_plan_id;
  END IF;

  IF NOT (
    public.es_admin()
    OR COALESCE(v_plan_origen.profesor_id = auth.uid(), false)
    OR (v_plan_origen.alumno_id IS NOT NULL AND public.es_entrenador_de(v_plan_origen.alumno_id))
    OR (v_plan_origen.alumno_id IS NULL AND public.plan_compartido_conmigo(v_plan_origen.id))
    -- GOZS-1381: plantillas genéricas del producto (catálogo cerrado), solo staff
    OR (public.es_entrenador_o_admin() AND private.es_plantilla_generica(v_plan_origen.id)
        AND v_plan_origen.alumno_id IS NULL AND v_plan_origen.profesor_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'No autorizado para clonar este plan de entrenamiento';
  END IF;

  v_nombre_final := COALESCE(NULLIF(TRIM(p_nuevo_nombre), ''), v_plan_origen.nombre || ' (Copia)');

  INSERT INTO public.planes_entrenamiento (
    profesor_id,
    alumno_id,
    nombre,
    estado,
    comentarios,
    fecha_inicio,
    fecha_fin,
    tipo,
    etiqueta,
    tags,
    plan_origen_id
  )
  VALUES (
    COALESCE(auth.uid(), v_plan_origen.profesor_id),
    v_plan_origen.alumno_id,
    v_nombre_final,
    'BORRADOR',
    v_plan_origen.comentarios,
    now(),
    NULL,
    v_plan_origen.tipo,
    v_plan_origen.etiqueta,
    COALESCE(v_plan_origen.tags, '{}'),
    v_plan_origen.id
  )
  RETURNING id INTO v_nuevo_plan_id;

  FOR r_dia IN
    SELECT id, nombre, orden, repetible
    FROM public.dias_rutina
    WHERE plan_id = p_plan_id
    ORDER BY orden ASC
  LOOP
    INSERT INTO public.dias_rutina (plan_id, nombre, orden, repetible)
    VALUES (v_nuevo_plan_id, r_dia.nombre, r_dia.orden, r_dia.repetible)
    RETURNING id INTO v_nuevo_dia_id;

    INSERT INTO public.ejercicios_en_rutina (
      dia_id,
      ejercicio_id,
      orden,
      series,
      repeticiones,
      descanso_segundos,
      rpe_objetivo,
      notas,
      es_superserie,
      grupo_superserie,
      tempo,
      tempo_activo,
      tipo_serie,
      force_rpe_required,
      tipo_medicion,
      tiempo_objetivo_segundos,
      es_unilateral,
      descanso_max_segundos
    )
    SELECT
      v_nuevo_dia_id,
      e.ejercicio_id,
      e.orden,
      e.series,
      e.repeticiones,
      e.descanso_segundos,
      e.rpe_objetivo,
      e.notas,
      e.es_superserie,
      e.grupo_superserie,
      e.tempo,
      e.tempo_activo,
      e.tipo_serie,
      e.force_rpe_required,
      e.tipo_medicion,
      e.tiempo_objetivo_segundos,
      e.es_unilateral,
      e.descanso_max_segundos
    FROM public.ejercicios_en_rutina e
    WHERE e.dia_id = r_dia.id
    ORDER BY e.orden ASC;
  END LOOP;

  RETURN v_nuevo_plan_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.copiar_dia_a_rutina(
  p_plan_destino_id uuid,
  p_dia jsonb,
  p_version timestamptz DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plan public.planes_entrenamiento%ROWTYPE;
  v_dias jsonb;
  v_max_grupo integer;
  v_dia_nuevo jsonb;
  v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT private.es_entrenador_o_admin() THEN
    RAISE EXCEPTION 'No tienes permiso para guardar rutinas' USING ERRCODE = 'GZ010';
  END IF;
  IF p_dia IS NULL OR jsonb_typeof(p_dia) <> 'object' THEN
    RAISE EXCEPTION 'Falta el día a copiar' USING ERRCODE = 'GZ010';
  END IF;

  SELECT * INTO v_plan FROM public.planes_entrenamiento WHERE id = p_plan_destino_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La rutina que intentas guardar ya no existe' USING ERRCODE = 'GZ010';
  END IF;

  SELECT coalesce(jsonb_agg(
           jsonb_build_object(
             'id', d.id,
             'nombre', d.nombre,
             'repetible', d.repetible,
             'ejercicios', coalesce((
               SELECT jsonb_agg(to_jsonb(er) ORDER BY er.orden)
               FROM public.ejercicios_en_rutina er
               WHERE er.dia_id = d.id
             ), '[]'::jsonb))
           ORDER BY d.orden), '[]'::jsonb)
  INTO v_dias
  FROM public.dias_rutina d
  WHERE d.plan_id = v_plan.id;

  SELECT coalesce(max(er.grupo_superserie), 0) INTO v_max_grupo
  FROM public.dias_rutina d
  JOIN public.ejercicios_en_rutina er ON er.dia_id = d.id
  WHERE d.plan_id = v_plan.id;

  v_dia_nuevo := (p_dia - 'id') || jsonb_build_object(
    'ejercicios', coalesce((
      SELECT jsonb_agg(x.e ORDER BY x.n)
      FROM (
        SELECT CASE
                 WHEN t.e ->> 'grupo_superserie' IS NULL THEN t.e - 'id' - 'dia_id'
                 ELSE (t.e - 'id' - 'dia_id') || jsonb_build_object(
                   'grupo_superserie',
                   v_max_grupo + dense_rank() OVER (ORDER BY (t.e ->> 'grupo_superserie')::integer))
               END AS e,
               t.n
        FROM jsonb_array_elements(coalesce(p_dia -> 'ejercicios', '[]'::jsonb)) WITH ORDINALITY AS t(e, n)
      ) x
    ), '[]'::jsonb));

  -- version: la del cliente si vino (GZ011 si quedó vieja); si no, la leída bajo el candado.
  -- guardar_rutina valida el permiso sobre el plan antes que la versión.
  v_id := public.guardar_rutina(jsonb_build_object(
    'plan_id', v_plan.id,
    'version', coalesce(p_version, v_plan.updated_at),
    'nombre', v_plan.nombre,
    'comentarios', v_plan.comentarios,
    'etiqueta', v_plan.etiqueta,
    'tags', to_jsonb(v_plan.tags),
    'dias', v_dias || jsonb_build_array(v_dia_nuevo)
  ));

  RETURN private.plan_con_arbol(v_id);
END;
$$;
REVOKE ALL ON FUNCTION public.copiar_dia_a_rutina(uuid, jsonb, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.copiar_dia_a_rutina(uuid, jsonb, timestamptz) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION private.plan_con_arbol(p_plan_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'plan', to_jsonb(p),
    'dias', coalesce((
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'plan_id', d.plan_id, 'nombre', d.nombre, 'orden', d.orden,
                                          'repetible', d.repetible)
                       ORDER BY d.orden)
      FROM public.dias_rutina d
      WHERE d.plan_id = p.id
    ), '[]'::jsonb),
    'ejercicios_en_rutina', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', er.id, 'dia_id', er.dia_id, 'ejercicio_id', er.ejercicio_id, 'orden', er.orden,
               'series', er.series, 'repeticiones', er.repeticiones,
               'descanso_segundos', er.descanso_segundos, 'descanso_max_segundos', er.descanso_max_segundos,
               'rpe_objetivo', er.rpe_objetivo, 'notas', er.notas,
               'es_superserie', er.es_superserie, 'grupo_superserie', er.grupo_superserie,
               'tempo', er.tempo, 'force_rpe_required', er.force_rpe_required,
               'tempo_activo', er.tempo_activo, 'tipo_serie', er.tipo_serie,
               'tipo_medicion', er.tipo_medicion, 'tiempo_objetivo_segundos', er.tiempo_objetivo_segundos,
               'es_unilateral', er.es_unilateral)
             ORDER BY d.orden, er.orden)
      FROM public.dias_rutina d
      JOIN public.ejercicios_en_rutina er ON er.dia_id = d.id
      WHERE d.plan_id = p.id
    ), '[]'::jsonb)
  )
  FROM public.planes_entrenamiento p
  WHERE p.id = p_plan_id;
$$;
REVOKE ALL ON FUNCTION private.plan_con_arbol(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ficha_alumno(p_alumno_id uuid, p_sesiones jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_limite integer := LEAST(GREATEST(COALESCE((p_sesiones ->> 'limite')::integer, 10), 1), 50);
  v_cur_fecha timestamptz := (p_sesiones -> 'cursor' ->> 'fecha')::timestamptz;
  v_cur_id uuid := (p_sesiones -> 'cursor' ->> 'id')::uuid;
  v_solo_historial boolean := COALESCE((p_sesiones ->> 'solo_historial')::boolean, false);
  v_filas jsonb;
  v_siguiente jsonb;
  v_out jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  IF (v_cur_fecha IS NULL) <> (v_cur_id IS NULL) THEN
    RAISE EXCEPTION 'Cursor incompleto: hacen falta fecha e id' USING ERRCODE = '22023';
  END IF;

  -- Entrenador asignado, entrenador de apoyo o ADMIN (mismo conjunto que las políticas RLS).
  -- El alumno no usa esta RPC: su pantalla es sync_alumno.
  IF NOT (
    (SELECT private.es_admin())
    OR p_alumno_id IN (SELECT private.mis_alumnos())
  ) THEN
    RAISE EXCEPTION 'Sin acceso a la ficha de este alumno' USING ERRCODE = '42501';
  END IF;

  -- Historial: se pide una fila de más para saber si hay otra página. Entra por idx_registro_sesiones_alumno_fecha.
  WITH pagina AS (
    SELECT s.id, s.alumno_id, s.fecha, s.dia_id, s.dia_sugerido_id, s.duracion_minutos, s.volumen_total_kg,
           s.effective_volume_kg, s.estado, s.motivo_cambio_dia, s.clase_id, s.finalizada_at, s.cierre_automatico
    FROM public.registro_sesiones s
    WHERE s.alumno_id = p_alumno_id
      AND (v_cur_fecha IS NULL OR (s.fecha, s.id) < (v_cur_fecha, v_cur_id))
    ORDER BY s.fecha DESC, s.id DESC
    LIMIT v_limite + 1
  ),
  visibles AS (
    SELECT * FROM pagina ORDER BY fecha DESC, id DESC LIMIT v_limite
  )
  SELECT
    COALESCE(jsonb_agg(
      jsonb_build_object(
        'sesion', to_jsonb(v),
        'series', COALESCE((
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', rs.id, 'sesion_id', rs.sesion_id, 'ejercicio_id', rs.ejercicio_id,
              'ejercicioNombre', COALESCE(e.nombre, 'Ejercicio'),
              'numero_serie', rs.numero_serie, 'peso_kg', rs.peso_kg, 'reps_hechas', rs.reps_hechas,
              'rpe_real', rs.rpe_real, 'completada', rs.completada, 'set_type', rs.set_type,
              'pain_reported', rs.pain_reported, 'pain_notes', rs.pain_notes,
              'notas', rs.notas, 'video_url', rs.video_url
            ) ORDER BY rs.numero_serie, rs.id
          )
          FROM public.registro_series rs
          LEFT JOIN public.ejercicios e ON e.id = rs.ejercicio_id
          WHERE rs.sesion_id = v.id
        ), '[]'::jsonb)
      ) ORDER BY v.fecha DESC, v.id DESC
    ), '[]'::jsonb),
    CASE WHEN (SELECT count(*) FROM pagina) > v_limite
         THEN (SELECT jsonb_build_object('fecha', u.fecha, 'id', u.id)
               FROM visibles u ORDER BY u.fecha, u.id LIMIT 1)
         ELSE NULL END
    INTO v_filas, v_siguiente
  FROM visibles v;

  v_out := jsonb_build_object(
    'historial', jsonb_build_object('filas', v_filas, 'siguiente', v_siguiente)
  );

  IF v_solo_historial THEN
    RETURN v_out;
  END IF;

  RETURN v_out || jsonb_build_object(
    -- Adherencia: fechas de los últimos 371 días y la primera sesión. Reemplaza 2 lecturas.
    'adherencia', jsonb_build_object(
      'fechas', COALESCE((
        SELECT jsonb_agg(f.fecha ORDER BY f.fecha DESC)
        FROM (
          SELECT s.fecha
          FROM public.registro_sesiones s
          WHERE s.alumno_id = p_alumno_id
            AND s.fecha >= now() - interval '371 days'
          ORDER BY s.fecha DESC
          LIMIT 1000
        ) f
      ), '[]'::jsonb),
      'primera', (
        SELECT s.fecha FROM public.registro_sesiones s
        WHERE s.alumno_id = p_alumno_id
        ORDER BY s.fecha ASC
        LIMIT 1
      )
    ),
    -- Cuestionario inicial y la bandera del perfil que antes se leía en un segundo viaje.
    'cuestionario', (
      SELECT to_jsonb(c) FROM public.alumno_cuestionario_inicial c WHERE c.alumno_id = p_alumno_id
    ),
    -- Total real de sesiones: "N en total" y "Registros (N)" no dependen de la paginación.
    'total_sesiones', (
      SELECT count(*) FROM public.registro_sesiones s WHERE s.alumno_id = p_alumno_id
    ),
    -- Marcas sobre todo el historial, sin fórmulas: el cliente calcula el 1RM (Epley/Brzycki de
    -- src/lib/formulas-1rm.ts) sobre el mejor peso por (ejercicio, repeticiones); para reps fijas el 1RM
    -- crece con el peso, así que el máximo sobre estas filas es el máximo sobre todas las series.
    'marcas', jsonb_build_object(
      'mejores', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'ejercicio_id', m.ejercicio_id, 'ejercicioNombre', COALESCE(e.nombre, 'Ejercicio'),
                 'reps', m.reps, 'peso_kg', m.peso_kg
               ) ORDER BY m.ejercicio_id, m.reps)
        FROM (
          SELECT rs.ejercicio_id, rs.reps_hechas AS reps, max(rs.peso_kg) AS peso_kg
          FROM public.registro_series rs
          WHERE rs.alumno_id = p_alumno_id AND rs.peso_kg > 0 AND rs.reps_hechas > 0
          GROUP BY rs.ejercicio_id, rs.reps_hechas
        ) m
        LEFT JOIN public.ejercicios e ON e.id = m.ejercicio_id
      ), '[]'::jsonb),
      -- Insignia PR: sesiones en las que un ejercicio superó su mejor peso de todas las sesiones anteriores
      -- (la primera vez no cuenta), en orden (fecha, id). Así una sesión vieja no cargada también compite.
      'prs', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('sesion_id', w.sesion_id, 'ejercicio_id', w.ejercicio_id, 'peso_kg', w.peso_kg))
        FROM (
          SELECT x.sesion_id, x.ejercicio_id, x.peso_kg,
                 max(x.peso_kg) OVER (PARTITION BY x.ejercicio_id ORDER BY x.fecha, x.sesion_id
                                      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS previo
          FROM (
            SELECT rs.sesion_id, rs.ejercicio_id, max(rs.peso_kg) AS peso_kg, ses.fecha
            FROM public.registro_series rs
            JOIN public.registro_sesiones ses ON ses.id = rs.sesion_id
            WHERE rs.alumno_id = p_alumno_id AND ses.alumno_id = p_alumno_id AND rs.peso_kg > 0
            GROUP BY rs.sesion_id, rs.ejercicio_id, ses.fecha
          ) x
        ) w
        WHERE w.previo > 0 AND w.peso_kg > w.previo
      ), '[]'::jsonb)
    ),
    'cuestionario_requerido', (
      SELECT p.cuestionario_requerido FROM public.perfiles p WHERE p.id = p_alumno_id
    ),
    -- Árbol de rutinas solo de los planes de este alumno (antes se bajaba el de todos los planes).
    'rutinas', jsonb_build_object(
      'dias', COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', d.id, 'plan_id', d.plan_id, 'nombre', d.nombre, 'orden', d.orden,
                                          'repetible', d.repetible)
                         ORDER BY d.plan_id, d.orden)
        FROM public.dias_rutina d
        JOIN public.planes_entrenamiento pl ON pl.id = d.plan_id
        WHERE pl.alumno_id = p_alumno_id
      ), '[]'::jsonb),
      'ejercicios_en_rutina', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'id', er.id, 'dia_id', er.dia_id, 'ejercicio_id', er.ejercicio_id, 'orden', er.orden,
                 'series', er.series, 'repeticiones', er.repeticiones,
                 'descanso_segundos', er.descanso_segundos, 'descanso_max_segundos', er.descanso_max_segundos,
                 'rpe_objetivo', er.rpe_objetivo, 'notas', er.notas, 'es_superserie', er.es_superserie,
                 'grupo_superserie', er.grupo_superserie, 'tempo', er.tempo,
                 'force_rpe_required', er.force_rpe_required, 'tempo_activo', er.tempo_activo,
                 'tipo_serie', er.tipo_serie, 'tipo_medicion', er.tipo_medicion,
                 'tiempo_objetivo_segundos', er.tiempo_objetivo_segundos, 'es_unilateral', er.es_unilateral
               ) ORDER BY er.dia_id, er.orden)
        FROM public.ejercicios_en_rutina er
        JOIN public.dias_rutina d ON d.id = er.dia_id
        JOIN public.planes_entrenamiento pl ON pl.id = d.plan_id
        WHERE pl.alumno_id = p_alumno_id
      ), '[]'::jsonb)
    )
  );
END;
$$;
REVOKE ALL ON FUNCTION public.ficha_alumno(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ficha_alumno(uuid, jsonb) TO authenticated, service_role;

COMMIT;

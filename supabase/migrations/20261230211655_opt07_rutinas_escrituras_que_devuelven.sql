-- OPT-07 (GOZS-1655): escrituras de Rutinas en un viaje, que devuelven lo que cambiaron.
--   1. private.plan_con_arbol(uuid): lectura interna de un plan con sus días y ejercicios (mismas columnas
--      que el front lee hoy: select('*') del plan, DIAS_RUTINA_DATASET_COLUMNS y EJERCICIOS_EN_RUTINA_DATASET_COLUMNS).
--   2. public.guardar_rutina_con_arbol(jsonb, jsonb): envuelve guardar_rutina y devuelve el plan, su árbol,
--      los otros planes del alumno que tocó (versión anterior archivada) y, si se pidió, la plantilla clonada.
--   3. public.activar_rutina(uuid): archiva la ACTIVA del alumno y activa el plan en una transacción
--      (reemplaza 2 UPDATE desde el navegador y su compensación). Se había podado en GOZS-691 por no tener uso.
--   4. public.copiar_dia_a_rutina(uuid, jsonb, timestamptz): agrega un día al final de otra rutina y la devuelve.
-- public.guardar_rutina(jsonb) no cambia: devuelve uuid y la PWA en caché la sigue llamando.
-- SECURITY DEFINER (pedido por la spec OPT-07): la autorización la hace guardar_rutina (2 y 4) o el chequeo
-- explícito de autoridad sobre el alumno (3), que además necesita el candado sobre perfiles y archivar la
-- ACTIVA aunque la haya creado otro entrenador. search_path = ''. Idempotente (CREATE OR REPLACE + GRANT/REVOKE).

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
      SELECT jsonb_agg(jsonb_build_object('id', d.id, 'plan_id', d.plan_id, 'nombre', d.nombre, 'orden', d.orden)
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

CREATE OR REPLACE FUNCTION public.guardar_rutina_con_arbol(p_payload jsonb, p_plantilla jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_plan_id uuid;
  v_plantilla_id uuid;
  v_res jsonb;
BEGIN
  -- guardar_rutina valida identidad, rol, permisos sobre el plan y el alumno, versión (GZ011) y datos (GZ010).
  v_plan_id := public.guardar_rutina(p_payload);
  v_res := private.plan_con_arbol(v_plan_id);

  -- Único efecto de guardar_rutina sobre otra fila: una versión nueva de un plan ACTIVO archiva la anterior
  -- del mismo alumno. updated_at = now() identifica lo tocado en esta transacción (handle_updated_at usa now()).
  v_res := v_res || jsonb_build_object('otros_planes', coalesce((
    SELECT jsonb_agg(jsonb_build_object(
             'id', o.id, 'estado', o.estado, 'fecha_fin', o.fecha_fin, 'updated_at', o.updated_at))
    FROM public.planes_entrenamiento o
    WHERE o.alumno_id = (v_res -> 'plan' ->> 'alumno_id')::uuid
      AND o.id <> v_plan_id
      AND o.updated_at = now()
  ), '[]'::jsonb));

  -- La plantilla es otro plan clonado del recién guardado. Si falla, el plan del alumno queda guardado
  -- (regla de GOZS-1497) y el error vuelve en plantilla_error.
  IF p_plantilla IS NOT NULL AND jsonb_typeof(p_plantilla) = 'object' THEN
    BEGIN
      v_plantilla_id := public.guardar_rutina(
        (p_plantilla - 'dias' - 'alumno_id' - 'como_nueva' - 'version' - 'plan_id')
        || jsonb_build_object('plan_id', v_plan_id, 'como_plantilla', true)
      );
      v_res := v_res || jsonb_build_object('plantilla', private.plan_con_arbol(v_plantilla_id));
    EXCEPTION WHEN OTHERS THEN
      v_res := v_res || jsonb_build_object(
        'plantilla', NULL,
        'plantilla_error', jsonb_build_object('code', SQLSTATE, 'message', SQLERRM));
    END;
  END IF;

  RETURN v_res;
END;
$$;
REVOKE ALL ON FUNCTION public.guardar_rutina_con_arbol(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guardar_rutina_con_arbol(jsonb, jsonb) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.activar_rutina(p_plan_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_alumno uuid;
  v_ahora timestamptz := now();
  v_cambiados uuid[];
  v_activada uuid[];
BEGIN
  IF v_uid IS NULL OR NOT private.es_entrenador_o_admin() THEN
    RAISE EXCEPTION 'No tienes permiso para activar rutinas' USING ERRCODE = 'GZ010';
  END IF;

  SELECT alumno_id INTO v_alumno FROM public.planes_entrenamiento WHERE id = p_plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La rutina que intentas activar ya no existe' USING ERRCODE = 'GZ010';
  END IF;
  IF v_alumno IS NULL THEN
    RAISE EXCEPTION 'Solo se puede activar una rutina asignada a un alumno' USING ERRCODE = 'GZ010';
  END IF;
  -- Autoridad sobre el alumno (la misma rama de la política planes_update_entrenador_o_admin), no solo autoría
  -- del plan: la función archiva la rutina ACTIVA de ese alumno aunque la haya creado otro entrenador.
  -- Decisión del PM (GOZS-1655): el autor del plan sin el alumno asignado no activa, tenga o no rutina activa,
  -- y siempre con el mismo error explícito.
  IF NOT (
    private.es_admin()
    OR v_alumno = v_uid
    OR v_alumno IN (SELECT private.mis_alumnos())
  ) THEN
    RAISE EXCEPTION 'No podés activar esta rutina: ese alumno no está asignado a tu cuenta'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- Serializa con asignar_rutina_a_alumno, guardar_rutina y otra activación del mismo alumno: la segunda
  -- transacción espera acá y, al seguir, ve la ACTIVA nueva y la archiva (respeta uq_planes_un_activo_por_alumno).
  PERFORM 1 FROM public.perfiles WHERE id = v_alumno FOR UPDATE;

  WITH archivadas AS (
    UPDATE public.planes_entrenamiento
    SET estado = 'INACTIVO', fecha_fin = v_ahora
    WHERE alumno_id = v_alumno AND estado = 'ACTIVO' AND id <> p_plan_id
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_cambiados FROM archivadas;

  WITH activada AS (
    UPDATE public.planes_entrenamiento
    SET estado = 'ACTIVO', fecha_fin = NULL
    WHERE id = p_plan_id AND (estado <> 'ACTIVO' OR fecha_fin IS NOT NULL)
    RETURNING id
  )
  SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_activada FROM activada;

  -- Idempotente: si ya era la única ACTIVA, no toca filas y planes vuelve vacío.
  RETURN jsonb_build_object(
    'plan_id', p_plan_id,
    'planes', coalesce((
      SELECT jsonb_agg(jsonb_build_object(
               'id', p.id, 'profesor_id', p.profesor_id, 'alumno_id', p.alumno_id, 'nombre', p.nombre,
               'estado', p.estado, 'comentarios', p.comentarios, 'created_at', p.created_at,
               'updated_at', p.updated_at, 'fecha_inicio', p.fecha_inicio, 'fecha_fin', p.fecha_fin,
               'tipo', p.tipo, 'etiqueta', p.etiqueta, 'plan_origen_id', p.plan_origen_id, 'tags', p.tags))
      FROM public.planes_entrenamiento p
      WHERE p.id = ANY (v_cambiados || v_activada)
    ), '[]'::jsonb)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.activar_rutina(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.activar_rutina(uuid) TO authenticated, service_role;

-- p_dia tiene la forma de un elemento de payload.dias de guardar_rutina ({nombre, ejercicios:[...]}); sus ids
-- se descartan y sus superseries pasan a grupos que no usa ningún día del destino (regla de GOZS-1498).
-- Arma el payload con los días actuales del destino (con sus ids, para conservarlos) y delega en guardar_rutina,
-- que valida permisos, versión y datos. Sin p_version no hay chequeo del cliente; el candado FOR UPDATE evita
-- pisar un guardado concurrente. No es idempotente: el front lo cubre con copiaDia.copiando.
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

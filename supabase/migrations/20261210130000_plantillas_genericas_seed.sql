-- GOZS-1381: las 3 plantillas genéricas de Coach Studio (src/services/plantillas-genericas.ts)
-- usan UUID fijos, pero solo supabase/seed.sql sembraba la de Adaptación (y solo en local).
-- En gozster-dev/prod no existía ninguna fila con esos id: asignarlas daba GZ010
-- («La rutina que intentas asignar ya no existe»).
--
-- 1) Siembra idempotente (ON CONFLICT DO NOTHING) de los ejercicios de catálogo, los 3 planes
--    globales (profesor_id y alumno_id NULL, tipo PLANTILLA), sus días y ejercicios, con los
--    mismos id que el catálogo TS y que seed.sql (Adaptación).
-- 2) asignar_rutina_a_alumno y clonar_plan_entrenamiento: un entrenador del alumno puede clonar una de ESTAS 3 plantillas
--    globales. Antes solo podía si el plan era suyo o compartido con él, y un plan global no es
--    de nadie, así que también daba GZ010 («No tienes permiso»). La lista es cerrada: otros
--    planes huérfanos (profesor borrado → profesor_id NULL) siguen sin poder asignarse.
-- 3) plantillas_genericas_disponibles(): devuelve cuáles de las 3 existen en esta base, para
--    que el modal no ofrezca una plantilla que no se puede asignar. RLS no deja leer los planes
--    globales, por eso es DEFINER; solo expone ids de un catálogo público del producto.

-- ---------------------------------------------------------------------------
-- 1) Siembra
-- ---------------------------------------------------------------------------
INSERT INTO public.ejercicios (nombre, comentario, musculos_principales, musculos_secundarios)
VALUES
  -- Etiquetas canónicas del catálogo (GOZS-425): Pecho, Espalda, Piernas, Hombros, Brazos, Core.
  ('Prensa de Piernas', 'Pies al ancho de hombros, rango cómodo y control en la bajada.', ARRAY['Piernas'], ARRAY[]::text[]),
  ('Jalón al Pecho', 'Agarre prono algo más ancho que hombros; llevar la barra a la clavícula.', ARRAY['Espalda'], ARRAY['Brazos']),
  ('Press de Pecho en Máquina', 'Espalda apoyada, empujar sin bloquear codos.', ARRAY['Pecho'], ARRAY['Brazos', 'Hombros']),
  ('Remo en Máquina', 'Pecho apoyado, juntar escápulas al final del recorrido.', ARRAY['Espalda'], ARRAY['Brazos']),
  ('Plancha', 'Cuerpo en línea recta, abdomen activo, respiración continua.', ARRAY['Core'], ARRAY[]::text[])
ON CONFLICT (nombre) DO NOTHING;

INSERT INTO public.planes_entrenamiento (id, profesor_id, alumno_id, nombre, estado, tipo, comentarios)
VALUES
  ('22222222-2222-4222-8222-2222222222a1', NULL, NULL, 'Adaptación - Primer día de gimnasio', 'ACTIVO', 'PLANTILLA',
   'Rutina genérica de adaptación: cargas livianas, técnica primero, RPE 5-6 (4-5 repeticiones en recámara).'),
  ('22222222-2222-4222-8222-2222222222b2', NULL, NULL, 'Fuerza e Hipertrofia - Torso (Empuje y Tracción)', 'ACTIVO', 'PLANTILLA',
   'Controlar la fase excéntrica y respetar los descansos programados. RPE 7-8.'),
  ('22222222-2222-4222-8222-2222222222c3', NULL, NULL, 'Fuerza e Hipertrofia - Piernas y Core', 'ACTIVO', 'PLANTILLA',
   'Priorizar profundidad segura y control articular en cada serie. RPE 7-8.')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.dias_rutina (id, plan_id, nombre, orden)
VALUES
  ('33333333-3333-4333-8333-3333333333a1', '22222222-2222-4222-8222-2222222222a1', 'Día 1: Adaptación Full Body', 1),
  ('33333333-3333-4333-8333-3333333333b2', '22222222-2222-4222-8222-2222222222b2', 'Día 1: Torso / Tren Superior', 1),
  ('33333333-3333-4333-8333-3333333333c3', '22222222-2222-4222-8222-2222222222c3', 'Día 1: Piernas y Core', 1)
ON CONFLICT (id) DO NOTHING;

-- La plancha se mide por tiempo (tipo_medicion TIEMPO + tiempo_objetivo_segundos).
INSERT INTO public.ejercicios_en_rutina
  (id, dia_id, ejercicio_id, orden, series, repeticiones, descanso_segundos, rpe_objetivo, notas,
   tipo_medicion, tiempo_objetivo_segundos)
SELECT v.id::uuid, v.dia_id::uuid, e.id, v.orden, v.series, v.reps, v.descanso, v.rpe, v.notas,
       v.medicion, v.tiempo
FROM (VALUES
  -- Adaptación (mismos id que seed.sql)
  ('44444444-4444-4444-8444-4444444444a1', '33333333-3333-4333-8333-3333333333a1', 'Prensa de Piernas',         1, 2, '12',    90, '5', 'Carga liviana, aprender el movimiento.', 'REPS', NULL::int),
  ('44444444-4444-4444-8444-4444444444a2', '33333333-3333-4333-8333-3333333333a1', 'Jalón al Pecho',            2, 2, '12',    90, '5', NULL, 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444a3', '33333333-3333-4333-8333-3333333333a1', 'Press de Pecho en Máquina', 3, 2, '12',    90, '5', NULL, 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444a4', '33333333-3333-4333-8333-3333333333a1', 'Remo en Máquina',           4, 2, '12',    90, '5', NULL, 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444a5', '33333333-3333-4333-8333-3333333333a1', 'Plancha',                   5, 2, '20-30', 60, '5', 'Mantener la posición con buena técnica.', 'TIEMPO', 30),
  -- Torso
  ('44444444-4444-4444-8444-4444444444b1', '33333333-3333-4333-8333-3333333333b2', 'Press de Pecho en Máquina', 1, 3, '10-12', 90, '7.5', 'Retracción escapular firme al inicio de cada repetición.', 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444b2', '33333333-3333-4333-8333-3333333333b2', 'Remo en Máquina',           2, 3, '10-12', 90, '7.5', 'Pausa de 1 segundo en máxima contracción.', 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444b3', '33333333-3333-4333-8333-3333333333b2', 'Jalón al Pecho',            3, 3, '10',    90, '8', NULL, 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444b4', '33333333-3333-4333-8333-3333333333b2', 'Plancha',                   4, 3, '30-45', 60, '7', 'Mantener tensión continua en abdomen y glúteos.', 'TIEMPO', 45),
  -- Piernas y Core
  ('44444444-4444-4444-8444-4444444444c1', '33333333-3333-4333-8333-3333333333c3', 'Prensa de Piernas',         1, 3, '10-12', 120, '8', 'Pies al ancho de hombros, no bloquear rodillas en extensión.', 'REPS', NULL),
  ('44444444-4444-4444-8444-4444444444c2', '33333333-3333-4333-8333-3333333333c3', 'Plancha',                   2, 3, '30-45', 60, '7', 'Respiración controlada y espalda neutra.', 'TIEMPO', 45),
  ('44444444-4444-4444-8444-4444444444c3', '33333333-3333-4333-8333-3333333333c3', 'Remo en Máquina',           3, 2, '12',    60, '6.5', 'Trabajo postural complementario.', 'REPS', NULL)
) AS v(id, dia_id, nombre, orden, series, reps, descanso, rpe, notas, medicion, tiempo)
JOIN public.ejercicios e ON e.nombre = v.nombre
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2) Asignación y clonado: las plantillas genéricas son asignables por el entrenador del alumno
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS private;

-- Catálogo cerrado (mismos id que src/services/plantillas-genericas.ts). En `private`: no se expone por la API.
CREATE OR REPLACE FUNCTION private.es_plantilla_generica(p_plan_id uuid)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  SELECT p_plan_id = ANY (ARRAY[
    '22222222-2222-4222-8222-2222222222a1',
    '22222222-2222-4222-8222-2222222222b2',
    '22222222-2222-4222-8222-2222222222c3'
  ]::uuid[]);
$function$;

REVOKE ALL ON FUNCTION private.es_plantilla_generica(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.es_plantilla_generica(uuid) TO authenticated, service_role;

-- asignar_rutina_a_alumno clona con esta función: necesita la misma excepción.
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
    SELECT id, nombre, orden
    FROM public.dias_rutina
    WHERE plan_id = p_plan_id
    ORDER BY orden ASC
  LOOP
    INSERT INTO public.dias_rutina (plan_id, nombre, orden)
    VALUES (v_nuevo_plan_id, r_dia.nombre, r_dia.orden)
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
      es_unilateral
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
      e.es_unilateral
    FROM public.ejercicios_en_rutina e
    WHERE e.dia_id = r_dia.id
    ORDER BY e.orden ASC;
  END LOOP;

  RETURN v_nuevo_plan_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.asignar_rutina_a_alumno(p_plan_id uuid, p_alumno_id uuid, p_nombre text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_origen public.planes_entrenamiento%ROWTYPE;
  v_nuevo_id UUID;
  v_ahora TIMESTAMPTZ := now();
BEGIN
  IF auth.uid() IS NULL OR NOT (public.es_admin() OR public.es_entrenador_de(p_alumno_id)) THEN
    RAISE EXCEPTION 'Ese alumno no está asignado a tu cuenta' USING ERRCODE = 'GZ010';
  END IF;

  SELECT * INTO v_origen FROM public.planes_entrenamiento WHERE id = p_plan_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'La rutina que intentas asignar ya no existe' USING ERRCODE = 'GZ010';
  END IF;
  IF NOT (
    public.es_admin()
    OR COALESCE(v_origen.profesor_id = auth.uid(), false)
    OR (v_origen.alumno_id IS NULL AND public.plan_compartido_conmigo(v_origen.id))
    OR (v_origen.alumno_id IS NOT NULL AND public.es_entrenador_de(v_origen.alumno_id))
    -- GOZS-1381: plantillas genéricas del producto (catálogo cerrado)
    OR (private.es_plantilla_generica(v_origen.id)
        AND v_origen.alumno_id IS NULL AND v_origen.profesor_id IS NULL)
  ) THEN
    RAISE EXCEPTION 'No tienes permiso para asignar esta rutina' USING ERRCODE = 'GZ010';
  END IF;

  -- serializa asignaciones concurrentes al mismo alumno
  PERFORM 1 FROM public.perfiles WHERE id = p_alumno_id FOR UPDATE;

  UPDATE public.planes_entrenamiento
  SET estado = 'INACTIVO', fecha_fin = v_ahora
  WHERE alumno_id = p_alumno_id AND estado = 'ACTIVO';

  v_nuevo_id := public.clonar_plan_entrenamiento(p_plan_id, COALESCE(NULLIF(btrim(p_nombre), ''), v_origen.nombre));

  UPDATE public.planes_entrenamiento
  SET alumno_id = p_alumno_id,
      profesor_id = auth.uid(),
      tipo = 'DE_ALUMNO',
      estado = 'ACTIVO',
      fecha_inicio = v_ahora,
      fecha_fin = NULL
  WHERE id = v_nuevo_id;

  RETURN v_nuevo_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.asignar_rutina_a_alumno(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.asignar_rutina_a_alumno(uuid, uuid, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 3) Cuáles de las plantillas genéricas existen en esta base
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.plantillas_genericas_disponibles()
 RETURNS SETOF uuid
 LANGUAGE sql
 STABLE
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT p.id
  FROM public.planes_entrenamiento p
  WHERE public.es_entrenador_o_admin()
    AND p.alumno_id IS NULL
    AND p.profesor_id IS NULL
    AND private.es_plantilla_generica(p.id);
$function$;

REVOKE ALL ON FUNCTION public.plantillas_genericas_disponibles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.plantillas_genericas_disponibles() TO authenticated;

COMMENT ON FUNCTION public.plantillas_genericas_disponibles() IS
  'GOZS-1381: ids de las plantillas genéricas (catálogo fijo de Coach Studio) presentes en la base. DEFINER porque RLS oculta los planes globales; solo informa ids del catálogo del producto y solo a entrenadores/admin.';

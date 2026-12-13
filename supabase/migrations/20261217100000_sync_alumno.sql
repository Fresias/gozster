-- T-12 (roadmap de rendimiento, ADR-006, D-04): `sync_alumno`, 1 viaje por apertura de la Athlete App (GOZS-1442).
--
-- El cliente manda la versión que tiene de cada bloque (plan, sesiones, clases, racha) y el servidor
-- devuelve el bloque entero solo si cambió; si no, `{version, sinCambios: true}`. Sin tombstones, sin
-- `deleted_at`, sin cursores: la versión es cantidad + última `updated_at` de las filas del bloque, así
-- que un borrado cambia la cantidad y por lo tanto la versión. Todas las tablas leídas tienen
-- `updated_at` mantenido por `handle_updated_at`.
--
-- SECURITY INVOKER: manda la RLS del alumno (membresía vencida o baja administrativa ⇒ sin ejercicios
-- del plan, como hoy). No recibe alumno: siempre es `auth.uid()`.
--
-- Bloques (misma forma que las lecturas que reemplaza):
--   plan     → `LiveSupabaseDataset` de `fetchPlanAlumno` (alumnos, planes, dias, ejerciciosEnRutina, ejercicios).
--   sesiones → recientes (100 COMPLETADA, como `fetchSesionesRecientesAlumno`) y en curso con sus series
--              (5 EN_CURSO, como `fetchSesionEnCursoAlumno`; la vigencia de 3 h la decide el cliente).
--   clases   → lo que arma `cargarClasesAlumno`: resumen (`resumen_clases_alumno`), clases del rango,
--              reservas, contrataciones, actividades y planes de membresía contratados. El rango lo manda
--              el cliente en `p_versiones.rango` ({desde, hasta}, hora del gimnasio); sin rango válido el
--              bloque no se arma y el cliente usa sus lecturas. El resumen depende de la hora y de los
--              feedbacks, así que su contenido entra en la versión.
--   racha    → cantidad de logros Diamante (`logros_racha`).
--
-- Idempotente: CREATE OR REPLACE. Sin índices nuevos (T-12 no los agrega).

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_alumno(p_versiones jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := (SELECT auth.uid());
  v_plan_id uuid;
  v_ver text;
  v_desde timestamptz;
  v_hasta timestamptz;
  v_resumen jsonb;
  v_salida jsonb := '{}'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- ── plan ────────────────────────────────────────────────────────────────────────────────────
  -- Plan vigente: el ACTIVO más reciente o, si no hay, el más reciente (regla de fetchPlanAlumno).
  SELECT p.id INTO v_plan_id
  FROM public.planes_entrenamiento p
  WHERE p.alumno_id = v_uid
  ORDER BY (p.estado = 'ACTIVO') DESC, p.created_at DESC
  LIMIT 1;

  SELECT md5(concat_ws('|',
    coalesce((SELECT pf.updated_at::text FROM public.perfiles pf WHERE pf.id = v_uid), '-'),
    coalesce(v_plan_id::text, '-'),
    coalesce((SELECT p.updated_at::text FROM public.planes_entrenamiento p WHERE p.id = v_plan_id), '-'),
    (SELECT concat(count(*), ':', max(d.updated_at)) FROM public.dias_rutina d WHERE d.plan_id = v_plan_id),
    (SELECT concat(count(*), ':', max(er.updated_at), ':', max(e.updated_at))
       FROM public.ejercicios_en_rutina er
       JOIN public.dias_rutina d ON d.id = er.dia_id
       LEFT JOIN public.ejercicios e ON e.id = er.ejercicio_id
      WHERE d.plan_id = v_plan_id)
  )) INTO v_ver;

  IF p_versiones ->> 'plan' IS NOT DISTINCT FROM v_ver THEN
    v_salida := v_salida || jsonb_build_object('plan', jsonb_build_object('version', v_ver, 'sinCambios', true));
  ELSE
    v_salida := v_salida || jsonb_build_object('plan', jsonb_build_object(
      'version', v_ver,
      'alumnos', coalesce((SELECT jsonb_agg(to_jsonb(pf)) FROM public.perfiles pf WHERE pf.id = v_uid), '[]'::jsonb),
      'planes', coalesce((SELECT jsonb_agg(to_jsonb(p)) FROM public.planes_entrenamiento p WHERE p.id = v_plan_id), '[]'::jsonb),
      'dias', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.orden) FROM public.dias_rutina d WHERE d.plan_id = v_plan_id), '[]'::jsonb),
      'ejerciciosEnRutina', coalesce((
        SELECT jsonb_agg(to_jsonb(er) ORDER BY er.orden)
        FROM public.ejercicios_en_rutina er
        JOIN public.dias_rutina d ON d.id = er.dia_id
        WHERE d.plan_id = v_plan_id), '[]'::jsonb),
      'ejercicios', coalesce((
        SELECT jsonb_agg(to_jsonb(e))
        FROM public.ejercicios e
        WHERE e.id IN (
          SELECT er.ejercicio_id
          FROM public.ejercicios_en_rutina er
          JOIN public.dias_rutina d ON d.id = er.dia_id
          WHERE d.plan_id = v_plan_id)), '[]'::jsonb)
    ));
  END IF;

  -- ── sesiones ────────────────────────────────────────────────────────────────────────────────
  -- Las series de una sesión EN_CURSO entran en la versión: una serie subida desde la cola la cambia.
  SELECT concat_ws('|',
    (SELECT concat(count(*), ':', max(s.updated_at)) FROM public.registro_sesiones s WHERE s.alumno_id = v_uid),
    (SELECT concat(count(*), ':', max(rs.updated_at))
       FROM public.registro_series rs
       JOIN public.registro_sesiones s ON s.id = rs.sesion_id
      WHERE s.alumno_id = v_uid AND s.estado = 'EN_CURSO')
  ) INTO v_ver;

  IF p_versiones ->> 'sesiones' IS NOT DISTINCT FROM v_ver THEN
    v_salida := v_salida || jsonb_build_object('sesiones', jsonb_build_object('version', v_ver, 'sinCambios', true));
  ELSE
    v_salida := v_salida || jsonb_build_object('sesiones', jsonb_build_object(
      'version', v_ver,
      'recientes', coalesce((
        SELECT jsonb_agg(jsonb_build_object('id', t.id, 'dia_id', t.dia_id, 'fecha', t.fecha) ORDER BY t.fecha DESC)
        FROM (
          SELECT s.id, s.dia_id, s.fecha
          FROM public.registro_sesiones s
          WHERE s.alumno_id = v_uid AND s.estado = 'COMPLETADA'
          ORDER BY s.fecha DESC
          LIMIT 100) t), '[]'::jsonb),
      'enCurso', coalesce((
        SELECT jsonb_agg(to_jsonb(t) || jsonb_build_object('registro_series', coalesce((
          SELECT jsonb_agg(to_jsonb(rs) ORDER BY rs.numero_serie)
          FROM public.registro_series rs WHERE rs.sesion_id = t.id), '[]'::jsonb)) ORDER BY t.fecha DESC)
        FROM (
          SELECT s.id, s.dia_id, s.dia_sugerido_id, s.motivo_cambio_dia, s.fecha, s.estado, s.updated_at
          FROM public.registro_sesiones s
          WHERE s.alumno_id = v_uid AND s.estado = 'EN_CURSO'
          ORDER BY s.fecha DESC
          LIMIT 5) t), '[]'::jsonb)
    ));
  END IF;

  -- ── clases ──────────────────────────────────────────────────────────────────────────────────
  BEGIN
    v_desde := (p_versiones #>> '{rango,desde}')::timestamptz;
    v_hasta := (p_versiones #>> '{rango,hasta}')::timestamptz;
  EXCEPTION WHEN others THEN
    v_desde := NULL;
    v_hasta := NULL;
  END;

  IF v_desde IS NOT NULL AND v_hasta IS NOT NULL AND v_hasta > v_desde AND v_hasta - v_desde <= interval '100 days' THEN
    SELECT to_jsonb(r) INTO v_resumen FROM public.resumen_clases_alumno(NULL::date) r LIMIT 1;

    SELECT md5(concat_ws('|',
      v_desde::text,
      v_hasta::text,
      (SELECT concat(count(*), ':', max(c.updated_at)) FROM public.clases c WHERE c.inicio >= v_desde AND c.inicio < v_hasta),
      (SELECT concat(count(*), ':', max(r.updated_at)) FROM public.reservas r WHERE r.alumno_id = v_uid),
      (SELECT concat(count(*), ':', max(ct.updated_at)) FROM public.contrataciones ct WHERE ct.alumno_id = v_uid),
      (SELECT concat(count(*), ':', max(aa.updated_at)) FROM public.alumno_actividades aa WHERE aa.alumno_id = v_uid),
      (SELECT concat(count(*), ':', max(pm.updated_at)) FROM public.planes_membresia pm
        WHERE pm.id IN (SELECT ct.plan_membresia_id FROM public.contrataciones ct WHERE ct.alumno_id = v_uid)),
      md5(coalesce(v_resumen::text, '-'))
    )) INTO v_ver;

    IF p_versiones ->> 'clases' IS NOT DISTINCT FROM v_ver THEN
      v_salida := v_salida || jsonb_build_object('clases', jsonb_build_object('version', v_ver, 'sinCambios', true));
    ELSE
      v_salida := v_salida || jsonb_build_object('clases', jsonb_build_object(
        'version', v_ver,
        'resumen', v_resumen,
        'clases', coalesce((
          SELECT jsonb_agg(jsonb_build_object(
            'id', c.id, 'actividad', c.actividad, 'inicio', c.inicio, 'duracion_minutos', c.duracion_minutos,
            'capacidad', c.capacidad, 'estado', c.estado, 'motivo_cancelacion', c.motivo_cancelacion,
            'nota', c.nota, 'horario_id', c.horario_id) ORDER BY c.inicio)
          FROM public.clases c WHERE c.inicio >= v_desde AND c.inicio < v_hasta), '[]'::jsonb),
        'reservas', coalesce((SELECT jsonb_agg(to_jsonb(r)) FROM public.reservas r WHERE r.alumno_id = v_uid), '[]'::jsonb),
        'contrataciones', coalesce((
          SELECT jsonb_agg(to_jsonb(ct) ORDER BY ct.created_at DESC)
          FROM public.contrataciones ct WHERE ct.alumno_id = v_uid), '[]'::jsonb),
        'actividades', coalesce((SELECT jsonb_agg(to_jsonb(aa)) FROM public.alumno_actividades aa WHERE aa.alumno_id = v_uid), '[]'::jsonb),
        'planesMembresia', coalesce((
          SELECT jsonb_agg(to_jsonb(pm))
          FROM public.planes_membresia pm
          WHERE pm.id IN (SELECT ct.plan_membresia_id FROM public.contrataciones ct WHERE ct.alumno_id = v_uid)), '[]'::jsonb)
      ));
    END IF;
  END IF;

  -- ── racha ───────────────────────────────────────────────────────────────────────────────────
  SELECT concat(count(*), ':', max(l.updated_at)) INTO v_ver
  FROM public.logros_racha l
  WHERE l.alumno_id = v_uid AND l.tipo = 'diamante';

  IF p_versiones ->> 'racha' IS NOT DISTINCT FROM v_ver THEN
    v_salida := v_salida || jsonb_build_object('racha', jsonb_build_object('version', v_ver, 'sinCambios', true));
  ELSE
    v_salida := v_salida || jsonb_build_object('racha', jsonb_build_object(
      'version', v_ver,
      'diamantes', (SELECT count(*) FROM public.logros_racha l WHERE l.alumno_id = v_uid AND l.tipo = 'diamante')
    ));
  END IF;

  RETURN v_salida;
END;
$$;

COMMENT ON FUNCTION public.sync_alumno(jsonb) IS
  'GOZS-1442 (T-12): apertura de la Athlete App en 1 viaje; devuelve cada bloque (plan, sesiones, clases, racha) solo si cambió su versión. SECURITY INVOKER: aplica la RLS del alumno.';

REVOKE ALL ON FUNCTION public.sync_alumno(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_alumno(jsonb) TO authenticated;

COMMIT;

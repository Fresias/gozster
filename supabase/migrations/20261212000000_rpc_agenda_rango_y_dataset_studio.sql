-- GOZS-1407 (Tanda 3, PR 1): Agenda y dataset del layout de Studio en 1 viaje cada uno.
--
-- obtener_agenda_rango(p_desde, p_hasta): clases con inicio en [p_desde, p_hasta), sus reservas no
--   canceladas con el nombre del alumno, los profesores asignados y el feedback de esas reservas.
--   Reemplaza las 4 lecturas de cargarAgenda (clases, reservas, clases_profesores, feedback_clase).
-- obtener_dataset_studio(): el dataset del layout (alumnos, planes sin árbol, actividades,
--   contrataciones, planes de membresía, cobros, v_estado_alumno, planes compartidos y staff), con
--   los mismos filtros por rol y el mismo orden que fetchLiveDatasetFromSupabase. Reemplaza sus 2
--   tandas de selects.
--
-- Las dos son SECURITY INVOKER: corren con el JWT de quien llama, así que RLS de cada tabla sigue
-- decidiendo qué filas se ven (un coach no ve alumnos, reservas ni cobros de otro). Los filtros por
-- rol de abajo solo replican el alcance que ya pedía el cliente; no reemplazan a RLS.
-- Idempotente: CREATE OR REPLACE + REVOKE/GRANT.

BEGIN;

CREATE OR REPLACE FUNCTION public.obtener_agenda_rango(p_desde timestamptz, p_hasta timestamptz)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH c AS (
    SELECT cl.*
    FROM public.clases cl
    WHERE cl.inicio >= p_desde AND cl.inicio < p_hasta
  ),
  r AS (
    SELECT re.id, re.clase_id, re.alumno_id, re.estado, re.created_at, re.updated_at, pe.nombre_completo
    FROM public.reservas re
    JOIN c ON c.id = re.clase_id
    LEFT JOIN public.perfiles pe ON pe.id = re.alumno_id
    WHERE re.estado <> 'CANCELADO'
  )
  SELECT jsonb_build_object(
    'clases', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.inicio) FROM c), '[]'::jsonb),
    'reservas', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'clase_id', r.clase_id,
          'alumno_id', r.alumno_id,
          'estado', r.estado,
          'created_at', r.created_at,
          'updated_at', r.updated_at,
          'perfiles', CASE WHEN r.nombre_completo IS NULL THEN NULL
                           ELSE jsonb_build_object('nombre_completo', r.nombre_completo) END
        ) ORDER BY r.created_at)
      FROM r), '[]'::jsonb),
    'profesores', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'clase_id', cp.clase_id,
        'profesor_id', cp.profesor_id,
        'nombre_completo', pp.nombre_completo
      ))
      FROM public.clases_profesores cp
      JOIN c ON c.id = cp.clase_id
      LEFT JOIN public.perfiles pp ON pp.id = cp.profesor_id), '[]'::jsonb),
    'feedbacks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reserva_id', f.reserva_id, 'sensacion', f.sensacion))
      FROM public.feedback_clase f
      JOIN r ON r.id = f.reserva_id), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.obtener_agenda_rango(timestamptz, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_agenda_rango(timestamptz, timestamptz) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.obtener_dataset_studio()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_alumnos jsonb;
  v_ids uuid[];
  v_staff jsonb := '[]'::jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT p.rol::text INTO v_rol FROM public.perfiles p WHERE p.id = v_uid;

  -- Alumnos: mismo alcance por rol que queryAlumnosPerfiles.
  SELECT COALESCE(jsonb_agg(to_jsonb(a) ORDER BY a.nombre_completo), '[]'::jsonb),
         COALESCE(array_agg(a.id), '{}')
    INTO v_alumnos, v_ids
  FROM (
    SELECT p.id, p.email, p.nombre_completo, p.rol, p.estado_membresia, p.profesor_asignado_id,
           p.profesor_apoyo_id, p.apoyo_acceso_financiero, p.fecha_baja, p.created_at, p.updated_at,
           p.telefono, p.fecha_vencimiento_cuota, p.ultimo_entreno_at, p.estado_cuenta,
           p.nivel_vista_alumno, p.peso_corporal_kg, p.sexo, p.nombre_preferido
    FROM public.perfiles p
    WHERE CASE
      WHEN v_rol = 'ALUMNO' THEN p.id = v_uid
      WHEN v_rol = 'ENTRENADOR' THEN p.profesor_asignado_id = v_uid OR p.profesor_apoyo_id = v_uid
      ELSE p.rol::text = 'ALUMNO' OR p.profesor_asignado_id IS NOT NULL
    END
  ) a;

  IF v_rol IS DISTINCT FROM 'ALUMNO' THEN
    BEGIN
      SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb) INTO v_staff
      FROM public.listar_entrenadores_staff() s;
    EXCEPTION WHEN insufficient_privilege THEN
      v_staff := '[]'::jsonb;
    END;
  END IF;

  RETURN jsonb_build_object(
    'rol', v_rol,
    'alumnos', v_alumnos,
    'planes', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT pl.id, pl.profesor_id, pl.alumno_id, pl.nombre, pl.estado, pl.comentarios, pl.created_at,
               pl.updated_at, pl.fecha_inicio, pl.fecha_fin, pl.tipo, pl.etiqueta, pl.plan_origen_id, pl.tags
        FROM public.planes_entrenamiento pl
        WHERE CASE
          WHEN v_rol = 'ALUMNO' THEN pl.alumno_id = v_uid
          ELSE pl.alumno_id IS NULL OR pl.profesor_id = v_uid OR pl.alumno_id = ANY (v_ids)
        END
      ) x), '[]'::jsonb),
    'alumno_actividades', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) - 'created_at' ORDER BY x.created_at)
      FROM (
        SELECT aa.id, aa.alumno_id, aa.actividad, aa.veces_por_semana, aa.pase_libre, aa.created_at
        FROM public.alumno_actividades aa
        WHERE aa.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'contrataciones', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) - 'created_at' ORDER BY x.created_at DESC)
      FROM (
        SELECT ct.id, ct.alumno_id, ct.tipo_servicio, ct.estado, ct.dia_vencimiento, ct.fecha_inicio,
               ct.fecha_fin, ct.plan_membresia_id, ct.actividad, ct.precio_pactado, ct.created_at
        FROM public.contrataciones ct
        WHERE ct.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'planes_membresia', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.precio)
      FROM (
        SELECT pm.id, pm.nombre, pm.limite_semanal, pm.cantidad_actividades, pm.duracion_meses,
               pm.precio, pm.activo, pm.notas
        FROM public.planes_membresia pm
      ) x), '[]'::jsonb),
    'cobros', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.fecha_vencimiento DESC)
      FROM (
        SELECT co.id, co.contratacion_id, co.alumno_id, co.monto, co.fecha_vencimiento, co.estado,
               co.concepto, co.notas
        FROM public.cobros co
        WHERE co.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'estados_alumno', COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.alumno_id)
      FROM (
        SELECT ve.alumno_id, ve.estado, ve.al_dia, ve.fecha_vencimiento, ve.cobros_vencidos
        FROM public.v_estado_alumno ve
        WHERE ve.alumno_id = ANY (v_ids)
      ) x), '[]'::jsonb),
    'planes_compartidos', CASE WHEN v_rol = 'ALUMNO' THEN '[]'::jsonb ELSE COALESCE((
      SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM (
        SELECT pc.id, pc.plan_id, pc.profesor_id, pc.compartido_por, pc.created_at
        FROM public.planes_compartidos pc
      ) x), '[]'::jsonb) END,
    'entrenadores_staff', v_staff
  );
END;
$$;

REVOKE ALL ON FUNCTION public.obtener_dataset_studio() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_dataset_studio() TO authenticated, service_role;

COMMIT;

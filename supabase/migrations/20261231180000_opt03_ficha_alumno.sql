-- OPT-03 (GOZS-1654): la ficha del alumno en el Studio pasa de 8 a 12 pedidos sueltos a 1 RPC.
--
-- public.ficha_alumno(p_alumno_id, p_sesiones)
--   Historial paginado por clave (fecha DESC, id DESC), adherencia (fechas de 371 días y primera sesión),
--   cuestionario inicial con la bandera del perfil y el árbol de rutinas solo de los planes del alumno.
--   p_sesiones: { "limite": 10, "cursor": { "fecha": "<timestamptz>", "id": "<uuid>" }, "solo_historial": false }
--     limite          1..50, por defecto 10 (decisión de producto: últimas 10 sesiones y más por scroll).
--     cursor          null en la primera página; después, el `siguiente` de la respuesta anterior.
--     solo_historial  true al traer más por scroll: devuelve solo el bloque historial.
--
-- public.clases_fijas_alumno(p_alumno_id)
--   Panel de clases fijas en 1 lectura (antes: clases_fijas + clases_horario + rpc/cupo_clases_alumno al montar).
--
-- SECURITY INVOKER: cada bloque lee bajo la RLS vigente de sus tablas; no se abre nada que hoy no se lea con
-- los pedidos sueltos. No devuelve datos financieros (cuota, cobros, precios, contrataciones).
-- Además, ficha_alumno controla el acceso al entrar: un entrenador ajeno recibe 42501 en vez de una ficha vacía.
-- Idempotente (CREATE OR REPLACE); no toca tablas ni políticas.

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
        SELECT jsonb_agg(jsonb_build_object('id', d.id, 'plan_id', d.plan_id, 'nombre', d.nombre, 'orden', d.orden)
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

CREATE OR REPLACE FUNCTION public.clases_fijas_alumno(p_alumno_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  SELECT jsonb_build_object(
    'fijas', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', cf.id, 'horario_id', cf.horario_id,
               'actividad', h.actividad, 'dia_semana', h.dia_semana, 'hora_inicio', h.hora_inicio
             ) ORDER BY h.dia_semana, h.hora_inicio, cf.id)
      FROM public.clases_fijas cf
      JOIN public.clases_horario h ON h.id = cf.horario_id
      WHERE cf.alumno_id = p_alumno_id
    ), '[]'::jsonb),
    'cupo', COALESCE((
      SELECT jsonb_agg(to_jsonb(c)) FROM public.cupo_clases_alumno(p_alumno_id) c
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.clases_fijas_alumno(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clases_fijas_alumno(uuid) TO authenticated, service_role;

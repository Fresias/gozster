-- GOZS-1502: Gestión de alumnos (botón «Alumnos» de Studio) sobre `vista_alumnos` (GOZS-1445).
--
-- Suma al directorio paginado, sin cambiar lo que ya pide Inicio:
--   * pestaña `inactivos`: alumnos no dados de baja con la membresía no activa o sin entrenar hace
--     7 días o más (o nunca). Orden y cursor por nombre, como Activos.
--   * cuota `debe`: solo cuota VENCIDA (el chip «Pendiente» de Inicio sigue juntando pendiente y
--     vencida). Como el resto de los filtros de cuota, solo con acceso financiero.
--   * cada fila trae `cuota` (null sin acceso financiero) y `actividades` (modalidad), para que la
--     lista no dependa del dataset del layout.
--   * `contar_alumnos` suma `inactivos` y `debe`.
--
-- SECURITY INVOKER en todo: la RLS de perfiles, cobros, contrataciones y planes sigue decidiendo.
-- Las firmas no cambian (jsonb de entrada y salida): los tipos generados quedan iguales.

BEGIN;

-- 1. Filtro de entrada validado en el borde (valores fuera de la lista se rechazan).
CREATE OR REPLACE FUNCTION private.filtro_directorio(p_filtro jsonb)
RETURNS TABLE (patron text, pestana text, cuota text, actividad text, sin_entrenar boolean)
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_q text := NULLIF(btrim(p_filtro ->> 'q'), '');
BEGIN
  pestana := NULLIF(p_filtro ->> 'pestana', '');
  cuota := NULLIF(p_filtro ->> 'cuota', '');
  actividad := NULLIF(p_filtro ->> 'actividad', '');
  sin_entrenar := COALESCE((p_filtro ->> 'sin_entrenar')::boolean, false);
  IF pestana IS NOT NULL AND pestana NOT IN ('activos', 'baja', 'inactivos') THEN
    RAISE EXCEPTION 'filtro inválido: pestana' USING ERRCODE = '22023';
  END IF;
  IF cuota IS NOT NULL AND cuota NOT IN ('al_dia', 'pendiente', 'nuevos', 'debe') THEN
    RAISE EXCEPTION 'filtro inválido: cuota' USING ERRCODE = '22023';
  END IF;
  IF actividad IS NOT NULL AND actividad NOT IN ('FUNCIONAL', 'BOXEO', 'RUTINAS') THEN
    RAISE EXCEPTION 'filtro inválido: actividad' USING ERRCODE = '22023';
  END IF;
  -- Búsqueda literal: los comodines de LIKE que escriba el usuario se buscan como texto.
  IF v_q IS NOT NULL THEN
    patron := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  END IF;
  RETURN NEXT;
END;
$$;

GRANT EXECUTE ON FUNCTION private.filtro_directorio(jsonb) TO authenticated, service_role;

-- 2. Página del directorio. Igual que GOZS-1445; los predicados de filtro van en un solo fragmento
--    fijo (%4$s) que comparten las cuatro ramas de alcance.
CREATE OR REPLACE FUNCTION public.vista_alumnos(
  p_cursor jsonb DEFAULT NULL,
  p_limite integer DEFAULT NULL,
  p_filtro jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_financiero boolean;
  v_limite integer := LEAST(GREATEST(COALESCE(p_limite, 50), 1), 100);
  f record;
  v_baja boolean;
  v_orden text;
  v_clave text;
  v_pestana text;
  v_keyset text;
  v_filtros text;
  v_c_valor text;
  v_c_id uuid;
  v_sql text;
  v_filas jsonb;
  v_n integer;
  v_ultima jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO f FROM private.filtro_directorio(p_filtro);
  v_baja := f.pestana = 'baja';
  v_orden := CASE WHEN v_baja THEN 'baja' ELSE 'nombre' END;

  -- El cursor dice a qué orden pertenece; uno de la otra pestaña o incompleto se rechaza.
  IF p_cursor IS NOT NULL THEN
    IF COALESCE(p_cursor ->> 'orden', 'nombre') <> v_orden THEN
      RAISE EXCEPTION 'vista_alumnos: cursor inválido (es de otro orden)' USING ERRCODE = '22023';
    END IF;
    v_c_valor := p_cursor ->> CASE WHEN v_baja THEN 'fecha_baja' ELSE 'nombre' END;
    BEGIN
      v_c_id := NULLIF(p_cursor ->> 'id', '')::uuid;
      IF v_baja AND v_c_valor IS NOT NULL THEN
        PERFORM v_c_valor::timestamptz;
      END IF;
    EXCEPTION WHEN invalid_text_representation OR invalid_datetime_format OR datetime_field_overflow THEN
      RAISE EXCEPTION 'vista_alumnos: cursor inválido' USING ERRCODE = '22023';
    END;
    IF v_c_valor IS NULL OR v_c_id IS NULL THEN
      RAISE EXCEPTION 'vista_alumnos: cursor inválido (lleva valor de orden e id)' USING ERRCODE = '22023';
    END IF;
  END IF;

  SELECT p.rol::text INTO v_rol FROM public.perfiles p WHERE p.id = v_uid;
  -- puedeVerFinanzas: ADMIN sí; ALUMNO no; el resto, según su permiso.
  v_financiero := v_rol = 'ADMIN' OR (v_rol IS DISTINCT FROM 'ALUMNO' AND public.tiene_acceso_financiero());

  IF v_baja THEN
    v_clave := 'COALESCE(p.fecha_baja, ''-infinity''::timestamptz)';
    v_orden := v_clave || ' DESC, p.id DESC';
    v_pestana := 'p.estado_cuenta = ''BAJA_ADMINISTRATIVA''';
    v_keyset := CASE WHEN p_cursor IS NULL THEN 'true' ELSE '(' || v_clave || ', p.id) < ($4::timestamptz, $5)' END;
  ELSE
    v_orden := 'p.nombre_completo, p.id';
    v_pestana := CASE f.pestana
      WHEN 'activos' THEN 'p.estado_cuenta <> ''BAJA_ADMINISTRATIVA'''
      WHEN 'inactivos' THEN 'p.estado_cuenta <> ''BAJA_ADMINISTRATIVA'' AND (p.estado_membresia <> ''ACTIVA'''
        || ' OR p.ultimo_entreno_at IS NULL OR p.ultimo_entreno_at < now() - interval ''7 days'')'
      ELSE 'true'
    END;
    v_keyset := CASE WHEN p_cursor IS NULL THEN 'true' ELSE '(p.nombre_completo, p.id) > ($4, $5)' END;
  END IF;

  v_filtros := $f$
          ($6::text IS NULL OR p.nombre_completo ILIKE $6 OR p.email ILIKE $6 OR d.plan_activo_nombre ILIKE $6)
          AND (NOT $9 OR (p.rol = 'ALUMNO' AND p.estado_membresia = 'ACTIVA'
               AND (p.ultimo_entreno_at IS NULL OR p.ultimo_entreno_at < now() - interval '7 days')))
          AND ($8::text IS NULL OR $8 = ANY (d.actividades))
          AND ($7::text IS NULL
               OR ($7 = 'nuevos' AND p.created_at >= now() - interval '90 days')
               OR ($7 = 'al_dia' AND $10 AND d.cuota = 'AL_DIA')
               OR ($7 = 'pendiente' AND $10 AND d.cuota IN ('PENDIENTE', 'VENCIDA'))
               OR ($7 = 'debe' AND $10 AND d.cuota = 'VENCIDA'))$f$;

  -- Cada rama de alcance baja por su índice y se corta en límite + 1. Solo se arma con fragmentos
  -- fijos de esta función; los valores del usuario viajan como parámetros ($n).
  v_sql := format($q$
    WITH candidatos AS (
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota AS d_cuota, d.actividades AS d_actividades
        FROM public.perfiles p CROSS JOIN LATERAL private.datos_directorio(p.id) d
        WHERE $1 = 'ENTRENADOR' AND p.profesor_asignado_id = $2 AND %1$s AND %2$s AND %4$s
        ORDER BY %3$s LIMIT $3)
      UNION ALL
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota, d.actividades
        FROM public.perfiles p CROSS JOIN LATERAL private.datos_directorio(p.id) d
        WHERE $1 = 'ENTRENADOR' AND p.profesor_apoyo_id = $2 AND %1$s AND %2$s AND %4$s
        ORDER BY %3$s LIMIT $3)
      UNION ALL
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota, d.actividades
        FROM public.perfiles p CROSS JOIN LATERAL private.datos_directorio(p.id) d
        WHERE $1 = 'ALUMNO' AND p.id = $2 AND %1$s AND %2$s AND %4$s)
      UNION ALL
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota, d.actividades
        FROM public.perfiles p CROSS JOIN LATERAL private.datos_directorio(p.id) d
        WHERE $1 IS DISTINCT FROM 'ENTRENADOR' AND $1 IS DISTINCT FROM 'ALUMNO'
          AND (p.rol = 'ALUMNO' OR p.profesor_asignado_id IS NOT NULL) AND %1$s AND %2$s AND %4$s
        ORDER BY %3$s LIMIT $3)
    ),
    pagina AS (
      -- Un alumno asignado y apoyado por el mismo entrenador va una vez.
      SELECT p.id, p.email, p.nombre_completo, p.rol, p.estado_membresia, p.profesor_asignado_id,
             p.profesor_apoyo_id, p.apoyo_acceso_financiero, p.acceso_financiero, p.fecha_baja,
             p.created_at, p.updated_at, p.telefono, p.fecha_vencimiento_cuota, p.ultimo_entreno_at,
             p.estado_cuenta, p.nivel_vista_alumno, p.peso_corporal_kg, p.sexo, p.nombre_preferido,
             CASE WHEN p.plan_activo_id IS NULL THEN NULL
                  ELSE jsonb_build_object('id', p.plan_activo_id, 'nombre', p.plan_activo_nombre) END AS plan_activo,
             CASE WHEN $10 THEN p.d_cuota END AS cuota,
             to_jsonb(COALESCE(p.d_actividades, ARRAY[]::text[])) AS actividades,
             row_number() OVER (ORDER BY %3$s) AS orden
      FROM (SELECT DISTINCT ON (c.id) c.* FROM candidatos c) p
      ORDER BY %3$s
      LIMIT $3
    )
    SELECT COALESCE(jsonb_agg(to_jsonb(pg) - 'orden' ORDER BY pg.orden) FILTER (WHERE pg.orden <= $11), '[]'::jsonb),
           count(*)::integer
    FROM pagina pg
  $q$, v_pestana, v_keyset, v_orden, v_filtros);

  EXECUTE v_sql INTO v_filas, v_n
    USING v_rol, v_uid, v_limite + 1, v_c_valor, v_c_id,
          f.patron, f.cuota, f.actividad, f.sin_entrenar, v_financiero, v_limite;

  IF v_n > v_limite THEN
    v_ultima := v_filas -> (v_limite - 1);
    RETURN jsonb_build_object(
      'filas', v_filas,
      'siguiente', CASE WHEN v_baja
        THEN jsonb_build_object('orden', 'baja',
               'fecha_baja', COALESCE(v_ultima ->> 'fecha_baja', '-infinity'), 'id', v_ultima ->> 'id')
        ELSE jsonb_build_object('orden', 'nombre', 'nombre', v_ultima ->> 'nombre_completo', 'id', v_ultima ->> 'id')
      END
    );
  END IF;
  RETURN jsonb_build_object('filas', v_filas, 'siguiente', NULL);
END;
$$;

-- 3. Contadores: los de GOZS-1445 más `inactivos` (pestaña) y `debe` (chip).
CREATE OR REPLACE FUNCTION public.contar_alumnos(p_filtro jsonb DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_financiero boolean;
  f record;
  v_res jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO f FROM private.filtro_directorio(p_filtro);
  SELECT p.rol::text INTO v_rol FROM public.perfiles p WHERE p.id = v_uid;
  v_financiero := v_rol = 'ADMIN' OR (v_rol IS DISTINCT FROM 'ALUMNO' AND public.tiene_acceso_financiero());

  WITH alcance AS (
    -- Un alumno asignado y apoyado por el mismo entrenador cuenta una vez.
    SELECT DISTINCT ON (x.id) x.* FROM (
      SELECT p.* FROM public.perfiles p WHERE v_rol = 'ENTRENADOR' AND p.profesor_asignado_id = v_uid
      UNION ALL
      SELECT p.* FROM public.perfiles p WHERE v_rol = 'ENTRENADOR' AND p.profesor_apoyo_id = v_uid
      UNION ALL
      SELECT p.* FROM public.perfiles p WHERE v_rol = 'ALUMNO' AND p.id = v_uid
      UNION ALL
      SELECT p.* FROM public.perfiles p
       WHERE v_rol IS DISTINCT FROM 'ENTRENADOR' AND v_rol IS DISTINCT FROM 'ALUMNO'
         AND (p.rol = 'ALUMNO' OR p.profesor_asignado_id IS NOT NULL)
    ) x
  ),
  base AS (
    SELECT a.estado_cuenta = 'BAJA_ADMINISTRATIVA' AS de_baja,
           (a.estado_cuenta <> 'BAJA_ADMINISTRATIVA'
             AND (a.estado_membresia <> 'ACTIVA' OR a.ultimo_entreno_at IS NULL
                  OR a.ultimo_entreno_at < now() - interval '7 days')) AS inactivo,
           a.created_at >= now() - interval '90 days' AS nuevo,
           CASE WHEN v_financiero THEN d.cuota END AS cuota
    FROM alcance a
    CROSS JOIN LATERAL private.datos_directorio(a.id) d
    WHERE (f.patron IS NULL OR a.nombre_completo ILIKE f.patron OR a.email ILIKE f.patron OR d.plan_activo_nombre ILIKE f.patron)
      AND (NOT f.sin_entrenar OR (a.rol = 'ALUMNO' AND a.estado_membresia = 'ACTIVA'
           AND (a.ultimo_entreno_at IS NULL OR a.ultimo_entreno_at < now() - interval '7 days')))
      AND (f.actividad IS NULL OR f.actividad = ANY (d.actividades))
  ),
  marcada AS (
    SELECT b.*,
           (f.pestana IS NULL
             OR (f.pestana = 'inactivos' AND b.inactivo)
             OR (f.pestana <> 'inactivos' AND (f.pestana = 'baja') = b.de_baja)) AS en_pestana,
           (f.cuota IS NULL
             OR (f.cuota = 'nuevos' AND b.nuevo)
             OR (f.cuota = 'al_dia' AND b.cuota = 'AL_DIA')
             OR (f.cuota = 'pendiente' AND b.cuota IN ('PENDIENTE', 'VENCIDA'))
             OR (f.cuota = 'debe' AND b.cuota = 'VENCIDA')) AS en_cuota
    FROM base b
  )
  SELECT jsonb_build_object(
    'todos', count(*) FILTER (WHERE en_pestana),
    'al_dia', count(*) FILTER (WHERE en_pestana AND cuota = 'AL_DIA'),
    'pendiente', count(*) FILTER (WHERE en_pestana AND cuota IN ('PENDIENTE', 'VENCIDA')),
    'debe', count(*) FILTER (WHERE en_pestana AND cuota = 'VENCIDA'),
    'nuevos', count(*) FILTER (WHERE en_pestana AND nuevo),
    'activos', count(*) FILTER (WHERE en_cuota AND NOT de_baja),
    'inactivos', count(*) FILTER (WHERE en_cuota AND inactivo),
    'baja', count(*) FILTER (WHERE en_cuota AND de_baja)
  )
  INTO v_res
  FROM marcada;

  RETURN v_res;
END;
$$;

REVOKE ALL ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.contar_alumnos(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contar_alumnos(jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) IS
  'GOZS-1445/1502: página del directorio de Alumnos con keyset (nombre o baja), filtros en servidor (incl. inactivos y debe), cuota y modalidad por fila, con RLS del que llama.';
COMMENT ON FUNCTION public.contar_alumnos(jsonb) IS
  'GOZS-1445/1502: contadores de chips y pestañas del directorio de Alumnos (incl. inactivos y debe), acotados al alcance del que llama.';

COMMIT;

-- ============================================================================
-- GOZS-1672: Activos, Inactivos y Bajas muestran siempre el total, sin depender del chip de cuota.
--
-- Antes `contar_alumnos` filtraba esos tres contadores por `f.cuota`, así que cada cambio de chip
-- obligaba a contar de nuevo. Ahora ninguna de las 8 claves depende de la cuota:
--   * todos, al_dia, pendiente, debe, nuevos (chips): pestaña + búsqueda + actividad + «sin entrenar» (sin cambios).
--   * activos, inactivos, baja (pestañas): búsqueda + actividad + «sin entrenar».
-- Una cuota fuera de la lista se sigue rechazando (`private.filtro_directorio`).
--
-- Parte del cuerpo vigente: 20261229020000 con la regla de GOZS-1570 (20261229080000), que cuenta
-- los días sin entrenar desde GREATEST(ultimo_entreno_at, created_at). Misma firma, SECURITY INVOKER,
-- search_path y permisos. `sync_studio` llama a esta función, así que sus contadores son los mismos.
-- Idempotente. Costo: igual al anterior (una pasada sobre la proyección, un predicado menos por fila).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.contar_alumnos(p_filtro jsonb DEFAULT NULL::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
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

  WITH dir AS MATERIALIZED (
    SELECT alumno_id, cuota, actividades, plan_activo_id, plan_activo_nombre
    FROM private.leer_directorio_alumnos_seguro()
  ),
  alcance AS (
    -- Un alumno asignado y apoyado por el mismo entrenador cuenta una vez.
    SELECT DISTINCT ON (x.id) x.* FROM (
      SELECT p.* FROM public.perfiles p WHERE v_rol = 'ENTRENADOR' AND p.profesor_asignado_id = v_uid AND public.es_alumno(p.rol, p.tambien_entrena)
      UNION ALL
      SELECT p.* FROM public.perfiles p WHERE v_rol = 'ENTRENADOR' AND p.profesor_apoyo_id = v_uid AND public.es_alumno(p.rol, p.tambien_entrena)
      UNION ALL
      SELECT p.* FROM public.perfiles p WHERE v_rol = 'ALUMNO' AND p.id = v_uid
      UNION ALL
      SELECT p.* FROM public.perfiles p
       WHERE v_rol IS DISTINCT FROM 'ENTRENADOR' AND v_rol IS DISTINCT FROM 'ALUMNO'
         AND public.es_alumno(p.rol, p.tambien_entrena)
    ) x
  ),
  base AS (
    SELECT a.estado_cuenta = 'BAJA_ADMINISTRATIVA' AS de_baja,
           (a.estado_cuenta <> 'BAJA_ADMINISTRATIVA'
             AND (a.estado_membresia <> 'ACTIVA' OR GREATEST(a.ultimo_entreno_at, a.created_at) < now() - interval '7 days')) AS inactivo,
           a.created_at >= now() - interval '90 days' AS nuevo,
           CASE WHEN v_financiero THEN d.cuota END AS cuota
    FROM alcance a
    LEFT JOIN dir d ON d.alumno_id = a.id
    WHERE (f.patron IS NULL OR a.nombre_completo ILIKE f.patron OR a.email ILIKE f.patron OR COALESCE(d.plan_activo_nombre, '') ILIKE f.patron)
      AND (NOT f.sin_entrenar OR (public.es_alumno(a.rol, a.tambien_entrena) AND a.estado_membresia = 'ACTIVA'
           AND (GREATEST(a.ultimo_entreno_at, a.created_at) < now() - interval '7 days')))
      AND (f.actividad IS NULL OR f.actividad = ANY (COALESCE(d.actividades, ARRAY[]::text[])))
  ),
  marcada AS (
    SELECT b.*,
           (f.pestana IS NULL
             OR (f.pestana = 'inactivos' AND b.inactivo)
             OR (f.pestana <> 'inactivos' AND (f.pestana = 'baja') = b.de_baja)) AS en_pestana
    FROM base b
  )
  SELECT jsonb_build_object(
    'todos', count(*) FILTER (WHERE en_pestana),
    'al_dia', count(*) FILTER (WHERE en_pestana AND cuota = 'AL_DIA'),
    'pendiente', count(*) FILTER (WHERE en_pestana AND cuota IN ('PENDIENTE', 'VENCIDA')),
    'debe', count(*) FILTER (WHERE en_pestana AND cuota = 'VENCIDA'),
    'nuevos', count(*) FILTER (WHERE en_pestana AND nuevo),
    -- Pestañas: total con el resto de los filtros, sin el chip de cuota (GOZS-1672).
    'activos', count(*) FILTER (WHERE NOT de_baja),
    'inactivos', count(*) FILTER (WHERE inactivo),
    'baja', count(*) FILTER (WHERE de_baja)
  )
  INTO v_res
  FROM marcada;

  RETURN v_res;
END;
$function$;

REVOKE ALL ON FUNCTION public.contar_alumnos(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contar_alumnos(jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.contar_alumnos(jsonb) IS
  'GOZS-1445/1502/1530/1541/1672: contadores de chips y pestañas del directorio de Alumnos (8 claves, ninguna depende de la cuota elegida) sobre proyección incremental private.directorio_alumnos_resumen.';

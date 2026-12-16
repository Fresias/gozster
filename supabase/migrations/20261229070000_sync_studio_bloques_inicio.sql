-- ============================================================================
-- ADR-007 T10b (GOZS-1560, spec OPT-02): los bloques del Inicio viajan en `sync_studio`.
--
-- Después de `sync_studio`, el Inicio de /studio hacía en idle lecturas aparte: `v_dolor_activo`,
-- `obtener_kpis_negocio`, `clases` + `reservas` del día, `obtener_alumnos_estancados` y
-- `perfiles.tambien_entrena`. Pasan a ser bloques versionados de `sync_studio`: entran en el
-- snapshot local (`gozs-studio-snapshot-v1`) y se pintan antes de hidratar, sin esqueletos.
--
-- Contrato (compatible con T05a/T10c):
--   * Los cinco bloques de siempre (`perfil`, `staff`, `planes_membresia`, `directorio`,
--     `catalogo`) se evalúan siempre. `perfil` suma el campo `tambien_entrena`.
--   * Los bloques nuevos (`dolor_activo`, `clases_hoy`, `estancados`, `kpis_mes`) se evalúan SOLO si
--     su clave viene en `p_versiones`, aunque sea con valor null. Un llamador que manda solo las
--     cinco claves de T05a no ve `versiones` nuevas ni paga su costo.
--   * Versión de cada bloque nuevo = md5 de su contenido (incluye el día de Buenos Aires cuando
--     depende del día): sin escrituras, un cambio de día igual invalida `clases_hoy` y `estancados`
--     (escenario trampa). Los conjuntos son chicos (1-3 ms cada uno, medido-local en OPT-02).
--   * `kpis_mes`: rango del día 1 del mes a HOY (Buenos Aires), igual que Dashboard, Ingresos y
--     Cobros (decisión de Gabriel, 2026-12-16). Opcional `p_versiones.kpis_rango = {desde, hasta}`.
--     El bloque devuelve `{desde, hasta, fila}` para que el cliente arme la clave de su caché.
--   * Cada bloque nuevo corre en su propio BEGIN ... EXCEPTION: si falla, su clave no aparece en
--     `versiones` y el cliente conserva lo que tenía. El arranque no cae por un bloque.
--   * Solo staff (rol distinto de ALUMNO) evalúa los bloques del Inicio.
--
-- SECURITY INVOKER: cada bloque lee con la RLS del que llama (`v_dolor_activo`, `clases`,
-- `reservas`, `obtener_alumnos_estancados` son INVOKER; `obtener_kpis_negocio` es DEFINER con su
-- propio control de permisos y enmascarado). Misma firma: CREATE OR REPLACE sin sobrecarga.
-- Append-only e idempotente.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- 1) Clases del día `p_dia` (Buenos Aires) con sus reservas no canceladas, bajo la RLS del llamador.
--    Separada para poder probar el cambio de día sin tocar el reloj (escenario trampa).
CREATE OR REPLACE FUNCTION private.studio_bloque_clases_hoy(p_dia date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
  WITH rango AS (
    SELECT (p_dia::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires') AS desde,
           ((p_dia + 1)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires') AS hasta
  ),
  cl AS (
    SELECT c.*
    FROM public.clases c, rango r
    WHERE c.inicio >= r.desde
      AND c.inicio < r.hasta
      AND c.estado <> 'CANCELADA'
  )
  SELECT jsonb_build_object(
    'dia', to_char(p_dia, 'YYYY-MM-DD'),
    'clases', COALESCE((SELECT jsonb_agg(to_jsonb(cl) ORDER BY cl.inicio, cl.id) FROM cl), '[]'::jsonb),
    'reservas', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', rs.id,
          'clase_id', rs.clase_id,
          'alumno_id', rs.alumno_id,
          'estado', rs.estado,
          'created_at', rs.created_at,
          'updated_at', rs.updated_at
        )
        ORDER BY rs.clase_id, rs.id
      )
      FROM public.reservas rs
      JOIN cl ON cl.id = rs.clase_id
      WHERE rs.estado <> 'CANCELADO'
    ), '[]'::jsonb)
  );
$function$;

REVOKE ALL ON FUNCTION private.studio_bloque_clases_hoy(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.studio_bloque_clases_hoy(date) TO authenticated, service_role;

-- 2) sync_studio: misma firma, mismo SECURITY INVOKER, mismo search_path y mismos GRANT.
CREATE OR REPLACE FUNCTION public.sync_studio(
  p_versiones jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_nombre text;
  v_tambien_entrena boolean;
  v_es_admin boolean := private.es_admin();
  v_financiero boolean;
  v_perfil_updated timestamptz;
  v_staff_data jsonb := '[]'::jsonb;

  v_ver_perfil text;
  v_ver_staff text;
  v_ver_planes_membresia text;
  v_ver_directorio text;
  v_ver_catalogo text;

  v_in jsonb := COALESCE(p_versiones, '{}'::jsonb);
  v_out jsonb := '{}'::jsonb;
  v_versiones jsonb;
  v_cambios boolean := false;

  -- Bloques del Inicio (GOZS-1560).
  v_hoy date := (now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_bloque jsonb;
  v_ver text;
  v_desde date;
  v_hasta date;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- 1) Perfil propio y permisos (escenario trampa T05a: si cambia `rol` o `acceso_financiero`
  --    global en `public.perfiles`, se invalidan `perfil`, `planes_membresia` y `directorio`).
  SELECT p.rol::text, COALESCE(p.nombre_completo, ''), p.updated_at, COALESCE(p.tambien_entrena, false)
    INTO v_rol, v_nombre, v_perfil_updated, v_tambien_entrena
  FROM public.perfiles p
  WHERE p.id = v_uid;

  v_financiero := v_es_admin OR (v_rol IS DISTINCT FROM 'ALUMNO' AND public.tiene_acceso_financiero());

  v_ver_perfil := md5(
    COALESCE(v_rol, '') || '|' ||
    COALESCE(v_nombre, '') || '|' ||
    v_financiero::text || '|' ||
    COALESCE(v_tambien_entrena, false)::text || '|' ||
    COALESCE(v_perfil_updated::text, '')
  );

  -- 2) Staff activo (lectura única y defensiva vía `listar_entrenadores_staff()`).
  IF v_rol IS DISTINCT FROM 'ALUMNO' THEN
    BEGIN
      SELECT COALESCE(jsonb_agg(to_jsonb(s)), '[]'::jsonb)
        INTO v_staff_data
      FROM public.listar_entrenadores_staff() s;
    EXCEPTION WHEN insufficient_privilege THEN
      v_staff_data := '[]'::jsonb;
    END;
    v_ver_staff := md5(COALESCE(v_rol, '') || '|' || v_staff_data::text);
  ELSE
    v_ver_staff := md5('ALUMNO|[]');
  END IF;

  -- 3) Versión barata de planes de membresía (incluye `v_rol` y `v_financiero` por enmascarado de `precio`).
  SELECT md5(
    COALESCE(v_rol, '') || '|' ||
    v_financiero::text || '|' ||
    COALESCE(count(*)::text, '0') || '|' ||
    COALESCE(max(pm.updated_at)::text, '')
  )
    INTO v_ver_planes_membresia
  FROM public.planes_membresia pm;

  -- 4) Versión barata de directorio (proyección O(1) + `perfiles.updated_at` de los visibles).
  SELECT md5(
    v_es_admin::text || '|' ||
    COALESCE(v_rol, '') || '|' ||
    v_financiero::text || '|' ||
    COALESCE(count(d.alumno_id)::text, '0') || '|' ||
    COALESCE(max(d.updated_at)::text, '') || '|' ||
    COALESCE(max(p.updated_at)::text, '')
  )
    INTO v_ver_directorio
  FROM private.leer_directorio_alumnos_seguro() d
  JOIN public.perfiles p ON p.id = d.alumno_id;

  -- 5) Versión del catálogo de ejercicios (GOZS-1565 / OPT-10).
  v_ver_catalogo := public.version_catalogo_ejercicios();

  IF (v_in ->> 'perfil') IS DISTINCT FROM v_ver_perfil THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'perfil', jsonb_build_object(
        'user_id', v_uid,
        'rol', COALESCE(v_rol, 'ENTRENADOR'),
        'nombre_completo', COALESCE(v_nombre, ''),
        'acceso_financiero', v_financiero,
        'tambien_entrena', COALESCE(v_tambien_entrena, false)
      )
    );
  END IF;

  IF (v_in ->> 'staff') IS DISTINCT FROM v_ver_staff AND v_rol IS DISTINCT FROM 'ALUMNO' THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object('staff', v_staff_data);
  END IF;

  IF (v_in ->> 'planes_membresia') IS DISTINCT FROM v_ver_planes_membresia THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'planes_membresia', COALESCE((
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pm.id,
            'nombre', pm.nombre,
            'limite_semanal', pm.limite_semanal,
            'cantidad_actividades', pm.cantidad_actividades,
            'duracion_meses', pm.duracion_meses,
            'precio', CASE WHEN v_financiero THEN pm.precio ELSE NULL END,
            'activo', pm.activo,
            'notas', pm.notas
          )
          ORDER BY pm.precio ASC, pm.id ASC
        )
        FROM public.planes_membresia pm
      ), '[]'::jsonb)
    );
  END IF;

  IF (v_in ->> 'directorio') IS DISTINCT FROM v_ver_directorio THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'contadores', COALESCE(public.contar_alumnos('{"pestana":"activos"}'::jsonb), '{}'::jsonb),
      'directorio_p1', COALESCE(
        public.vista_alumnos(NULL::jsonb, 50, '{"pestana":"activos"}'::jsonb),
        '{"filas":[],"siguiente":null}'::jsonb
      )
    );
  END IF;

  v_versiones := jsonb_build_object(
    'perfil', v_ver_perfil,
    'staff', v_ver_staff,
    'planes_membresia', v_ver_planes_membresia,
    'directorio', v_ver_directorio,
    'catalogo', v_ver_catalogo
  );

  -- 6) Bloques del Inicio (GOZS-1560 / OPT-02): solo si la clave viene en `p_versiones`.
  IF v_rol IS DISTINCT FROM 'ALUMNO' THEN
    -- 6a) Molestias activas: filas de `v_dolor_activo` (RLS del llamador), por EVA descendente.
    --     Sin `alumno_email`: ningún consumidor lo lee y el bloque queda en el snapshot local.
    IF v_in ? 'dolor_activo' THEN
      BEGIN
        SELECT COALESCE(jsonb_agg(to_jsonb(d) - 'alumno_email' ORDER BY d.eva DESC NULLS LAST, d.id), '[]'::jsonb)
          INTO v_bloque
        FROM public.v_dolor_activo d;
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('dolor_activo', v_ver);
        IF (v_in ->> 'dolor_activo') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('dolor_activo', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL; -- clave ausente en `versiones`: el cliente conserva lo que tenía
      END;
    END IF;

    -- 6b) Clases de hoy (día de Buenos Aires): el día va dentro del bloque y por lo tanto en la versión.
    IF v_in ? 'clases_hoy' THEN
      BEGIN
        v_bloque := private.studio_bloque_clases_hoy(v_hoy);
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('clases_hoy', v_ver);
        IF (v_in ->> 'clases_hoy') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('clases_hoy', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    -- 6c) Estancados: `dias_sin_pr` crece con los días, así que el día entra en la versión.
    --     `obtener_alumnos_estancados()` es INVOKER: la RLS de las marcas acota a los alumnos visibles.
    IF v_in ? 'estancados' THEN
      BEGIN
        SELECT COALESCE(
          jsonb_agg(jsonb_build_object('alumno_id', e.alumno_id, 'dias_sin_pr', e.dias_sin_pr) ORDER BY e.alumno_id),
          '[]'::jsonb
        )
          INTO v_bloque
        FROM public.obtener_alumnos_estancados() e;
        v_ver := md5(to_char(v_hoy, 'YYYY-MM-DD') || '|' || v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('estancados', v_ver);
        IF (v_in ->> 'estancados') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('estancados', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;

    -- 6d) KPIs del mes: del día 1 a hoy (o el rango que mande el cliente). Sin versión barata
    --     exacta: se calcula y se devuelve solo si cambió el md5 del resultado.
    IF v_in ? 'kpis_mes' THEN
      BEGIN
        v_desde := NULLIF(v_in #>> '{kpis_rango,desde}', '')::date;
        v_hasta := NULLIF(v_in #>> '{kpis_rango,hasta}', '')::date;
        IF v_desde IS NULL OR v_hasta IS NULL OR v_desde > v_hasta THEN
          v_desde := date_trunc('month', v_hoy)::date;
          v_hasta := v_hoy;
        END IF;
        SELECT jsonb_build_object(
          'desde', to_char(v_desde, 'YYYY-MM-DD'),
          'hasta', to_char(v_hasta, 'YYYY-MM-DD'),
          'fila', (SELECT to_jsonb(k) FROM public.obtener_kpis_negocio(v_desde, v_hasta) k LIMIT 1)
        )
          INTO v_bloque;
        v_ver := md5(v_bloque::text);
        v_versiones := v_versiones || jsonb_build_object('kpis_mes', v_ver);
        IF (v_in ->> 'kpis_mes') IS DISTINCT FROM v_ver THEN
          v_cambios := true;
          v_out := v_out || jsonb_build_object('kpis_mes', v_bloque);
        END IF;
      EXCEPTION WHEN OTHERS THEN
        NULL;
      END;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'sin_cambios', NOT v_cambios,
    'versiones', v_versiones,
    'bloques', v_out
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_studio(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_studio(jsonb) TO authenticated, service_role;

COMMIT;

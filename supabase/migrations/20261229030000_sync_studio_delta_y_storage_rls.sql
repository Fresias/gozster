-- ============================================================================
-- ADR-007 T05a (GOZS-1542): RPC incremental `public.sync_studio(p_versiones)`
-- + Higiene RLS final de `storage.objects.videos_series_select_alumno_o_entrenador`
--
-- Contratos y ajustes sobre la referencia v3:
--   1. `SECURITY INVOKER` explícito, `STABLE`, `SET search_path TO ''`,
--      `REVOKE ALL FROM PUBLIC, anon` y `GRANT EXECUTE TO authenticated, service_role`.
--   2. Paridad con Studio Inicio (`src/services/vista-alumnos-service.ts`):
--      `public.vista_alumnos(NULL::jsonb, 50, '{"pestana":"activos"}'::jsonb)` y
--      `public.contar_alumnos('{"pestana":"activos"}'::jsonb)`.
--   3. `public.listar_entrenadores_staff()` envuelta en `BEGIN ... EXCEPTION WHEN
--      insufficient_privilege THEN ...` (paridad defensiva con `obtener_dataset_studio()`)
--      y usada también para `v_ver_staff` (evita ceguera RLS de entrenadores no-admin).
--   4. `v_ver_directorio` incluye `max(p.updated_at)` de los alumnos visibles en
--      `public.perfiles` junto a `max(d.updated_at)` de `private.leer_directorio_alumnos_seguro()`,
--      porque T04 filtra updates no estructurales en `trg_dir_perfiles_upd`.
--   5. `v_ver_perfil`, `v_ver_planes_membresia` y `v_ver_directorio` incluyen rol y
--      `v_financiero` para invalidar bloques ante cambios de permisos sin tocar alumnos.
--   6. `planes_membresia` usa `ORDER BY pm.precio ASC, pm.id ASC` explícito (sin alias `orden`).
--   7. Cobros, Auditoría, Ranking, Rutinas y filas del catálogo de ejercicios quedan
--      fuera de `bloques` (carga lazy por pestaña; `catalogo` solo aporta su versión).
--   8. `obtener_dataset_studio()` y `bootstrap_studio()` se mantienen activos hasta T05b.
--   9. `storage.objects.videos_series_select_alumno_o_entrenador` reemplaza
--      `public.es_entrenador_de(...)` por `IN (SELECT private.mis_alumnos())` con guard
--      `to_regclass('storage.objects')` para entornos sin esquema `storage` (PGlite).
-- Append-only e idempotente.
-- ============================================================================

BEGIN;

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
  v_cambios boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  -- 1) Perfil propio y permisos (escenario trampa T05a: si cambia `rol` o `acceso_financiero`
  --    global en `public.perfiles`, se invalidan `perfil`, `planes_membresia` y `directorio`).
  SELECT p.rol::text, COALESCE(p.nombre_completo, ''), p.updated_at
    INTO v_rol, v_nombre, v_perfil_updated
  FROM public.perfiles p
  WHERE p.id = v_uid;

  v_financiero := v_es_admin OR (v_rol IS DISTINCT FROM 'ALUMNO' AND public.tiene_acceso_financiero());

  v_ver_perfil := md5(
    COALESCE(v_rol, '') || '|' ||
    COALESCE(v_nombre, '') || '|' ||
    v_financiero::text || '|' ||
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

  -- 4) Versión barata de directorio: combina proyección O(1) (`d.updated_at`) y `p.updated_at`
  --    de los alumnos visibles en `public.perfiles` para invalidar ante cambios de
  --    `nombre_completo`, `ultimo_entreno_at` o `estado_cuenta` filtrados por `trg_dir_perfiles_upd`.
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

  -- 5) Versión del catálogo global de ejercicios (1 fila agregada, sin transferir las filas del catálogo).
  SELECT md5(COALESCE(count(*)::text, '0') || '|' || COALESCE(max(e.updated_at)::text, ''))
    INTO v_ver_catalogo
  FROM public.ejercicios e;

  IF (v_in ->> 'perfil') IS DISTINCT FROM v_ver_perfil THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object(
      'perfil', jsonb_build_object(
        'user_id', v_uid,
        'rol', COALESCE(v_rol, 'ENTRENADOR'),
        'nombre_completo', COALESCE(v_nombre, ''),
        'acceso_financiero', v_financiero
      )
    );
  END IF;

  IF (v_in ->> 'staff') IS DISTINCT FROM v_ver_staff AND v_rol IS DISTINCT FROM 'ALUMNO' THEN
    v_cambios := true;
    v_out := v_out || jsonb_build_object('staff', v_staff_data);
  END IF;

  IF (v_in ->> 'planes_membresia') IS DISTINCT FROM v_ver_planes_membresia THEN
    v_cambios := true;
    -- Orden explícito por precio ascendente sin alias `orden`; `precio` enmascarado a NULL sin permiso financiero.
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

  RETURN jsonb_build_object(
    'sin_cambios', NOT v_cambios,
    'versiones', jsonb_build_object(
      'perfil', v_ver_perfil,
      'staff', v_ver_staff,
      'planes_membresia', v_ver_planes_membresia,
      'directorio', v_ver_directorio,
      'catalogo', v_ver_catalogo
    ),
    'bloques', v_out
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.sync_studio(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_studio(jsonb) TO authenticated, service_role;

-- Higiene RLS final: reemplaza el último helper por-alumno (`public.es_entrenador_de`) en
-- `storage.objects.videos_series_select_alumno_o_entrenador` por consulta orientada a conjuntos
-- (`private.mis_alumnos()`), resguardado con `to_regclass` para entornos sin esquema `storage` (PGlite).
DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS videos_series_select_alumno_o_entrenador ON storage.objects';
    EXECUTE $policy$
      CREATE POLICY videos_series_select_alumno_o_entrenador
        ON storage.objects
        FOR SELECT
        TO authenticated
        USING (
          bucket_id = 'videos-series'
          AND (
            (storage.foldername(name))[1] = (SELECT auth.uid())::text
            OR (
              (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              AND ((storage.foldername(name))[1])::uuid IN (SELECT private.mis_alumnos())
            )
            OR (SELECT private.es_admin())
          )
        )
    $policy$;
  END IF;
END $$;

COMMIT;

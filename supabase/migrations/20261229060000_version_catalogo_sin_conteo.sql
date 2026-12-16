-- ============================================================================
-- ADR-007 T10c (GOZS-1565, spec OPT-10): versión del catálogo de ejercicios sin conteo.
--
-- `public.sync_studio` calculaba `versiones.catalogo` con
-- `md5(count(*) || '|' || max(updated_at)) FROM public.ejercicios` en cada arranque de /studio
-- (98-135 ms en frío, 199 buffers en producción). Ahora la versión sale de una fila única
-- (`private.catalogo_ejercicios_version`) mantenida por triggers FOR EACH STATEMENT.
--
-- Contrato de `public.version_catalogo_ejercicios()` (texto opaco, el cliente compara por igualdad):
--   * ADMIN (ve todo por RLS):               'g<version>:a<version_privados>'
--   * resto:                                  'g<version>:p<n>:<ultima>' donde n y ultima son count(*)
--     y max(updated_at) de los ejercicios CON creador que RLS deja ver (propios y ajenos "en uso"),
--     por el índice parcial; las filas globales no se recorren.
--   * sin ejercicios con creador en la base: 'g<version>:p0:' (mismo texto que daría el paso
--     anterior con n = 0, así un privado ajeno nuevo no invalida a quien no lo ve).
-- `public.version_catalogo_global()`: 'g<version>', etiqueta de la caché remota del catálogo global (T07).
--
-- Reconciliación diaria en pg_cron ('50 6 * * *') por si se cargan ejercicios con triggers apagados.
-- `sync_studio(jsonb)`: CREATE OR REPLACE con la misma firma; solo cambia el paso 5.
-- Append-only e idempotente.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- 1) Fila única con las dos versiones del catálogo y los contadores para reconciliar.
CREATE TABLE IF NOT EXISTS private.catalogo_ejercicios_version (
  id                smallint    PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version           bigint      NOT NULL DEFAULT 1,
  version_privados  bigint      NOT NULL DEFAULT 1,
  filas             integer     NOT NULL DEFAULT 0,
  ultima            timestamptz,
  privados          integer     NOT NULL DEFAULT 0,
  ultima_privados   timestamptz,
  updated_at        timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.catalogo_ejercicios_version ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.catalogo_ejercicios_version FROM PUBLIC, anon, authenticated;

INSERT INTO private.catalogo_ejercicios_version (id, filas, ultima, privados, ultima_privados)
SELECT 1,
       (count(*) FILTER (WHERE e.creado_por IS NULL))::integer,
       max(e.updated_at) FILTER (WHERE e.creado_por IS NULL),
       (count(*) FILTER (WHERE e.creado_por IS NOT NULL))::integer,
       max(e.updated_at) FILTER (WHERE e.creado_por IS NOT NULL)
FROM public.ejercicios e
ON CONFLICT (id) DO NOTHING;

-- 2) Subir versiones: un UPDATE de la fila por sentencia que tocó ejercicios.
--    El recorrido para recalcular contadores se paga al escribir (raro), nunca al leer.
CREATE OR REPLACE FUNCTION private.catalogo_version_subir(p_global boolean, p_privados boolean)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO ''
AS $$
  UPDATE private.catalogo_ejercicios_version v
     SET version          = v.version + (CASE WHEN p_global THEN 1 ELSE 0 END),
         version_privados = v.version_privados + (CASE WHEN p_privados THEN 1 ELSE 0 END),
         filas            = g.filas,
         ultima           = g.ultima,
         privados         = g.privados,
         ultima_privados  = g.ultima_privados,
         updated_at       = now()
    FROM (
      SELECT (count(*) FILTER (WHERE e.creado_por IS NULL))::integer     AS filas,
             max(e.updated_at) FILTER (WHERE e.creado_por IS NULL)       AS ultima,
             (count(*) FILTER (WHERE e.creado_por IS NOT NULL))::integer AS privados,
             max(e.updated_at) FILTER (WHERE e.creado_por IS NOT NULL)   AS ultima_privados
      FROM public.ejercicios e
    ) g
   WHERE v.id = 1
     AND (p_global OR p_privados);
$$;

CREATE OR REPLACE FUNCTION private.trg_catalogo_version_ins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  PERFORM private.catalogo_version_subir(
    EXISTS (SELECT 1 FROM nuevas n WHERE n.creado_por IS NULL),
    EXISTS (SELECT 1 FROM nuevas n WHERE n.creado_por IS NOT NULL)
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_catalogo_version_upd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  -- Cubre también el paso de privado a global y de global a privado (sube las dos).
  PERFORM private.catalogo_version_subir(
    EXISTS (SELECT 1 FROM nuevas n WHERE n.creado_por IS NULL)
      OR EXISTS (SELECT 1 FROM viejas v WHERE v.creado_por IS NULL),
    EXISTS (SELECT 1 FROM nuevas n WHERE n.creado_por IS NOT NULL)
      OR EXISTS (SELECT 1 FROM viejas v WHERE v.creado_por IS NOT NULL)
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_catalogo_version_del()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  PERFORM private.catalogo_version_subir(
    EXISTS (SELECT 1 FROM viejas v WHERE v.creado_por IS NULL),
    EXISTS (SELECT 1 FROM viejas v WHERE v.creado_por IS NOT NULL)
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_catalogo_version_truncate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
BEGIN
  PERFORM private.catalogo_version_subir(true, true);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_catalogo_version_ins ON public.ejercicios;
CREATE TRIGGER trg_catalogo_version_ins
  AFTER INSERT ON public.ejercicios
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_catalogo_version_ins();

DROP TRIGGER IF EXISTS trg_catalogo_version_upd ON public.ejercicios;
CREATE TRIGGER trg_catalogo_version_upd
  AFTER UPDATE ON public.ejercicios
  REFERENCING NEW TABLE AS nuevas OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_catalogo_version_upd();

DROP TRIGGER IF EXISTS trg_catalogo_version_del ON public.ejercicios;
CREATE TRIGGER trg_catalogo_version_del
  AFTER DELETE ON public.ejercicios
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_catalogo_version_del();

DROP TRIGGER IF EXISTS trg_catalogo_version_truncate ON public.ejercicios;
CREATE TRIGGER trg_catalogo_version_truncate
  AFTER TRUNCATE ON public.ejercicios
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_catalogo_version_truncate();

REVOKE ALL ON FUNCTION private.catalogo_version_subir(boolean, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_catalogo_version_ins() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_catalogo_version_upd() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_catalogo_version_del() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_catalogo_version_truncate() FROM PUBLIC, anon, authenticated;

-- 3) Lectura de la fila (DEFINER: la tabla no tiene GRANT). Solo contadores, sin datos de negocio.
CREATE OR REPLACE FUNCTION private.catalogo_version_leer()
RETURNS TABLE (version bigint, version_privados bigint, privados integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
  SELECT v.version, v.version_privados, v.privados
  FROM private.catalogo_ejercicios_version v
  WHERE v.id = 1;
$$;
REVOKE ALL ON FUNCTION private.catalogo_version_leer() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.catalogo_version_leer() TO authenticated, service_role;

-- 4) Índice parcial para la parte con creador.
CREATE INDEX IF NOT EXISTS idx_ejercicios_privados
  ON public.ejercicios (creado_por, updated_at)
  WHERE creado_por IS NOT NULL;

-- 5) Versión visible para quien llama. INVOKER: la parte con creador la decide la RLS vigente
--    (`ejercicios_select_global_propio_o_en_uso`). plpgsql a propósito: la consulta del último
--    paso no se planifica cuando se sale por los atajos.
CREATE OR REPLACE FUNCTION public.version_catalogo_ejercicios()
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
DECLARE
  v_version bigint;
  v_version_privados bigint;
  v_privados integer;
  v_n bigint;
  v_ultima timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  SELECT l.version, l.version_privados, l.privados
    INTO v_version, v_version_privados, v_privados
  FROM private.catalogo_version_leer() l;

  IF private.es_admin() THEN
    RETURN 'g' || COALESCE(v_version, 0)::text || ':a' || COALESCE(v_version_privados, 0)::text;
  END IF;

  IF COALESCE(v_privados, 0) = 0 THEN
    RETURN 'g' || COALESCE(v_version, 0)::text || ':p0:';
  END IF;

  SELECT count(*), max(e.updated_at)
    INTO v_n, v_ultima
  FROM public.ejercicios e
  WHERE e.creado_por IS NOT NULL;

  RETURN 'g' || COALESCE(v_version, 0)::text
      || ':p' || v_n::text
      || ':' || COALESCE(to_char(v_ultima AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS'), '');
END;
$$;
REVOKE ALL ON FUNCTION public.version_catalogo_ejercicios() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.version_catalogo_ejercicios() TO authenticated, service_role;

-- 6) Versión de la parte global (igual para todos). La usa el servidor como etiqueta de la caché
--    remota del catálogo global (T07, `'use cache: remote'`), con la clave de servicio.
CREATE OR REPLACE FUNCTION public.version_catalogo_global()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $$
  SELECT 'g' || COALESCE((SELECT l.version FROM private.catalogo_version_leer() l), 0)::text;
$$;
REVOKE ALL ON FUNCTION public.version_catalogo_global() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.version_catalogo_global() TO authenticated, service_role;

-- 7) Reconciliación: si se cargaron ejercicios con triggers apagados (restore,
--    session_replication_role = replica) o la fila se tocó a mano, los contadores no coinciden
--    y se recalculan subiendo las dos versiones.
CREATE OR REPLACE FUNCTION private.catalogo_version_reconciliar()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_hay_deriva boolean;
BEGIN
  INSERT INTO private.catalogo_ejercicios_version (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

  SELECT (v.filas IS DISTINCT FROM g.filas
          OR v.ultima IS DISTINCT FROM g.ultima
          OR v.privados IS DISTINCT FROM g.privados
          OR v.ultima_privados IS DISTINCT FROM g.ultima_privados)
    INTO v_hay_deriva
  FROM private.catalogo_ejercicios_version v,
       (SELECT (count(*) FILTER (WHERE e.creado_por IS NULL))::integer     AS filas,
               max(e.updated_at) FILTER (WHERE e.creado_por IS NULL)       AS ultima,
               (count(*) FILTER (WHERE e.creado_por IS NOT NULL))::integer AS privados,
               max(e.updated_at) FILTER (WHERE e.creado_por IS NOT NULL)   AS ultima_privados
        FROM public.ejercicios e) g
  WHERE v.id = 1;

  IF COALESCE(v_hay_deriva, false) THEN
    PERFORM private.catalogo_version_subir(true, true);
    RETURN true;
  END IF;
  RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION private.catalogo_version_reconciliar() FROM PUBLIC, anon, authenticated;

-- 8) sync_studio: misma firma y cuerpo; el paso 5 lee la fila de versión en vez de contar ejercicios.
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

  -- 5) Versión del catálogo de ejercicios visible para el usuario (GOZS-1565 / OPT-10): fila única
  --    mantenida por triggers, sin recorrer public.ejercicios.
  v_ver_catalogo := public.version_catalogo_ejercicios();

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

-- 9) Reconciliación diaria (06:50 UTC, 5 min después de `gozster_reconciliar_directorio_alumnos`).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('gozster_reconciliar_version_catalogo')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'gozster_reconciliar_version_catalogo');

    PERFORM cron.schedule(
      'gozster_reconciliar_version_catalogo',
      '50 6 * * *',
      $cron$SELECT private.catalogo_version_reconciliar();$cron$
    );
  END IF;
END $$;

COMMIT;

-- ============================================================================
-- ADR-007 T04 (GOZS-1541): Proyección incremental de directorio de alumnos
--
-- Reemplaza el `CROSS JOIN LATERAL private.datos_directorio(p.id)` en caliente
-- de `public.vista_alumnos` y `public.contar_alumnos` por una tabla de resumen
-- `private.directorio_alumnos_resumen` mantenida por triggers `FOR EACH STATEMENT
-- + REFERENCING` (patrón T-31) + reconciliación nocturna `pg_cron` ('45 6 * * *').
--
-- Contratos preservados:
--   1. Vocabulario congelado de `cuota` (5 estados: AL_DIA, EN_PAUSA, PENDIENTE,
--      SIN_PLAN, VENCIDA), atajos pre-contratación y colapso POR_VENCER -> AL_DIA.
--   2. `actividades text[]`: explícitas de `alumno_actividades` o fallback derivado
--      completo idéntico a `private.datos_directorio(uuid)`. También se guarda
--      `actividades_sin_finanzas text[]` (solo `alumno_actividades` + plan ACTIVO)
--      para paridad RLS 100 % con `contrataciones` cuando un entrenador no tiene
--      `acceso_financiero` global (`GOZS-1412`).
--   3. `plan_activo`: `ORDER BY pl.created_at DESC, pl.id DESC LIMIT 1`.
--   4. Rol dual (`GOZS-1530`): `public.es_alumno(p.rol, p.tambien_entrena)` y
--      columna `p.tambien_entrena` preservados en `vista_alumnos` y `contar_alumnos`.
--   5. Enmascarado financiero (`GOZS-1412`): `ADMIN` ve todo incluso sin alumnos
--      asignados; `ENTRENADOR` requiere `acceso_financiero` global + pertenencia a
--      sus alumnos; `ALUMNO` conserva su propia fila no financiera con `cuota = NULL`.
--   6. Sin write-amplification en Nano: `trg_dir_perfiles_upd()` filtra en cuerpo
--      `n.rol IS DISTINCT FROM v.rol OR n.tambien_entrena IS DISTINCT FROM v.tambien_entrena`.
--   7. `private.datos_directorio(uuid)` se conserva (no se elimina en T04).
-- Append-only e idempotente.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- 1) Tabla de proyección (1 fila por alumno — incluye roles duales GOZS-1530)
CREATE TABLE IF NOT EXISTS private.directorio_alumnos_resumen (
  alumno_id uuid PRIMARY KEY REFERENCES public.perfiles(id) ON DELETE CASCADE,
  cuota text NOT NULL DEFAULT 'SIN_PLAN'
    CHECK (cuota IN ('AL_DIA', 'EN_PAUSA', 'PENDIENTE', 'SIN_PLAN', 'VENCIDA')),
  actividades text[] NOT NULL DEFAULT '{}'::text[],
  actividades_sin_finanzas text[] NOT NULL DEFAULT '{}'::text[],
  plan_activo_id uuid,
  plan_activo_nombre text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE private.directorio_alumnos_resumen
  ADD COLUMN IF NOT EXISTS actividades_sin_finanzas text[] NOT NULL DEFAULT '{}'::text[];

CREATE INDEX IF NOT EXISTS idx_dir_alumnos_cuota
  ON private.directorio_alumnos_resumen (cuota, alumno_id);

CREATE INDEX IF NOT EXISTS idx_dir_alumnos_plan_activo
  ON private.directorio_alumnos_resumen ((plan_activo_id IS NOT NULL), alumno_id);

-- Seguridad: `private.*` nunca expuesto a roles cliente; RLS por defensa en profundidad.
ALTER TABLE private.directorio_alumnos_resumen ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.directorio_alumnos_resumen FROM PUBLIC, anon, authenticated;

-- 2) Recálculo acotado para un conjunto de alumnos (O(k) donde k = afectados en la sentencia)
CREATE OR REPLACE FUNCTION private.recalcular_directorio_alumnos(p_alumno_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_hoy date := (pg_catalog.now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT id)
    INTO v_ids
  FROM unnest(COALESCE(p_alumno_ids, '{}'::uuid[])) AS id
  WHERE id IS NOT NULL;

  IF v_ids IS NULL OR array_length(v_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  -- Purga perfiles eliminados o que ya no cumplen `es_alumno(rol, tambien_entrena)`
  DELETE FROM private.directorio_alumnos_resumen d
  WHERE d.alumno_id = ANY (v_ids)
    AND NOT EXISTS (
      SELECT 1
      FROM public.perfiles p
      WHERE p.id = d.alumno_id
        AND public.es_alumno(p.rol, p.tambien_entrena)
    );

  -- Upsert atómico equivalente 100 % a `private.datos_directorio(uuid)` vivo
  INSERT INTO private.directorio_alumnos_resumen (
    alumno_id,
    cuota,
    actividades,
    actividades_sin_finanzas,
    plan_activo_id,
    plan_activo_nombre,
    updated_at
  )
  WITH objetivo AS (
    SELECT p.id AS alumno_id
    FROM public.perfiles p
    WHERE p.id = ANY (v_ids)
      AND public.es_alumno(p.rol, p.tambien_entrena)
  ),
  ref_contratacion AS (
    SELECT DISTINCT ON (c.alumno_id)
      c.alumno_id,
      c.id AS contratacion_id,
      c.estado AS estado_contratacion,
      c.fecha_fin
    FROM public.contrataciones c
    JOIN objetivo o ON o.alumno_id = c.alumno_id
    ORDER BY c.alumno_id, c.fecha_fin DESC, c.created_at DESC
  ),
  cobros_agg AS (
    SELECT
      cb.alumno_id,
      bool_or(
        cb.estado = 'VENCIDO'
        OR (cb.estado <> 'PAGADO' AND cb.fecha_vencimiento < v_hoy)
      ) AS vencido,
      bool_or(cb.estado = 'PENDIENTE') AS pendiente,
      count(cb.id) FILTER (WHERE cb.estado <> 'PAGADO' AND cb.fecha_vencimiento < v_hoy) AS n_vencidos,
      count(cb.id) FILTER (WHERE cb.estado = 'PENDIENTE' AND cb.fecha_vencimiento >= v_hoy) AS n_pendientes
    FROM public.cobros cb
    JOIN objetivo o ON o.alumno_id = cb.alumno_id
    WHERE cb.estado <> 'PAGADO'
    GROUP BY cb.alumno_id
  ),
  acts_explicitas AS (
    SELECT
      aa.alumno_id,
      array_agg(DISTINCT aa.actividad::text ORDER BY aa.actividad::text) AS actividades
    FROM public.alumno_actividades aa
    JOIN objetivo o ON o.alumno_id = aa.alumno_id
    GROUP BY aa.alumno_id
  ),
  acts_derivadas_raw AS (
    -- Fallback derivado exacto de `private.datos_directorio` cuando no hay filas en `alumno_actividades`
    SELECT c.alumno_id, c.actividad::text AS actividad
    FROM public.contrataciones c
    JOIN objetivo o ON o.alumno_id = c.alumno_id
    WHERE c.actividad::text IN ('FUNCIONAL', 'BOXEO')
    UNION ALL
    SELECT c.alumno_id, u.actividad
    FROM public.contrataciones c
    JOIN objetivo o ON o.alumno_id = c.alumno_id
    CROSS JOIN LATERAL pg_catalog.unnest(ARRAY['FUNCIONAL'::text, 'BOXEO'::text]) AS u(actividad)
    WHERE pg_catalog.lower(COALESCE(c.plan_membresia_id::text, '')) LIKE '%libre%'
       OR (c.plan_membresia_id IS NOT NULL AND c.actividad IS NULL AND c.tipo_servicio = 'PRESENCIAL')
    UNION ALL
    SELECT c.alumno_id, 'RUTINAS'::text AS actividad
    FROM public.contrataciones c
    JOIN objetivo o ON o.alumno_id = c.alumno_id
    WHERE c.tipo_servicio = 'ASESORIA_ONLINE'
    UNION ALL
    SELECT pl.alumno_id, 'RUTINAS'::text AS actividad
    FROM public.planes_entrenamiento pl
    JOIN objetivo o ON o.alumno_id = pl.alumno_id
    WHERE pl.estado = 'ACTIVO'
  ),
  acts_derivadas AS (
    SELECT
      r.alumno_id,
      array_agg(DISTINCT r.actividad ORDER BY r.actividad) AS actividades
    FROM acts_derivadas_raw r
    GROUP BY r.alumno_id
  ),
  plan_activo AS (
    -- Orden exacto de `private.datos_directorio` vivo: `created_at DESC, id DESC`
    SELECT DISTINCT ON (pl.alumno_id)
      pl.alumno_id,
      pl.id AS plan_id,
      pl.nombre AS plan_nombre
    FROM public.planes_entrenamiento pl
    JOIN objetivo o ON o.alumno_id = pl.alumno_id
    WHERE pl.estado = 'ACTIVO'
    ORDER BY pl.alumno_id, pl.created_at DESC, pl.id DESC
  )
  SELECT
    o.alumno_id,
    CASE
      WHEN COALESCE(cb.vencido, false) THEN 'VENCIDA'
      WHEN COALESCE(cb.pendiente, false) THEN 'PENDIENTE'
      WHEN rc.contratacion_id IS NULL THEN 'SIN_PLAN'
      WHEN rc.estado_contratacion = 'EN_PAUSA' THEN 'EN_PAUSA'
      WHEN COALESCE(cb.n_vencidos, 0) > 0
        OR rc.estado_contratacion = 'VENCIDA'
        OR rc.fecha_fin < v_hoy THEN 'VENCIDA'
      WHEN rc.estado_contratacion = 'PENDIENTE_RENOVACION'
        OR COALESCE(cb.n_pendientes, 0) > 0 THEN 'PENDIENTE'
      ELSE 'AL_DIA' -- AL_DIA y POR_VENCER colapsan en AL_DIA (vocabulario del directorio)
    END AS cuota,
    CASE
      WHEN ae.alumno_id IS NOT NULL THEN COALESCE(ae.actividades, '{}'::text[])
      ELSE COALESCE(ad.actividades, '{}'::text[])
    END AS actividades,
    CASE
      WHEN ae.alumno_id IS NOT NULL THEN COALESCE(ae.actividades, '{}'::text[])
      WHEN pa.plan_id IS NOT NULL THEN ARRAY['RUTINAS'::text]
      ELSE '{}'::text[]
    END AS actividades_sin_finanzas,
    pa.plan_id AS plan_activo_id,
    pa.plan_nombre AS plan_activo_nombre,
    pg_catalog.now()
  FROM objetivo o
  LEFT JOIN ref_contratacion rc ON rc.alumno_id = o.alumno_id
  LEFT JOIN cobros_agg cb ON cb.alumno_id = o.alumno_id
  LEFT JOIN acts_explicitas ae ON ae.alumno_id = o.alumno_id
  LEFT JOIN acts_derivadas ad ON ad.alumno_id = o.alumno_id
  LEFT JOIN plan_activo pa ON pa.alumno_id = o.alumno_id
  ON CONFLICT (alumno_id) DO UPDATE SET
    cuota = EXCLUDED.cuota,
    actividades = EXCLUDED.actividades,
    actividades_sin_finanzas = EXCLUDED.actividades_sin_finanzas,
    plan_activo_id = EXCLUDED.plan_activo_id,
    plan_activo_nombre = EXCLUDED.plan_activo_nombre,
    updated_at = pg_catalog.now();
END;
$function$;

-- 3) Reconciliación completa (backfill inicial + job nocturno pg_cron + post-restore)
CREATE OR REPLACE FUNCTION private.reconciliar_directorio_alumnos()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT COALESCE(array_agg(p.id), '{}'::uuid[])
    INTO v_ids
  FROM public.perfiles p
  WHERE public.es_alumno(p.rol, p.tambien_entrena);

  DELETE FROM private.directorio_alumnos_resumen d
  WHERE NOT (d.alumno_id = ANY (v_ids));

  PERFORM private.recalcular_directorio_alumnos(v_ids);
  RETURN COALESCE(array_length(v_ids, 1), 0);
END;
$function$;

-- 4) Triggers FOR EACH STATEMENT + REFERENCING (patrón T-31)
--    Postgres 17 prohíbe `UPDATE OF` junto a `REFERENCING`, por lo que `trg_dir_perfiles_upd`
--    filtra en el cuerpo por cambios en `rol` o `tambien_entrena` para evitar write-amplification.

CREATE OR REPLACE FUNCTION private.trg_dir_perfiles_ins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT n.id)
    INTO v_ids
  FROM nuevas n
  WHERE public.es_alumno(n.rol, n.tambien_entrena);

  IF v_ids IS NOT NULL THEN
    PERFORM private.recalcular_directorio_alumnos(v_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_dir_perfiles_upd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT n.id)
    INTO v_ids
  FROM nuevas n
  JOIN viejas v ON v.id = n.id
  WHERE n.rol IS DISTINCT FROM v.rol
     OR n.tambien_entrena IS DISTINCT FROM v.tambien_entrena;

  IF v_ids IS NOT NULL THEN
    PERFORM private.recalcular_directorio_alumnos(v_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_dir_perfiles_del()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT v.id)
    INTO v_ids
  FROM viejas v
  WHERE public.es_alumno(v.rol, v.tambien_entrena);

  IF v_ids IS NOT NULL THEN
    PERFORM private.recalcular_directorio_alumnos(v_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_dir_hija_ins()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT alumno_id)
    INTO v_ids
  FROM nuevas
  WHERE alumno_id IS NOT NULL;

  IF v_ids IS NOT NULL THEN
    PERFORM private.recalcular_directorio_alumnos(v_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_dir_hija_upd()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT alumno_id)
    INTO v_ids
  FROM (
    SELECT alumno_id FROM nuevas WHERE alumno_id IS NOT NULL
    UNION
    SELECT alumno_id FROM viejas WHERE alumno_id IS NOT NULL
  ) u;

  IF v_ids IS NOT NULL THEN
    PERFORM private.recalcular_directorio_alumnos(v_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.trg_dir_hija_del()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_ids uuid[];
BEGIN
  SELECT array_agg(DISTINCT alumno_id)
    INTO v_ids
  FROM viejas
  WHERE alumno_id IS NOT NULL;

  IF v_ids IS NOT NULL THEN
    PERFORM private.recalcular_directorio_alumnos(v_ids);
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION private.trg_dir_perfiles_ins() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_dir_perfiles_upd() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_dir_perfiles_del() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_dir_hija_ins() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_dir_hija_upd() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.trg_dir_hija_del() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_dir_perfiles_ins ON public.perfiles;
CREATE TRIGGER trg_dir_perfiles_ins
  AFTER INSERT ON public.perfiles
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_perfiles_ins();

DROP TRIGGER IF EXISTS trg_dir_perfiles_upd ON public.perfiles;
CREATE TRIGGER trg_dir_perfiles_upd
  AFTER UPDATE ON public.perfiles
  REFERENCING OLD TABLE AS viejas NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_perfiles_upd();

DROP TRIGGER IF EXISTS trg_dir_perfiles_del ON public.perfiles;
CREATE TRIGGER trg_dir_perfiles_del
  AFTER DELETE ON public.perfiles
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_perfiles_del();

DROP TRIGGER IF EXISTS trg_dir_contrataciones_ins ON public.contrataciones;
CREATE TRIGGER trg_dir_contrataciones_ins
  AFTER INSERT ON public.contrataciones
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_ins();

DROP TRIGGER IF EXISTS trg_dir_contrataciones_upd ON public.contrataciones;
CREATE TRIGGER trg_dir_contrataciones_upd
  AFTER UPDATE ON public.contrataciones
  REFERENCING OLD TABLE AS viejas NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_upd();

DROP TRIGGER IF EXISTS trg_dir_contrataciones_del ON public.contrataciones;
CREATE TRIGGER trg_dir_contrataciones_del
  AFTER DELETE ON public.contrataciones
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_del();

DROP TRIGGER IF EXISTS trg_dir_cobros_ins ON public.cobros;
CREATE TRIGGER trg_dir_cobros_ins
  AFTER INSERT ON public.cobros
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_ins();

DROP TRIGGER IF EXISTS trg_dir_cobros_upd ON public.cobros;
CREATE TRIGGER trg_dir_cobros_upd
  AFTER UPDATE ON public.cobros
  REFERENCING OLD TABLE AS viejas NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_upd();

DROP TRIGGER IF EXISTS trg_dir_cobros_del ON public.cobros;
CREATE TRIGGER trg_dir_cobros_del
  AFTER DELETE ON public.cobros
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_del();

DROP TRIGGER IF EXISTS trg_dir_actividades_ins ON public.alumno_actividades;
CREATE TRIGGER trg_dir_actividades_ins
  AFTER INSERT ON public.alumno_actividades
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_ins();

DROP TRIGGER IF EXISTS trg_dir_actividades_upd ON public.alumno_actividades;
CREATE TRIGGER trg_dir_actividades_upd
  AFTER UPDATE ON public.alumno_actividades
  REFERENCING OLD TABLE AS viejas NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_upd();

DROP TRIGGER IF EXISTS trg_dir_actividades_del ON public.alumno_actividades;
CREATE TRIGGER trg_dir_actividades_del
  AFTER DELETE ON public.alumno_actividades
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_del();

DROP TRIGGER IF EXISTS trg_dir_planes_ins ON public.planes_entrenamiento;
CREATE TRIGGER trg_dir_planes_ins
  AFTER INSERT ON public.planes_entrenamiento
  REFERENCING NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_ins();

DROP TRIGGER IF EXISTS trg_dir_planes_upd ON public.planes_entrenamiento;
CREATE TRIGGER trg_dir_planes_upd
  AFTER UPDATE ON public.planes_entrenamiento
  REFERENCING OLD TABLE AS viejas NEW TABLE AS nuevas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_upd();

DROP TRIGGER IF EXISTS trg_dir_planes_del ON public.planes_entrenamiento;
CREATE TRIGGER trg_dir_planes_del
  AFTER DELETE ON public.planes_entrenamiento
  REFERENCING OLD TABLE AS viejas
  FOR EACH STATEMENT EXECUTE FUNCTION private.trg_dir_hija_del();

-- 5) Helper de lectura segura:
--    - ADMIN: ve todos los alumnos y su `cuota` real incluso sin alumnos asignados.
--    - ENTRENADOR: ve sus alumnos asignados/apoyados (+ su propia fila si entrena); ve `cuota`
--      y `actividades` derivadas de `contrataciones` solo con `acceso_financiero` global (GOZS-1412);
--      sin permiso global recibe `cuota = NULL` y `actividades_sin_finanzas` (paridad RLS 100 %).
--    - ALUMNO: conserva su propia fila no financiera (`d.alumno_id = v_uid`) con `cuota = NULL`.
--    Usa `RETURN QUERY EXECUTE` parametrizado en la rama de entrenador para planificar con la
--    cardinalidad real de `v_uid` (Index Only Scan por rama sin caer en Seq Scan por plan genérico).
CREATE OR REPLACE FUNCTION private.leer_directorio_alumnos_seguro()
RETURNS TABLE (
  alumno_id uuid,
  cuota text,
  actividades text[],
  plan_activo_id uuid,
  plan_activo_nombre text,
  updated_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_rol text;
  v_acceso_fin boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  SELECT p.rol::text, COALESCE(p.acceso_financiero, false)
    INTO v_rol, v_acceso_fin
  FROM public.perfiles p
  WHERE p.id = v_uid;

  IF v_rol = 'ADMIN' THEN
    RETURN QUERY
    SELECT
      d.alumno_id,
      d.cuota,
      d.actividades,
      d.plan_activo_id,
      d.plan_activo_nombre,
      d.updated_at
    FROM private.directorio_alumnos_resumen d;
    RETURN;
  END IF;

  IF v_rol = 'ALUMNO' THEN
    RETURN QUERY
    SELECT
      d.alumno_id,
      NULL::text AS cuota,
      d.actividades,
      d.plan_activo_id,
      d.plan_activo_nombre,
      d.updated_at
    FROM private.directorio_alumnos_resumen d
    WHERE d.alumno_id = v_uid;
    RETURN;
  END IF;

  RETURN QUERY EXECUTE $q$
    WITH visibles AS (
      SELECT m.alumno_id, bool_or(m.es_mi_alumno) AS es_mi_alumno
      FROM (
        SELECT p.id AS alumno_id, true AS es_mi_alumno
          FROM public.perfiles p
         WHERE p.profesor_asignado_id = $1
        UNION ALL
        SELECT p.id AS alumno_id, true AS es_mi_alumno
          FROM public.perfiles p
         WHERE p.profesor_apoyo_id = $1
        UNION ALL
        SELECT $1::uuid AS alumno_id, false AS es_mi_alumno
      ) m
      GROUP BY m.alumno_id
    )
    SELECT
      d.alumno_id,
      CASE
        WHEN $2 = 'ENTRENADOR' AND $3 AND v.es_mi_alumno THEN d.cuota
        ELSE NULL::text
      END AS cuota,
      CASE
        WHEN d.alumno_id = $1 OR ($2 = 'ENTRENADOR' AND $3 AND v.es_mi_alumno) THEN d.actividades
        ELSE d.actividades_sin_finanzas
      END AS actividades,
      d.plan_activo_id,
      d.plan_activo_nombre,
      d.updated_at
    FROM visibles v
    JOIN private.directorio_alumnos_resumen d ON d.alumno_id = v.alumno_id
  $q$ USING v_uid, v_rol, v_acceso_fin;
END;
$function$;

REVOKE ALL ON FUNCTION private.recalcular_directorio_alumnos(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.reconciliar_directorio_alumnos() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.reconciliar_directorio_alumnos() TO service_role;
REVOKE ALL ON FUNCTION private.leer_directorio_alumnos_seguro() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.leer_directorio_alumnos_seguro() TO authenticated, service_role;

-- 6) Reescritura de `public.vista_alumnos` y `public.contar_alumnos` partiendo de la definición
--    viva post-`20261227120100` (conserva `es_alumno(p.rol, p.tambien_entrena)`, `p.tambien_entrena`
--    y las 8 claves de `contar_alumnos`), leyendo `private.leer_directorio_alumnos_seguro()` en vez
--    de `CROSS JOIN LATERAL private.datos_directorio(p.id)`.

CREATE OR REPLACE FUNCTION public.vista_alumnos(
  p_cursor jsonb DEFAULT NULL::jsonb,
  p_limite integer DEFAULT NULL::integer,
  p_filtro jsonb DEFAULT NULL::jsonb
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

  -- `COALESCE` en predicados sobre `d.*` mantiene el `LEFT JOIN` (evita que el planificador lo
  -- reduzca a INNER JOIN y haga Nested Loop por fila sobre `perfiles` perdiendo el orden por índice).
  v_filtros := $f$
          public.es_alumno(p.rol, p.tambien_entrena)
          AND ($6::text IS NULL OR p.nombre_completo ILIKE $6 OR p.email ILIKE $6 OR COALESCE(d.plan_activo_nombre, '') ILIKE $6)
          AND (NOT $9 OR (public.es_alumno(p.rol, p.tambien_entrena) AND p.estado_membresia = 'ACTIVA'
               AND (p.ultimo_entreno_at IS NULL OR p.ultimo_entreno_at < now() - interval '7 days')))
          AND ($8::text IS NULL OR $8 = ANY (COALESCE(d.actividades, ARRAY[]::text[])))
          AND ($7::text IS NULL
               OR ($7 = 'nuevos' AND p.created_at >= now() - interval '90 days')
               OR ($7 = 'al_dia' AND $10 AND COALESCE(d.cuota, '') = 'AL_DIA')
               OR ($7 = 'pendiente' AND $10 AND COALESCE(d.cuota, '') IN ('PENDIENTE', 'VENCIDA'))
               OR ($7 = 'debe' AND $10 AND COALESCE(d.cuota, '') = 'VENCIDA'))$f$;

  -- La proyección segura se materializa 1 vez por consulta; cada rama de alcance baja por su índice.
  v_sql := format($q$
    WITH dir AS MATERIALIZED (
      SELECT alumno_id, cuota, actividades, plan_activo_id, plan_activo_nombre
      FROM private.leer_directorio_alumnos_seguro()
    ),
    candidatos AS (
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota AS d_cuota, d.actividades AS d_actividades
        FROM public.perfiles p LEFT JOIN dir d ON d.alumno_id = p.id
        WHERE $1 = 'ENTRENADOR' AND p.profesor_asignado_id = $2 AND %1$s AND %2$s AND %4$s
        ORDER BY %3$s LIMIT $3)
      UNION ALL
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota, d.actividades
        FROM public.perfiles p LEFT JOIN dir d ON d.alumno_id = p.id
        WHERE $1 = 'ENTRENADOR' AND p.profesor_apoyo_id = $2 AND %1$s AND %2$s AND %4$s
        ORDER BY %3$s LIMIT $3)
      UNION ALL
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota, d.actividades
        FROM public.perfiles p LEFT JOIN dir d ON d.alumno_id = p.id
        WHERE $1 = 'ALUMNO' AND p.id = $2 AND %1$s AND %2$s AND %4$s)
      UNION ALL
      (SELECT p.*, d.plan_activo_id, d.plan_activo_nombre, d.cuota, d.actividades
        FROM public.perfiles p LEFT JOIN dir d ON d.alumno_id = p.id
        WHERE $1 IS DISTINCT FROM 'ENTRENADOR' AND $1 IS DISTINCT FROM 'ALUMNO'
          AND public.es_alumno(p.rol, p.tambien_entrena) AND %1$s AND %2$s AND %4$s
        ORDER BY %3$s LIMIT $3)
    ),
    pagina AS (
      -- Un alumno asignado y apoyado por el mismo entrenador va una vez.
      SELECT p.id, p.email, p.nombre_completo, p.rol, p.estado_membresia, p.profesor_asignado_id,
             p.profesor_apoyo_id, p.apoyo_acceso_financiero, p.acceso_financiero, p.fecha_baja,
             p.created_at, p.updated_at, p.telefono, p.fecha_vencimiento_cuota, p.ultimo_entreno_at,
             p.estado_cuenta, p.nivel_vista_alumno, p.peso_corporal_kg, p.sexo, p.nombre_preferido, p.tambien_entrena,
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
$function$;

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
             AND (a.estado_membresia <> 'ACTIVA' OR a.ultimo_entreno_at IS NULL
                  OR a.ultimo_entreno_at < now() - interval '7 days')) AS inactivo,
           a.created_at >= now() - interval '90 days' AS nuevo,
           CASE WHEN v_financiero THEN d.cuota END AS cuota
    FROM alcance a
    LEFT JOIN dir d ON d.alumno_id = a.id
    WHERE (f.patron IS NULL OR a.nombre_completo ILIKE f.patron OR a.email ILIKE f.patron OR COALESCE(d.plan_activo_nombre, '') ILIKE f.patron)
      AND (NOT f.sin_entrenar OR (public.es_alumno(a.rol, a.tambien_entrena) AND a.estado_membresia = 'ACTIVA'
           AND (a.ultimo_entreno_at IS NULL OR a.ultimo_entreno_at < now() - interval '7 days')))
      AND (f.actividad IS NULL OR f.actividad = ANY (COALESCE(d.actividades, ARRAY[]::text[])))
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
$function$;

REVOKE ALL ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) TO authenticated, service_role;
REVOKE ALL ON FUNCTION public.contar_alumnos(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.contar_alumnos(jsonb) TO authenticated, service_role;

COMMENT ON FUNCTION public.vista_alumnos(jsonb, integer, jsonb) IS
  'GOZS-1445/1502/1530/1541: página del directorio de Alumnos con keyset sobre proyección incremental private.directorio_alumnos_resumen, con RLS del que llama.';
COMMENT ON FUNCTION public.contar_alumnos(jsonb) IS
  'GOZS-1445/1502/1530/1541: contadores de chips y pestañas del directorio de Alumnos (8 claves) sobre proyección incremental private.directorio_alumnos_resumen.';

-- 7) Backfill inmediato
SELECT private.reconciliar_directorio_alumnos();

-- 8) Job nocturno pg_cron (06:45 UTC = 03:45 Argentina, 5 min después de `gozster_reconciliar_marcas`)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    PERFORM cron.unschedule('gozster_reconciliar_directorio_alumnos')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'gozster_reconciliar_directorio_alumnos');

    PERFORM cron.schedule(
      'gozster_reconciliar_directorio_alumnos',
      '45 6 * * *',
      $cron$SELECT private.reconciliar_directorio_alumnos();$cron$
    );
  END IF;
END $$;

COMMIT;

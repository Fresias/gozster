-- GOZS-1659 (OPT-04): chat de Studio sin viajes extra.
--
--   1. `listar_entrenadores_staff()` suma `rol`. Así el chat arma su lista de staff con el bloque
--      `staff` de `sync_studio` (que la lee con `to_jsonb(s)`) y no pide `/api/coach/entrenadores`.
--      Mismas filas (solo staff activo), mismo SECURITY DEFINER, mismos GRANT. Cambiar el tipo de
--      retorno obliga al DROP; los cuerpos plpgsql que la llaman (`sync_studio`,
--      `obtener_dataset_studio`, la validación del titular) no crean dependencia.
--   2. `private.staff_dado_de_baja_chat()`: decisión de Gabriel (2026-12-19), los mensajes viejos de
--      un entrenador dado de baja conservan su nombre. La lista de staff activo no lo trae; esta
--      función (DEFINER, solo staff) devuelve id, nombre y rol de los ENTRENADOR/ADMIN inactivos.
--   3. `private.version_bandeja_chat()` (INVOKER): versión barata de la bandeja visible.
--      count + max(updated_at) + no leídos del alumno + no leídos totales (índice parcial
--      `idx_mensajes_no_leidos`; no recorre el historial) + huella del staff dado de baja.
--   4. `public.bandeja_chat(p_limite, p_cursor, p_version)` (INVOKER): página con límite, primero las
--      conversaciones con no leídos del alumno. Con `p_version` igual a la vigente responde solo
--      `{version, sin_cambios: true}`. `listar_conversaciones_resumen()` queda intacta (bundles viejos).
--
-- Sin cambios de RLS. Idempotente.

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

-- 1) Staff activo con rol ---------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.listar_entrenadores_staff();

CREATE FUNCTION public.listar_entrenadores_staff()
RETURNS TABLE (
  id uuid,
  nombre_completo text,
  rol text
)
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.es_entrenador_o_admin() THEN
    RAISE EXCEPTION 'No autorizado para listar el staff de entrenadores'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT p.id, p.nombre_completo, p.rol::text
  FROM public.perfiles p
  WHERE p.rol IN ('ENTRENADOR', 'ADMIN')
    AND p.estado_cuenta = 'ACTIVO'
    AND p.fecha_baja IS NULL
  ORDER BY p.nombre_completo ASC, p.id ASC;
END;
$$;

COMMENT ON FUNCTION public.listar_entrenadores_staff() IS
  'GOZS-761: staff activo (id, nombre_completo) para selectores y autoría. GOZS-1659 (OPT-04): suma rol para el chat. SECURITY DEFINER: solo staff autenticado.';

REVOKE ALL ON FUNCTION public.listar_entrenadores_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_entrenadores_staff() TO authenticated, service_role;

-- 2) Staff dado de baja (solo nombres, para los mensajes viejos) -------------------------------
CREATE OR REPLACE FUNCTION private.staff_dado_de_baja_chat()
RETURNS TABLE (
  id uuid,
  nombre_completo text,
  rol text
)
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = ''
AS $$
  SELECT p.id, p.nombre_completo, p.rol::text
  FROM public.perfiles p
  WHERE public.es_entrenador_o_admin()
    AND p.rol IN ('ENTRENADOR', 'ADMIN')
    AND NOT (p.estado_cuenta = 'ACTIVO' AND p.fecha_baja IS NULL)
  ORDER BY p.nombre_completo ASC, p.id ASC;
$$;

COMMENT ON FUNCTION private.staff_dado_de_baja_chat() IS
  'GOZS-1659 (OPT-04): id, nombre y rol del staff inactivo para que sus mensajes viejos conserven el nombre. Vacío si quien llama no es staff.';

REVOKE ALL ON FUNCTION private.staff_dado_de_baja_chat() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.staff_dado_de_baja_chat() TO authenticated, service_role;

-- 3) Versión de la bandeja (RLS de quien llama) ------------------------------------------------
CREATE OR REPLACE FUNCTION private.version_bandeja_chat()
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT md5(
           v.cantidad::text
    || '|' || COALESCE(v.ultima::text, '')
    || '|' || v.del_alumno::text
    || '|' || v.total::text
    || '|' || COALESCE((SELECT md5(jsonb_agg(to_jsonb(s) ORDER BY s.id)::text) FROM private.staff_dado_de_baja_chat() s), '')
  )
  FROM (
    SELECT count(*)                      AS cantidad,
           max(c.updated_at)             AS ultima,
           COALESCE(sum(nl.del_alumno), 0) AS del_alumno,
           COALESCE(sum(nl.total), 0)      AS total
    FROM public.conversaciones c
    LEFT JOIN LATERAL (
      SELECT count(*) FILTER (WHERE m.remitente_id = c.alumno_id) AS del_alumno,
             count(*)                                             AS total
      FROM public.mensajes m
      WHERE m.conversacion_id = c.id AND m.leido = false
    ) nl ON true
  ) v;
$$;

COMMENT ON FUNCTION private.version_bandeja_chat() IS
  'GOZS-1659 (OPT-04): versión de la bandeja visible. Cambia con conversación nueva o invisible, mensaje nuevo, estado/responsable, lectura del staff o del alumno, y staff dado de baja.';

REVOKE ALL ON FUNCTION private.version_bandeja_chat() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.version_bandeja_chat() TO authenticated, service_role;

-- 4) Bandeja con límite, cursor y versión ------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bandeja_chat(
  p_limite integer DEFAULT 30,
  p_cursor jsonb DEFAULT NULL,
  p_version text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_version text := private.version_bandeja_chat();
  v_limite integer := LEAST(GREATEST(COALESCE(p_limite, 30), 1), 100);
  v_cur_cnl boolean;
  v_cur_upd timestamptz;
  v_cur_id uuid;
  v_total integer;
  v_no_leidos_total integer;
  v_filas jsonb;
  v_siguiente jsonb := NULL;
  v_cantidad integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'No autenticado' USING ERRCODE = '42501';
  END IF;

  IF p_version IS NOT NULL AND p_version = v_version AND p_cursor IS NULL THEN
    RETURN jsonb_build_object('version', v_version, 'sin_cambios', true);
  END IF;

  IF p_cursor IS NOT NULL THEN
    BEGIN
      v_cur_cnl := (p_cursor ->> 'con_no_leidos')::boolean;
      v_cur_upd := (p_cursor ->> 'updated_at')::timestamptz;
      v_cur_id := (p_cursor ->> 'id')::uuid;
    EXCEPTION WHEN OTHERS THEN
      RAISE EXCEPTION 'Cursor de bandeja inválido' USING ERRCODE = '22023';
    END;
    IF v_cur_cnl IS NULL OR v_cur_upd IS NULL OR v_cur_id IS NULL THEN
      RAISE EXCEPTION 'Cursor de bandeja inválido' USING ERRCODE = '22023';
    END IF;
  END IF;

  WITH base AS (
    SELECT c.id, c.alumno_id, c.responsable_id, c.estado, c.created_at, c.updated_at,
           (SELECT count(*)::integer
              FROM public.mensajes m
             WHERE m.conversacion_id = c.id AND m.leido = false AND m.remitente_id = c.alumno_id) AS no_leidos
    FROM public.conversaciones c
  ),
  totales AS (
    SELECT count(*)::integer AS total, COALESCE(sum(b.no_leidos), 0)::integer AS no_leidos_total FROM base b
  ),
  pagina AS (
    SELECT b.*, (b.no_leidos > 0) AS cnl
    FROM base b
    WHERE p_cursor IS NULL
       OR (b.no_leidos > 0) < v_cur_cnl
       OR ((b.no_leidos > 0) = v_cur_cnl
           AND (b.updated_at < v_cur_upd OR (b.updated_at = v_cur_upd AND b.id > v_cur_id)))
    ORDER BY (b.no_leidos > 0) DESC, b.updated_at DESC, b.id ASC
    LIMIT v_limite + 1
  ),
  numerada AS (
    SELECT p.*, row_number() OVER (ORDER BY p.cnl DESC, p.updated_at DESC, p.id ASC) AS n FROM pagina p
  )
  SELECT t.total,
         t.no_leidos_total,
         (SELECT count(*)::integer FROM numerada),
         COALESCE((
           SELECT jsonb_agg(
                    jsonb_build_object(
                      'id', x.id,
                      'alumno_id', x.alumno_id,
                      'responsable_id', x.responsable_id,
                      'estado', x.estado,
                      'created_at', x.created_at,
                      'updated_at', x.updated_at,
                      'ultimo_mensaje_id', u.id,
                      'ultimo_remitente_id', u.remitente_id,
                      'ultimo_contenido', left(u.contenido, 280),
                      'ultimo_truncado', COALESCE(length(u.contenido) > 280, false),
                      'ultimo_leido', u.leido,
                      'ultimo_requiere_lectura_inicio', u.requiere_lectura_inicio,
                      'ultimo_created_at', u.created_at,
                      'no_leidos', x.no_leidos
                    )
                    ORDER BY x.n
                  )
           FROM numerada x
           LEFT JOIN LATERAL (
             SELECT m.id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
             FROM public.mensajes m
             WHERE m.conversacion_id = x.id
             ORDER BY m.created_at DESC, m.id DESC
             LIMIT 1
           ) u ON true
           WHERE x.n <= v_limite
         ), '[]'::jsonb),
         (SELECT jsonb_build_object('con_no_leidos', x.cnl, 'updated_at', x.updated_at, 'id', x.id)
            FROM numerada x WHERE x.n = v_limite)
    INTO v_total, v_no_leidos_total, v_cantidad, v_filas, v_siguiente
  FROM totales t;

  IF v_cantidad <= v_limite THEN
    v_siguiente := NULL;
  END IF;

  RETURN jsonb_build_object(
    'version', v_version,
    'total', v_total,
    'no_leidos_total', v_no_leidos_total,
    'siguiente', v_siguiente,
    'conversaciones', v_filas,
    'staff_baja', COALESCE((SELECT jsonb_agg(to_jsonb(s)) FROM private.staff_dado_de_baja_chat() s), '[]'::jsonb)
  );
END;
$$;

COMMENT ON FUNCTION public.bandeja_chat(integer, jsonb, text) IS
  'GOZS-1659 (OPT-04): bandeja del chat con límite (1-100, 30) y cursor; primero las conversaciones con no leídos del alumno. Con p_version vigente responde {version, sin_cambios}. SECURITY INVOKER: respeta RLS.';

REVOKE ALL ON FUNCTION public.bandeja_chat(integer, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.bandeja_chat(integer, jsonb, text) TO authenticated, service_role;

COMMIT;

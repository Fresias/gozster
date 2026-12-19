-- OPT-19 (GOZS-1649, épica GOZS-1566): el cursor de `vista_pagos` entra como condición del índice.
--
-- La versión de GOZS-1446 (20261217140000_vista_pagos_keyset.sql) armaba los parámetros en un CTE
-- `params` y lo cruzaba con `pagos`: el planificador hacía un Nested Loop con `CTE Scan on params` y la
-- comparación `(created_at, id) < cursor` quedaba como Join Filter. El índice
-- `idx_pagos_created_at_id` se recorría desde el pago más nuevo del período y descartaba una por una
-- las filas anteriores al cursor: el costo crecía con la profundidad de la página.
--
-- Ahora la página se arma con dos ramas unidas por UNION ALL (primera página / páginas siguientes) y
-- en cada llamada corre una sola. Cada límite se calcula en una subconsulta escalar (InitPlan, como en
-- `vista_auditoria`): con la RLS de `pagos` activa, un `coalesce(...)` escrito directo en el WHERE no se
-- puede usar como condición del índice (el planificador no lo da por libre de fugas y lo deja como
-- Filter después de la política); un InitPlan sí. Así el rango y la tupla (created_at, id) < cursor
-- quedan como `Index Cond` de `idx_pagos_created_at_id`.
--
-- Sin cambios: firma, retorno, límites, SECURITY INVOKER (la RLS de `pagos` decide qué ve cada uno),
-- STABLE, search_path vacío, permisos. Un cursor sin `id` sigue tomándose como el uuid máximo.
-- Sin índices nuevos. Idempotente: CREATE OR REPLACE. Reversible: reaplicar el cuerpo anterior.

BEGIN;

CREATE OR REPLACE FUNCTION public.vista_pagos(
  p_desde timestamptz,
  p_hasta timestamptz,
  p_cursor jsonb DEFAULT NULL,
  p_limite integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  -- Una fila de más dice si hay página siguiente sin contar el período.
  WITH pagina AS (
    (
      -- Primera página.
      SELECT p.*
      FROM public.pagos p
      WHERE p_cursor IS NULL
        AND p.created_at >= (SELECT coalesce(p_desde, '-infinity'::timestamptz))
        AND p.created_at < (SELECT coalesce(p_hasta, 'infinity'::timestamptz))
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT least(greatest(coalesce(p_limite, 50), 1), 500) + 1
    )
    UNION ALL
    (
      -- Páginas siguientes: la tupla (created_at, id) evita repetir o perder pagos con la misma fecha.
      SELECT p.*
      FROM public.pagos p
      WHERE p_cursor IS NOT NULL
        AND p.created_at >= (SELECT coalesce(p_desde, '-infinity'::timestamptz))
        AND p.created_at < (SELECT coalesce(p_hasta, 'infinity'::timestamptz))
        AND (p.created_at, p.id) < (
          (SELECT coalesce((p_cursor ->> 'created_at')::timestamptz, 'infinity'::timestamptz)),
          (SELECT coalesce((p_cursor ->> 'id')::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
        )
      ORDER BY p.created_at DESC, p.id DESC
      LIMIT least(greatest(coalesce(p_limite, 50), 1), 500) + 1
    )
  ),
  filas AS (
    SELECT pagina.*
    FROM pagina
    ORDER BY created_at DESC, id DESC
    LIMIT least(greatest(coalesce(p_limite, 50), 1), 500)
  )
  SELECT jsonb_build_object(
    'filas', coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC, f.id DESC) FROM filas f), '[]'::jsonb),
    'cursor', CASE
      WHEN (SELECT count(*) FROM pagina) > least(greatest(coalesce(p_limite, 50), 1), 500) THEN (
        SELECT jsonb_build_object('created_at', f.created_at, 'id', f.id)
        FROM filas f
        ORDER BY f.created_at ASC, f.id ASC
        LIMIT 1
      )
    END
  );
$$;

REVOKE ALL ON FUNCTION public.vista_pagos(timestamptz, timestamptz, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_pagos(timestamptz, timestamptz, jsonb, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.vista_pagos(timestamptz, timestamptz, jsonb, integer) IS
  'GOZS-1446 (T-21b) + OPT-19 (GOZS-1649): página de pagos del período con keyset (created_at, id) DESC; el cursor es Index Cond de idx_pagos_created_at_id. SECURITY INVOKER: aplica la RLS de pagos.';

COMMIT;

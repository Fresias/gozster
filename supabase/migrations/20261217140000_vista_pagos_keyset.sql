-- T-21b (roadmap de rendimiento, ADR-006): Pagos de Cobros por página con keyset (GOZS-1446).
--
-- Cobros leía hasta 2.000 pagos de una vez desde el 1 de enero del año anterior (GOZS-1408): crece con
-- alumnos × meses. `vista_pagos` devuelve una página del período, de la más nueva a la más vieja, y el
-- cursor de la siguiente. El orden y el cursor llevan `id` para que dos pagos con la misma fecha en el
-- borde de una página no se repitan ni se pierdan.
--
-- SECURITY INVOKER: aplica la RLS de `pagos` tal cual (un auxiliar sin permiso financiero no recibe filas).
-- Sin total: la pantalla no lo usa y un count(*) recorrería todo el período.
--
-- Contrato:
--   vista_pagos(p_desde, p_hasta, p_cursor DEFAULT NULL, p_limite DEFAULT 50) ->
--     { "filas": [pagos...], "cursor": {"created_at", "id"} | null }
--   Período [p_desde, p_hasta); NULL = abierto. p_limite se acota a [1, 500].
-- Idempotente: CREATE INDEX IF NOT EXISTS y CREATE OR REPLACE.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_pagos_created_at_id
  ON public.pagos (created_at DESC, id DESC);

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
  WITH params AS (
    SELECT
      coalesce(p_desde, '-infinity'::timestamptz) AS desde,
      coalesce(p_hasta, 'infinity'::timestamptz) AS hasta,
      coalesce((p_cursor ->> 'created_at')::timestamptz, 'infinity'::timestamptz) AS c_fecha,
      coalesce((p_cursor ->> 'id')::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid) AS c_id,
      least(greatest(coalesce(p_limite, 50), 1), 500) AS limite
  ),
  -- Una fila de más dice si hay página siguiente sin contar el período.
  pagina AS (
    SELECT p.*
    FROM public.pagos p, params
    WHERE p.created_at >= params.desde
      AND p.created_at < params.hasta
      AND (p.created_at, p.id) < (params.c_fecha, params.c_id)
    ORDER BY p.created_at DESC, p.id DESC
    LIMIT (SELECT limite + 1 FROM params)
  ),
  filas AS (
    SELECT pagina.*
    FROM pagina
    ORDER BY created_at DESC, id DESC
    LIMIT (SELECT limite FROM params)
  )
  SELECT jsonb_build_object(
    'filas', coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY f.created_at DESC, f.id DESC) FROM filas f), '[]'::jsonb),
    'cursor', CASE
      WHEN (SELECT count(*) FROM pagina) > (SELECT limite FROM params) THEN (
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
  'GOZS-1446 (T-21b): página de pagos del período con keyset (created_at, id) DESC. SECURITY INVOKER: aplica la RLS de pagos.';

COMMIT;

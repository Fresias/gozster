-- T-21c (roadmap de rendimiento, ADR-006, D-08): «Historial de cambios» paginado por keyset (GOZS-1447).
--
-- `auditoria_cambios` crece con toda escritura auditada. La page pedía los últimos 100 por PostgREST y
-- no había forma de ver más atrás. `vista_auditoria` devuelve una página ordenada por
-- (created_at DESC, id DESC) y el cursor de la siguiente. El `id` en el cursor desempata filas con el
-- mismo `created_at` (las de una misma transacción comparten now()): ninguna se repite ni se pierde en
-- el borde de una página.
--
-- - SECURITY INVOKER: la RLS `auditoria_cambios_select_staff` sigue decidiendo qué filas ve cada uno
--   (y la de `perfiles`, el nombre del autor), igual que la lectura por PostgREST.
-- - Sin cursor se usa ('infinity', uuid máximo): un solo predicado de fila, que el índice resuelve
--   como Index Cond en todas las páginas (un `cursor IS NULL OR ...` lo dejaría como Filter).
-- - Sin total: la pantalla no lo muestra y un count(*) sobre la tabla crece con ella.
-- Idempotente: CREATE INDEX IF NOT EXISTS y CREATE OR REPLACE.

BEGIN;

CREATE INDEX IF NOT EXISTS idx_auditoria_cambios_created_at_id
  ON public.auditoria_cambios (created_at, id);

CREATE OR REPLACE FUNCTION public.vista_auditoria(
  p_cursor jsonb DEFAULT NULL,
  p_limite integer DEFAULT NULL,
  p_entidad text DEFAULT NULL,
  p_accion text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH params AS (
    SELECT
      least(greatest(coalesce(p_limite, 50), 1), 100) AS lim,
      coalesce((p_cursor ->> 'created_at')::timestamptz, 'infinity'::timestamptz) AS c_at,
      coalesce((p_cursor ->> 'id')::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid) AS c_id
  ),
  pagina AS (
    SELECT a.id, a.entidad, a.entidad_id, a.accion, a.motivo, a.valores_anteriores, a.valores_nuevos,
           a.created_at, a.autorizado_por
    FROM public.auditoria_cambios a
    WHERE (a.created_at, a.id) < ((SELECT c_at FROM params), (SELECT c_id FROM params))
      AND (p_entidad IS NULL OR a.entidad = p_entidad)
      AND (p_accion IS NULL OR a.accion = p_accion)
    ORDER BY a.created_at DESC, a.id DESC
    LIMIT (SELECT lim FROM params) + 1
  ),
  numerada AS (
    SELECT pg.*, row_number() OVER (ORDER BY pg.created_at DESC, pg.id DESC) AS n
    FROM pagina pg
  ),
  visibles AS (
    SELECT nu.* FROM numerada nu WHERE nu.n <= (SELECT lim FROM params)
  )
  SELECT jsonb_build_object(
    'filas', coalesce((
      SELECT jsonb_agg(
               jsonb_build_object(
                 'id', v.id,
                 'entidad', v.entidad,
                 'entidad_id', v.entidad_id,
                 'accion', v.accion,
                 'motivo', v.motivo,
                 'valores_anteriores', v.valores_anteriores,
                 'valores_nuevos', v.valores_nuevos,
                 'created_at', v.created_at,
                 'autor_nombre', pf.nombre_completo
               ) ORDER BY v.n)
      FROM visibles v
      LEFT JOIN public.perfiles pf ON pf.id = v.autorizado_por
    ), '[]'::jsonb),
    'siguiente', (
      SELECT jsonb_build_object('created_at', v.created_at, 'id', v.id)
      FROM visibles v
      WHERE v.n = (SELECT lim FROM params)
        AND EXISTS (SELECT 1 FROM numerada nu WHERE nu.n > (SELECT lim FROM params))
    )
  );
$$;

REVOKE ALL ON FUNCTION public.vista_auditoria(jsonb, integer, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_auditoria(jsonb, integer, text, text) TO authenticated, service_role;

COMMENT ON FUNCTION public.vista_auditoria(jsonb, integer, text, text) IS
  'Historial de cambios por keyset (created_at DESC, id DESC): { filas, siguiente }. Cursor = siguiente de la página anterior. GOZS-1447.';

COMMIT;

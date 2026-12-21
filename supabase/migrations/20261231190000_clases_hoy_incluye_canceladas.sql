-- ============================================================================
-- GOZS-1703: una clase cancelada o suspendida se ve tachada en la agenda, no desaparece.
--
-- El bloque `clases_hoy` de `sync_studio` (GOZS-1560) filtraba `estado <> 'CANCELADA'`. El cliente
-- reemplaza las clases de hoy del store con ese bloque, así que una clase cancelada hoy se borraba
-- de la agenda del Studio. Ahora el bloque trae también las canceladas; quien cuenta clases (Inicio,
-- ranking, atajos del chat) ya las excluye en el cliente.
--
-- Misma firma, mismo SECURITY INVOKER, mismo search_path y mismos GRANT. La versión del bloque es
-- md5 del contenido: el cambio invalida el snapshot solo. Idempotente (CREATE OR REPLACE).
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS private;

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

COMMIT;

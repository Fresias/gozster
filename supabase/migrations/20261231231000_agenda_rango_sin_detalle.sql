-- GOZS-1670: obtener_agenda_rango con p_detalle, para que la vista Mes no baje reservas ni feedbacks.
--
-- p_detalle = true (por defecto): la misma respuesta que la versión de 2 argumentos
--   (20261212000000), así que las llamadas con p_desde y p_hasta no cambian.
-- p_detalle = false: reservas [] y feedbacks [], más ocupacion [{clase_id, ocupados}] con una fila por
--   clase que tiene lugares tomados. `ocupados` cuenta como `ocupaCupo` (src/lib/clases.ts): ANOTADO y
--   AUSENTE; ANULADO y EN_ESPERA no ocupan cupo.
--
-- Se borra la firma de 2 argumentos: si quedaran las dos, una llamada con 2 sería ambigua.
-- SECURITY INVOKER: RLS de cada tabla sigue decidiendo qué filas se ven (y qué reservas se cuentan).
-- Idempotente: DROP IF EXISTS + CREATE OR REPLACE + REVOKE/GRANT.

BEGIN;

DROP FUNCTION IF EXISTS public.obtener_agenda_rango(timestamptz, timestamptz);

CREATE OR REPLACE FUNCTION public.obtener_agenda_rango(
  p_desde timestamptz,
  p_hasta timestamptz,
  p_detalle boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH c AS (
    SELECT cl.*
    FROM public.clases cl
    WHERE cl.inicio >= p_desde AND cl.inicio < p_hasta
  ),
  r AS (
    SELECT re.id, re.clase_id, re.alumno_id, re.estado, re.created_at, re.updated_at, pe.nombre_completo
    FROM public.reservas re
    JOIN c ON c.id = re.clase_id
    LEFT JOIN public.perfiles pe ON pe.id = re.alumno_id
    WHERE re.estado <> 'CANCELADO' AND p_detalle IS NOT FALSE
  )
  SELECT jsonb_build_object(
    'clases', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.inicio) FROM c), '[]'::jsonb),
    'reservas', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', r.id,
          'clase_id', r.clase_id,
          'alumno_id', r.alumno_id,
          'estado', r.estado,
          'created_at', r.created_at,
          'updated_at', r.updated_at,
          'perfiles', CASE WHEN r.nombre_completo IS NULL THEN NULL
                           ELSE jsonb_build_object('nombre_completo', r.nombre_completo) END
        ) ORDER BY r.created_at)
      FROM r), '[]'::jsonb),
    'profesores', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'clase_id', cp.clase_id,
        'profesor_id', cp.profesor_id,
        'nombre_completo', pp.nombre_completo
      ))
      FROM public.clases_profesores cp
      JOIN c ON c.id = cp.clase_id
      LEFT JOIN public.perfiles pp ON pp.id = cp.profesor_id), '[]'::jsonb),
    'feedbacks', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('reserva_id', f.reserva_id, 'sensacion', f.sensacion))
      FROM public.feedback_clase f
      JOIN r ON r.id = f.reserva_id), '[]'::jsonb)
  ) || CASE WHEN p_detalle IS NOT FALSE THEN '{}'::jsonb ELSE jsonb_build_object(
    'ocupacion', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('clase_id', o.clase_id, 'ocupados', o.ocupados))
      FROM (
        SELECT re.clase_id, count(*) AS ocupados
        FROM public.reservas re
        JOIN c ON c.id = re.clase_id
        WHERE re.estado IN ('ANOTADO', 'AUSENTE')
        GROUP BY re.clase_id
      ) o), '[]'::jsonb)
  ) END;
$$;

REVOKE ALL ON FUNCTION public.obtener_agenda_rango(timestamptz, timestamptz, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_agenda_rango(timestamptz, timestamptz, boolean) TO authenticated, service_role;

COMMIT;

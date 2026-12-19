-- GOZS-1658 · OPT-15: lista de planes de entrenamiento con conteos de días y ejercicios, sin bajar el árbol.
--
-- `public.vista_planes_rutinas()` devuelve en un solo jsonb los planes que deja ver la RLS de
-- `planes_entrenamiento` (SECURITY INVOKER) con `dias_count` y `ejercicios_count`. Sin parámetros:
-- no viajan ids de alumnos en la URL ni hay corte de 1.000 filas de PostgREST (es un solo valor).
--
-- Los conteos los hace `private.conteos_de_planes`, SECURITY DEFINER y solo para staff, porque
-- contar `ejercicios_en_rutina` bajo su RLS por fila cuesta casi lo mismo que bajar el árbol
-- (medido en la spec OPT-15). Solo recibe ids que la RLS de planes ya mostró y solo expone dos
-- enteros por plan. Un alumno recibe 0 y 0: la política de alumnos oculta ejercicios con membresía
-- vencida o baja administrativa y el helper no la saltea.
--
-- Sin tablas, columnas, triggers ni índices nuevos (usa idx_dias_rutina_plan_orden e
-- idx_ejercicios_rutina_dia_orden). Idempotente.

CREATE OR REPLACE FUNCTION private.conteos_de_planes(p_plan_ids uuid[])
RETURNS TABLE(plan_id uuid, dias_count integer, ejercicios_count integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT d.plan_id, count(DISTINCT d.id)::integer, count(er.id)::integer
  FROM public.dias_rutina d
  LEFT JOIN public.ejercicios_en_rutina er ON er.dia_id = d.id
  WHERE d.plan_id = ANY (p_plan_ids)
    AND (SELECT private.es_entrenador_o_admin())
  GROUP BY d.plan_id;
$$;

REVOKE ALL ON FUNCTION private.conteos_de_planes(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.conteos_de_planes(uuid[]) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.vista_planes_rutinas()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH visibles AS (
    SELECT p.id, p.profesor_id, p.alumno_id, p.nombre, p.estado, p.comentarios, p.created_at, p.updated_at,
           p.fecha_inicio, p.fecha_fin, p.tipo, p.etiqueta, p.plan_origen_id, p.tags
    FROM public.planes_entrenamiento p
  ),
  conteos AS (
    SELECT c.plan_id, c.dias_count, c.ejercicios_count
    FROM private.conteos_de_planes(ARRAY(SELECT v.id FROM visibles v)) c
  )
  SELECT jsonb_build_object(
    'planes', coalesce((
      SELECT jsonb_agg(
               to_jsonb(v) || jsonb_build_object(
                 'dias_count', coalesce(c.dias_count, 0),
                 'ejercicios_count', coalesce(c.ejercicios_count, 0))
               ORDER BY v.created_at DESC, v.id DESC)
      FROM visibles v
      LEFT JOIN conteos c ON c.plan_id = v.id
    ), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.vista_planes_rutinas() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_planes_rutinas() TO authenticated, service_role;

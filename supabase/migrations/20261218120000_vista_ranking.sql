-- T-21d (roadmap de rendimiento, ADR-006): Ranking por clase o ejercicio elegido (GOZS-1448).
--
-- El Ranking leía en el servidor todas las reservas de cinco semanas de clases (clases × alumnos) y en
-- el navegador `v_prs` de todos los alumnos en todos los ejercicios (alumnos × ejercicios), para
-- después quedarse con una clase y un ejercicio. `vista_ranking` devuelve solo lo que la pantalla
-- muestra, en un viaje, sobre el resumen de marcas de T-31 (`private.marcas_alumno_ejercicio`):
--   * Con clase y con inscriptos (ANOTADO/AUSENTE): sus reservas y la mejor marca de cada uno en el
--     ejercicio (modo 'clase').
--   * Sin clase o con la clase vacía: la mejor marca de cada alumno a la vista en el ejercicio
--     (modo 'general', el ranking general de GOZS-1408). Sin las del propio usuario: el entrenador que
--     entrena ve sus marcas por RLS, pero no compite en el ranking de sus alumnos. (No se une con
--     `perfiles`: con su RLS el planificador deja el índice del ranking y recorre perfiles.)
--   * Sin ejercicio: el que más marcas tiene entre esos alumnos (el mismo criterio que la pantalla).
-- Las filas tienen la forma de `v_prs` (alumno_id, ejercicio_id, peso_kg, reps, fecha, serie_id) y van
-- por página con keyset (peso_kg, alumno_id) DESC: dos alumnos con el mismo peso en el borde de una
-- página no se repiten ni se pierden.
--
-- SECURITY INVOKER: aplica la RLS de `reservas` y del resumen tal cual (el entrenador ve lo de sus
-- alumnos). Sin total: la pantalla no lo usa.
--
-- Contrato:
--   vista_ranking(p_ejercicio_id DEFAULT NULL, p_clase_id DEFAULT NULL, p_cursor DEFAULT NULL, p_limite DEFAULT 50) ->
--     { "modo": "clase" | "general", "ejercicio_id": uuid | null,
--       "reservas": [{id, clase_id, alumno_id, estado, created_at, updated_at}],
--       "filas": [{alumno_id, ejercicio_id, peso_kg, reps, fecha, serie_id}],
--       "cursor": {"peso_kg", "alumno_id"} | null }
--   p_limite se acota a [1, 500].
-- Idempotente: CREATE INDEX IF NOT EXISTS y CREATE OR REPLACE.

BEGIN;

-- La página del ejercicio sale del índice ya ordenada; el parcial coincide con el filtro de v_prs.
CREATE INDEX IF NOT EXISTS idx_marcas_alumno_ejercicio_ranking
  ON private.marcas_alumno_ejercicio (ejercicio_id, mejor_peso DESC, alumno_id DESC)
  WHERE mejor_serie_id IS NOT NULL;

CREATE OR REPLACE FUNCTION public.vista_ranking(
  p_ejercicio_id uuid DEFAULT NULL,
  p_clase_id uuid DEFAULT NULL,
  p_cursor jsonb DEFAULT NULL,
  p_limite integer DEFAULT 50
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
-- plpgsql y no sql: el ejercicio y el cursor llegan a la consulta de la página como variables ya
-- resueltas, así el plan se arma con sus valores y la página sale del índice del ranking ya ordenada.
-- Como CTE de una función sql, el ejercicio era un InitPlan y el planificador estimaba a ciegas.
DECLARE
  v_limite integer := least(greatest(coalesce(p_limite, 50), 1), 500);
  v_c_peso numeric := coalesce((p_cursor ->> 'peso_kg')::numeric, 'Infinity'::numeric);
  v_c_alumno uuid := coalesce((p_cursor ->> 'alumno_id')::uuid, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid);
  v_yo uuid := auth.uid();
  v_reservas jsonb;
  v_inscriptos uuid[];
  v_general boolean;
  v_ejercicio uuid;
  v_filas jsonb;
  v_hay_mas boolean;
  v_cursor jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'id', r.id, 'clase_id', r.clase_id, 'alumno_id', r.alumno_id, 'estado', r.estado,
           'created_at', r.created_at, 'updated_at', r.updated_at) ORDER BY r.created_at, r.id), '[]'::jsonb),
         coalesce(array_agg(r.alumno_id), '{}')
    INTO v_reservas, v_inscriptos
  FROM public.reservas r
  WHERE r.clase_id = p_clase_id
    AND r.estado IN ('ANOTADO', 'AUSENTE');

  v_general := cardinality(v_inscriptos) = 0;

  -- Sin ejercicio: el que más marcas tiene entre los alumnos a la vista (lee el resumen, no las series).
  v_ejercicio := p_ejercicio_id;
  IF v_ejercicio IS NULL THEN
    SELECT m.ejercicio_id INTO v_ejercicio
    FROM private.marcas_alumno_ejercicio m
    JOIN public.ejercicios e ON e.id = m.ejercicio_id
    WHERE m.mejor_serie_id IS NOT NULL
      AND m.alumno_id IS DISTINCT FROM v_yo
      AND (v_general OR m.alumno_id = ANY (v_inscriptos))
    GROUP BY m.ejercicio_id
    ORDER BY count(*) DESC, m.ejercicio_id
    LIMIT 1;
  END IF;

  -- Una fila de más dice si hay página siguiente sin contar el ejercicio.
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'alumno_id', p.alumno_id, 'ejercicio_id', p.ejercicio_id, 'peso_kg', p.peso_kg,
           'reps', p.reps, 'fecha', p.fecha, 'serie_id', p.serie_id)
           ORDER BY p.n) FILTER (WHERE p.n <= v_limite), '[]'::jsonb),
         count(*) > v_limite,
         (array_agg(jsonb_build_object('peso_kg', p.peso_kg, 'alumno_id', p.alumno_id) ORDER BY p.n DESC)
           FILTER (WHERE p.n <= v_limite))[1]
    INTO v_filas, v_hay_mas, v_cursor
  FROM (
    -- página:inicio
    SELECT m.alumno_id, m.ejercicio_id, m.mejor_peso AS peso_kg, m.mejor_reps AS reps,
           m.mejor_fecha::date AS fecha, m.mejor_serie_id AS serie_id,
           row_number() OVER (ORDER BY m.mejor_peso DESC, m.alumno_id DESC) AS n
    FROM private.marcas_alumno_ejercicio m
    WHERE m.ejercicio_id = v_ejercicio
      AND m.mejor_serie_id IS NOT NULL
      AND m.alumno_id IS DISTINCT FROM v_yo
      AND (v_general OR m.alumno_id = ANY (v_inscriptos))
      -- Con la RLS del resumen, esta condición queda como Filter y no como Index Cond (la comparación
      -- de numeric no es leakproof): la página recorre el índice del ejercicio desde el peso más alto
      -- hasta el cursor. Sigue acotada por los alumnos con marca en ese ejercicio, no por el total.
      AND (m.mejor_peso, m.alumno_id) < (v_c_peso, v_c_alumno)
    ORDER BY m.mejor_peso DESC, m.alumno_id DESC
    LIMIT v_limite + 1
    -- página:fin
  ) p;

  RETURN jsonb_build_object(
    'modo', CASE WHEN v_general THEN 'general' ELSE 'clase' END,
    'ejercicio_id', v_ejercicio,
    'reservas', v_reservas,
    'filas', v_filas,
    'cursor', CASE WHEN v_hay_mas THEN v_cursor END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.vista_ranking(uuid, uuid, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vista_ranking(uuid, uuid, jsonb, integer) TO authenticated, service_role;

COMMENT ON FUNCTION public.vista_ranking(uuid, uuid, jsonb, integer) IS
  'GOZS-1448 (T-21d): ranking de una clase o de un ejercicio sobre private.marcas_alumno_ejercicio, keyset (peso_kg, alumno_id) DESC. SECURITY INVOKER: aplica la RLS de reservas y del resumen.';

COMMIT;

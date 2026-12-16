-- GOZS-1448 (T-21d, QA ronda 1/2): `vista_ranking` solo cuenta alumnos.
--
-- 20261218120000_vista_ranking.sql tomaba en el modo general (y en el ejercicio sugerido) todas las
-- marcas que deja ver la RLS de `private.marcas_alumno_ejercicio`. A un ADMIN eso le incluye las de
-- ENTRENADOR y ADMIN, y a un entrenador las de auxiliares asignados a él (`private.mis_alumnos()` no
-- mira el rol): aparecían como "Alumno" en "sin clasificar" y contaban para el sugerido. Antes de
-- T-21d la pantalla filtraba por los alumnos del dataset (GOZS-1437).
--
-- Mismo contrato y misma firma; cambia solo el filtro: se descartan los perfiles visibles con rol
-- distinto de ALUMNO. Idempotente: CREATE OR REPLACE.

BEGIN;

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
  v_staff uuid[];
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

  -- GOZS-1448 (QA ronda 1): solo compiten alumnos. La RLS del resumen deja ver marcas de staff (todas a un
  -- ADMIN; a un entrenador, las de auxiliares asignados a él) y la pantalla las mostraba como "Alumno".
  -- El staff visible es poco: se junta una vez y se descarta por id, sin unir `perfiles` en la página
  -- (con su RLS el planificador dejaba el índice del ranking y recorría perfiles).
  SELECT coalesce(array_agg(p.id), '{}') INTO v_staff
  FROM public.perfiles p
  WHERE p.rol <> 'ALUMNO'::public.rol_usuario;

  -- Sin ejercicio: el que más marcas tiene entre los alumnos a la vista (lee el resumen, no las series).
  v_ejercicio := p_ejercicio_id;
  IF v_ejercicio IS NULL THEN
    SELECT m.ejercicio_id INTO v_ejercicio
    FROM private.marcas_alumno_ejercicio m
    JOIN public.ejercicios e ON e.id = m.ejercicio_id
    WHERE m.mejor_serie_id IS NOT NULL
      AND m.alumno_id IS DISTINCT FROM v_yo
      AND m.alumno_id <> ALL (v_staff)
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
      AND m.alumno_id <> ALL (v_staff)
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

COMMENT ON FUNCTION public.vista_ranking(uuid, uuid, jsonb, integer) IS
  'GOZS-1448 (T-21d): ranking de una clase o de un ejercicio sobre private.marcas_alumno_ejercicio, solo alumnos, keyset (peso_kg, alumno_id) DESC. SECURITY INVOKER: aplica la RLS de reservas y del resumen.';

COMMIT;

-- GOZS-1256: alumnos estancados (GOZS-226) calculados en la base, sin bajar registro_series.
-- Réplica de src/lib/estancamiento.ts (estaEstancado + diasSinPR) sobre las series válidas:
--   * Serie válida: completada, reps_hechas >= 1 y no calentamiento (set_type W / WARMUP).
--   * PR: hay series previas del mismo ejercicio, ninguna previa la iguala o supera en peso Y reps,
--     y (peso corporal o peso >= 80% del máximo previo). Orden: fecha, numero_serie, id.
--   * Estancado: entrenó en los últimos 30 días, su primera serie válida tiene >= 30 días
--     y no hubo PR en la ventana. dias_sin_pr = días desde el último PR (o la primera serie).
-- SECURITY INVOKER: RLS de registro_series / registro_sesiones limita a los alumnos visibles.
-- Idempotente: CREATE OR REPLACE + REVOKE/GRANT.

CREATE OR REPLACE FUNCTION public.obtener_alumnos_estancados()
RETURNS TABLE (alumno_id uuid, dias_sin_pr integer)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_ahora timestamptz := now();
  v_desde timestamptz := now() - interval '30 days';
  r record;
  v_alumno uuid;
  v_ejercicio uuid;
  -- Frontera de Pareto (peso, reps) del ejercicio en curso y su peso máximo.
  v_pesos numeric[];
  v_reps integer[];
  v_max_peso numeric;
  v_nuevos_pesos numeric[];
  v_nuevas_reps integer[];
  v_dominada boolean;
  i integer;
  -- Acumulados del alumno en curso.
  v_min_fecha timestamptz;
  v_entreno_ventana boolean;
  v_ultimo_pr timestamptz;
  v_pr_ventana boolean;
  a_ids uuid[] := '{}';
  a_dias integer[] := '{}';
BEGIN
  FOR r IN
    SELECT se.alumno_id, s.ejercicio_id, se.fecha, s.peso_kg, s.reps_hechas
    FROM public.registro_series s
    JOIN public.registro_sesiones se ON se.id = s.sesion_id
    WHERE s.completada
      AND s.reps_hechas >= 1
      AND upper(btrim(coalesce(s.set_type, ''))) NOT IN ('W', 'WARMUP')
    ORDER BY se.alumno_id, s.ejercicio_id, se.fecha, s.numero_serie, s.id
  LOOP
    IF v_alumno IS DISTINCT FROM r.alumno_id THEN
      IF v_alumno IS NOT NULL AND v_entreno_ventana AND v_min_fecha <= v_desde AND NOT v_pr_ventana THEN
        a_ids := a_ids || v_alumno;
        a_dias := a_dias || floor(extract(epoch FROM v_ahora - greatest(v_ultimo_pr, v_min_fecha)) / 86400)::integer;
      END IF;
      v_alumno := r.alumno_id;
      v_ejercicio := NULL;
      v_min_fecha := r.fecha;
      v_entreno_ventana := false;
      v_ultimo_pr := NULL;
      v_pr_ventana := false;
    END IF;

    IF v_ejercicio IS DISTINCT FROM r.ejercicio_id THEN
      v_ejercicio := r.ejercicio_id;
      v_pesos := '{}';
      v_reps := '{}';
      v_max_peso := 0;
    END IF;

    v_min_fecha := least(v_min_fecha, r.fecha);
    IF r.fecha >= v_desde AND r.fecha <= v_ahora THEN
      v_entreno_ventana := true;
    END IF;

    v_dominada := false;
    FOR i IN 1 .. coalesce(array_length(v_pesos, 1), 0) LOOP
      IF v_pesos[i] >= r.peso_kg AND v_reps[i] >= r.reps_hechas THEN
        v_dominada := true;
        EXIT;
      END IF;
    END LOOP;

    IF NOT v_dominada THEN
      -- Sin historial (frontera vacía) nunca es PR; con historial aplica el piso del 80%.
      IF coalesce(array_length(v_pesos, 1), 0) > 0
         AND (r.peso_kg = 0 OR r.peso_kg >= 0.8 * v_max_peso) THEN
        v_ultimo_pr := greatest(v_ultimo_pr, r.fecha);
        IF r.fecha >= v_desde AND r.fecha <= v_ahora THEN
          v_pr_ventana := true;
        END IF;
      END IF;
      -- La serie entra a la frontera y saca a las que domina.
      v_nuevos_pesos := ARRAY[r.peso_kg];
      v_nuevas_reps := ARRAY[r.reps_hechas];
      FOR i IN 1 .. coalesce(array_length(v_pesos, 1), 0) LOOP
        IF NOT (v_pesos[i] <= r.peso_kg AND v_reps[i] <= r.reps_hechas) THEN
          v_nuevos_pesos := v_nuevos_pesos || v_pesos[i];
          v_nuevas_reps := v_nuevas_reps || v_reps[i];
        END IF;
      END LOOP;
      v_pesos := v_nuevos_pesos;
      v_reps := v_nuevas_reps;
    END IF;

    v_max_peso := greatest(v_max_peso, r.peso_kg);
  END LOOP;

  IF v_alumno IS NOT NULL AND v_entreno_ventana AND v_min_fecha <= v_desde AND NOT v_pr_ventana THEN
    a_ids := a_ids || v_alumno;
    a_dias := a_dias || floor(extract(epoch FROM v_ahora - greatest(v_ultimo_pr, v_min_fecha)) / 86400)::integer;
  END IF;

  RETURN QUERY
    SELECT t.alumno_id, t.dias_sin_pr
    FROM unnest(a_ids, a_dias) AS t(alumno_id, dias_sin_pr)
    ORDER BY t.dias_sin_pr DESC, t.alumno_id;
END;
$$;

COMMENT ON FUNCTION public.obtener_alumnos_estancados() IS
  'GOZS-1256: alumnos con 30+ días sin PR habiendo entrenado (GOZS-226). SECURITY INVOKER: respeta RLS.';

REVOKE ALL ON FUNCTION public.obtener_alumnos_estancados() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_alumnos_estancados() TO authenticated, service_role;

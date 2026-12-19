-- OPT-20 (GOZS-1643): series_recientes_por_ejercicio entra por el alumno.
-- Misma firma y mismo tipo de retorno que 20261207120000 (la PWA instalada sigue funcionando sin desplegar front).
-- Cambios:
--   1. El filtro "p_alumno_id IS NULL OR s.alumno_id = p_alumno_id" no podía usar índice en el plan genérico y
--      recorría registro_sesiones entera. Ahora entra por idx_registro_series_alumno_ejercicio una vez por ejercicio.
--   2. p_alumno_id NULL pasa a significar "yo" (auth.uid()). Antes era "todo lo que la RLS me deja ver", que para un
--      entrenador que también entrena mezclaba series de sus alumnos. El único llamador (Athlete) ya manda el id.
--   3. Orden determinista dentro de una misma fecha (sesion_id, numero_serie) para que el corte no parta una sesión
--      distinto entre llamadas.
--   4. El join a registro_sesiones también acota por alumno (equivalente: un trigger fija rs.alumno_id desde la
--      sesión). Sin eso, con la RLS de registro_sesiones el planificador puede elegir un Hash Join con recorrido
--      completo de la tabla; con eso entra por idx_registro_sesiones_alumno_fecha o por la clave primaria.
--   5. plpgsql solo para resolver la identidad en una variable ANTES de la consulta: con el COALESCE dentro de la
--      consulta el planificador entra por idx_registro_series_ejercicio_id y lee las series de todos los alumnos.
-- SECURITY INVOKER: p_alumno_id solo acota; la RLS de registro_series/registro_sesiones decide qué filas ve quien
-- llama. Pedir un alumno ajeno devuelve cero filas. Idempotente (CREATE OR REPLACE + GRANT/REVOKE repetibles).

CREATE OR REPLACE FUNCTION public.series_recientes_por_ejercicio(
  p_ejercicio_ids uuid[],
  p_alumno_id uuid DEFAULT NULL,
  p_limite integer DEFAULT 50
)
RETURNS TABLE(
  ejercicio_id uuid,
  sesion_id uuid,
  numero_serie integer,
  peso_kg numeric,
  reps_hechas integer,
  rpe_real numeric,
  completada boolean,
  set_type text,
  fecha timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path TO ''
AS $function$
#variable_conflict use_column
DECLARE
  v_alumno uuid := coalesce(p_alumno_id, (SELECT auth.uid()));
  v_limite integer := LEAST(GREATEST(coalesce(p_limite, 50), 1), 200);
BEGIN
  IF v_alumno IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT t.ejercicio_id, t.sesion_id, t.numero_serie, t.peso_kg, t.reps_hechas, t.rpe_real,
         t.completada, t.set_type, t.fecha
    FROM (SELECT DISTINCT u.id FROM unnest(p_ejercicio_ids) AS u(id) WHERE u.id IS NOT NULL) AS e
    CROSS JOIN LATERAL (
      SELECT rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg, rs.reps_hechas, rs.rpe_real,
             rs.completada, rs.set_type, s.fecha
        FROM public.registro_series rs
        JOIN public.registro_sesiones s ON s.id = rs.sesion_id AND s.alumno_id = v_alumno
       WHERE rs.alumno_id = v_alumno
         AND rs.ejercicio_id = e.id
         AND rs.completada
         AND rs.reps_hechas >= 1
         AND (rs.set_type IS NULL OR rs.set_type <> 'WARMUP')
       ORDER BY s.fecha DESC, rs.sesion_id, rs.numero_serie
       LIMIT v_limite
    ) AS t
   ORDER BY t.ejercicio_id, t.fecha DESC, t.sesion_id, t.numero_serie;
END;
$function$;

REVOKE ALL ON FUNCTION public.series_recientes_por_ejercicio(uuid[], uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.series_recientes_por_ejercicio(uuid[], uuid, integer) TO authenticated, service_role;

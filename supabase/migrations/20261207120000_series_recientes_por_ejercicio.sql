-- GOZS-1255: "la última vez" del día en 1 sola lectura (antes, 1 petición a registro_series por ejercicio).
-- Devuelve las p_limite series más recientes de cada ejercicio (mismo filtro y orden que la consulta
-- por ejercicio que reemplaza). SECURITY INVOKER: RLS de registro_series/registro_sesiones decide qué filas ve
-- quien llama; p_alumno_id solo acota, nunca amplía.
-- Idempotente (CREATE OR REPLACE + GRANT/REVOKE repetibles). Sin tablas nuevas.

CREATE OR REPLACE FUNCTION public.series_recientes_por_ejercicio(
  p_ejercicio_ids UUID[],
  p_alumno_id UUID DEFAULT NULL,
  p_limite INTEGER DEFAULT 50
)
RETURNS TABLE (
  ejercicio_id UUID,
  sesion_id UUID,
  numero_serie INTEGER,
  peso_kg NUMERIC,
  reps_hechas INTEGER,
  rpe_real NUMERIC,
  completada BOOLEAN,
  set_type TEXT,
  fecha TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT r.ejercicio_id, r.sesion_id, r.numero_serie, r.peso_kg, r.reps_hechas,
         r.rpe_real, r.completada, r.set_type, r.fecha
  FROM (
    SELECT rs.ejercicio_id, rs.sesion_id, rs.numero_serie, rs.peso_kg, rs.reps_hechas,
           rs.rpe_real, rs.completada, rs.set_type, s.fecha,
           row_number() OVER (PARTITION BY rs.ejercicio_id ORDER BY s.fecha DESC) AS n
    FROM public.registro_series rs
    JOIN public.registro_sesiones s ON s.id = rs.sesion_id
    WHERE rs.ejercicio_id = ANY (p_ejercicio_ids)
      AND rs.completada
      AND rs.reps_hechas >= 1
      AND (rs.set_type IS NULL OR rs.set_type <> 'WARMUP')
      AND (p_alumno_id IS NULL OR s.alumno_id = p_alumno_id)
  ) r
  WHERE r.n <= LEAST(GREATEST(COALESCE(p_limite, 50), 1), 200)
  ORDER BY r.ejercicio_id, r.fecha DESC;
$$;

REVOKE ALL ON FUNCTION public.series_recientes_por_ejercicio(UUID[], UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.series_recientes_por_ejercicio(UUID[], UUID, INTEGER) TO authenticated, service_role;

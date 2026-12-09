-- ============================================================================
-- GOZS-1070: limpieza de sesiones fantasma vacías remanentes (caché PWA vieja).
--
-- Elimina solo sesiones que cumplen TODO lo siguiente:
--   estado = 'COMPLETADA', dia_sugerido_id IS NOT NULL, duracion_minutos IS NULL,
--   volumen_total_kg = 0 o NULL, sin filas en registro_series y sin molestias
--   (public.alumno_historial_dolor.sesion_id).
-- Preserva sesiones reales: series con peso_kg = 0, molestias o duración cargada.
--
-- FK revisadas sobre public.registro_sesiones(id):
--   registro_series.sesion_id       ON DELETE CASCADE  (excluidas: sin series)
--   alumno_historial_dolor.sesion_id ON DELETE SET NULL (excluidas: sin molestias)
--   push_cola.sesion_id             ON DELETE CASCADE  (push SESION_COMPLETADA de
--                                    la fantasma se limpia junto con la sesión)
-- No hay triggers DELETE sobre registro_sesiones.
--
-- Luego recalcula perfiles.ultimo_entreno_at solo para los alumnos afectados al
-- MAX(fecha) de sus sesiones COMPLETADA restantes (NULL si no queda ninguna).
-- Append-only e idempotente: una segunda corrida no borra ni actualiza nada.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_afectados UUID[];
BEGIN
  WITH eliminadas AS (
    DELETE FROM public.registro_sesiones rs
    WHERE rs.estado = 'COMPLETADA'
      AND rs.dia_sugerido_id IS NOT NULL
      AND rs.duracion_minutos IS NULL
      AND COALESCE(rs.volumen_total_kg, 0) = 0
      AND NOT EXISTS (
        SELECT 1 FROM public.registro_series s WHERE s.sesion_id = rs.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.alumno_historial_dolor d WHERE d.sesion_id = rs.id
      )
    RETURNING rs.alumno_id
  )
  SELECT array_agg(DISTINCT alumno_id) INTO v_afectados FROM eliminadas;

  IF v_afectados IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.perfiles p
  SET ultimo_entreno_at = r.max_fecha,
      updated_at = now()
  FROM (
    SELECT a.alumno_id,
           (SELECT max(s.fecha)
              FROM public.registro_sesiones s
             WHERE s.alumno_id = a.alumno_id
               AND s.estado = 'COMPLETADA') AS max_fecha
    FROM unnest(v_afectados) AS a(alumno_id)
  ) r
  WHERE p.id = r.alumno_id
    AND p.ultimo_entreno_at IS DISTINCT FROM r.max_fecha;
END;
$$;

COMMIT;

-- ============================================================================
-- GOZS-1070: limpieza de sesiones fantasma vacías remanentes (entraron por una
-- caché PWA vieja después de la limpieza de 20261201120000).
--
-- Sesión fantasma = estado 'COMPLETADA', dia_sugerido_id IS NOT NULL,
-- duracion_minutos IS NULL, volumen_total_kg 0 (o NULL), sin registro_series y
-- sin molestias (alumno_historial_dolor.sesion_id).
-- FK/triggers verificados:
--   - registro_series.sesion_id   ON DELETE CASCADE (la condición exige 0 filas)
--   - push_cola.sesion_id         ON DELETE CASCADE (se limpia el push asociado)
--   - alumno_historial_dolor      ON DELETE SET NULL (la condición exige 0 filas)
--   - registro_sesiones no tiene triggers de DELETE.
-- Recalcula perfiles.ultimo_entreno_at solo para los alumnos afectados al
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
  SELECT array_agg(DISTINCT alumno_id)
  INTO v_afectados
  FROM eliminadas;

  IF v_afectados IS NOT NULL THEN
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
  END IF;
END;
$$;

COMMIT;

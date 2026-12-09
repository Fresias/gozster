-- ============================================================================
-- GOZS-1070: limpieza de la sesión fantasma vacía remanente (entró por caché PWA vieja).
--
-- Elimina SOLO sesiones fantasma vacías:
--   estado = 'COMPLETADA', dia_sugerido_id IS NOT NULL, duracion_minutos IS NULL,
--   volumen_total_kg = 0 (o NULL), sin registro_series y sin molestias
--   (las molestias viven en alumno_historial_dolor.sesion_id; no existe otra tabla).
--
-- FK hacia registro_sesiones(id):
--   - registro_series.sesion_id        ON DELETE CASCADE  (la condición exige que no haya filas)
--   - push_cola.sesion_id              ON DELETE CASCADE  (limpia el push SESION_COMPLETADA asociado)
--   - alumno_historial_dolor.sesion_id ON DELETE SET NULL (la condición exige que no haya filas)
-- No hay triggers de DELETE sobre registro_sesiones.
--
-- Recalcula perfiles.ultimo_entreno_at solo para los alumnos afectados, al MAX(fecha)
-- de sus sesiones COMPLETADA restantes (NULL si no queda ninguna), y solo escribe si
-- el valor cambia. Append-only e idempotente: una segunda corrida no borra ni escribe.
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

  IF v_afectados IS NOT NULL THEN
    UPDATE public.perfiles p
    SET ultimo_entreno_at = r.max_fecha,
        updated_at = now()
    FROM (
      SELECT a.id,
             (SELECT max(s.fecha)
                FROM public.registro_sesiones s
               WHERE s.alumno_id = a.id
                 AND s.estado = 'COMPLETADA') AS max_fecha
      FROM unnest(v_afectados) AS a(id)
    ) r
    WHERE p.id = r.id
      AND p.ultimo_entreno_at IS DISTINCT FROM r.max_fecha;
  END IF;
END;
$$;

COMMIT;

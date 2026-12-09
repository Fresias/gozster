-- ============================================================================
-- GOZS-1070: limpieza de la sesión fantasma vacía remanente (entró por caché PWA
-- vieja después de 20261201120000) y recálculo de perfiles.ultimo_entreno_at
-- solo para los alumnos afectados.
--
-- Fantasma = estado 'COMPLETADA' + dia_sugerido_id NOT NULL + duracion_minutos NULL
-- + volumen 0 + sin registro_series + sin molestias (alumno_historial_dolor).
-- FKs hacia registro_sesiones: registro_series (CASCADE, se exige vacía),
-- alumno_historial_dolor (SET NULL, se exige vacía), push_cola (CASCADE: se
-- limpia el push SESION_COMPLETADA asociado). No hay triggers ON DELETE.
-- Append-only e idempotente: una 2ª corrida no borra ni actualiza nada.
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

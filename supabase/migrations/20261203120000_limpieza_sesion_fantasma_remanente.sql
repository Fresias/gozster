-- ============================================================================
-- GOZS-1070 (GH #792): limpieza idempotente de sesiones fantasma remanentes.
-- Caso A: 20261201120000 y 20261202120000 ya estaban aplicadas en producción;
-- una sesión fantasma vacía entró después (cliente PWA con caché previa a #772).
-- Re-ejecuta la limpieza selectiva, ahora restringida a estado = 'COMPLETADA'
-- (una sesión EN_CURSO vacía es un entrenamiento en marcha, no una fantasma),
-- y recalcula perfiles.ultimo_entreno_at solo para los alumnos afectados.
-- push_cola.sesion_id tiene ON DELETE CASCADE (20261126180000).
-- Migración estrictamente append-only e idempotente. Sin cambios de esquema.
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

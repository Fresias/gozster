-- GOZS-1256: lecturas agregadas de /studio, de solo lectura y SECURITY INVOKER (RLS decide qué filas
-- ve quien llama; ningún parámetro amplía el acceso). Idempotente: CREATE OR REPLACE + REVOKE/GRANT
-- repetibles. Append-only: sin tablas, columnas ni políticas nuevas.

-- 1. Alumnos estancados (GOZS-226) en 1 llamada, sin bajar registro_series.
-- Mismo cálculo que src/lib/estancamiento.ts (estaEstancado + diasSinPR):
--   serie válida = completada, reps >= 1 y no WARMUP/W;
--   PR = serie válida con historial previo en su ejercicio que ninguna previa iguala o supera en peso
--        Y reps, y cuyo peso es 0 o >= 80% del máximo previo (esNuevoRecord);
--   orden de "previa" = (fecha, numero_serie, id), el mismo que el sort estable sobre filas por id;
--   estancado = serie válida en [ahora-30d, ahora], primera serie válida <= ahora-30d y ningún PR en la ventana;
--   dias_sin_pr = días enteros desde el último PR (o la primera serie válida si nunca hubo uno).
-- El umbral del 80% se compara en float8, igual que en JS. p_ahora solo existe para tests (NULL = now()).
CREATE OR REPLACE FUNCTION public.alumnos_estancados(p_ahora TIMESTAMPTZ DEFAULT NULL)
RETURNS TABLE (alumno_id UUID, dias_sin_pr INTEGER)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH param AS (
    SELECT COALESCE(p_ahora, now()) AS ahora,
           COALESCE(p_ahora, now()) - interval '720 hours' AS desde
  ),
  validas AS (
    SELECT s.alumno_id, rs.ejercicio_id, s.fecha, rs.numero_serie, rs.id, rs.peso_kg, rs.reps_hechas
    FROM public.registro_series rs
    JOIN public.registro_sesiones s ON s.id = rs.sesion_id
    WHERE rs.completada
      AND rs.reps_hechas >= 1
      AND upper(btrim(COALESCE(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
  ),
  con_previo AS (
    SELECT v.*,
           max(v.peso_kg) OVER (
             PARTITION BY v.alumno_id, v.ejercicio_id
             ORDER BY v.fecha, v.numero_serie, v.id
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ) AS max_previo
    FROM validas v
  ),
  prs AS (
    SELECT c.alumno_id, c.fecha
    FROM con_previo c
    WHERE c.max_previo IS NOT NULL
      AND (c.peso_kg = 0 OR c.peso_kg::float8 >= 0.8::float8 * c.max_previo::float8)
      AND NOT EXISTS (
        SELECT 1
        FROM validas p
        WHERE p.alumno_id = c.alumno_id
          AND p.ejercicio_id = c.ejercicio_id
          AND (p.fecha, p.numero_serie, p.id) < (c.fecha, c.numero_serie, c.id)
          AND p.peso_kg >= c.peso_kg
          AND p.reps_hechas >= c.reps_hechas
      )
  ),
  por_alumno AS (
    SELECT v.alumno_id,
           min(v.fecha) AS primera,
           bool_or(v.fecha >= pa.desde AND v.fecha <= pa.ahora) AS entreno_en_ventana
    FROM validas v CROSS JOIN param pa
    GROUP BY v.alumno_id
  ),
  prs_por_alumno AS (
    SELECT p.alumno_id,
           max(p.fecha) AS ultimo_pr,
           bool_or(p.fecha >= pa.desde AND p.fecha <= pa.ahora) AS pr_en_ventana
    FROM prs p CROSS JOIN param pa
    GROUP BY p.alumno_id
  )
  SELECT a.alumno_id,
         floor(
           (extract(epoch FROM pa.ahora) - extract(epoch FROM GREATEST(pr.ultimo_pr, a.primera))) / 86400
         )::integer AS dias_sin_pr
  FROM por_alumno a
  CROSS JOIN param pa
  LEFT JOIN prs_por_alumno pr ON pr.alumno_id = a.alumno_id
  WHERE a.entreno_en_ventana
    AND a.primera <= pa.desde
    AND NOT COALESCE(pr.pr_en_ventana, false)
  ORDER BY dias_sin_pr DESC, a.alumno_id;
$$;

REVOKE ALL ON FUNCTION public.alumnos_estancados(TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.alumnos_estancados(TIMESTAMPTZ) TO authenticated, service_role;

-- 2. Lista del chat: cada conversación visible con su último mensaje y sus no leídos, sin bajar
-- los mensajes. no_leidos = mensajes del alumno con leido = false (la misma cuenta que hoy hace
-- use-chat-store: !leido && !es_staff). Los mensajes de una conversación se piden aparte, paginados.
-- La RLS de conversaciones y de mensajes se aplica igual que en el embed que reemplaza.
CREATE OR REPLACE FUNCTION public.resumen_conversaciones(p_alumno_id UUID DEFAULT NULL)
RETURNS TABLE (
  id UUID,
  alumno_id UUID,
  responsable_id UUID,
  estado TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  no_leidos INTEGER,
  ultimo_mensaje_id UUID,
  ultimo_remitente_id UUID,
  ultimo_contenido TEXT,
  ultimo_leido BOOLEAN,
  ultimo_requiere_lectura_inicio BOOLEAN,
  ultimo_created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT c.id, c.alumno_id, c.responsable_id, c.estado, c.created_at, c.updated_at,
         (SELECT count(*)::integer
            FROM public.mensajes m
           WHERE m.conversacion_id = c.id
             AND NOT m.leido
             AND m.remitente_id = c.alumno_id) AS no_leidos,
         u.id, u.remitente_id, u.contenido, u.leido, u.requiere_lectura_inicio, u.created_at
  FROM public.conversaciones c
  LEFT JOIN LATERAL (
    SELECT m.id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
    FROM public.mensajes m
    WHERE m.conversacion_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) u ON true
  WHERE p_alumno_id IS NULL OR c.alumno_id = p_alumno_id
  ORDER BY COALESCE(u.created_at, c.updated_at) DESC, c.id;
$$;

REVOKE ALL ON FUNCTION public.resumen_conversaciones(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resumen_conversaciones(UUID) TO authenticated, service_role;

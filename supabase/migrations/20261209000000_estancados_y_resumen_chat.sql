-- GOZS-1256: lecturas agregadas para Coach Studio, sin bajar filas crudas al navegador/servidor.
--
-- 1) obtener_alumnos_estancados: misma regla que src/lib/estancamiento.ts (GOZS-226) en SQL.
--    Antes: fetchAlumnosEstancados paginaba registro_series completa de a 1000 filas.
--    Serie válida (esSerieValida): completada, reps >= 1 y no calentamiento (W / WARMUP).
--    PR (esNuevoRecord con marcas acumuladas por alumno y ejercicio, en orden fecha, numero_serie, id):
--      hay series válidas previas del ejercicio, ninguna previa la iguala o supera en peso Y reps,
--      y (peso = 0 o peso >= 80 % del máximo previo).
--    Estancado: entrenó en (ahora - 30 d, ahora], su primera serie válida es <= ahora - 30 d y no hay
--    PR en la ventana. dias_sin_pr = días desde el último PR (o la primera serie si nunca hubo).
--
-- 2) listar_conversaciones_resumen: lista del chat del staff con el último mensaje y los no leídos
--    (mensajes del alumno con leido = false, igual que unreadCount en use-chat-store), sin traer
--    los mensajes de todas las conversaciones.
--
-- Ambas SECURITY INVOKER + STABLE: RLS de registro_series/registro_sesiones y de
-- conversaciones/mensajes decide qué filas ve quien llama (un coach no ve alumnos de otro).
-- Idempotente (CREATE OR REPLACE + REVOKE/GRANT repetibles). Sin tablas nuevas.

CREATE OR REPLACE FUNCTION public.obtener_alumnos_estancados(p_ahora TIMESTAMPTZ DEFAULT now())
RETURNS TABLE (
  alumno_id UUID,
  dias_sin_pr INTEGER
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH validas AS (
    SELECT s.alumno_id,
           rs.ejercicio_id,
           rs.peso_kg::float8 AS peso,
           rs.reps_hechas AS reps,
           s.fecha,
           row_number() OVER (
             PARTITION BY s.alumno_id, rs.ejercicio_id
             ORDER BY s.fecha, rs.numero_serie, rs.id
           ) AS pos
    FROM public.registro_series rs
    JOIN public.registro_sesiones s ON s.id = rs.sesion_id
    WHERE rs.completada
      AND rs.reps_hechas >= 1
      AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
  ),
  previas AS (
    SELECT v.*,
           max(v.peso) OVER (
             PARTITION BY v.alumno_id, v.ejercicio_id
             ORDER BY v.pos
             ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
           ) AS max_peso_previo
    FROM validas v
  ),
  prs AS (
    SELECT p.alumno_id, p.fecha
    FROM previas p
    WHERE p.pos > 1
      AND (p.peso = 0 OR p.peso >= 0.8::float8 * p.max_peso_previo)
      AND NOT EXISTS (
        SELECT 1
        FROM validas q
        WHERE q.alumno_id = p.alumno_id
          AND q.ejercicio_id = p.ejercicio_id
          AND q.pos < p.pos
          AND q.peso >= p.peso
          AND q.reps >= p.reps
      )
  ),
  por_alumno AS (
    SELECT v.alumno_id,
           min(v.fecha) AS primera,
           bool_or(v.fecha >= p_ahora - interval '720 hours' AND v.fecha <= p_ahora) AS entreno_en_ventana
    FROM validas v
    GROUP BY v.alumno_id
  ),
  pr_por_alumno AS (
    SELECT pr.alumno_id,
           max(pr.fecha) AS ultimo_pr,
           bool_or(pr.fecha >= p_ahora - interval '720 hours' AND pr.fecha <= p_ahora) AS pr_en_ventana
    FROM prs pr
    GROUP BY pr.alumno_id
  )
  SELECT a.alumno_id,
         floor(extract(epoch FROM (p_ahora - greatest(pa.ultimo_pr, a.primera))) / 86400)::integer AS dias_sin_pr
  FROM por_alumno a
  LEFT JOIN pr_por_alumno pa ON pa.alumno_id = a.alumno_id
  WHERE a.entreno_en_ventana
    AND a.primera <= p_ahora - interval '720 hours'
    AND NOT coalesce(pa.pr_en_ventana, false)
  ORDER BY dias_sin_pr DESC, a.alumno_id;
$$;

REVOKE ALL ON FUNCTION public.obtener_alumnos_estancados(TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_alumnos_estancados(TIMESTAMPTZ) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.listar_conversaciones_resumen()
RETURNS TABLE (
  id UUID,
  alumno_id UUID,
  responsable_id UUID,
  estado TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  ultimo_mensaje_id UUID,
  ultimo_remitente_id UUID,
  ultimo_contenido TEXT,
  ultimo_leido BOOLEAN,
  ultimo_requiere_lectura_inicio BOOLEAN,
  ultimo_created_at TIMESTAMPTZ,
  no_leidos INTEGER,
  total_mensajes INTEGER
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT c.id,
         c.alumno_id,
         c.responsable_id,
         c.estado,
         c.created_at,
         c.updated_at,
         u.id,
         u.remitente_id,
         u.contenido,
         u.leido,
         u.requiere_lectura_inicio,
         u.created_at,
         (
           SELECT count(*)::integer
           FROM public.mensajes m
           WHERE m.conversacion_id = c.id
             AND m.leido = false
             AND m.remitente_id = c.alumno_id
         ),
         (
           SELECT count(*)::integer
           FROM public.mensajes m
           WHERE m.conversacion_id = c.id
         )
  FROM public.conversaciones c
  LEFT JOIN LATERAL (
    SELECT m.id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
    FROM public.mensajes m
    WHERE m.conversacion_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) u ON true
  ORDER BY coalesce(u.created_at, c.updated_at) DESC;
$$;

REVOKE ALL ON FUNCTION public.listar_conversaciones_resumen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_conversaciones_resumen() TO authenticated, service_role;

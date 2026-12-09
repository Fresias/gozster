-- GOZS-1256: lecturas agregadas de Studio, de solo lectura y SECURITY INVOKER (RLS decide qué ve quien llama).
--
-- 1) obtener_alumnos_estancados(): reemplaza fetchAlumnosEstancados, que recorría registro_series completa
--    de a 1000 filas para calcular en JS (src/lib/estancamiento.ts) quién lleva 30+ días sin PR.
--    Misma regla, en SQL y sin devolver filas:
--    - Serie válida: completada, reps >= 1 y set_type distinto de calentamiento (W / WARMUP).
--    - PR: serie válida de un ejercicio que ya tenía series válidas previas del alumno, que ninguna
--      previa iguala o supera en peso Y reps a la vez, y (si no es peso corporal) con peso >= 80% del
--      máximo previo. Orden: fecha de la sesión, número de serie, id (el mismo del cálculo en JS).
--    - Estancado: entrenó en los últimos 30 días, su primera serie válida tiene 30+ días y no hubo PR
--      en la ventana. dias_sin_pr = días desde el último PR (o desde la primera serie válida).
--    Los pesos se comparan en float8, igual que en JS.
--
-- 2) listar_conversaciones_chat(): la bandeja de Studio sin descargar los mensajes. Por conversación
--    devuelve el último mensaje y los no leídos por el staff (mensajes del alumno sin leer, la misma
--    cuenta que hacía el store sobre todos los mensajes). Los mensajes se piden al abrir, paginados.
--
-- Idempotente (CREATE OR REPLACE + REVOKE/GRANT repetibles). Sin tablas nuevas.

CREATE OR REPLACE FUNCTION public.obtener_alumnos_estancados()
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
    SELECT rs.id,
           rs.ejercicio_id,
           rs.numero_serie,
           rs.peso_kg::float8 AS peso,
           rs.reps_hechas AS reps,
           s.alumno_id,
           extract(epoch FROM s.fecha)::float8 AS t
    FROM public.registro_series rs
    JOIN public.registro_sesiones s ON s.id = rs.sesion_id
    WHERE rs.completada
      AND rs.reps_hechas >= 1
      AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
  ),
  ordenadas AS (
    SELECT v.*,
           row_number() OVER w AS pos,
           max(v.peso) OVER (w ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS max_previo
    FROM validas v
    WINDOW w AS (PARTITION BY v.alumno_id, v.ejercicio_id ORDER BY v.t, v.numero_serie, v.id)
  ),
  prs AS (
    SELECT o.alumno_id, o.t
    FROM ordenadas o
    WHERE o.pos > 1
      AND (o.peso = 0 OR NOT (o.peso < 0.8::float8 * greatest(o.max_previo, 0::float8)))
      AND NOT EXISTS (
        SELECT 1
        FROM ordenadas p
        WHERE p.alumno_id = o.alumno_id
          AND p.ejercicio_id = o.ejercicio_id
          AND p.pos < o.pos
          AND p.peso >= o.peso
          AND p.reps >= o.reps
      )
  ),
  ventana AS (
    SELECT extract(epoch FROM now())::float8 AS ahora,
           extract(epoch FROM now())::float8 - 30 * 86400 AS desde
  ),
  por_alumno AS (
    SELECT v.alumno_id,
           min(v.t) AS primera,
           bool_or(v.t >= w.desde AND v.t <= w.ahora) AS entreno_en_ventana
    FROM validas v
    CROSS JOIN ventana w
    GROUP BY v.alumno_id
  ),
  pr_por_alumno AS (
    SELECT p.alumno_id,
           max(p.t) AS ultimo_pr,
           bool_or(p.t >= w.desde AND p.t <= w.ahora) AS pr_en_ventana
    FROM prs p
    CROSS JOIN ventana w
    GROUP BY p.alumno_id
  )
  SELECT a.alumno_id,
         floor((w.ahora - greatest(coalesce(pr.ultimo_pr, a.primera), a.primera)) / 86400)::int AS dias_sin_pr
  FROM por_alumno a
  CROSS JOIN ventana w
  LEFT JOIN pr_por_alumno pr ON pr.alumno_id = a.alumno_id
  WHERE a.entreno_en_ventana
    AND a.primera <= w.desde
    AND NOT coalesce(pr.pr_en_ventana, false)
  ORDER BY dias_sin_pr DESC, a.alumno_id;
$$;

REVOKE ALL ON FUNCTION public.obtener_alumnos_estancados() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_alumnos_estancados() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.listar_conversaciones_chat()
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
  SELECT c.id,
         c.alumno_id,
         c.responsable_id,
         c.estado,
         c.created_at,
         c.updated_at,
         (
           SELECT count(*)::int
           FROM public.mensajes m
           WHERE m.conversacion_id = c.id
             AND m.leido = false
             AND m.remitente_id = c.alumno_id
         ) AS no_leidos,
         u.id,
         u.remitente_id,
         u.contenido,
         u.leido,
         u.requiere_lectura_inicio,
         u.created_at
  FROM public.conversaciones c
  LEFT JOIN LATERAL (
    SELECT m.id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
    FROM public.mensajes m
    WHERE m.conversacion_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) u ON true
  ORDER BY c.updated_at DESC, c.id;
$$;

REVOKE ALL ON FUNCTION public.listar_conversaciones_chat() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_conversaciones_chat() TO authenticated, service_role;

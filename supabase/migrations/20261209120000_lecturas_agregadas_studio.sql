-- GOZS-1256: lecturas agregadas de /studio, sin bajar filas de más.
-- 1) obtener_alumnos_estancados: reemplaza el recorrido de registro_series de a 1000 filas
--    (fetchAlumnosEstancados). Misma regla que src/lib/estancamiento.ts + record-ejercicio.ts.
-- 2) listar_conversaciones_chat: lista del chat con el último mensaje y los no leídos, sin mensajes.
-- 3) listar_mensajes_conversacion: mensajes de una conversación, paginados por cursor (más nuevos primero).
-- Las tres son SECURITY INVOKER y STABLE: RLS de las tablas decide qué filas ve quien llama; los
-- parámetros solo acotan, nunca amplían. Idempotente (CREATE OR REPLACE + GRANT/REVOKE repetibles).
-- Sin tablas nuevas.

-- 1) Estancados. Serie válida = completada, reps >= 1 y no calentamiento (W / WARMUP).
-- Una serie es PR si su ejercicio ya tenía series válidas del alumno antes (orden fecha, numero_serie, id),
-- ninguna previa la iguala o supera en peso Y reps, y (peso = 0 o peso >= 80% del máximo previo).
-- Estancado = entrenó en los últimos 30 días, su primera serie es de hace >= 30 días y no tuvo PR en la ventana.
-- dias_sin_pr = días desde el último PR (o desde la primera serie válida si nunca hubo uno).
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
  WITH params AS (
    SELECT now() AS ahora, now() - interval '720 hours' AS desde
  ),
  validas AS (
    SELECT s.alumno_id, rs.id, rs.ejercicio_id, rs.numero_serie,
           rs.peso_kg::float8 AS peso, rs.reps_hechas AS reps, s.fecha
    FROM public.registro_series rs
    JOIN public.registro_sesiones s ON s.id = rs.sesion_id
    WHERE rs.completada
      AND rs.reps_hechas >= 1
      AND upper(btrim(coalesce(rs.set_type, ''))) NOT IN ('W', 'WARMUP')
  ),
  historial AS (
    SELECT v.alumno_id, v.fecha, v.peso, v.reps,
           count(*) OVER w AS previas,
           max(v.peso) OVER w AS max_peso,
           array_agg(v.peso) OVER w AS pesos_previos,
           array_agg(v.reps) OVER w AS reps_previas
    FROM validas v
    WINDOW w AS (
      PARTITION BY v.alumno_id, v.ejercicio_id
      ORDER BY v.fecha, v.numero_serie, v.id
      ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
    )
  ),
  prs AS (
    SELECT h.alumno_id, h.fecha
    FROM historial h
    WHERE h.previas > 0
      AND (h.peso = 0 OR h.peso >= 0.8::float8 * GREATEST(h.max_peso, 0))
      AND NOT EXISTS (
        SELECT 1 FROM unnest(h.pesos_previos, h.reps_previas) AS u(peso, reps)
        WHERE u.peso >= h.peso AND u.reps >= h.reps
      )
  ),
  por_alumno AS (
    SELECT v.alumno_id,
           min(v.fecha) AS primera,
           bool_or(v.fecha >= p.desde AND v.fecha <= p.ahora) AS entreno_en_ventana
    FROM validas v CROSS JOIN params p
    GROUP BY v.alumno_id
  ),
  pr_por_alumno AS (
    SELECT pr.alumno_id,
           max(pr.fecha) AS ultimo_pr,
           bool_or(pr.fecha >= p.desde AND pr.fecha <= p.ahora) AS pr_en_ventana
    FROM prs pr CROSS JOIN params p
    GROUP BY pr.alumno_id
  )
  SELECT a.alumno_id,
         floor(extract(epoch FROM (p.ahora - GREATEST(a.primera, coalesce(x.ultimo_pr, a.primera)))) / 86400)::int
  FROM por_alumno a
  CROSS JOIN params p
  LEFT JOIN pr_por_alumno x ON x.alumno_id = a.alumno_id
  WHERE a.entreno_en_ventana
    AND a.primera <= p.desde
    AND NOT coalesce(x.pr_en_ventana, false)
  ORDER BY 2 DESC, 1;
$$;

REVOKE ALL ON FUNCTION public.obtener_alumnos_estancados() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.obtener_alumnos_estancados() TO authenticated, service_role;

-- 2) Lista del chat: una fila por conversación visible, con el último mensaje y los no leídos
-- (del alumno = remitente es el alumno; de staff = cualquier otro remitente). p_alumno_id solo acota.
CREATE OR REPLACE FUNCTION public.listar_conversaciones_chat(
  p_alumno_id UUID DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  alumno_id UUID,
  responsable_id UUID,
  estado TEXT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  ultimo_mensaje_id UUID,
  ultimo_mensaje_remitente_id UUID,
  ultimo_mensaje_contenido TEXT,
  ultimo_mensaje_leido BOOLEAN,
  ultimo_mensaje_requiere_lectura_inicio BOOLEAN,
  ultimo_mensaje_created_at TIMESTAMPTZ,
  no_leidos_alumno INTEGER,
  no_leidos_staff INTEGER
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT c.id, c.alumno_id, c.responsable_id, c.estado, c.created_at, c.updated_at,
         u.id, u.remitente_id, u.contenido, u.leido, u.requiere_lectura_inicio, u.created_at,
         coalesce(n.alumno, 0), coalesce(n.staff, 0)
  FROM public.conversaciones c
  LEFT JOIN LATERAL (
    SELECT m.id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
    FROM public.mensajes m
    WHERE m.conversacion_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) u ON true
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE m.remitente_id = c.alumno_id)::int AS alumno,
           count(*) FILTER (WHERE m.remitente_id <> c.alumno_id)::int AS staff
    FROM public.mensajes m
    WHERE m.conversacion_id = c.id AND NOT m.leido
  ) n ON true
  WHERE p_alumno_id IS NULL OR c.alumno_id = p_alumno_id
  ORDER BY coalesce(u.created_at, c.updated_at) DESC, c.id;
$$;

REVOKE ALL ON FUNCTION public.listar_conversaciones_chat(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_conversaciones_chat(UUID) TO authenticated, service_role;

-- 3) Una página de mensajes, del más nuevo al más viejo. Para la página siguiente se pasan
-- created_at e id del último mensaje recibido (cursor estable aunque haya created_at repetidos).
-- p_limite se acota a 1..200 (por defecto 50).
CREATE OR REPLACE FUNCTION public.listar_mensajes_conversacion(
  p_conversacion_id UUID,
  p_antes_de TIMESTAMPTZ DEFAULT NULL,
  p_antes_de_id UUID DEFAULT NULL,
  p_limite INTEGER DEFAULT 50
)
RETURNS TABLE (
  id UUID,
  conversacion_id UUID,
  remitente_id UUID,
  contenido TEXT,
  leido BOOLEAN,
  requiere_lectura_inicio BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT m.id, m.conversacion_id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
  FROM public.mensajes m
  WHERE m.conversacion_id = p_conversacion_id
    AND (
      p_antes_de IS NULL
      OR (m.created_at, m.id) < (p_antes_de, coalesce(p_antes_de_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid))
    )
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT LEAST(GREATEST(coalesce(p_limite, 50), 1), 200);
$$;

REVOKE ALL ON FUNCTION public.listar_mensajes_conversacion(UUID, TIMESTAMPTZ, UUID, INTEGER) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_mensajes_conversacion(UUID, TIMESTAMPTZ, UUID, INTEGER) TO authenticated, service_role;

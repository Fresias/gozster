-- GOZS-1256: bandeja del chat de Studio sin bajar todos los mensajes de todas las conversaciones.
-- Una fila por conversación visible con su último mensaje y los no leídos por el staff
-- (mensajes del alumno con leido = false, igual que unreadCount en use-chat-store).
-- SECURITY INVOKER: RLS de conversaciones / mensajes limita a lo que el usuario ya puede ver.
-- Idempotente: CREATE OR REPLACE + REVOKE/GRANT.

CREATE OR REPLACE FUNCTION public.listar_conversaciones_resumen()
RETURNS TABLE (
  id uuid,
  alumno_id uuid,
  responsable_id uuid,
  estado text,
  created_at timestamptz,
  updated_at timestamptz,
  ultimo_mensaje_id uuid,
  ultimo_remitente_id uuid,
  ultimo_contenido text,
  ultimo_leido boolean,
  ultimo_requiere_lectura_inicio boolean,
  ultimo_created_at timestamptz,
  no_leidos integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT
    c.id,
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
        AND NOT m.leido
        AND m.remitente_id = c.alumno_id
    )
  FROM public.conversaciones c
  LEFT JOIN LATERAL (
    SELECT m.id, m.remitente_id, m.contenido, m.leido, m.requiere_lectura_inicio, m.created_at
    FROM public.mensajes m
    WHERE m.conversacion_id = c.id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1
  ) u ON true
  ORDER BY u.created_at DESC NULLS LAST, c.id;
$$;

COMMENT ON FUNCTION public.listar_conversaciones_resumen() IS
  'GOZS-1256: conversaciones visibles con último mensaje y no leídos del staff. SECURITY INVOKER: respeta RLS.';

REVOKE ALL ON FUNCTION public.listar_conversaciones_resumen() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.listar_conversaciones_resumen() TO authenticated, service_role;

import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import type { Database } from "@/types/database.types";

// Lectura del chat sin bajar todos los mensajes (GOZS-1256). RLS decide qué conversaciones ve quien llama.

export type ResumenConversacion = Database["public"]["Functions"]["listar_conversaciones_chat"]["Returns"][number];
export type MensajeConversacion = Database["public"]["Functions"]["listar_mensajes_conversacion"]["Returns"][number];

export const MENSAJES_POR_PAGINA = 50;

export interface PaginaMensajes {
  /** Mensajes de la página, del más viejo al más nuevo (listos para pintar). */
  mensajes: MensajeConversacion[];
  /** Cursor para pedir la página anterior (más vieja); null si no hay más. */
  cursor: { antesDe: string; antesDeId: string } | null;
}

/**
 * 1 petición: lista de conversaciones con el último mensaje y los no leídos (`no_leidos_alumno`:
 * enviados por el alumno, `no_leidos_staff`: enviados por staff). `alumnoId` solo acota.
 * null si la lectura falla (quien llama conserva lo que tenía).
 */
export async function fetchResumenConversaciones(
  alumnoId?: string,
  client: SupabaseClient<Database> = supabase,
): Promise<ResumenConversacion[] | null> {
  const { data, error } = await client.rpc(
    "listar_conversaciones_chat",
    alumnoId ? { p_alumno_id: alumnoId } : {},
  );
  return !error && Array.isArray(data) ? data : null;
}

/**
 * 1 petición: una página de mensajes de la conversación. Sin `cursor` trae los más recientes;
 * con el `cursor` de la página anterior trae los previos. null si la lectura falla.
 */
export async function fetchMensajesConversacion(
  conversacionId: string,
  cursor: PaginaMensajes["cursor"] = null,
  limite = MENSAJES_POR_PAGINA,
  client: SupabaseClient<Database> = supabase,
): Promise<PaginaMensajes | null> {
  const { data, error } = await client.rpc("listar_mensajes_conversacion", {
    p_conversacion_id: conversacionId,
    p_limite: limite,
    ...(cursor ? { p_antes_de: cursor.antesDe, p_antes_de_id: cursor.antesDeId } : {}),
  });
  if (error || !Array.isArray(data)) return null;
  const masViejo = data[data.length - 1];
  return {
    mensajes: [...data].reverse(),
    cursor: data.length === limite && masViejo ? { antesDe: masViejo.created_at, antesDeId: masViejo.id } : null,
  };
}

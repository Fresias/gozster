import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import type { Database } from "@/types/database.types";

// Lecturas del chat (GOZS-1256). Antes: `conversaciones?select=…,mensajes(…)` bajaba todas las
// conversaciones con todos sus mensajes. Ahora: 1 RPC con la lista (último mensaje + no leídos) y,
// al abrir una conversación, sus mensajes de a una página. RLS decide qué ve quien llama.

export type ResumenConversacion = Database["public"]["Functions"]["resumen_conversaciones"]["Returns"][number];

export interface MensajeChatFila {
  id: string;
  conversacion_id: string;
  remitente_id: string;
  contenido: string;
  leido: boolean;
  requiere_lectura_inicio: boolean;
  created_at: string;
}

/** Cursor de paginación: el mensaje más viejo ya cargado. */
export interface CursorMensajes {
  created_at: string;
  id: string;
}

export interface PaginaMensajes {
  /** Orden cronológico ascendente (el más viejo primero), listo para pintar. */
  mensajes: MensajeChatFila[];
  /** Para pedir la página anterior; null si no hay más. */
  cursor: CursorMensajes | null;
}

export const MENSAJES_POR_PAGINA = 30;
const MENSAJES_POR_PAGINA_MAX = 100;

const MENSAJE_COLUMNS = "id, conversacion_id, remitente_id, contenido, leido, requiere_lectura_inicio, created_at";

/**
 * Lista de conversaciones visibles con su último mensaje y no leídos, en 1 llamada.
 * `alumnoId` acota a la conversación de ese alumno (vista atleta); nunca amplía. `null` si falla.
 */
export async function fetchResumenConversaciones(
  alumnoId?: string,
  client: SupabaseClient<Database> = supabase,
): Promise<ResumenConversacion[] | null> {
  const { data, error } = await client.rpc("resumen_conversaciones", alumnoId ? { p_alumno_id: alumnoId } : {});
  if (error || !data) return null;
  return data;
}

/**
 * Una página de mensajes de una conversación, del más nuevo hacia atrás, en 1 petición.
 * Paginación por cursor (created_at, id) para no saltear ni repetir mensajes con la misma hora.
 * `null` si falla (quien llama conserva lo cacheado).
 */
export async function fetchMensajesConversacion(
  conversacionId: string,
  opciones: { antesDe?: CursorMensajes | null; limite?: number } = {},
  client: SupabaseClient<Database> = supabase,
): Promise<PaginaMensajes | null> {
  const limite = Math.min(Math.max(Math.trunc(opciones.limite ?? MENSAJES_POR_PAGINA), 1), MENSAJES_POR_PAGINA_MAX);
  let query = client.from("mensajes").select(MENSAJE_COLUMNS).eq("conversacion_id", conversacionId);
  const antes = opciones.antesDe;
  if (antes) {
    query = query.or(`created_at.lt."${antes.created_at}",and(created_at.eq."${antes.created_at}",id.lt.${antes.id})`);
  }
  // Se pide 1 de más para saber si hay página anterior sin otra petición.
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limite + 1);
  if (error || !data) return null;
  const filas = data as MensajeChatFila[];
  const pagina = filas.slice(0, limite);
  const masViejo = pagina[pagina.length - 1];
  return {
    mensajes: pagina.reverse(),
    cursor: filas.length > limite && masViejo ? { created_at: masViejo.created_at, id: masViejo.id } : null,
  };
}

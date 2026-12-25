import { obtenerSupabase } from "@/lib/supabase/perezoso";

/**
 * GOZS-1706: mensajes predeterminados del chat de Studio. Cada entrenador tiene los suyos
 * (RLS `entrenador_id = auth.uid()`); la migración siembra estos 4 al alta de un entrenador.
 */
export interface MensajePredeterminado {
  id: string;
  texto: string;
  orden: number;
}

export const MENSAJES_PREDETERMINADOS_INICIALES: readonly string[] = [
  "¡Buen entrenamiento!",
  "¿Cómo te sentiste hoy?",
  "Recordá renovar tu cuota",
  "Te espero en la próxima clase",
];

export const MAX_LARGO_MENSAJE_PREDETERMINADO = 500;

/** Texto listo para guardar, o `null` si queda vacío o supera el máximo (igual que el CHECK de la tabla). */
export function normalizarTextoPredeterminado(texto: string): string | null {
  const limpio = texto.trim();
  if (!limpio || limpio.length > MAX_LARGO_MENSAJE_PREDETERMINADO) return null;
  return limpio;
}

const COLUMNAS = "id, texto, orden";

export async function cargarMensajesPredeterminados(): Promise<MensajePredeterminado[]> {
  const supabase = await obtenerSupabase();
  const { data, error } = await supabase
    .from("mensajes_predeterminados")
    .select(COLUMNAS)
    .order("orden", { ascending: true })
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function crearMensajePredeterminado(
  texto: string,
  orden: number,
): Promise<MensajePredeterminado> {
  const supabase = await obtenerSupabase();
  const { data, error } = await supabase
    .from("mensajes_predeterminados")
    .insert({ texto, orden })
    .select(COLUMNAS)
    .single();
  if (error) throw error;
  return data;
}

export async function actualizarMensajePredeterminado(id: string, texto: string): Promise<void> {
  const supabase = await obtenerSupabase();
  const { error } = await supabase.from("mensajes_predeterminados").update({ texto }).eq("id", id);
  if (error) throw error;
}

export async function borrarMensajePredeterminado(id: string): Promise<void> {
  const supabase = await obtenerSupabase();
  const { error } = await supabase.from("mensajes_predeterminados").delete().eq("id", id);
  if (error) throw error;
}

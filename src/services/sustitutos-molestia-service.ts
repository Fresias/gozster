import type { SupabaseClient } from "@supabase/supabase-js";
import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import type { Database } from "@/types/database.types";

/**
 * Lee las reglas de sustitutos por molestia (58) y avisos por bloque (11) desde Supabase.
 * Si la tabla aún no responde o está mockeada vacía, devuelve null para usar el catálogo v1.2 local.
 */
export async function fetchSustitutosYAvisosMolestia(
  clientParam?: SupabaseClient<Database>,
): Promise<{
  reglas: Array<{ bloque_num: number; bloque: string; zona_molestia: string; opciones_codigos: string[] }>;
  avisos: Array<{ bloque_num: number; bloque: string; aviso: string }>;
} | null> {
  const client = clientParam ?? supabaseSiCargado() ?? (await obtenerSupabase());
  try {
    const [reglasRes, avisosRes] = await Promise.all([
      client
        .from("ejercicios_sustitutos_molestia")
        .select("bloque_num, bloque, zona_molestia, opciones_codigos")
        .order("bloque_num", { ascending: true }),
      client
        .from("ejercicios_avisos_bloque")
        .select("bloque_num, bloque, aviso")
        .order("bloque_num", { ascending: true }),
    ]);
    if (reglasRes?.error || avisosRes?.error) return null;
    return {
      reglas: Array.isArray(reglasRes?.data) ? (reglasRes.data as any[]) : [],
      avisos: Array.isArray(avisosRes?.data) ? (avisosRes.data as any[]) : [],
    };
  } catch {
    return null;
  }
}

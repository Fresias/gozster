import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase/client";
import type { Database } from "@/types/database.types";

/** GOZS-1530: estado de «También entrena» de un perfil de staff. */
export interface EstadoTambienEntrena {
  tambienEntrena: boolean;
  titularId: string | null;
}

export async function leerTambienEntrena(
  perfilId: string,
  client: SupabaseClient<Database> = supabase,
): Promise<EstadoTambienEntrena> {
  const { data, error } = await client
    .from("perfiles")
    .select("tambien_entrena, profesor_asignado_id")
    .eq("id", perfilId)
    .maybeSingle();
  if (error || !data) throw new Error("No pudimos leer el perfil. Intentá de nuevo.");
  return { tambienEntrena: data.tambien_entrena === true, titularId: data.profesor_asignado_id ?? null };
}

/** Activa (con titular) o desactiva «También entrena». La base valida quién puede y el titular. */
export async function configurarTambienEntrena(
  params: { perfilId: string; activo: boolean; titularId?: string | null },
  client: SupabaseClient<Database> = supabase,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await client.rpc("configurar_tambien_entrena", {
    p_perfil_id: params.perfilId,
    p_activo: params.activo,
    ...(params.activo && params.titularId ? { p_titular_id: params.titularId } : {}),
  });
  if (error) return { ok: false, error: error.message || "No pudimos guardar. Intentá de nuevo." };
  return { ok: true };
}

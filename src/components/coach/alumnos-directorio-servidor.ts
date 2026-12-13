import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FILTRO_INICIAL_DIRECTORIO,
  fetchConteoAlumnos,
  fetchVistaAlumnos,
  type SemillaDirectorio,
} from "@/services/vista-alumnos-service";
import type { Database } from "@/types/database.types";

/**
 * GOZS-1445 (T-21a): primera página del directorio de Alumnos y sus contadores, leídos en el servidor
 * junto con el dataset del layout (mismo viaje, en paralelo). La página de Inicio sigue siendo
 * armazón estático (GOZS-1444): volver a Inicio no pide nada al servidor. Si falla, el navegador la
 * vuelve a pedir (null = sin semilla).
 */
export async function cargarPrimeraPaginaAlumnos(
  supabase: SupabaseClient<Database>,
  userId: string | null,
): Promise<SemillaDirectorio | null> {
  if (!userId) return null;
  try {
    const filtro = FILTRO_INICIAL_DIRECTORIO;
    const [pagina, conteo] = await Promise.all([
      fetchVistaAlumnos(supabase, { filtro }),
      fetchConteoAlumnos(supabase, filtro),
    ]);
    return { userId, filtro, pagina, conteo };
  } catch {
    return null;
  }
}

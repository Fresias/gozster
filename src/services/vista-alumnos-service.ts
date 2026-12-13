import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json, Perfil } from "@/types/database.types";

/**
 * GOZS-1445 (T-21a): una página del directorio de Alumnos (`vista_alumnos`, keyset por nombre e id).
 * Las filas tienen las mismas columnas que los alumnos del dataset de Studio, más el plan activo.
 */
export type AlumnoVista = Perfil & { plan_activo: { id: string; nombre: string } | null };

/** Posición después de la última fila entregada; el id desempata homónimos en el borde. */
export interface CursorVistaAlumnos {
  nombre: string;
  id: string;
}

export interface PaginaVistaAlumnos {
  filas: AlumnoVista[];
  siguiente: CursorVistaAlumnos | null;
}

export const VISTA_ALUMNOS_LIMITE = 50;

/** Búsqueda normalizada: sin espacios en los bordes; vacía es "sin filtro". */
export const normalizarBusquedaAlumnos = (q: string | null | undefined): string => (q ?? "").trim();

export async function fetchVistaAlumnos(
  client: SupabaseClient<Database>,
  params: { cursor?: CursorVistaAlumnos | null; q?: string | null; limite?: number } = {},
): Promise<PaginaVistaAlumnos> {
  const q = normalizarBusquedaAlumnos(params.q);
  const { data, error } = await client.rpc("vista_alumnos", {
    p_cursor: (params.cursor ?? null) as unknown as Json,
    p_limite: params.limite ?? VISTA_ALUMNOS_LIMITE,
    p_filtro: (q ? { q } : null) as unknown as Json,
  });
  if (error) throw new Error(error.message || "No se pudieron cargar los alumnos.");
  const pagina = data as unknown as PaginaVistaAlumnos | null;
  if (!pagina || !Array.isArray(pagina.filas)) throw new Error("Respuesta inválida de vista_alumnos.");
  return { filas: pagina.filas, siguiente: pagina.siguiente ?? null };
}

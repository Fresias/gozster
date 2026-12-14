import type { SupabaseClient } from "@supabase/supabase-js";
import { agruparFacetas, valoresDeEnfoque, type BloqueFaceta, type FacetaFila } from "@/lib/filtros-ejercicios";
import type { Database, Ejercicio } from "@/types/database.types";

/** Tamaño de página de la Biblioteca (GOZS-1501). La RPC nunca devuelve más de 100. */
export const PAGINA_BIBLIOTECA = 48;

export interface FiltrosBiblioteca {
  busqueda?: string;
  bloque?: number | null;
  patron?: string | null;
  /** id de chip de `ENFOQUES_AGRUPADOS`. */
  enfoque?: string | null;
  grupo?: string | null;
  equipamiento?: string | null;
}

export interface PaginaBiblioteca {
  items: Ejercicio[];
  total: number;
  facetas: BloqueFaceta[];
}

interface RespuestaRpc {
  items?: Ejercicio[];
  total?: number;
  facetas?: FacetaFila[];
}

/**
 * GOZS-1501: una página de la Biblioteca filtrada en el servidor (`buscar_ejercicios_biblioteca`,
 * SECURITY INVOKER: la RLS decide qué ejercicios se ven). Nunca trae el catálogo entero.
 */
export async function buscarEjerciciosBiblioteca(
  client: SupabaseClient<Database>,
  filtros: FiltrosBiblioteca,
  offset = 0,
  limite = PAGINA_BIBLIOTECA,
): Promise<PaginaBiblioteca> {
  const busqueda = filtros.busqueda?.trim();
  const enfoques = valoresDeEnfoque(filtros.enfoque);
  const { data, error } = await client.rpc("buscar_ejercicios_biblioteca", {
    ...(busqueda ? { p_busqueda: busqueda } : {}),
    ...(filtros.bloque !== null && filtros.bloque !== undefined ? { p_bloque_num: filtros.bloque } : {}),
    ...(filtros.patron ? { p_patron: filtros.patron } : {}),
    ...(enfoques ? { p_enfoques: enfoques } : {}),
    ...(filtros.grupo ? { p_grupo: filtros.grupo } : {}),
    ...(filtros.equipamiento ? { p_equipamiento: filtros.equipamiento } : {}),
    p_limite: limite,
    p_offset: offset,
  });
  if (error) throw error;
  const r = (data ?? {}) as RespuestaRpc;
  return {
    items: Array.isArray(r.items) ? r.items : [],
    total: typeof r.total === "number" ? r.total : 0,
    facetas: agruparFacetas(Array.isArray(r.facetas) ? r.facetas : []),
  };
}

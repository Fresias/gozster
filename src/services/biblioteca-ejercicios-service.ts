import type { SupabaseClient } from "@supabase/supabase-js";
import { coincideBusquedaEjercicio, nivelCoincidenciaNombre } from "@/lib/buscar-ejercicio";
import {
  agruparFacetas,
  facetasDesdeCatalogo,
  valoresDeEnfoque,
  type BloqueFaceta,
  type FacetaFila,
} from "@/lib/filtros-ejercicios";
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

/**
 * OPT-11 (a): la misma página que `buscar_ejercicios_biblioteca`, calculada sobre el catálogo que el
 * Studio ya tiene en memoria (cargado con el mismo JWT, así que la RLS ya decidió qué filas hay).
 * Reglas de la RPC: sin archivados; bloque, patrón, enfoques, grupo y equipamiento exactos; cada
 * palabra de la búsqueda en código, nombre, alias, músculos, grupos o familia; orden por
 * coincidencia del nombre (exacto, empieza con, contiene, resto), nombre e id.
 * Las facetas salen de todos los activos y no dependen de los filtros, como en la RPC.
 */
export function buscarEnCatalogo(
  catalogo: readonly Ejercicio[],
  filtros: FiltrosBiblioteca,
  offset = 0,
  limite = PAGINA_BIBLIOTECA,
): PaginaBiblioteca {
  const busqueda = filtros.busqueda?.trim() ?? "";
  const enfoques = valoresDeEnfoque(filtros.enfoque);
  const bloque = filtros.bloque ?? null;
  const activos = catalogo.filter((e) => e.archivado !== true);
  const filtrados = activos
    .filter(
      (e) =>
        (bloque === null || e.bloque_num === bloque) &&
        (!filtros.patron || e.patron_movimiento === filtros.patron) &&
        (!enfoques || enfoques.length === 0 || (e.enfoque != null && enfoques.includes(e.enfoque))) &&
        (!filtros.grupo || (e.grupo_muscular_macro ?? []).includes(filtros.grupo)) &&
        (!filtros.equipamiento || (e.equipamiento_tags ?? []).includes(filtros.equipamiento)) &&
        coincideBusquedaEjercicio(e, busqueda),
    )
    .map((e) => ({ e, rango: nivelCoincidenciaNombre(e.nombre, busqueda) }))
    .sort(
      (a, b) =>
        a.rango - b.rango ||
        a.e.nombre.localeCompare(b.e.nombre, "es") ||
        (a.e.id < b.e.id ? -1 : a.e.id > b.e.id ? 1 : 0),
    )
    .map((x) => x.e);
  const desde = Math.max(0, offset);
  const tope = Math.min(Math.max(limite, 1), 100);
  return {
    items: filtrados.slice(desde, desde + tope),
    total: filtrados.length,
    facetas: facetasDesdeCatalogo(activos),
  };
}

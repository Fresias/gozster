import { normalizarBusqueda } from "@/lib/buscar-ejercicio";
import type { Ejercicio } from "@/types/database.types";

/**
 * GOZS-1501: filtros principales de la Biblioteca de ejercicios (pestaña Ejercicios y constructor).
 * - Patrón = bloque (chips) y, al elegir uno, sus patrones finos (sub-chips). Se leen de los datos,
 *   no de una lista fija: funcionan antes y después de la recategorización de GOZS-1520.
 * - Enfoque = los valores de `enfoque` agrupados en 7 chips (decisión de Gabriel y Gonzalo, 2026-12-14).
 *   Un valor puede caer en dos grupos ("Fuerza e hipertrofia" está en Fuerza y en Hipertrofia).
 */
export const ENFOQUES_AGRUPADOS = [
  { id: "fuerza", label: "Fuerza", valores: ["Fuerza", "Fuerza e hipertrofia", "Fuerza y potencia", "Agarre y fuerza"] },
  { id: "hipertrofia", label: "Hipertrofia", valores: ["Hipertrofia", "Fuerza e hipertrofia"] },
  { id: "potencia", label: "Potencia", valores: ["Potencia", "Fuerza y potencia", "Potencia anaeróbica"] },
  { id: "control", label: "Control y estabilidad", valores: ["Control y estabilidad"] },
  { id: "aprendizaje", label: "Aprendizaje y base", valores: ["Aprendizaje y base"] },
  {
    id: "acondicionamiento",
    label: "Acondicionamiento",
    valores: ["Capacidad anaeróbica", "Base aeróbica", "VO2 máx", "Umbral aeróbico", "Potencia anaeróbica"],
  },
  { id: "agarre", label: "Agarre", valores: ["Agarre", "Agarre y fuerza"] },
] as const;

export type EnfoqueId = (typeof ENFOQUES_AGRUPADOS)[number]["id"];

/** Valores crudos de `enfoque` que abarca un chip; null si no hay chip elegido. */
export function valoresDeEnfoque(id: string | null | undefined): string[] | null {
  if (!id) return null;
  const grupo = ENFOQUES_AGRUPADOS.find((g) => g.id === id);
  return grupo ? [...grupo.valores] : null;
}

export interface PatronFaceta {
  nombre: string;
  total: number;
}

export interface BloqueFaceta {
  num: number;
  nombre: string;
  total: number;
  patrones: PatronFaceta[];
}

/** Fila de faceta como la devuelve `buscar_ejercicios_biblioteca`. */
export interface FacetaFila {
  bloque_num: number | null;
  bloque: string | null;
  patron_movimiento: string | null;
  total: number;
}

/** Agrupa filas (bloque, patrón, total) en bloques ordenados por número con sus patrones. */
export function agruparFacetas(filas: readonly FacetaFila[]): BloqueFaceta[] {
  const porBloque = new Map<number, BloqueFaceta>();
  for (const f of filas) {
    if (f.bloque_num === null || f.bloque_num === undefined) continue;
    const bloque = porBloque.get(f.bloque_num) ?? {
      num: f.bloque_num,
      nombre: f.bloque?.trim() || `Bloque ${f.bloque_num}`,
      total: 0,
      patrones: [],
    };
    bloque.total += f.total;
    const patron = f.patron_movimiento?.trim();
    if (patron) {
      const existente = bloque.patrones.find((p) => p.nombre === patron);
      if (existente) existente.total += f.total;
      else bloque.patrones.push({ nombre: patron, total: f.total });
    }
    porBloque.set(f.bloque_num, bloque);
  }
  return [...porBloque.values()]
    .sort((a, b) => a.num - b.num)
    .map((b) => ({ ...b, patrones: [...b.patrones].sort((x, y) => x.nombre.localeCompare(y.nombre, "es")) }));
}

/** Facetas a partir del catálogo en memoria (constructor), sin archivados. */
export function facetasDesdeCatalogo(
  ejercicios: readonly Pick<Ejercicio, "bloque_num" | "bloque" | "patron_movimiento" | "archivado">[],
): BloqueFaceta[] {
  return agruparFacetas(
    ejercicios
      .filter((e) => e.archivado !== true)
      .map((e) => ({
        bloque_num: e.bloque_num ?? null,
        bloque: e.bloque ?? null,
        patron_movimiento: e.patron_movimiento ?? null,
        total: 1,
      })),
  );
}

export interface FiltrosPrincipales {
  bloque: number | null;
  patron: string | null;
  enfoque: string | null;
}

export const FILTROS_PRINCIPALES_VACIOS: FiltrosPrincipales = { bloque: null, patron: null, enfoque: null };

/** Misma regla que la RPC, para filtrar el catálogo en memoria del constructor. */
export function coincideFiltrosPrincipales(
  ej: Pick<Ejercicio, "bloque_num" | "patron_movimiento" | "enfoque">,
  filtros: FiltrosPrincipales,
): boolean {
  if (filtros.bloque !== null && ej.bloque_num !== filtros.bloque) return false;
  if (filtros.patron && (ej.patron_movimiento ?? "") !== filtros.patron) return false;
  const valores = valoresDeEnfoque(filtros.enfoque);
  if (valores) {
    const enfoque = normalizarBusqueda(ej.enfoque ?? "");
    if (!valores.some((v) => normalizarBusqueda(v) === enfoque)) return false;
  }
  return true;
}

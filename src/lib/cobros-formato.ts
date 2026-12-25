import type { CobroItem } from "@/store/use-cobros-store";
import { esCobroVencido } from "@/store/use-cobros-store";

/** Regla de cuota que comparten las dos vistas de Cobros. Los formatos viven en `formato.ts` y `fechas-ar.ts`. */
export function esCobroPorVencer(c: Pick<CobroItem, "estado" | "fechaVencimiento">, hoyIso: string): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

import { formatearDinero } from "@/lib/formato";

/**
 * GOZS-1865: monto del primer cobro de GOZSter al entrenador (decisión de Gabriel, 31/12/2026).
 * Única fuente del monto en Studio. Solo se muestra: nada lo calcula ni lo cobra.
 * `null` = todavía no definido (la tarjeta muestra el estado vacío).
 */
export const PRECIO_PRIMER_COBRO_ARS: number | null = 3000;

/** «$3.000 ARS» con el formato del GLOSSARY; `null` si no hay monto válido (nunca «$0 ARS»). */
export function textoPrecioArs(monto: number | null): string | null {
  return monto !== null && Number.isFinite(monto) && monto > 0 ? `${formatearDinero(monto)} ARS` : null;
}

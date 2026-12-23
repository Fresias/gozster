import type { CobroItem } from "@/store/use-cobros-store";
import { esCobroVencido } from "@/store/use-cobros-store";
import { ZONA_GIMNASIO } from "@/lib/hora-gimnasio";

/** Formatos y reglas de cuota que comparten las dos vistas de Cobros (Cuotas e Ingresos). */
export const FORMATO_MONTO = new Intl.NumberFormat("es-AR");
const FORMATO_MES_ANIO = new Intl.DateTimeFormat("es-AR", {
  month: "long",
  year: "numeric",
  timeZone: ZONA_GIMNASIO,
});

export function esCobroPorVencer(c: Pick<CobroItem, "estado" | "fechaVencimiento">, hoyIso: string): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

/** «Diciembre de 2026». */
export function formatearMesAnioAr(fecha: Date = new Date()): string {
  const t = FORMATO_MES_ANIO.format(fecha);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Vencimiento relativo a hoy: «hace 13 días», «en 3 días». */
export function diasRelativosAr(fechaStr: string, hoyIso: string): string {
  if (!fechaStr) return "";
  const f = new Date(`${fechaStr.slice(0, 10)}T12:00:00Z`);
  const hoy = new Date(`${hoyIso.slice(0, 10)}T12:00:00Z`);
  const dias = Math.round((f.getTime() - hoy.getTime()) / 86_400_000);
  if (dias === 0) return "hoy";
  if (dias > 0) return dias === 1 ? "mañana" : `en ${dias} días`;
  return dias === -1 ? "ayer" : `hace ${Math.abs(dias)} días`;
}

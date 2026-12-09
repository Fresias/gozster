import { claveDia } from "@/lib/clases";

const MS_DIA = 86_400_000;
const MESES_CORTOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** Fecha civil AR "YYYY-MM-DD": una fecha sin hora se preserva; un instante se lleva a America/Argentina/Buenos_Aires. */
export function diaCivilAr(fecha: string | Date): string {
  if (typeof fecha === "string" && /^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fecha;
  return claveDia(fecha);
}

/** Días de calendario AR transcurridos desde `fecha` hasta `ahora` (>0 pasado, <0 futuro); null si no es válida. */
export function diasCalendarioAr(fecha: string | Date | null | undefined, ahora: Date = new Date()): number | null {
  if (!fecha) return null;
  const d = new Date(fecha);
  if (typeof fecha === "string" && !/^\d{4}-\d{2}-\d{2}/.test(fecha)) return null;
  if (Number.isNaN(d.getTime())) return null;
  const a = Date.parse(`${diaCivilAr(ahora)}T00:00:00Z`);
  const b = Date.parse(`${diaCivilAr(typeof fecha === "string" && fecha.length === 10 ? fecha : d)}T00:00:00Z`);
  return Math.round((a - b) / MS_DIA);
}

/** "Hoy" · "Ayer" · "Hace n días" según días de calendario AR transcurridos. */
export function etiquetaDiasAtras(dias: number): string {
  if (dias <= 0) return "Hoy";
  return dias === 1 ? "Ayer" : `Hace ${dias} días`;
}

/** Mes corto en minúscula ("dic") del mes civil AR de `ahora`. */
export function mesCortoAr(ahora: Date = new Date()): string {
  return MESES_CORTOS[Number(diaCivilAr(ahora).slice(5, 7)) - 1]!;
}

/** "1 pago" / "2 pagos". */
export function pluralizar(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

import { claveDia } from "@/lib/clases";

const SOLO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Día civil AR "YYYY-MM-DD": una fecha sin hora se preserva; un instante se pasa a America/Argentina/Buenos_Aires. */
export function diaCivilAr(valor: string | Date): string {
  if (typeof valor === "string" && SOLO_FECHA.test(valor.slice(0, 10)) && valor.length <= 10) return valor;
  return claveDia(valor);
}

const aMediodiaUtc = (iso: string) => Date.parse(`${iso}T12:00:00Z`);

/** Días civiles AR transcurridos desde `fecha` hasta `ahora` (0 = hoy, 1 = ayer; negativo = futuro). NaN si no es fecha. */
export function diasDesdeAr(fecha: string | Date, ahora: Date = new Date()): number {
  if (Number.isNaN(new Date(fecha).getTime())) return Number.NaN;
  return Math.round((aMediodiaUtc(diaCivilAr(ahora)) - aMediodiaUtc(diaCivilAr(fecha))) / 86_400_000);
}

/** "Hoy" · "Ayer" · "Hace n días" según el calendario de Buenos Aires. */
export function recenciaAr(dias: number): string {
  if (dias <= 0) return "Hoy";
  return dias === 1 ? "Ayer" : `Hace ${dias} días`;
}

/** Mes corto AR del instante ("dic"), para badges de periodo. */
export function mesCortoAr(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("es-AR", { month: "short", timeZone: "America/Argentina/Buenos_Aires" })
    .format(ahora)
    .replace(/\./g, "")
    .toLowerCase();
}

/** Singular si n === 1, si no plural: `plural(1, "pago", "pagos")` → "pago". */
export const plural = (n: number, singular: string, pluralForma: string) => (n === 1 ? singular : pluralForma);

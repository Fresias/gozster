import { claveDia, ZONA_GIMNASIO } from "@/lib/clases";

const MS_DIA = 86_400_000;
const SOLO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Día de calendario "YYYY-MM-DD" en hora del gimnasio (America/Argentina/Buenos_Aires).
 * Una fecha sin hora ("2026-12-03", p. ej. un vencimiento) ya es un día de calendario y se
 * toma tal cual; un instante se convierte a ART. Devuelve null si no es una fecha válida.
 */
export function fechaCalendarioAr(fecha: string | Date): string | null {
  if (typeof fecha === "string" && SOLO_FECHA.test(fecha)) return fecha;
  const d = new Date(fecha);
  if (Number.isNaN(d.getTime())) return null;
  return claveDia(d);
}

/**
 * Días de calendario ART transcurridos entre `fecha` y `ahora` (0 = hoy, 1 = ayer,
 * negativo = futuro). Cuenta cambios de fecha, no bloques de 24 h: una sesión del 03/12
 * a las 22:00 vista el 04/12 a las 10:00 es "ayer" (1), aunque pasaron menos de 24 h.
 */
export function diasCalendarioAr(fecha: string | Date, ahora: Date = new Date()): number | null {
  const desde = fechaCalendarioAr(fecha);
  const hasta = fechaCalendarioAr(ahora);
  if (!desde || !hasta) return null;
  return Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / MS_DIA);
}

/** Mes en curso en ART en formato corto, sin punto: "dic", "ene". */
export function etiquetaMesCortoAr(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("es-AR", { month: "short", timeZone: ZONA_GIMNASIO })
    .format(ahora)
    .replace(/\.$/, "");
}

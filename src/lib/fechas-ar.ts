import { claveDia, ZONA_GIMNASIO } from "@/lib/hora-gimnasio";

const MS_DIA = 86_400_000;
const RE_FECHA_SOLO_DIA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Normaliza un instante ISO, fecha civil "YYYY-MM-DD" o Date a la fecha civil
 * "YYYY-MM-DD" en `America/Argentina/Buenos_Aires`.
 * Las cadenas solo-día ("YYYY-MM-DD") se preservan tal cual para evitar desplazamientos UTC-3.
 */
export function fechaCivilAr(fecha: string | Date): string | null {
  if (typeof fecha === "string") {
    const trimmed = fecha.trim();
    if (!trimmed) return null;
    if (RE_FECHA_SOLO_DIA.test(trimmed)) return trimmed;
    const d = new Date(trimmed);
    if (Number.isNaN(d.getTime())) return null;
    return claveDia(d);
  }
  if (Number.isNaN(fecha.getTime())) return null;
  return claveDia(fecha);
}

/**
 * Diferencia en días calendario entre `fecha` y `ahora` según el calendario civil
 * de `America/Argentina/Buenos_Aires` (positivo si `fecha` es anterior a `ahora`).
 */
export function diasCalendarioAr(
  fecha: string | Date | undefined | null,
  ahora: Date = new Date(),
): number | null {
  if (!fecha) return null;
  const diaFecha = fechaCivilAr(fecha);
  const diaAhora = fechaCivilAr(ahora);
  if (!diaFecha || !diaAhora) return null;
  const msFecha = Date.parse(`${diaFecha}T12:00:00Z`);
  const msAhora = Date.parse(`${diaAhora}T12:00:00Z`);
  return Math.round((msAhora - msFecha) / MS_DIA);
}

/**
 * Etiqueta de recencia de entrenamiento ("Hoy", "Ayer", "Hace N días") en calendario ART.
 */
export function etiquetaRecenciaEntrenoAr(
  fecha: string | Date,
  ahora: Date = new Date(),
): { dias: number; texto: string } | null {
  const diff = diasCalendarioAr(fecha, ahora);
  if (diff === null) return null;
  const dias = Math.max(0, diff);
  const texto = dias === 0 ? "Hoy" : dias === 1 ? "Ayer" : `Hace ${dias} días`;
  return { dias, texto };
}

/**
 * "Hoy, 10:45" · "Ayer, 18:30" · "Hace 5 días" en calendario y hora ART.
 * Si `fecha` no contiene una fecha ISO se devuelve tal cual.
 */
export function tiempoRelativoAr(
  fecha: string | undefined,
  ahora: Date = new Date(),
): string {
  if (!fecha) return "Hoy";
  const trimmed = fecha.trim();
  if (!/\d{4}-\d{2}-\d{2}/.test(trimmed)) return fecha;
  const dias = diasCalendarioAr(trimmed, ahora);
  if (dias === null) return fecha;
  const hora = trimmed.includes("T")
    ? new Intl.DateTimeFormat("es-AR", {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
        timeZone: ZONA_GIMNASIO,
      }).format(new Date(trimmed))
    : null;
  if (dias <= 0) return hora ? `Hoy, ${hora}` : "Hoy";
  if (dias === 1) return hora ? `Ayer, ${hora}` : "Ayer";
  return `Hace ${dias} días`;
}

/**
 * Abreviatura del mes en curso en `America/Argentina/Buenos_Aires` (ej. "dic", "nov", "ene").
 */
export function mesCortoAr(ahora: Date = new Date()): string {
  return new Intl.DateTimeFormat("es-AR", {
    month: "short",
    timeZone: ZONA_GIMNASIO,
  })
    .format(ahora)
    .replace(/\.$/, "")
    .toLowerCase();
}

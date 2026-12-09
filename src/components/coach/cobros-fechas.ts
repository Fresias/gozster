/**
 * Fechas de Cobros en zona horaria fija America/Argentina/Buenos_Aires.
 * Mismo resultado en SSR (UTC) y CSR (hora local) → sin React #418.
 */
export const TZ_AR = "America/Argentina/Buenos_Aires";

/** YYYY-MM-DD del día actual en hora Argentina. */
export function hoyIsoAR(ahora: Date = new Date()): string {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ_AR,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(ahora);
  return p;
}

/** "3 dic" en hora Argentina; devuelve el input si no es una fecha válida. */
export function fechaCortaPagoAR(iso: string): string {
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return iso;
  const dia = new Intl.DateTimeFormat("es-AR", { timeZone: TZ_AR, day: "numeric" }).format(f);
  const mes = new Intl.DateTimeFormat("es-AR", { timeZone: TZ_AR, month: "short" })
    .format(f)
    .replace(".", "");
  return `${dia} ${mes}`;
}

/** "Diciembre 2026" en hora Argentina. */
export function tituloMesAR(ahora: Date = new Date()): string {
  const t = new Intl.DateTimeFormat("es-AR", {
    timeZone: TZ_AR,
    month: "long",
    year: "numeric",
  }).format(ahora);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Fecha y hora del comprobante en hora Argentina. */
export function fechaHoraAR(iso: string): string {
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return iso;
  return f.toLocaleString("es-AR", { timeZone: TZ_AR });
}

/** Predicado único de cobro vencido. Disjunto de "por vencer". */
export function esCobroVencido(
  c: { estado: string; fechaVencimiento?: string | null },
  hoyIso: string,
): boolean {
  if (c.estado === "PAGADO") return false;
  if (c.estado === "VENCIDO") return true;
  return Boolean(c.fechaVencimiento) && (c.fechaVencimiento as string) < hoyIso;
}

/** "Por vencer": PENDIENTE que todavía no venció. */
export function esCobroPorVencer(
  c: { estado: string; fechaVencimiento?: string | null },
  hoyIso: string,
): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

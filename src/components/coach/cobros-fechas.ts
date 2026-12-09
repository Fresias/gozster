/**
 * Helpers puros de fecha/estado para Cobros. Todo se formatea en la zona
 * horaria de Argentina para que SSR (UTC) y CSR (hora local) rendericen igual
 * (evita React #418) y para que "hoy" no salte de día a las 21:00 ART.
 */
const TZ = "America/Argentina/Buenos_Aires";

const fmtIso = new Intl.DateTimeFormat("en-CA", {
  timeZone: TZ,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const fmtDiaCorto = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, day: "numeric", month: "short" });
const fmtMes = new Intl.DateTimeFormat("es-AR", { timeZone: TZ, month: "long", year: "numeric" });
const fmtFechaHora = new Intl.DateTimeFormat("es-AR", {
  timeZone: TZ,
  dateStyle: "short",
  timeStyle: "medium",
});

/** YYYY-MM-DD de `ahora` en hora Argentina. */
export function hoyIsoAR(ahora: Date = new Date()): string {
  return fmtIso.format(ahora);
}

/** "3 dic" en hora Argentina; devuelve el input si no es una fecha válida. */
export function fechaCortaPagoAR(iso: string): string {
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return iso;
  const partes = fmtDiaCorto.formatToParts(f);
  const dia = partes.find((p) => p.type === "day")?.value ?? "";
  const mes = (partes.find((p) => p.type === "month")?.value ?? "").replace(".", "");
  return `${dia} ${mes}`;
}

/** "Diciembre 2026" en hora Argentina. */
export function tituloMesAR(ahora: Date = new Date()): string {
  const t = fmtMes.format(ahora);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

export function fechaHoraAR(iso: string): string {
  const f = new Date(iso);
  return Number.isNaN(f.getTime()) ? iso : fmtFechaHora.format(f);
}

interface CobroVencible {
  estado: string;
  fechaVencimiento: string;
}

/** Predicado único de "vencido": excluye siempre a los PAGADO. */
export function esCobroVencido(c: CobroVencible, hoyIso: string): boolean {
  if (c.estado === "PAGADO") return false;
  return c.estado === "VENCIDO" || (Boolean(c.fechaVencimiento) && c.fechaVencimiento < hoyIso);
}

/** "Por vencer": PENDIENTE que no está vencido (disjunto de esCobroVencido). */
export function esCobroPorVencer(c: CobroVencible, hoyIso: string): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

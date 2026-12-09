import { claveDia } from "@/lib/clases";
import type { KpisNegocio } from "@/lib/kpis-negocio";

/**
 * Fechas y KPIs de Cobros (GOZS-1102).
 * Todo se calcula en hora del gimnasio para que SSR (UTC) y CSR (ART) rendericen
 * el mismo texto (sin React #418) y una cuota que vence hoy no aparezca "ayer" a la noche.
 */
export const ZONA_HORARIA_GIMNASIO = "America/Argentina/Buenos_Aires";

/** "YYYY-MM-DD" de hoy en hora del gimnasio. */
export function hoyIsoGimnasio(ahora: Date = new Date()): string {
  return claveDia(ahora);
}

/** "YYYY-MM-DD" de mañana en hora del gimnasio (mínimo de vigencia de un plan). */
export function mananaIsoGimnasio(ahora: Date = new Date()): string {
  const [anio, mes, dia] = hoyIsoGimnasio(ahora).split("-").map(Number);
  return new Date(Date.UTC(anio!, mes! - 1, dia! + 1)).toISOString().slice(0, 10);
}

type CobroFechado = { estado: string; fechaVencimiento: string };

/** Único predicado de "vencido": tabla, tabs, orden y badges lo comparten. */
export function esCobroVencido(c: CobroFechado, hoyIso: string): boolean {
  if (c.estado === "PAGADO") return false;
  if (c.estado === "VENCIDO") return true;
  return Boolean(c.fechaVencimiento) && c.fechaVencimiento.slice(0, 10) < hoyIso;
}

/** "Por vencer": pendiente y no vencido. Disjunto de `esCobroVencido`. */
export function esCobroPorVencer(c: CobroFechado, hoyIso: string): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

/** Una fecha sin hora ("YYYY-MM-DD") es un día calendario: se fija a mediodía UTC para no correrla de día. */
function aInstante(iso: string): Date {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T12:00:00Z`) : new Date(iso);
}

const formatoDiaMes = new Intl.DateTimeFormat("es-AR", {
  timeZone: ZONA_HORARIA_GIMNASIO,
  day: "numeric",
  month: "short",
});

const formatoMesAnio = new Intl.DateTimeFormat("es-AR", {
  timeZone: ZONA_HORARIA_GIMNASIO,
  month: "long",
  year: "numeric",
});

const formatoFechaHora = new Intl.DateTimeFormat("es-AR", {
  timeZone: ZONA_HORARIA_GIMNASIO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const formatoFecha = new Intl.DateTimeFormat("es-AR", {
  timeZone: ZONA_HORARIA_GIMNASIO,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

/** "3 dic" en hora del gimnasio. */
export function fechaCortaPago(iso: string): string {
  const f = aInstante(iso);
  if (Number.isNaN(f.getTime())) return iso;
  const partes = formatoDiaMes.formatToParts(f);
  const dia = partes.find((p) => p.type === "day")?.value ?? "";
  const mes = (partes.find((p) => p.type === "month")?.value ?? "").replace(".", "");
  return `${dia} ${mes}`;
}

/** "Diciembre de 2026" en hora del gimnasio. */
export function tituloMesGimnasio(ahora: Date = new Date()): string {
  const t = formatoMesAnio.format(ahora);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Fecha (y hora si la trae) del comprobante en hora del gimnasio. */
export function fechaHoraPago(iso: string): string {
  const f = aInstante(iso);
  if (Number.isNaN(f.getTime())) return iso;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? formatoFecha.format(f) : formatoFechaHora.format(f);
}

export interface KpisCobrosLocales {
  ingresosMes: number;
  cobranzaPendiente: number;
  cobranzaVencida: number;
  tasaCobranzaPct: number;
  alumnosAlDia: number;
  alumnosMorosos: number;
}

export interface DeltasOptimistas {
  cobrado: number;
  porCobrar: number;
  vencido: number;
  alumnosAlDia: number;
  alumnosMorosos: number;
}

export interface KpisCobrosVisibles {
  cobrado: number;
  porCobrar: number;
  vencido: number;
  tasaCobroPct: number;
  alumnosAlDia: number;
  alumnosMorosos: number;
}

/**
 * KPIs de la cabecera. Si el servidor trajo montos (ADMIN) se usan con deltas optimistas;
 * si no (ENTRENADOR: `cobrado === null`) se usan los KPIs locales de los cobros visibles por RLS,
 * que el store recalcula tras `registrar_pago`.
 */
export function resolverKpisCobros(
  propKpis: KpisNegocio | undefined | null,
  locales: KpisCobrosLocales,
  deltas: DeltasOptimistas,
): KpisCobrosVisibles {
  if (!propKpis || propKpis.cobrado === null) {
    return {
      cobrado: locales.ingresosMes,
      porCobrar: locales.cobranzaPendiente,
      vencido: locales.cobranzaVencida,
      tasaCobroPct: locales.tasaCobranzaPct,
      alumnosAlDia: locales.alumnosAlDia,
      alumnosMorosos: locales.alumnosMorosos,
    };
  }
  const cobrado = propKpis.cobrado + deltas.cobrado;
  const porCobrar = Math.max(0, (propKpis.porCobrar ?? 0) - deltas.porCobrar);
  const vencido = Math.max(0, (propKpis.vencido ?? 0) - deltas.vencido);
  return {
    cobrado,
    porCobrar,
    vencido,
    tasaCobroPct: Math.round((cobrado / Math.max(1, cobrado + porCobrar + vencido)) * 100),
    alumnosAlDia: (propKpis.alumnos_al_dia ?? propKpis.alumnosAlDia ?? 0) + deltas.alumnosAlDia,
    alumnosMorosos: Math.max(
      0,
      (propKpis.alumnos_morosos ?? propKpis.alumnosMorosos ?? 0) - deltas.alumnosMorosos,
    ),
  };
}

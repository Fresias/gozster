import type { CobroItem } from "@/store/use-cobros-store";
import type { KpisNegocio } from "@/lib/kpis-negocio";

/**
 * Fechas y KPIs de Cobros en hora del gimnasio (America/Argentina/Buenos_Aires).
 * SSR (UTC) y CSR (hora local) producen el mismo texto: sin React #418 ni "ayer" nocturno.
 */
export const ZONA_COBROS = "America/Argentina/Buenos_Aires";

const fmtIso = new Intl.DateTimeFormat("en-CA", {
  timeZone: ZONA_COBROS,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const fmtDia = new Intl.DateTimeFormat("es-AR", { timeZone: ZONA_COBROS, day: "numeric" });
const fmtMesCorto = new Intl.DateTimeFormat("es-AR", { timeZone: ZONA_COBROS, month: "short" });
const fmtMesAnio = new Intl.DateTimeFormat("es-AR", { timeZone: ZONA_COBROS, month: "long", year: "numeric" });
const fmtFechaHora = new Intl.DateTimeFormat("es-AR", {
  timeZone: ZONA_COBROS,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

/** `YYYY-MM-DD` del día calendario en Argentina. */
export function hoyIsoAR(ahora: Date = new Date()): string {
  return fmtIso.format(ahora);
}

/** `YYYY-MM-DD` de mañana en Argentina (mínimo de vigencia futura de un plan). */
export function mananaIsoAR(ahora: Date = new Date()): string {
  const [y, m, d] = hoyIsoAR(ahora).split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** "3 dic" en hora AR; devuelve la entrada si no es una fecha válida. */
export function fechaCortaPagoAR(iso: string): string {
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return iso;
  return `${fmtDia.format(f)} ${fmtMesCorto.format(f).replace(".", "")}`;
}

/** "Diciembre de 2026" en hora AR. */
export function tituloMesAR(ahora: Date = new Date()): string {
  const t = fmtMesAnio.format(ahora);
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Fecha y hora del comprobante en hora AR. */
export function fechaHoraAR(iso: string): string {
  const f = new Date(iso);
  if (Number.isNaN(f.getTime())) return iso;
  return fmtFechaHora.format(f);
}

type CobroEstadoFecha = Pick<CobroItem, "estado" | "fechaVencimiento">;

/** Predicado único de "Vencidos": estado VENCIDO o no pagado con vencimiento anterior a hoy (AR). */
export function esCobroVencido(c: CobroEstadoFecha, hoyIso: string): boolean {
  if (c.estado === "VENCIDO") return true;
  if (c.estado === "PAGADO") return false;
  return Boolean(c.fechaVencimiento) && c.fechaVencimiento.slice(0, 10) < hoyIso;
}

/** "Por vencer": PENDIENTE que todavía no venció. Disjunto con `esCobroVencido`. */
export function esCobroPorVencer(c: CobroEstadoFecha, hoyIso: string): boolean {
  return c.estado === "PENDIENTE" && !esCobroVencido(c, hoyIso);
}

export type KpisCobrosLocales = {
  ingresosMes: number;
  cobranzaPendiente: number;
  cobranzaVencida: number;
  alumnosMorosos: number;
  alumnosAlDia: number;
  totalCobros: number;
  tasaCobranzaPct: number;
  totalDescuentos: number;
  cobrosConDescuento: number;
};

type CobroKpi = Pick<
  CobroItem,
  "estado" | "fechaVencimiento" | "monto" | "montoLista" | "descuento" | "ultimoPago"
>;

/** KPIs derivados de los cobros visibles (ya filtrados por RLS / acceso financiero). */
export function calcularKpisCobrosLocales(cobros: readonly CobroKpi[], hoyIso: string): KpisCobrosLocales {
  let ingresosMes = 0;
  let cobranzaPendiente = 0;
  let cobranzaVencida = 0;
  let alumnosMorosos = 0;
  let alumnosAlDia = 0;
  let totalDescuentos = 0;
  let cobrosConDescuento = 0;
  for (const item of cobros) {
    const tieneDescuento =
      (item.montoLista && item.monto < item.montoLista) ||
      (item.ultimoPago?.montoLista && item.ultimoPago.monto < item.ultimoPago.montoLista) ||
      Boolean(item.descuento && item.descuento > 0) ||
      Boolean(item.ultimoPago?.descuento && item.ultimoPago.descuento > 0);
    if (tieneDescuento) {
      cobrosConDescuento++;
      totalDescuentos +=
        item.descuento ??
        (item.montoLista && item.montoLista > item.monto
          ? item.montoLista - item.monto
          : (item.ultimoPago?.descuento ?? 0));
    }
    if (item.estado === "PAGADO") {
      ingresosMes += item.ultimoPago?.monto ?? item.monto;
      alumnosAlDia++;
    } else if (esCobroVencido(item, hoyIso)) {
      cobranzaVencida += item.monto;
      alumnosMorosos++;
    } else if (item.estado === "PENDIENTE") {
      cobranzaPendiente += item.monto;
      alumnosAlDia++;
    }
  }
  const totalEsperado = ingresosMes + cobranzaPendiente + cobranzaVencida;
  return {
    ingresosMes,
    cobranzaPendiente,
    cobranzaVencida,
    alumnosMorosos,
    alumnosAlDia,
    totalCobros: cobros.length,
    tasaCobranzaPct: totalEsperado > 0 ? Math.round((ingresosMes / totalEsperado) * 100) : 0,
    totalDescuentos,
    cobrosConDescuento,
  };
}

export type DeltasOptimistas = {
  cobrado: number;
  porCobrar: number;
  vencido: number;
  alumnosAlDia: number;
  alumnosMorosos: number;
};

export type KpisCobrosVisibles = {
  cobrado: number;
  porCobrar: number;
  vencido: number;
  tasaCobroPct: number;
  alumnosAlDia: number;
  alumnosMorosos: number;
};

/**
 * Elige la fuente de los 4 KPIs. `propKpis` del servidor (ADMIN) manda con sus deltas optimistas;
 * si no trae montos (`cobrado === null`, ENTRENADOR) se usan los KPIs locales de los cobros visibles,
 * que ya reflejan `registrar_pago` porque se recalculan desde el store.
 */
export function resolverKpisCobros(
  propKpis: KpisNegocio | null | undefined,
  locales: KpisCobrosLocales,
  deltas: DeltasOptimistas,
): KpisCobrosVisibles {
  if (!propKpis || propKpis.cobrado === null || propKpis.cobrado === undefined) {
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

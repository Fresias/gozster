import * as React from "react";
import { esCobroPorVencer } from "@/lib/cobros-formato";
import type { IngresosMensuales } from "@/lib/kpi-anual";
import {
  cobradoEnRangoDesdeIngresos,
  rangoPeriodoCobros,
  totalCobradoEnRango,
  type KpisNegocio,
  type PeriodoCobros,
} from "@/lib/kpis-negocio";
import { esCobroVencido, type CobroItem } from "@/store/use-cobros-store";

/** Lo registrado en esta visita, que los KPIs del servidor todavía no traen. */
export interface DeltasOptimistas {
  cobrado: number;
  vencido: number;
  porCobrar: number;
  alumnosAlDia: number;
}

interface OpcionesKpisCobros {
  cobros: CobroItem[];
  hoyIso: string;
  periodo: PeriodoCobros;
  kpisServidor: KpisNegocio | undefined;
  deltas: DeltasOptimistas;
  pagosHistorial: Parameters<typeof totalCobradoEnRango>[0] | undefined;
  ingresosMensuales: { datos: IngresosMensuales } | null | undefined;
  pagosIncompletos: boolean;
}

/** Cifras de las tarjetas de Cobros: las del servidor si vinieron, o las calculadas con las cuotas a la vista. */
export function useKpisCobros({
  cobros,
  hoyIso,
  periodo,
  kpisServidor,
  deltas,
  pagosHistorial,
  ingresosMensuales,
  pagosIncompletos,
}: OpcionesKpisCobros) {
  const kpis = React.useMemo(() => {
    let ingresosMes = 0;
    let cobranzaPendiente = 0;
    let cobranzaVencida = 0;
    const alumnosMorososSet = new Set<string>();
    const alumnosPagadosSet = new Set<string>();
    const alumnosConImpagoSet = new Set<string>();
    let totalDescuentos = 0;
    let cobrosConDescuento = 0;
    for (const item of cobros) {
      const monto = item.ultimoPago?.monto ?? item.monto;
      const tieneDescuento =
        (item.montoLista && item.monto < item.montoLista) ||
        (item.ultimoPago?.montoLista && item.ultimoPago.monto < item.ultimoPago.montoLista) ||
        Boolean(item.descuento && item.descuento > 0) ||
        Boolean(item.ultimoPago?.descuento && item.ultimoPago.descuento > 0);
      if (tieneDescuento) {
        cobrosConDescuento++;
        totalDescuentos +=
          item.descuento ??
          (item.montoLista && item.montoLista > item.monto ? item.montoLista - item.monto : (item.ultimoPago?.descuento ?? 0));
      }
      if (item.estado === "PAGADO") {
        ingresosMes += monto;
        alumnosPagadosSet.add(item.alumnoId);
      } else if (esCobroVencido(item, hoyIso)) {
        cobranzaVencida += item.monto;
        alumnosMorososSet.add(item.alumnoId);
        alumnosConImpagoSet.add(item.alumnoId);
      } else if (esCobroPorVencer(item, hoyIso)) {
        cobranzaPendiente += item.monto;
        alumnosConImpagoSet.add(item.alumnoId);
      }
    }
    let alumnosAlDia = 0;
    for (const id of alumnosPagadosSet) {
      if (!alumnosConImpagoSet.has(id)) alumnosAlDia++;
    }
    const alumnosMorosos = alumnosMorososSet.size;
    return {
      ingresosMes,
      cobranzaPendiente,
      cobranzaVencida,
      alumnosMorosos,
      alumnosAlDia,
      totalCobros: cobros.length,
      totalDescuentos,
      cobrosConDescuento,
    };
  }, [cobros, hoyIso]);
  const cantPagosMes = cobros.filter((c) => c.estado === "PAGADO").length;
  // OPT-12: con el agregado del servidor, semana suma sus días y trimestre sus meses, más los pagos de la sesión.
  const cobradoPeriodo = React.useMemo(() => {
    if (periodo === "mes") return null;
    const rango = rangoPeriodoCobros(periodo);
    return ingresosMensuales
      ? cobradoEnRangoDesdeIngresos(ingresosMensuales.datos, rango, periodo === "semana" ? "dia" : "mes", pagosHistorial ?? [])
      : totalCobradoEnRango(pagosHistorial ?? [], rango);
  }, [periodo, pagosHistorial, ingresosMensuales]);
  const cantCuotasPorVencer = cobros.filter((c) => esCobroPorVencer(c, hoyIso)).length;
  const usarPropKpis = kpisServidor != null && kpisServidor.cobrado !== null;
  const cobradoMesValor =
    (usarPropKpis ? (kpisServidor.cobrado ?? 0) : kpis.ingresosMes) +
    (usarPropKpis ? deltas.cobrado : 0);
  const cobradoValor = cobradoPeriodo ? cobradoPeriodo.total : cobradoMesValor;
  // Sin el agregado de ingresos, la suma de semana/trimestre sería parcial (GOZS-1446, OPT-12).
  const cobradoPeriodoCargando = cobradoPeriodo !== null && pagosIncompletos;
  const cantPagosPeriodo = cobradoPeriodo ? cobradoPeriodo.cantidad : cantPagosMes;
  const textoPeriodo =
    periodo === "semana" ? "esta semana" : periodo === "trimestre" ? "en los últimos 3 meses" : "este mes";
  const porCobrarValor = Math.max(
    0,
    (usarPropKpis ? (kpisServidor.porCobrar ?? 0) : kpis.cobranzaPendiente) -
      (usarPropKpis ? deltas.porCobrar : 0)
  );
  const vencidoValor = Math.max(
    0,
    (usarPropKpis ? (kpisServidor.vencido ?? 0) : kpis.cobranzaVencida) -
      (usarPropKpis ? deltas.vencido : 0)
  );
  // Tasa de cobro en montos: cobrado / (cobrado + por cobrar + vencido). La leyenda dice esos
  // mismos montos (GOZS-1423), no una cuenta de contratos que podía contradecir el porcentaje.
  // GOZS-1496: siempre sobre el mes; por cobrar y vencido son el estado de hoy, no del período.
  const facturadoValor = cobradoMesValor + porCobrarValor + vencidoValor;
  const tasaCobroPctValor = facturadoValor > 0 ? Math.round((cobradoMesValor / facturadoValor) * 100) : 0;
  const alumnosAlDiaValor =
    (usarPropKpis ? (kpisServidor.alumnos_al_dia ?? kpisServidor.alumnosAlDia ?? 0) : kpis.alumnosAlDia) +
    (usarPropKpis ? deltas.alumnosAlDia : 0);
  // Mismos alumnos que las filas «Vencido» de la tabla (GOZS-1423).
  const alumnosMorososValor = kpis.alumnosMorosos;

  return {
    cobradoValor,
    cobradoPeriodoCargando,
    cantPagosPeriodo,
    textoPeriodo,
    porCobrarValor,
    cantCuotasPorVencer,
    vencidoValor,
    alumnosMorososValor,
    tasaCobroPctValor,
    cobradoMesValor,
    facturadoValor,
    alumnosAlDiaValor,
    totalDescuentos: kpis.totalDescuentos,
  };
}

export type IndicadoresCobros = ReturnType<typeof useKpisCobros>;

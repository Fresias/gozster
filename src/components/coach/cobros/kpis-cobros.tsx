import * as React from "react";
import type { IndicadoresCobros } from "@/components/coach/cobros/use-kpis-cobros";
import { StudioButton, StudioKpi } from "@/components/coach/glass";
import { MontoOculto } from "@/components/coach/monto-oculto";
import { fechaDiaMes } from "@/lib/fechas-ar";
import { formatearPorcentaje } from "@/lib/formato";

export interface KpisCobrosProps {
  indicadores: IndicadoresCobros;
  /** GOZS-1412: sin permiso financiero cada monto se muestra como ***. */
  ocultarMontos: boolean;
  /** GOZS-1609: las tarjetas ya estaban a la vista; sin repetir su animación de entrada. */
  yaPintados: boolean;
  formatearDinero: (monto: number) => string;
  onVerAnio: () => void;
}

/** Sin permiso la base no informa cuotas: una cuenta sería un cero falso. */
const SIN_PERMISO = "Sin permiso para verlo";
/** El servidor también suma contratos viejos que nunca tuvieron una cuota. */
const SIN_CUOTAS = "En contratos sin cuotas cargadas";

/** KPIs con la misma tarjeta que Inicio (K5): rótulo, cifra y detalle. */
export function KpisCobros({
  indicadores,
  ocultarMontos,
  yaPintados,
  formatearDinero,
  onVerAnio,
}: KpisCobrosProps): React.JSX.Element {
  const {
    cobradoValor,
    cobradoPeriodoCargando,
    cantPagosPeriodo,
    textoPeriodo,
    porCobrarValor,
    cantCuotasPorVencer,
    porCobrarHasta,
    vencidoValor,
    alumnosMorososValor,
    porCobrarEnLista,
    vencidoEnLista,
    vencidoInactivos,
    inactivosMorosos,
    tasaCobroPctValor,
    facturadoValor,
    alumnosAlDiaValor,
  } = indicadores;

  // Más de un peso de diferencia: no es redondeo.
  const noCierra = (monto: number, enLista: number) =>
    enLista > 0 && Math.abs(monto - enLista) > 1 ? <div>Las cuotas de la lista suman {formatearDinero(enLista)}</div> : null;

  return (
    <div className={yaPintados ? "s-grilla-kpi [&>*]:!animate-none" : "s-grilla-kpi"} data-testid="cobros-kpis" suppressHydrationWarning>
      <StudioKpi
        destacado
        label="Cobrado"
        valueTestId="kpi-ingresos-mes"
        value={
          <span suppressHydrationWarning aria-busy={cobradoPeriodoCargando || undefined}>
            {ocultarMontos ? <MontoOculto testId="cobros-cobrado-oculto" /> : cobradoPeriodoCargando ? "…" : formatearDinero(cobradoValor)}
          </span>
        }
        subtitle={
          // Sin «·» entre el texto y el enlace: al partirse, el separador quedaba colgando (GOZS-1282).
          <span className="flex flex-wrap items-center gap-x-2">
            <span>
              {ocultarMontos
                ? SIN_PERMISO
                : cobradoPeriodoCargando
                ? "Cargando pagos…"
                : `${cantPagosPeriodo} ${cantPagosPeriodo === 1 ? "pago" : "pagos"} ${textoPeriodo}`}
            </span>
            <StudioButton
              type="button"
              variant="link"
              size="sm"
              onClick={onVerAnio}
              data-testid="btn-abrir-kpi-anual"
              aria-label="Ver KPI anual"
            >
              <span data-testid="abrir-kpi-anual">ver año</span>
              <span data-testid="kpi-anual-trigger" className="sr-only"> anual</span>
            </StudioButton>
          </span>
        }
      />

      <StudioKpi
        label="Por cobrar"
        valueTestId="kpi-cobranza-pendiente"
        value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-por-cobrar-oculto" /> : formatearDinero(porCobrarValor)}</span>}
        subtitle={
          ocultarMontos ? SIN_PERMISO : <>
            {porCobrarValor > 0 && cantCuotasPorVencer === 0
              ? SIN_CUOTAS
              : `${cantCuotasPorVencer} ${cantCuotasPorVencer === 1 ? "cuota próxima" : "cuotas próximas"} a vencer, hasta el ${fechaDiaMes(porCobrarHasta)}`}
            {noCierra(porCobrarValor, porCobrarEnLista)}
          </>
        }
      />

      <StudioKpi
        label="Cuotas vencidas"
        tone="danger"
        valueTestId="kpi-vencido"
        value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-vencido-oculto" /> : formatearDinero(vencidoValor)}</span>}
        subtitle={
          ocultarMontos ? SIN_PERMISO : <>
            <span data-testid="kpi-alumnos-morosos" suppressHydrationWarning>
              {vencidoValor > 0 && alumnosMorososValor === 0
                ? SIN_CUOTAS
                : `${alumnosMorososValor} ${alumnosMorososValor === 1 ? "alumno" : "alumnos"} con cuota vencida`}
            </span>
            {noCierra(vencidoValor, vencidoEnLista)}
            {inactivosMorosos > 0 ? (
              <div data-testid="kpi-vencido-inactivos">
                Aparte, {formatearDinero(vencidoInactivos)} de {inactivosMorosos} {inactivosMorosos === 1 ? "inactivo" : "inactivos"}
              </div>
            ) : null}
          </>
        }
      />

      <StudioKpi
        label="Tasa de cobro"
        valueTestId="kpi-tasa-cobranza"
        value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-tasa-oculta" /> : cobradoPeriodoCargando ? "…" : formatearPorcentaje(tasaCobroPctValor)}</span>}
        subtitle={
          <span suppressHydrationWarning>
            {ocultarMontos ? SIN_PERMISO : (
              <>
                {cobradoPeriodoCargando ? "…" : `${formatearDinero(cobradoValor)} de ${formatearDinero(facturadoValor)}`} facturado ·{" "}
                {alumnosAlDiaValor} {alumnosAlDiaValor === 1 ? "alumno" : "alumnos"} al día
              </>
            )}
          </span>
        }
      />
    </div>
  );
}

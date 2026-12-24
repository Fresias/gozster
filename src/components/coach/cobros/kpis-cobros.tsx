import * as React from "react";
import type { IndicadoresCobros } from "@/components/coach/cobros/use-kpis-cobros";
import { StudioButton, StudioKpi } from "@/components/coach/glass";
import { MontoOculto } from "@/components/coach/monto-oculto";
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
    vencidoValor,
    alumnosMorososValor,
    tasaCobroPctValor,
    cobradoMesValor,
    facturadoValor,
    alumnosAlDiaValor,
  } = indicadores;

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
              {cobradoPeriodoCargando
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
          <>
            {cantCuotasPorVencer} {cantCuotasPorVencer === 1 ? "cuota próxima" : "cuotas próximas"} a vencer
          </>
        }
      />

      <StudioKpi
        label="Cuotas vencidas"
        tone="danger"
        valueTestId="kpi-vencido"
        value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-vencido-oculto" /> : formatearDinero(vencidoValor)}</span>}
        subtitle={
          <span data-testid="kpi-alumnos-morosos" suppressHydrationWarning>
            {alumnosMorososValor} {alumnosMorososValor === 1 ? "alumno" : "alumnos"} con cuota vencida
          </span>
        }
      />

      <StudioKpi
        label="Tasa de cobro"
        valueTestId="kpi-tasa-cobranza"
        value={<span suppressHydrationWarning>{ocultarMontos ? <MontoOculto testId="cobros-tasa-oculta" /> : formatearPorcentaje(tasaCobroPctValor)}</span>}
        subtitle={
          <span suppressHydrationWarning>
            {formatearDinero(cobradoMesValor)} de {formatearDinero(facturadoValor)} facturado ·{" "}
            {alumnosAlDiaValor} {alumnosAlDiaValor === 1 ? "alumno" : "alumnos"} al día
          </span>
        }
      />
    </div>
  );
}

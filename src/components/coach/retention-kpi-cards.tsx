import * as React from "react";
import type { MetricasRetencion } from "@/store/use-coach-studio";
import { ChevronRight } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/skeleton";
import { StudioButton, StudioKpi } from "@/components/coach/glass";
import { cn } from "@/lib/utils";
import type { KpisNegocio, KpisNegocioDatos } from "@/lib/kpis-negocio";

export interface RetentionKpiCardsProps {
  metricas: MetricasRetencion;
  kpis?: KpisNegocio | KpisNegocioDatos;
  onAssignPlanClick: () => void;
  className?: string;
  /** GOZS-1408: los KPIs todavía no llegaron: hueco en lugar de una cifra que no es el dato. */
  cargando?: boolean;
}

/**
 * Banner Ejecutivo Compacto de Alumnos Activos (Studio v3 · L02-P24).
 * El indicador de siempre (`StudioKpi`) a lo ancho, con el bloque de advertencia suave (K12) a la derecha.
 */
export function RetentionKpiCards({
  metricas,
  kpis,
  onAssignPlanClick,
  className,
  cargando = false,
}: RetentionKpiCardsProps) {
  const cantActivasValor =
    kpis !== undefined
      ? (kpis.cantActivas ?? kpis.alumnos_activos ?? metricas.cantActivas)
      : metricas.cantActivas;
  const alumnosVigentesValor =
    kpis !== undefined
      ? (kpis.alumnos_al_dia ?? kpis.alumnosAlDia ?? null)
      : null;

  return (
    <StudioKpi
      testId="retention-executive-banner"
      label="Alumnos activos"
      className={cn("s-kpi--ancho", className)}
      value={
        cargando ? (
          <>
            <Skeleton shape="metric" className="h-8 w-16" data-testid="kpi-cargando" />
            <span className="sr-only">Cargando</span>
          </>
        ) : (
          <span data-testid="kpi-cant-activas">{cantActivasValor}</span>
        )
      }
      subtitle={
        <span data-testid="kpi-membresia-vigente">
          {alumnosVigentesValor !== null
            ? `en cartera · ${alumnosVigentesValor} con membresía vigente`
            : "con membresía vigente"}
        </span>
      }
    >
      {metricas.cantSinPlanEntrenamiento > 0 && (
        <div className="s-kpi__lado s-aviso s-aviso--aviso !flex !items-center justify-between gap-3 rounded-xl border border-warning-soft-border bg-warning-soft py-2 pl-3 pr-2">
          <span className="s-t-strong text-sm font-semibold text-warning-soft-foreground">
            <span className="tabular-nums">{metricas.cantSinPlanEntrenamiento}</span> sin rutina
          </span>
          <StudioButton
            type="button"
            variant="outline"
            size="sm"
            onClick={onAssignPlanClick}
            aria-label="Asignar rutina a alumnos sin rutina"
          >
            Asignar rutina
            <ChevronRight className="s-ic s-ic-16" aria-hidden="true" />
          </StudioButton>
        </div>
      )}
    </StudioKpi>
  );
}

import * as React from "react";
import type { MetricasRetencion } from "@/store/use-coach-studio";
import { Card } from "@/components/ui/card";
import { ChevronRight } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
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
 * Tarjeta K4 ancha con cifra `s-t-metric` y bloque de advertencia suave (K12) a la derecha.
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
    <Card
      data-testid="retention-executive-banner"
      className={cn(
        "flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between lg:p-5",
        className,
      )}
    >
      <div>
        <p className="s-t-body text-sm text-muted-foreground">Alumnos activos</p>
        <p className="mt-1 flex flex-wrap items-baseline gap-2">
          {cargando ? (
            <>
              {/* Dentro de un <p>: el hueco va en un span con las clases del Skeleton (un div rompe la hidratación). */}
              <span
                aria-hidden="true"
                data-testid="kpi-cargando"
                className="s-esq s-esq--cifra inline-block h-8 w-16 animate-pulse rounded-lg bg-muted/70"
              />
              <span className="sr-only">Cargando</span>
            </>
          ) : (
            <span
              data-testid="kpi-cant-activas"
              className="s-t-metric text-3xl font-semibold tabular-nums text-foreground"
            >
              {cantActivasValor}
            </span>
          )}
          <span
            data-testid="kpi-membresia-vigente"
            className="s-t-body text-sm text-muted-foreground"
          >
            {alumnosVigentesValor !== null
              ? `en cartera · ${alumnosVigentesValor} con membresía vigente`
              : "con membresía vigente"}
          </span>
        </p>
      </div>

      {metricas.cantSinPlanEntrenamiento > 0 && (
        <div className="s-aviso s-aviso--aviso flex items-center justify-between gap-3 rounded-2xl border border-warning-soft-border bg-warning-soft py-2 pl-3 pr-2">
          <span className="s-t-strong text-sm font-semibold text-warning-soft-foreground">
            <span className="tabular-nums">{metricas.cantSinPlanEntrenamiento}</span> sin rutina
          </span>
          <StudioButton
            type="button"
            variant="outline"
            size="sm"
            onClick={onAssignPlanClick}
            aria-label="Asignar rutina a alumnos sin plan"
          >
            Asignar rutina
            <ChevronRight className="s-ic s-ic-16" aria-hidden="true" />
          </StudioButton>
        </div>
      )}
    </Card>
  );
}

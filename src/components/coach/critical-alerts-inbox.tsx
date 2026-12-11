"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { ListRow } from "@/components/ui/list-row";
import { StatusBadge } from "@/components/ui/status-badge";
import { ChevronDown, ChevronRight } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import {
  getDemoCriticalAlerts,
  ordenarAlertasPorPrioridad,
  type CriticalAlert,
} from "@/components/coach/critical-alerts-data";
import { applyDemoEstados, useDemoAlertEstados } from "@/components/coach/critical-alerts-store";

export type {
  AlertaEstado,
  AlertaSeveridad,
  CriticalAlert,
} from "@/components/coach/critical-alerts-data";

export interface CriticalAlertsInboxProps {
  onSelectAlumno?: (alumnoId: string) => void;
  onQuickSwap?: (alert: CriticalAlert) => void;
}

/**
 * Bandeja de Alertas Críticas Compacta (Exclusiva Dolor Articular y Red Flags).
 * Permite gestionar el ciclo de vida del reporte (PENDIENTE, ATENDIDO, CERRADO),
 * con visualización destacada de severidad CRÍTICA y Síntomas de Alarma.
 */
export function CriticalAlertsInbox({
  onSelectAlumno,
  onQuickSwap,
}: CriticalAlertsInboxProps) {
  const [rawAlerts, setAlerts] = React.useState<CriticalAlert[]>([]);
  const demoEstados = useDemoAlertEstados((s) => s.estados);
  const alerts = applyDemoEstados(rawAlerts, demoEstados);
  const [isLoading, setIsLoading] = React.useState(false);
  const [isExpanded, setIsExpanded] = React.useState(false);
  // Degradado inferior: solo cuando la lista scrolleable tiene contenido oculto
  const listRef = React.useRef<HTMLDivElement>(null);
  const [hasHiddenBelow, setHasHiddenBelow] = React.useState(false);
  const updateHiddenBelow = React.useCallback(() => {
    const el = listRef.current;
    setHasHiddenBelow(!!el && el.scrollTop + el.clientHeight < el.scrollHeight - 1);
  }, []);

  React.useEffect(() => {
    setAlerts(getDemoCriticalAlerts());
    setIsLoading(false);
  }, []);

  const countPendientes = alerts.filter((a) => (a.estado || "PENDIENTE") === "PENDIENTE").length;
  const countAtendidos = alerts.filter((a) => a.estado === "ATENDIDO").length;
  const countCerrados = alerts.filter((a) => a.estado === "CERRADO" || a.estado === "RESUELTO").length;

  // Filtrado según la pestaña activa (estrictamente alertas rojas de dolor articular)
  const filteredAlerts = ordenarAlertasPorPrioridad(alerts).filter((a) => {
    if (a.type !== "DOLOR" && !(a.type === "DOLOR")) return false;
    const estado = a.estado || "PENDIENTE";
    return estado === "PENDIENTE" && a.type === "DOLOR";
  });

  React.useEffect(() => {
    updateHiddenBelow();
    window.addEventListener("resize", updateHiddenBelow);
    return () => window.removeEventListener("resize", updateHiddenBelow);
  }, [updateHiddenBelow, isExpanded, filteredAlerts.length]);

  if (alerts.length === 0 && !isLoading) return null;

  return (
    <Card
      className={`${
        "xl:absolute xl:inset-x-0 xl:top-0 xl:max-h-full flex flex-col"
      } border-danger-soft-border bg-danger-soft p-4 space-y-3`}
      data-testid="critical-alerts-inbox"
    >
      <StudioButton
        type="button"
        variant="ghost"
        onClick={() => setIsExpanded(!isExpanded)}
        aria-expanded={isExpanded}
        className="w-full min-h-12 flex items-center justify-between shrink-0 border-b border-danger-soft-border pb-2.5"
      >
        <span className="flex items-center gap-2.5">
          <StatusBadge variant="destructive" size="sm" className="tabular-nums">
            {countPendientes}
          </StatusBadge>
          <span className="s-t-strong text-sm font-semibold text-foreground">Bandeja de alertas críticas</span>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn("s-ic s-ic-16 text-muted-foreground transition-transform", isExpanded && "rotate-180")}
        />
      </StudioButton>

      {isExpanded && (
        <div className="relative min-h-0 flex flex-col">
        <div
          ref={listRef}
          onScroll={updateHiddenBelow}
          tabIndex={0}
          aria-label="Alertas pendientes"
          className="min-h-0 max-h-80 xl:max-h-none overflow-y-auto overscroll-contain divide-y divide-border"
          data-testid="alerts-compact-list"
        >
          {filteredAlerts.map((alert) => {
            const redFlag = alert.severidad === "CRITICA" || Boolean(alert.esSintomaAlarma);
            const etiqueta = redFlag
              ? "Síntoma de alarma"
              : alert.severidad === "BAJA"
              ? "Dolor leve"
              : "Dolor moderado";
            return (
              <ListRow
                key={alert.id}
                onClick={() => onSelectAlumno?.(alert.alumnoId)}
                data-testid={`alert-row-${alert.id}`}
                leading={
                  <StatusBadge variant={redFlag ? "destructive" : "warning"} size="sm">
                    {redFlag ? "Alto" : "Moderado"}
                  </StatusBadge>
                }
                title={
                  <span className="s-t-strong block truncate text-sm font-semibold text-foreground">
                    {alert.alumnoNombre}
                  </span>
                }
                detail={
                  <span
                    className={cn(
                      "s-t-sec block text-xs",
                      redFlag ? "s-c-error font-semibold" : "text-muted-foreground",
                    )}
                  >
                    {etiqueta}
                    {alert.zona ? ` · ${alert.zona}` : ""}
                  </span>
                }
                meta={<span className="s-t-sec shrink-0 text-xs text-subtle-foreground">{alert.fecha}</span>}
                trailing={<ChevronRight aria-hidden="true" className="s-ic s-ic-16 shrink-0 text-muted-foreground" />}
              />
            );
          })}
        </div>
        {hasHiddenBelow && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-card"
            data-testid="alerts-scroll-hint"
          />
        )}
        </div>
      )}
    </Card>
  );
}

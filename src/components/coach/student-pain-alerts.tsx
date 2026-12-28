"use client";

import * as React from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { ArrowRightLeft, Flag } from "@/components/ui/icons";
import {
  getDemoCriticalAlerts,
  persistAlertEstado,
  type AlertaEstado,
  type CriticalAlert,
} from "@/components/coach/critical-alerts-data";
import { applyDemoEstados, useDemoAlertEstados } from "@/components/coach/critical-alerts-store";

const ESTADOS: { value: AlertaEstado; label: string }[] = [
  { value: "PENDIENTE", label: "Pendiente" },
  { value: "ATENDIDO", label: "Atendido" },
  { value: "CERRADO", label: "Cerrado" },
];

const isPendiente = (a: CriticalAlert) => (a.estado || "PENDIENTE") === "PENDIENTE";

export interface StudentPainAlertsProps {
  alumnoId: string;
  onQuickSwap?: (alert: CriticalAlert) => void;
}

/** Sección "Alertas de dolor" de la ficha del alumno (dataset demo). */
export function StudentPainAlerts({ alumnoId, onQuickSwap }: StudentPainAlertsProps) {
  const [baseAlerts, setBaseAlerts] = React.useState<CriticalAlert[]>([]);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const { estados, setEstado } = useDemoAlertEstados();
  const alerts = applyDemoEstados(baseAlerts, estados);

  React.useEffect(() => {
    setBaseAlerts(getDemoCriticalAlerts().filter((a) => a.alumnoId === alumnoId));
  }, [alumnoId]);

  const handleUpdateStatus = async (alertId: string, nuevoEstado: AlertaEstado) => {
    const prevEstado =
      estados[alertId] ||
      baseAlerts.find((a) => a.id === alertId)?.estado ||
      "PENDIENTE";
    setErrorMsg(null);
    setEstado(alertId, nuevoEstado);
    const res = await persistAlertEstado(alertId, nuevoEstado);
    if (res && !res.ok) {
      setEstado(alertId, prevEstado);
      setErrorMsg("No pudimos guardar. Reintentá.");
    }
  };

  if (alerts.length === 0) return null;

  // Pendientes primero (orden estable entre el resto)
  const sorted = [...alerts].sort((a, b) => Number(isPendiente(b)) - Number(isPendiente(a)));

  return (
    <section
      className="s-card space-y-3 border border-danger-soft-border bg-danger-soft p-4"
      data-testid="student-pain-alerts"
    >
      <h3 className="s-t-strong text-foreground">Alertas de dolor</h3>
      {errorMsg && (
        <Alert variant="destructive">{errorMsg}</Alert>
      )}
      <div className="space-y-2">
        {sorted.map((alert) => {
          const isCritical = alert.severidad === "CRITICA" || alert.esSintomaAlarma;
          const estado = alert.estado || "PENDIENTE";
          return (
            <div
              key={alert.id}
              className={`s-bloque s-bloque--borde s-t-sec flex flex-col gap-3 ${
                isCritical ? "border-danger-soft-border bg-card" : "border-border bg-card"
              }`}
              data-testid={`student-pain-alert-${alert.id}`}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <span className="s-t-strong text-foreground">
                  {alert.ejercicioNombre} (Serie {alert.setNumber})
                </span>
                {alert.zona && (
                  <Badge variant="neutral">{alert.zona}</Badge>
                )}
                {alert.severidad && (
                  <Badge variant={isCritical ? "destructive" : "secondary"}>
                    Dolor {alert.severidad}
                  </Badge>
                )}
                <span className="s-t-sec tabular-nums text-subtle-foreground">{alert.fecha}</span>
              </div>

              <p className="s-t-body text-foreground">{alert.detalle}</p>

              {alert.sintomasAlarma && alert.sintomasAlarma.length > 0 && (
                <div className="s-t-sec flex flex-wrap items-center gap-2 s-bloque bg-danger-soft text-danger-soft-foreground">
                  <Flag className="s-ic s-ic-16" aria-hidden="true" />
                  <span className="s-t-strong">Síntomas de alarma:</span>
                  <span>{alert.sintomasAlarma.join(", ")}</span>
                </div>
              )}

              <div className="flex items-center gap-2 flex-wrap">
                {onQuickSwap && (
                  <StudioButton
                    plano
                    variant="default"
                    onClick={() => onQuickSwap(alert)}
                    data-testid={`student-quick-swap-btn-${alert.id}`}
                  >
                    <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                    Sustituir ejercicio
                  </StudioButton>
                )}
                <StudioTabs<AlertaEstado>
                  plano
                  size="md"
                  aria-label="Estado de la alerta"
                  value={(estado === "RESUELTO" ? "CERRADO" : estado) as AlertaEstado}
                  onChange={(v) => handleUpdateStatus(alert.id, v)}
                  options={ESTADOS.map((e) => ({
                    value: e.value,
                    label: e.label,
                    testId: `student-status-btn-${e.value.toLowerCase()}-${alert.id}`,
                  }))}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

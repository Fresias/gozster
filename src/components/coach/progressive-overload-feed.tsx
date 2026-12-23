import * as React from "react";
import type { AlertaSobrecargaProgresiva } from "@/store/use-coach-studio";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { BarChart3, Flame, Trophy, TrendingUp, WhatsApp } from "@/components/ui/icons";
import { StatusBadge } from "@/components/ui/status-badge";
import { StudioButton } from "@/components/coach/glass";
import { ActivityLabels } from "@/components/coach/activity-labels";
import type { LabelActividadItem } from "@/lib/alumno-actividades";

export interface ProgressiveOverloadFeedProps {
  alertas: AlertaSobrecargaProgresiva[];
  onSelectAlumno: (alumnoId: string) => void;
  onOpenHistoricalLoads: (alumnoId: string) => void;
  getLabelsAlumno?: (alumnoId: string) => LabelActividadItem[];
  className?: string;
}

/** Cierre del mensaje de WhatsApp: es texto del mensaje, no un ícono de la interfaz (I4). */
const CIERRE_MENSAJE = String.fromCodePoint(0x1f4aa, 0x1f680);

export type OverloadFilter = "ALL" | "RECORD_1RM" | "CARGA" | "VOLUMEN";

export function ProgressiveOverloadFeed({
  alertas,
  onSelectAlumno,
  onOpenHistoricalLoads,
  getLabelsAlumno,
  className,
}: ProgressiveOverloadFeedProps) {
  const [filter, setFilter] = React.useState<OverloadFilter>("ALL");

  const recordsCount = alertas.filter((a) => a.esNuevoRecord1RM).length;
  const loadCount = alertas.filter((a) => (a.deltaPesoKg ?? 0) > 0).length;
  const volumeCount = alertas.filter((a) => (a.deltaVolumenKg ?? 0) > 0).length;

  const filteredAlertas = alertas.filter((a) => {
    if (filter === "RECORD_1RM") return a.esNuevoRecord1RM;
    if (filter === "CARGA") return (a.deltaPesoKg ?? 0) > 0;
    if (filter === "VOLUMEN") return (a.deltaVolumenKg ?? 0) > 0;
    return true;
  });

  const getInitials = (name: string) =>
    name
      .split(" ")
      .map((part) => part[0])
      .slice(0, 2)
      .join("")
      .toUpperCase();

  const getWhatsAppCongratsUrl = (alerta: AlertaSobrecargaProgresiva) => {
    const primerNombre = alerta.alumnoNombre.split(" ")[0] ?? "Atleta";
    const deltaMsg = alerta.deltaPesoKg && alerta.deltaPesoKg > 0
      ? ` con un aumento de +${alerta.deltaPesoKg}kg (alcanzaste ${alerta.pesoMaxKg}kg)`
      : ` alcanzando ${alerta.pesoMaxKg}kg`;
    const recordMsg = alerta.esNuevoRecord1RM
      ? ` ¡Además lograste un NUEVO RÉCORD de 1RM estimado en ${alerta.mejor1rmEpley}kg!`
      : ` (1RM estimado: ${alerta.mejor1rmEpley}kg).`;

    const texto = `¡Felicitaciones ${primerNombre}! Detectamos una sobrecarga progresiva en ${alerta.ejercicioNombre}${deltaMsg}.${recordMsg} ¡A seguir metiéndole con todo! ${CIERRE_MENSAJE}`;
    return `https://wa.me/?text=${encodeURIComponent(texto)}`;
  };

  return (
    <div className={`space-y-4 ${className ?? ""}`} data-testid="progressive-overload-feed">
      {/* Header and Filter Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="s-t-title text-foreground">
              Feed de Alertas de Sobrecarga Progresiva
            </h2>
            <StatusBadge variant="success">Activo</StatusBadge>
          </div>
          <p className="s-t-sec mt-1 text-muted-foreground">
            Detección automática de progresión en cargas, volumen y estimación de 1RM (Epley / Brzycki).
          </p>
        </div>

        {/* Filter chips */}
        <div className="s-barra__filtros flex-wrap" role="toolbar" aria-label="Filtros de sobrecarga">
          <ChipButton count={alertas.length} pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>
            Todas
          </ChipButton>
          <ChipButton count={recordsCount}
            pressed={filter === "RECORD_1RM"}
            onClick={() => setFilter("RECORD_1RM")}
            icon={<Trophy className="s-ic s-ic-16" aria-hidden="true" />}
          >
            Récords 1RM
          </ChipButton>
          <ChipButton count={loadCount}
            pressed={filter === "CARGA"}
            onClick={() => setFilter("CARGA")}
            icon={<Flame className="s-ic s-ic-16" aria-hidden="true" />}
          >
            Carga
          </ChipButton>
          <ChipButton count={volumeCount}
            pressed={filter === "VOLUMEN"}
            onClick={() => setFilter("VOLUMEN")}
            icon={<TrendingUp className="s-ic s-ic-16" aria-hidden="true" />}
          >
            Volumen
          </ChipButton>
        </div>
      </div>

      {/* Feed List */}
      {filteredAlertas.length === 0 ? (
        <EmptyState
          data-testid="overload-empty-state"
          icon={<TrendingUp className="s-ic s-ic-24" />}
          title={
            alertas.length === 0
              ? "Sin alertas de sobrecarga progresiva"
              : "Sin sobrecargas con el filtro actual"
          }
          description={
            alertas.length === 0
              ? "Ningún alumno ha registrado incrementos en las cargas, volumen ni marcas de 1RM en el período seleccionado."
              : "No se registraron sobrecargas progresivas para la categoría seleccionada."
          }
          action={
            filter !== "ALL" ? (
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFilter("ALL")}
              >
                Restablecer filtros
              </StudioButton>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-3">
          {filteredAlertas.map((alerta) => {
            const fechaStr = new Date(alerta.fecha).toLocaleDateString("es-AR", {
              day: "numeric",
              month: "short",
              year: "numeric",
            });

            return (
              <Card
                key={alerta.id}
                data-testid={`alert-card-${alerta.id}`}
                className="w-full max-w-full space-y-3 overflow-hidden p-4 lg:p-5"
              >
                <div>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                      <Avatar size="lg" aria-hidden="true">
                        <AvatarFallback>{getInitials(alerta.alumnoNombre)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <Button variant="link" onClick={() => onSelectAlumno(alerta.alumnoId)}>
                            {alerta.alumnoNombre}
                          </Button>
                          {getLabelsAlumno && <ActivityLabels labels={getLabelsAlumno(alerta.alumnoId)} />}
                        </div>
                        <p className="s-t-sec text-muted-foreground">
                          {alerta.ejercicioNombre}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {alerta.esNuevoRecord1RM && (
                        <StatusBadge variant="warning" icon={<Trophy className="s-ic s-ic-16" aria-hidden="true" />}>
                          Nuevo Récord 1RM
                        </StatusBadge>
                      )}
                      {alerta.deltaPesoKg && alerta.deltaPesoKg > 0 && (
                        <StatusBadge variant="success" className="tabular-nums">+{alerta.deltaPesoKg} kg Carga</StatusBadge>
                      )}
                      {alerta.deltaVolumenKg && alerta.deltaVolumenKg > 0 && (
                        <Badge variant="neutral" className="tabular-nums">+{alerta.deltaVolumenKg} kg Volumen</Badge>
                      )}
                      <span className="s-t-sec ml-1 tabular-nums text-subtle-foreground">
                        {fechaStr}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {/* Comparativa Metrics Box */}
                  <div className="s-bloque grid grid-cols-1 gap-3 sm:grid-cols-3">
                    {/* Carga Máxima */}
                    <div>
                      <span className="s-t-label block text-subtle-foreground">
                        Carga Máxima
                      </span>
                      <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                        <span className="s-t-num-lg text-foreground">
                          {alerta.pesoMaxKg} kg
                        </span>
                        {alerta.pesoPrevioKg !== null && (
                          <span className="s-t-sec text-subtle-foreground">
                            (ant: {alerta.pesoPrevioKg} kg)
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Volumen del Ejercicio */}
                    <div>
                      <span className="s-t-label block text-subtle-foreground">
                        Volumen del Ejercicio
                      </span>
                      <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                        <span className="s-t-num-lg text-foreground">
                          {alerta.volumenEjercicioKg.toLocaleString()} kg
                        </span>
                        {alerta.volumenPrevioKg !== null && (
                          <span className="s-t-sec text-subtle-foreground">
                            (ant: {alerta.volumenPrevioKg.toLocaleString()} kg)
                          </span>
                        )}
                      </div>
                    </div>

                    {/* 1RM Estimado */}
                    <div>
                      <span className="s-t-label block text-subtle-foreground">
                        1RM Estimado (Epley / Brzycki)
                      </span>
                      <div className="mt-1 flex items-baseline gap-1.5 tabular-nums">
                        <span className="s-t-num-lg text-foreground" data-testid="overload-1rm">
                          {alerta.mejor1rmEpley} kg
                        </span>
                        <span className="s-t-sec text-subtle-foreground">
                          / {alerta.mejor1rmBrzycki} kg
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Actions buttons */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-2.5 pt-1">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => onOpenHistoricalLoads(alerta.alumnoId)}
                    >
                      <BarChart3 className="s-ic s-ic-16" aria-hidden="true" />
                      Ver Cargas Históricas
                    </Button>
                    <a
                      href={getWhatsAppCongratsUrl(alerta)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="s-btn s-btn--primario"
                    >
                      <WhatsApp className="s-ic s-ic-16" aria-hidden="true" />
                      Felicitar por WhatsApp
                    </a>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

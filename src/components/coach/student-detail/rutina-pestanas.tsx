import type { HistoricalLoadEntry } from "@/types/historial";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import type { StudentDetailProps } from "@/components/coach/student-detail";
import { getPlanBadge } from "@/components/coach/student-detail/insignias-ficha";
import { RegistroAgrupado } from "@/components/coach/student-detail/registro-agrupado";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ArrowRight, ArrowRightLeft, TrendingUp } from "@/components/ui/icons";
import { fechaCorta, fechaHora } from "@/lib/fechas-ar";
import { useCoachStudioStore } from "@/store/use-coach-studio";

export type FiltroRutinaRegistros = "TODAS" | "ACTUAL" | "PASADAS";

interface RutinaPestanasProps
  extends Pick<
    StudentDetailProps,
    "activeTab" | "rutinaActiva" | "historialPlanes" | "dias" | "ejerciciosCatalogo" | "onOpenHistoricalLoads"
  > {
  handleClonar: () => void;
  isCloning: boolean;
  errorAccion: string | null;
  /** El filtro vive en la ficha: sobrevive al cambio de pestaña. */
  filtroRutinaRegistros: FiltroRutinaRegistros;
  setFiltroRutinaRegistros: (filtro: FiltroRutinaRegistros) => void;
  registrosFiltrados: HistoricalLoadEntry[];
  effectiveHistorialCargas: HistoricalLoadEntry[];
}

// Contenido de «Historial» y «Registros»: las pestañas las dibuja la isla de la rutina.
export function RutinaPestanas({
  activeTab,
  rutinaActiva,
  historialPlanes,
  dias,
  ejerciciosCatalogo,
  onOpenHistoricalLoads,
  handleClonar,
  isCloning,
  errorAccion,
  filtroRutinaRegistros,
  setFiltroRutinaRegistros,
  registrosFiltrados,
  effectiveHistorialCargas,
}: RutinaPestanasProps) {
  // Sin React Compiler: `getPlanBadge` compara con la hora actual en cada render.
  "use no memo";

  const storeSustituciones = useCoachStudioStore((s) => s.sustituciones);
  const catalogoCompleto = useCoachStudioStore((s) => s.ejercicios);
  const alumnoSustituciones = storeSustituciones.filter((s) => {
    if (rutinaActiva && s.plan_id === rutinaActiva.id) return true;
    return historialPlanes.some((p) => p.id === s.plan_id);
  });

  return (
    <div className="space-y-4">
      {/* TAB 2: Historial de rutinas */}
      {activeTab === "historial_rutinas" && (
        <div className="space-y-4">
          {/* Quick Action Bar for Cloning and Extending */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-lg border border-border bg-card p-4">
            <div>
              <h3 className="text-sm font-bold text-foreground">
                Acciones rápidas de planificación
              </h3>
              <p className="text-xs text-muted-foreground">
                Se guarda en la rutina del alumno.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <StudioButton
                variant="default"
                onClick={handleClonar}
                disabled={isCloning}
                className="flex-1 sm:flex-none"
                aria-label="Clonar última rutina"
              >
                {isCloning ? "Clonando…" : "Clonar última rutina"}
              </StudioButton>
            </div>
          </div>

          {errorAccion && (
            <Alert variant="destructive" data-testid="error-accion-coach">{errorAccion}</Alert>
          )}

          {/* Registro Histórico de Sustituciones Trazables */}
          <div className="space-y-3" data-testid="routine-substitutions-history-section">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-2">
              <div className="flex items-center gap-2">
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                <h3 className="text-sm font-bold text-foreground">
                  Sustituciones de ejercicios
                </h3>
                <Badge variant="outline" className="text-xs border-success-soft-border text-success-soft-foreground font-bold">
                  No se modifica
                </Badge>
              </div>
              <p
                className="text-xs text-muted-foreground"
                data-testid="aviso-inmutabilidad-sustituciones"
              >
                Las sesiones y series ya completadas no cambian.
              </p>
            </div>

            {alumnoSustituciones.length === 0 ? (
              <Card>
                <CardContent className="p-4 text-center text-xs text-muted-foreground">
                  No se registran sustituciones de ejercicios en la rutina vigente. Las adaptaciones biomecánicas del profesor van a quedar registradas acá.
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-2">
                {alumnoSustituciones.map((sust) => {
                  const ejOrigen =
                    ejerciciosCatalogo.find((e) => e.id === sust.ejercicio_original_id)?.nombre ||
                    catalogoCompleto.find((e) => e.id === sust.ejercicio_original_id)?.nombre ||
                    "Ejercicio original";
                  const ejSustituto =
                    ejerciciosCatalogo.find((e) => e.id === sust.ejercicio_sustituto_id)?.nombre ||
                    catalogoCompleto.find((e) => e.id === sust.ejercicio_sustituto_id)?.nombre ||
                    "Ejercicio sustituto";
                  const fechaSust = fechaHora(sust.created_at);

                  return (
                    <Card
                      key={sust.id}
                      className="border-border bg-muted hover:border-primary transition-colors"
                      data-testid={`substitution-record-${sust.id}`}
                    >
                      <CardContent className="p-3.5 sm:p-4 text-xs space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2 flex-wrap font-bold">
                            <span className="line-through text-muted-foreground">{ejOrigen}</span>
                            <ArrowRight className="s-ic s-ic-16" aria-hidden="true" />
                            <span className="text-sm font-bold text-success-soft-foreground">
                              {ejSustituto}
                            </span>
                            <Badge variant="outline">
                              Toda la rutina vigente
                            </Badge>
                          </div>
                          <span className="text-xs font-mono text-muted-foreground">
                            {fechaSust}
                          </span>
                        </div>

                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs pt-1 border-t border-border">
                          <div className="text-muted-foreground">
                            <strong className="text-foreground">Motivo:</strong>{" "}
                            {sust.motivo || "Sustitución biomecánica por molestia"}
                          </div>
                          <div className="text-muted-foreground font-medium">
                            <strong className="text-foreground">Profesor responsable:</strong>{" "}
                            Profesor principal (asignado)
                          </div>
                        </div>
                      </CardContent>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* Chronological List of All Previous Plans */}
          <div className="space-y-3">
            {historialPlanes.length === 0 ? (
              <Card>
                <CardContent className="p-6 text-center text-sm text-muted-foreground">
                  No hay rutinas anteriores.
                </CardContent>
              </Card>
            ) : (
              historialPlanes.map((plan, index) => {
                const planDias = dias.filter((d) => d.plan_id === plan.id);
                const fechaCreacion = fechaCorta(plan.created_at);

                return (
                  <Card
                    key={plan.id}
                    className="transition-colors hover:border-primary"
                  >
                    <CardContent className="p-4 sm:p-5">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="s-t-bs">
                              {plan.nombre}
                            </h4>
                            {getPlanBadge(plan.estado, plan.fecha_fin)}
                            {index === 0 && (
                              <Badge variant="outline" className="text-xs">
                                Más reciente
                              </Badge>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Creado: {fechaCreacion} • {planDias.length} días
                            configurados
                          </p>
                        </div>

                        <div className="text-xs font-mono text-muted-foreground">
                          Rutina #{plan.id.slice(0, 8)}
                        </div>
                      </div>

                      {plan.comentarios && (
                        <p className="mt-3 text-xs text-muted-foreground rounded bg-muted p-2.5">
                          {plan.comentarios}
                        </p>
                      )}
                    </CardContent>
                  </Card>
                );
              })
            )}
          </div>
        </div>
      )}
      {/* TAB 3: Registros de Sesiones y Cargas */}
      {activeTab === "registros_sesiones" && (
        <div className="space-y-4" data-testid="panel-registros-sesiones">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="s-t-label text-sm">
                Registros de entrenamiento y cargas
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Sesiones registradas y series ejecutadas con pesos y reps reales (sin sumatorias de tonelaje)
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StudioButton
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenHistoricalLoads}
                className="gap-1.5"
              >
                <TrendingUp className="s-ic s-ic-16" />
                <span>Ver gráficos de 1RM</span>
              </StudioButton>
            </div>
          </div>

          {/* Filtro de Rutina para explorar sesiones de la rutina actual o pasadas */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
            <span className="s-t-label">
              Filtro de rutina:
            </span>
            <StudioTabs
              value={filtroRutinaRegistros}
              onChange={(value) => setFiltroRutinaRegistros(value)}
              aria-label="Filtro de rutina"
              options={[
                { value: "TODAS", label: "Todas", badge: effectiveHistorialCargas.length },
                { value: "ACTUAL", label: "Activa" },
                { value: "PASADAS", label: "Pasadas" },
              ]}
            />
          </div>

          {/* GOZS-1698: agrupado por ejercicio y por sesión (diseño B de GOZS-1697). */}
          <RegistroAgrupado
            entries={registrosFiltrados}
            totalSinFiltro={effectiveHistorialCargas.length}
            onVerTodas={() => setFiltroRutinaRegistros("TODAS")}
          />
        </div>
      )}
    </div>
  );
}

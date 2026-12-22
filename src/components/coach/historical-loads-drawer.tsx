import * as React from "react";
import type { DiaRutina, MotivoCambioDia, Perfil } from "@/types/database.types";
import { type HistoricalLoadEntry } from "@/types/historial";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from "@/components/ui/sheet";
import { StudioButton } from "@/components/coach/glass";
import {
  calculateBlockVolume,
  calculateBrzycki1RM,
  calculateEpley1RM,
} from "@/lib/strength-metrics";
import {
  calcularPuntosGrafico,
  formatearFechaDashboard,
  obtenerEjerciciosDisponibles,
  obtenerIdPlan,
  obtenerNombrePlan,
} from "@/lib/cambio-plan";

export const MOTIVOS_CAMBIO_DIA_MAP: Record<MotivoCambioDia, string> = {
  CANSANCIO_DEPORTE: "Cansancio / otro deporte",
  MOLESTIA: "Molestia",
  POCO_TIEMPO: "Poco tiempo",
  EQUIPO_OCUPADO: "Máquina ocupada",
  ORDEN_ENTRENADOR: "Orden del entrenador",
};

export function formatCambioDia(
  diaSugeridoId: string | null | undefined,
  diaId: string | null | undefined,
  motivo: MotivoCambioDia | null | undefined,
  dias: DiaRutina[] = [],
): string | null {
  if (!diaSugeridoId && !motivo) return null;

  const resolveLabel = (id: string | null | undefined): string => {
    if (!id) return "Día";
    const found = dias.find((d) => d.id === id);
    if (found) return `Día ${found.orden}`;
    const match = id.match(/\d+/);
    if (match) return `Día ${match[0]}`;
    return id;
  };

  const sugeridoLabel = resolveLabel(diaSugeridoId);
  const hechoLabel = resolveLabel(diaId);
  const motivoTexto = motivo ? MOTIVOS_CAMBIO_DIA_MAP[motivo] || motivo : null;

  if (motivoTexto) {
    return `Cambió ${sugeridoLabel} \u2192 ${hechoLabel} · ${motivoTexto}`;
  }
  return `Cambió ${sugeridoLabel} \u2192 ${hechoLabel}`;
}

export interface HistoricalLoadsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  alumno: Perfil | null;
  historial?: HistoricalLoadEntry[];
  dias?: DiaRutina[];
}

export function HistoricalLoadsDrawer({
  isOpen,
  onClose,
  alumno,
  historial,
  dias: diasProp,
}: HistoricalLoadsDrawerProps) {
  const storeDias = useCoachStudioStore((state) => state.dias);
  const storePlanes = useCoachStudioStore((state) => state.planes);
  const isLiveDatabase = useCoachStudioStore((state) => state.isLiveDatabase);
  const diasList = diasProp || storeDias || [];

  React.useEffect(() => {
    if (!isOpen || !alumno || !isLiveDatabase) return;
    // OPT-15 (GOZS-1667): los días de las rutinas del alumno los trae la ficha (`ficha_alumno`); acá solo la lista.
    if (storePlanes.length === 0) {
      void useCoachStudioStore.getState().asegurarPlanesRutinas();
    }
  }, [isOpen, alumno, isLiveDatabase, storePlanes.length]);

  const [selectedEjercicioId, setSelectedEjercicioId] = React.useState<string | null>(null);

  // OPT-03: la ficha trae las últimas sesiones; el resto llega por scroll con el cursor de `ficha_alumno`.
  const fichaAlumno = useCoachStudioStore((state) => (alumno ? state.fichaAlumno[alumno.id] : undefined));
  const hayMasSesiones = Boolean(fichaAlumno?.siguiente);
  const cargandoMas = fichaAlumno?.cargandoMas === true;
  const errorMas = fichaAlumno?.errorMas === true;
  const listaRef = React.useRef<HTMLDivElement | null>(null);
  const centinelaRef = React.useRef<HTMLDivElement | null>(null);
  const alumnoId = alumno?.id ?? null;
  React.useEffect(() => {
    const centinela = centinelaRef.current;
    if (!isOpen || !alumnoId || !hayMasSesiones || errorMas || !centinela) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observador = new IntersectionObserver(
      (entradas) => {
        if (entradas.some((e) => e.isIntersecting)) {
          void useCoachStudioStore.getState().cargarMasHistorial(alumnoId);
        }
      },
      { root: listaRef.current, rootMargin: "200px 0px" },
    );
    observador.observe(centinela);
    return () => observador.disconnect();
  }, [isOpen, alumnoId, hayMasSesiones, errorMas, historial?.length]);

  // Normalizar historial con plan si no venía precargado
  const historialConPlanes = React.useMemo(() => {
    if (!historial) return [];
    return historial.map((entry) => {
      if (entry.plan !== undefined) {
        return entry;
      }
      if (!entry.sesion.dia_id) {
        return { ...entry, plan: null };
      }
      const dia = diasList.find((d) => d.id === entry.sesion.dia_id);
      if (!dia || !dia.plan_id) {
        return { ...entry, plan: null };
      }
      const plan = storePlanes.find((p) => p.id === dia.plan_id);
      return {
        ...entry,
        plan: plan ? { id: plan.id, nombre: plan.nombre } : null,
      };
    });
  }, [historial, diasList, storePlanes]);

  const ejerciciosDisponibles = React.useMemo(
    () => obtenerEjerciciosDisponibles(historialConPlanes),
    [historialConPlanes],
  );

  const datosGrafico = React.useMemo(
    () => calcularPuntosGrafico(historialConPlanes, selectedEjercicioId),
    [historialConPlanes, selectedEjercicioId],
  );

  if (!isOpen || !alumno) return null;

  return (
    <Sheet open={isOpen} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent
        side="right"
        wide
        layout="sections"
        closeLabel="Cerrar panel de historial"
        aria-labelledby="historical-drawer-title"
        className="flex h-full flex-col"
      >
        {/* Header */}
        <SheetHeader className="border-b border-border p-4 sm:p-5">
          <SheetTitle id="historical-drawer-title">Cargas y RPE Históricos</SheetTitle>
          <p className="s-t-sec m-0 text-muted-foreground">
            Atleta:{" "}
            <span className="s-t-strong text-foreground">{alumno.nombre_completo}</span>
          </p>
        </SheetHeader>

        {/* Estado cargando (spec §6.6): esqueleto en lugar del gráfico */}
        {historial === undefined && (
          <div className="border-b border-border p-4 sm:p-5">
            <Skeleton className="h-28 w-full" data-testid="cargas-historicas-skeleton" />
          </div>
        )}

        {/* Gráfico mínimo arriba de la lista con marcas de cambio de plan (spec §6.2, §6.4) */}
        {historial && historial.length > 0 && (
          <div className="border-b border-border p-4 sm:p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="s-t-label text-subtle-foreground">
                CARGA MÁXIMA POR SESIÓN [{datosGrafico.unidad}]
              </span>
              {ejerciciosDisponibles.length > 0 && (
                <Select
                  size="sm"
                  aria-label="Ejercicio del gráfico"
                  value={datosGrafico.ejercicioId ?? ""}
                  onChange={(e) => setSelectedEjercicioId(e.target.value)}
                >
                  {ejerciciosDisponibles.map((ej) => (
                    <option key={ej.id} value={ej.id}>
                      {ej.nombre}
                    </option>
                  ))}
                </Select>
              )}
            </div>

            {datosGrafico.puntos.length <= 1 ? (
              <div className="s-t-sec flex h-28 w-full items-center justify-center text-muted-foreground">
                Con 2 sesiones de este ejercicio se dibuja la evolución.
              </div>
            ) : (
              <div className="relative h-28 w-full pt-5">
                {/* Etiqueta del primer plan en left: 0 */}
                <span
                  title={datosGrafico.etiquetaPrimerPlan}
                  style={{ left: "0%" }}
                  className={`absolute top-0 max-w-[30%] s-t-sec truncate pl-1 text-subtle-foreground ${
                    datosGrafico.primerPlanOculto ? "sr-only" : ""
                  }`}
                >
                  {!datosGrafico.primerPlanOculto && datosGrafico.etiquetaPrimerPlan}
                </span>

                {/* Marcas de plan */}
                {datosGrafico.marcas.map((m) => (
                  <span
                    key={`etiqueta-${m.sesionId}-${m.indice}`}
                    title={m.planNuevo}
                    style={{ left: `${m.x}%` }}
                    className={`absolute top-0 max-w-[30%] s-t-sec truncate pl-1 text-subtle-foreground ${
                      m.ocultarEtiqueta ? "sr-only" : ""
                    }`}
                  >
                    {!m.ocultarEtiqueta && m.planNuevo}
                  </span>
                ))}

                {/* SVG inline */}
                <svg
                  viewBox="0 0 100 40"
                  preserveAspectRatio="none"
                  className="h-full w-full"
                  role="img"
                  aria-label={datosGrafico.ariaLabel}
                >
                  {datosGrafico.marcas.map((m) => (
                    <line
                      key={`line-${m.sesionId}-${m.indice}`}
                      x1={m.x}
                      y1="0"
                      x2={m.x}
                      y2="40"
                      stroke="currentColor"
                      className="text-subtle-foreground"
                      strokeDasharray="2 2"
                      vectorEffect="non-scaling-stroke"
                      data-testid="cambio-plan-linea"
                    />
                  ))}
                  <polyline
                    points={datosGrafico.polylinePoints}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    className="text-primary"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
              </div>
            )}

            {/* Pie del gráfico (spec §6.4): valor máx, sesiones y fuente INDEC */}
            {datosGrafico.puntos.length > 0 && (
              <div className="s-t-sec mt-2 flex items-center justify-between text-muted-foreground">
                <span>
                  <span className="s-t-num text-foreground">
                    {datosGrafico.maxValor}
                  </span>{" "}
                  {datosGrafico.unidad} máx ·{" "}
                  <span className="s-t-num text-foreground">
                    {datosGrafico.puntos.length}
                  </span>{" "}
                  {datosGrafico.puntos.length === 1 ? "sesión" : "sesiones"}
                </span>
                <span>Fuente: Registro GOZSter</span>
              </div>
            )}
          </div>
        )}

        {/* Content list */}
        <div ref={listaRef} className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {!historial || historial.length === 0 ? (
            <EmptyState size="compact" bordered={false} title="No hay registros de cargas previas para este alumno." />
          ) : (
            historialConPlanes.map((entry, idx) => {
              const fechaFormatted = new Date(entry.sesion.fecha).toLocaleDateString(
                "es-AR",
                {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                },
              );

              // Separador de cambio de plan (spec §6.5):
              // La lista va de más nueva a más vieja. Si la sesión anterior cronológica (idx + 1)
              // tenía un plan distinto, esta sesión (idx) es la primera sesión del plan nuevo.
              const sesionAnteriorCronologica = historialConPlanes[idx + 1];
              const hayCambioDePlan =
                sesionAnteriorCronologica &&
                obtenerIdPlan(entry.plan) !== obtenerIdPlan(sesionAnteriorCronologica.plan);

              return (
                <React.Fragment key={entry.sesion.id}>
                  <div className="s-bloque s-bloque--borde">
                    <div className="flex items-center justify-between border-b border-border pb-2">
                      <div>
                        <span className="s-t-label text-foreground">
                          Sesión #{historialConPlanes.length - idx}
                        </span>
                        <p className="s-t-sec m-0 text-subtle-foreground">
                          {fechaFormatted}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="s-t-strong tabular-nums text-foreground">
                          Volumen: {entry.sesion.volumen_total_kg} kg
                        </span>
                        {entry.sesion.duracion_minutos && (
                          <p className="s-t-sec m-0 tabular-nums text-subtle-foreground">
                            {entry.sesion.duracion_minutos} min
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Línea discreta de cambio de día (GOZS-149) */}
                    {(() => {
                      const cambioTexto = formatCambioDia(
                        entry.sesion.dia_sugerido_id,
                        entry.sesion.dia_id,
                        entry.sesion.motivo_cambio_dia,
                        diasList,
                      );
                      if (!cambioTexto) return null;
                      return (
                        <div
                          className="s-t-sec mt-2 text-warning-soft-foreground"
                          data-testid="sesion-cambio-dia-info"
                        >
                          {cambioTexto}
                        </div>
                      );
                    })()}

                    {/* Series del entrenamiento */}
                    <div className="mt-3 space-y-2.5">
                      {entry.series.map((serie) => {
                        const epley1rm = calculateEpley1RM(
                          serie.peso_kg,
                          serie.reps_hechas,
                        );
                        const brzycki1rm = calculateBrzycki1RM(
                          serie.peso_kg,
                          serie.reps_hechas,
                        );
                        const volumenSerie = calculateBlockVolume(
                          1,
                          serie.reps_hechas,
                          serie.peso_kg,
                        );

                        return (
                          <div
                            key={serie.id}
                            className="s-bloque s-t-sec"
                          >
                            <div className="flex items-center justify-between">
                              <span className="s-t-strong text-foreground">
                                {serie.ejercicioNombre}
                              </span>
                              <Badge variant="outline">
                                Serie {serie.numero_serie}
                              </Badge>
                            </div>

                            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                              <div className="rounded-md bg-card p-2 text-center">
                                <span className="s-t-sec block text-subtle-foreground">
                                  Carga
                                </span>
                                <span className="s-t-num text-foreground">
                                  {serie.peso_kg} kg
                                </span>
                              </div>
                              <div className="rounded-md bg-card p-2 text-center">
                                <span className="s-t-sec block text-subtle-foreground">
                                  Reps
                                </span>
                                <span className="s-t-num text-foreground">
                                  {serie.reps_hechas}
                                </span>
                              </div>
                              <div className="rounded-md bg-card p-2 text-center">
                                <span className="s-t-sec block text-subtle-foreground">
                                  RPE Real
                                </span>
                                <span className="s-t-num text-foreground">
                                  @{serie.rpe_real ?? "N/A"}
                                </span>
                              </div>
                              <div className="rounded-md bg-card p-2 text-center">
                                <span className="s-t-sec block text-subtle-foreground">
                                  1RM Est.
                                </span>
                                <span className="s-t-num text-foreground">
                                  {epley1rm.toFixed(0)} kg
                                </span>
                              </div>
                            </div>

                            <div className="mt-2 flex items-center justify-between text-muted-foreground">
                              <span>Volumen serie: {volumenSerie} kg</span>
                              <span>Brzycki 1RM: {brzycki1rm.toFixed(1)} kg</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Separador de cambio de plan (spec §6.5) */}
                  {hayCambioDePlan && (
                    <div
                      role="separator"
                      className="s-t-sec flex items-center gap-2 py-1 text-muted-foreground"
                      data-testid="cambio-plan-separador"
                    >
                      <span className="h-px flex-1 bg-border" />
                      <span>
                        Cambio de plan:{" "}
                        <span className="text-foreground">
                          {obtenerNombrePlan(sesionAnteriorCronologica.plan)}
                        </span>{" "}
                        {"\u2192"}{" "}
                        <span className="text-foreground">
                          {obtenerNombrePlan(entry.plan)}
                        </span>{" "}
                        · {formatearFechaDashboard(entry.sesion.fecha)}
                      </span>
                      <span className="h-px flex-1 bg-border" />
                    </div>
                  )}
                </React.Fragment>
              );
            })
          )}
          {historial && historial.length > 0 && hayMasSesiones && (
            <div ref={centinelaRef} data-testid="cargas-historicas-mas" className="py-2 text-center">
              {errorMas ? (
                <div role="alert" className="s-t-sec space-y-2 text-danger-soft-foreground">
                  <p className="m-0">No pudimos traer más sesiones.</p>
                  <StudioButton
                    variant="outline"
                    size="sm"
                    onClick={() => alumnoId && void useCoachStudioStore.getState().cargarMasHistorial(alumnoId)}
                  >
                    Reintentar
                  </StudioButton>
                </div>
              ) : (
                <p role="status" className="s-t-sec m-0 text-muted-foreground">
                  {cargandoMas ? "Cargando más sesiones…" : "Deslizá para ver sesiones anteriores"}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <SheetFooter className="border-t border-border p-4">
          <StudioButton variant="secondary" size="lg" block onClick={onClose}>
            Entendido, volver a rutina
          </StudioButton>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

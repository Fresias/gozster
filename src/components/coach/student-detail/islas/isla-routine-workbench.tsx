"use client";

import * as React from "react";
import { ViewTransition } from "react";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";
import { IslaCardShell } from "./isla-card-shell";
import { Badge } from "@/components/ui/badge";
import { IconButton } from "@/components/ui/icon-button";
import { Chip, ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AlertTriangle, ArrowRightLeft, LinkIcon } from "@/components/ui/icons";
import { StudioButton, StudioTabs } from "@/components/coach/glass";
import { QuickSwapModal } from "@/components/coach/quick-swap-modal";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { isWorkingSet } from "@/lib/serie-tipo";
import { etiquetaSuperserieDelDia, ordenarPorPlan } from "@/lib/superseries";
import { fechaCorta } from "@/lib/fechas-ar";

export interface IslaRoutineWorkbenchProps {
  /** OPT-03: total real de sesiones (`ficha_alumno.total_sesiones`); sin él se cuentan las cargadas. */
  totalRegistros?: number;
  rutinaActiva: PlanEntrenamiento | null;
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejerciciosCatalogo: Ejercicio[];
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  isCanvasMode?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (e: React.DragEvent) => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: (e: React.DragEvent) => void;
  onDrop?: (e: React.DragEvent) => void;
  onQuickSwap?: (alert?: any, exercise?: any) => void;
  childrenTabs?: React.ReactNode;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onMoveLeft?: () => void;
  onMoveRight?: () => void;
  onSeparateRow?: () => void;
  onResizeWidth?: (delta: number) => void;
  currentWidth?: number;
  isSharedRow?: boolean;
  onHide?: () => void;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  canMoveLeft?: boolean;
  canMoveRight?: boolean;

  // Extensiones para Ficha y Tabs accesibles
  activeTab?: string;
  onTabChange?: (tab: any) => void;
  alumno?: { id: string; nombre_completo: string; [key: string]: any } | null;
  alumnoId?: string;
  alumnoNombre?: string;
  alertasDolor?: Array<{
    id?: string;
    ejercicioId?: string;
    ejercicio_id?: string;
    ejercicioNombre?: string;
    ejercicio_nombre?: string;
    ejercicioEnRutinaId?: string;
    zona?: string;
    zona_articular?: string;
    detalle?: string;
    estado?: string;
    resolved?: boolean;
    [key: string]: any;
  }>;
  historialCargas?: HistoricalLoadEntry[];
  historialPlanes?: PlanEntrenamiento[];
  historialNode?: React.ReactNode;
  registrosNode?: React.ReactNode;
  onSwapSuccess?: (originalExercise: string, newExercise: string, motivo?: string) => void;
  onOpenHistoricalLoads?: () => void;
  selectedDiaId?: string;
  initialDayId?: string;
  onSelectDia?: (diaId: string) => void;
  initialQuickSwapOpen?: boolean;
  initialQuickSwapExercise?: string;
}

function formatDescanso(segundos?: number | null, max?: number | null): string {
  // GOZS-1499: rango de descanso "60/90 s"
  if (segundos != null && typeof max === "number" && max > segundos) return `${segundos}/${max} s`;
  if (segundos == null || segundos === 0) return "0 s";
  if (segundos % 60 === 0) {
    return `${segundos / 60} min`;
  }
  return `${segundos} s`;
}

/** «Día 1: Torso pesado» → rótulo «Día 1» y nombre «Torso pesado». Sin ese prefijo, el rótulo sale del orden. */
export function partesDelDia(nombre: string, indice: number): { rotulo: string; texto: string | null } {
  const m = /^\s*(d[ií]a\s+\w{1,2})\s*(?:[:·.–—-]\s*(.+))?$/i.exec(nombre);
  if (m) return { rotulo: m[1]!, texto: m[2]?.trim() || null };
  return { rotulo: `Día ${indice + 1}`, texto: nombre };
}

function formatRPE(rpe?: number | string | null): string {
  if (rpe == null || rpe === "") return "—";
  return `${rpe}`.replace(".", ",");
}

function calcularDiasRestantes(fechaFin?: string | null): number | null {
  if (!fechaFin) return null;
  const target = new Date(fechaFin);
  if (Number.isNaN(target.getTime())) return null;
  const now = new Date();
  const diffTime = target.getTime() - now.getTime();
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  return diffDays > 0 ? diffDays : 0;
}

function getUltimaCarga(
  item: EjercicioEnRutina,
  ejercicioInfo?: Ejercicio,
  historial?: HistoricalLoadEntry[]
): string {
  if ((item as any).ultima_carga) return String((item as any).ultima_carga);
  if ((item as any).peso_sugerido) return `${(item as any).peso_sugerido} kg`;

  // GOZS-1578 (B3): "Última carga" = última serie completada y efectiva (sin calentamiento) de la
  // sesión más reciente del ejercicio, ordenando por fecha de sesión y después por número de serie.
  // La mejor serie es la marca personal (PR), que se calcula aparte.
  let mejor: { fecha: number; numero: number; peso: number } | null = null;
  for (const entry of historial ?? []) {
    const fecha = Date.parse(entry.sesion?.fecha ?? "");
    if (Number.isNaN(fecha)) continue;
    for (const s of entry.series ?? []) {
      const esDelEjercicio =
        (s.ejercicio_id && s.ejercicio_id === item.ejercicio_id) ||
        (ejercicioInfo?.nombre && s.ejercicioNombre?.toLowerCase() === ejercicioInfo.nombre.toLowerCase());
      if (!esDelEjercicio || s.completada === false || !isWorkingSet(s.set_type)) continue;
      const peso = (s as any).peso_kg ?? (s as any).peso_utilizado_kg;
      if (typeof peso !== "number" || peso <= 0) continue;
      const numero = s.numero_serie ?? 0;
      if (!mejor || fecha > mejor.fecha || (fecha === mejor.fecha && numero > mejor.numero)) {
        mejor = { fecha, numero, peso };
      }
    }
  }

  return mejor ? `${String(mejor.peso).replace(".", ",")} kg` : "—";
}

export function IslaRoutineWorkbench({
  rutinaActiva,
  dias,
  ejerciciosEnRutina,
  ejerciciosCatalogo,
  isCollapsed,
  onToggleCollapse,
  isCanvasMode = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDragLeave,
  onDrop,
  onQuickSwap,
  childrenTabs,
  onMoveUp,
  onMoveDown,
  onMoveLeft,
  onMoveRight,
  onSeparateRow,
  onResizeWidth,
  currentWidth,
  isSharedRow,
  onHide,
  canMoveUp,
  canMoveDown,
  canMoveLeft,
  canMoveRight,
  activeTab,
  onTabChange,
  alumno,
  alumnoId,
  alumnoNombre,
  alertasDolor,
  historialCargas,
  totalRegistros,
  historialPlanes,
  historialNode,
  registrosNode,
  onSwapSuccess,
  onOpenHistoricalLoads,
  selectedDiaId: selectedDiaIdProp,
  initialDayId,
  onSelectDia,
  initialQuickSwapOpen = false,
  initialQuickSwapExercise = "",
}: IslaRoutineWorkbenchProps) {
  // Pestaña normalizada
  const [internalTab, setInternalTab] = React.useState<string>("actual");

  const normalizedTab = React.useMemo(() => {
    const raw = activeTab || internalTab;
    if (raw === "rutina_actual" || raw === "actual") return "actual";
    if (raw === "historial_rutinas" || raw === "historial") return "historial";
    if (raw === "registros_sesiones" || raw === "registros") return "registros";
    return "actual";
  }, [activeTab, internalTab]);

  const handleTabSelect = (tab: "actual" | "historial" | "registros") => {
    setInternalTab(tab);
    if (onTabChange) {
      if (tab === "actual") onTabChange("rutina_actual");
      else if (tab === "historial") onTabChange("historial_rutinas");
      else if (tab === "registros") onTabChange("registros_sesiones");
    }
  };

  const currentPlanDias = React.useMemo(() => {
    if (!rutinaActiva) return [];
    return dias.filter((d) => d.plan_id === rutinaActiva.id);
  }, [rutinaActiva, dias]);

  // Selección de chip de día activo
  const [internalDiaId, setInternalDiaId] = React.useState<string>(initialDayId || "");

  const activeDiaId = React.useMemo(() => {
    const candidate = selectedDiaIdProp || internalDiaId;
    if (candidate && currentPlanDias.some((d) => d.id === candidate)) {
      return candidate;
    }
    return currentPlanDias[0]?.id || "";
  }, [selectedDiaIdProp, internalDiaId, currentPlanDias]);

  const handleSelectDia = (diaId: string) => {
    setInternalDiaId(diaId);
    onSelectDia?.(diaId);
  };

  const ejerciciosDelDia = React.useMemo(() => {
    if (!activeDiaId) return [];
    return ordenarPorPlan(ejerciciosEnRutina.filter((er) => er.dia_id === activeDiaId));
  }, [activeDiaId, ejerciciosEnRutina]);

  const isLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);
  const effectiveAlumnoNombre =
    alumnoNombre || alumno?.nombre_completo || (isLiveDatabase ? "" : "Lucas Giménez");
  const effectiveAlumnoId =
    alumnoId || alumno?.id || (isLiveDatabase ? "" : "demo-alumno-01-lucas");
  const isUuidAlumno = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(effectiveAlumnoId);

  // Identificador semántico de dolor activo por ejercicio
  const getExercisePainAlert = React.useCallback(
    (item: EjercicioEnRutina, ejercicioInfo?: Ejercicio) => {
      if ((item as any).tiene_dolor || (item as any).dolor_activo || (item as any).dolorActivo) {
        return (
          (item as any).alerta_dolor ||
          (item as any).reporte_dolor || {
            id: `alert-${item.id}`,
            ejercicioNombre: ejercicioInfo?.nombre || "Ejercicio",
            zona: "Hombro",
            detalle: "Dolor activo reportado por el alumno",
          }
        );
      }

      if (alertasDolor && alertasDolor.length > 0) {
        const found = alertasDolor.find((a) => {
          if (a.resolved || a.estado === "RESUELTO" || a.estado === "CERRADO") return false;
          if (a.ejercicioId && a.ejercicioId === item.ejercicio_id) return true;
          if (a.ejercicio_id && a.ejercicio_id === item.ejercicio_id) return true;
          if (a.ejercicioEnRutinaId && a.ejercicioEnRutinaId === item.id) return true;
          const aName = (a.ejercicioNombre || a.ejercicio_nombre || "").toLowerCase().trim();
          const eName = (ejercicioInfo?.nombre || "").toLowerCase().trim();
          return aName && eName && (aName.includes(eName) || eName.includes(aName));
        });
        if (found) return found;
      }

      return null;
    },
    [alertasDolor]
  );

  const hasAnyPainInPlan = React.useMemo(() => {
    return currentPlanDias.some((dia) => {
      const ejs = ejerciciosEnRutina.filter((er) => er.dia_id === dia.id);
      return ejs.some((item) => {
        const info = ejerciciosCatalogo.find((e) => e.id === item.ejercicio_id);
        return Boolean(getExercisePainAlert(item, info));
      });
    });
  }, [currentPlanDias, ejerciciosEnRutina, ejerciciosCatalogo, getExercisePainAlert]);

  // Modal de sustitución de ejercicio (Quick Swap)
  const [quickSwapData, setQuickSwapData] = React.useState<{
    isOpen: boolean;
    ejercicioActual: string;
    ejercicioActualId?: string;
    ejercicioEnRutinaId?: string;
    alertaId?: string;
    reporteDolorId?: string;
    dolorDetalle?: string;
    zona?: string;
  }>({
    isOpen: initialQuickSwapOpen,
    ejercicioActual: initialQuickSwapExercise,
  });

  const handleOpenQuickSwap = (
    item: EjercicioEnRutina,
    ejercicioInfo?: Ejercicio,
    painAlert?: any
  ) => {
    const exName = ejercicioInfo?.nombre || "Ejercicio";
    setQuickSwapData({
      isOpen: true,
      ejercicioActual: exName,
      ejercicioActualId: item.ejercicio_id,
      ejercicioEnRutinaId: item.id,
      alertaId: painAlert?.id,
      reporteDolorId: painAlert?.reporteDolorId || painAlert?.id,
      dolorDetalle: painAlert?.detalle || (painAlert ? "Molestia reportada por el alumno" : undefined),
      zona: painAlert?.zona || painAlert?.zona_articular || "Hombro",
    });
    onQuickSwap?.(painAlert, item);
  };

  const historialCount = historialPlanes?.length ?? 0;
  const registrosCount = totalRegistros ?? historialCargas?.length ?? 0;
  const diasRestantes = rutinaActiva ? calcularDiasRestantes(rutinaActiva.fecha_fin) : null;

  return (
    <IslaCardShell
      id="routine_workbench"
      dataTestId="isla-routine-workbench"
      title="Rutina"
      meta={rutinaActiva ? rutinaActiva.nombre : undefined}
      badge={
        rutinaActiva ? (
          <Badge variant="success">
            Vigente{diasRestantes !== null ? ` · ${diasRestantes} días` : ""}
          </Badge>
        ) : null
      }
      accion={
        <StudioTabs
          size="md"
          aria-label="Pestañas de la rutina del alumno"
          value={normalizedTab}
          onChange={(tab) => handleTabSelect(tab)}
          options={[
            { value: "actual", label: "Rutina actual" },
            { value: "historial", label: "Historial", badge: historialCount },
            { value: "registros", label: "Registros", badge: registrosCount, testId: "tab-registros-sesiones" },
          ]}
        />
      }
      isCollapsed={isCollapsed}
      onToggleCollapse={onToggleCollapse}
      isCanvasMode={isCanvasMode}
      isDragTarget={isDragTarget}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onMoveUp={onMoveUp}
      onMoveDown={onMoveDown}
      onMoveLeft={onMoveLeft}
      onMoveRight={onMoveRight}
      onSeparateRow={onSeparateRow}
      onResizeWidth={onResizeWidth}
      currentWidth={currentWidth}
      isSharedRow={isSharedRow}
      onHide={onHide}
      canMoveUp={canMoveUp}
      canMoveDown={canMoveDown}
      canMoveLeft={canMoveLeft}
      canMoveRight={canMoveRight}
      compactSummary={
        <div className="flex items-center justify-between">
          <span>
            {rutinaActiva
              ? `${rutinaActiva.nombre} · ${currentPlanDias.length} días configurados`
              : "Sin rutina activa"}
          </span>
        </div>
      }
    >
      <div>
        {/* GOZS-1376 (ficha 20): al cambiar de pestaña (Transition de <Segmented>), el panel que sale se
            funde en 150 ms y el que entra sube 10 px en 400 ms desde los 100 ms. */}
        {/* CONTENIDO TAB 1: Rutina Actual */}
        {normalizedTab === "actual" && (
          <ViewTransition enter="s-vt-pestana-ficha" exit="s-vt-pestana-ficha" default="none">
          <div data-testid="workbench-actual-panel">
            {rutinaActiva ? (
              <>
                {/* Chips de selección rápida de días */}
                {currentPlanDias.length === 0 ? (
                  <p className="s-t-sec s-isla-lado pb-4 text-muted-foreground">
                    Sin días configurados en esta rutina.
                  </p>
                ) : (
                  <div
                    role="tablist"
                    aria-label="Días de la rutina"
                    className="s-dias-rutina s-isla-lado pb-4"
                  >
                    {currentPlanDias.map((dia, indice) => {
                      const partes = partesDelDia(dia.nombre, indice);
                      const isSelected = activeDiaId === dia.id;
                      return (
                        <ChipButton
                          key={dia.id}
                          role="tab"
                          aria-selected={isSelected}
                          aria-label={dia.nombre}
                          data-testid="workbench-day-chip"
                          onClick={() => handleSelectDia(dia.id)}
                          title={dia.nombre}
                          className="s-dia-rutina"
                        >
                          <span className="s-dia-rutina__n">{partes.rotulo}</span>
                          <span className="s-dia-rutina__txt empty:hidden" data-testid="workbench-day-accordion">
                            {partes.texto}
                          </span>
                        </ChipButton>
                      );
                    })}
                  </div>
                )}

                {/* Micro-tabla de ejercicios */}
                {ejerciciosDelDia.length === 0 ? (
                  <EmptyState size="compact" bordered={false} title="Sin ejercicios configurados en este día." />
                ) : (
                  <div className="border-t border-border">
                  <Table embedded stacked className="s-tabla--rutina">
                      <TableHeader>
                        <TableRow>
                          <TableHead>Ejercicio</TableHead>
                          <TableHead className="s-tabla__num whitespace-nowrap">Series × reps</TableHead>
                          <TableHead className="s-tabla__num whitespace-nowrap">Última carga</TableHead>
                          <TableHead className="s-tabla__num whitespace-nowrap">Descanso</TableHead>
                          <TableHead className="s-tabla__num whitespace-nowrap">RPE</TableHead>
                          <TableHead className="text-right">
                            <span className="sr-only">Acciones</span>
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {ejerciciosDelDia.map((item, idx) => {
                          const ejercicioInfo = ejerciciosCatalogo.find((e) => e.id === item.ejercicio_id);
                          const painAlert = getExercisePainAlert(item, ejercicioInfo);
                          const hasPain = Boolean(painAlert);

                          return (
                            <TableRow
                              key={item.id || `ej-${idx}`}
                              data-testid="workbench-exercise-row"
                              data-tono={hasPain ? "aviso" : undefined}
                              data-superserie={item.es_superserie ? "true" : undefined}
                              className={hasPain ? "bg-warning-soft" : undefined}
                            >
                              <TableCell className="s-tabla__principal">
                                {/* La superserie se marca también con una barra lateral, no solo con su etiqueta (v10). */}
                                <div className={`space-y-0.5 ${item.es_superserie ? "s-rutina-sup" : ""}`}>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <span className="s-t-strong text-foreground">
                                      {ejercicioInfo?.nombre ?? "Ejercicio personalizado"}
                                    </span>
                                    {item.es_superserie && (
                                      <span
                                        data-testid="workbench-superserie-connector"
                                        className="s-chip s-chip--tinta"
                                      >
                                        <LinkIcon className="s-ic s-ic-16" aria-hidden="true" /> {etiquetaSuperserieDelDia(ejerciciosDelDia, item)}
                                      </span>
                                    )}
                                  </div>
                                  {item.notas && (
                                    <p className="s-t-sec m-0 text-muted-foreground">{item.notas}</p>
                                  )}
                                  {hasPain && (
                                    <Chip
                                      variant="warning"
                                      className="!px-0"
                                      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
                                    >
                                      {painAlert?.zona ? `Dolor de ${painAlert.zona.toLowerCase()} activo` : "Dolor activo"}
                                    </Chip>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell data-rot="Series × reps" className="s-tabla__num s-t-num whitespace-nowrap text-foreground">
                                {item.series} × {item.repeticiones}
                              </TableCell>
                              <TableCell data-rot="Última carga" className="s-tabla__num s-t-num whitespace-nowrap text-foreground">
                                {getUltimaCarga(item, ejercicioInfo, historialCargas)}
                              </TableCell>
                              <TableCell data-rot="Descanso" className="s-tabla__num s-t-num whitespace-nowrap text-foreground">
                                {formatDescanso(item.descanso_segundos, item.descanso_max_segundos)}
                              </TableCell>
                              <TableCell data-rot="RPE" className="s-tabla__num whitespace-nowrap">
                                {item.rpe_objetivo ? (
                                  <span className="s-t-num text-foreground">
                                    {formatRPE(item.rpe_objetivo)}
                                  </span>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </TableCell>
                              <TableCell className="s-tabla__accion text-right whitespace-nowrap">
                                <IconButton
                                  variant="ghost"
                                  size="sm"
                                  data-testid="workbench-quick-swap-btn"
                                  aria-label={`Cambiar ejercicio ${ejercicioInfo?.nombre || ""}`}
                                  onClick={() => handleOpenQuickSwap(item, ejercicioInfo, painAlert)}
                                >
                                  <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                                </IconButton>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </div>
                )}

                {/* Nota del coach y estado de dolor */}
                {(rutinaActiva.comentarios || hasAnyPainInPlan) && (
                  <p
                    className={
                      rutinaActiva.comentarios
                        ? "s-t-sec m-0 s-isla-lado border-t border-border py-3 text-muted-foreground"
                        : "sr-only"
                    }
                  >
                    {rutinaActiva.comentarios && (
                      <>
                        <span className="s-t-strong text-foreground">Nota del coach:</span> {rutinaActiva.comentarios}
                      </>
                    )}
                    {hasAnyPainInPlan && <span className="sr-only"> La fila resaltada tiene una alerta de dolor activa.</span>}
                  </p>
                )}
              </>
            ) : (
              <EmptyState size="compact" bordered={false} title="El alumno no tiene una rutina activa." />
            )}
          </div>
          </ViewTransition>
        )}

        {/* CONTENIDO TAB 2: Historial */}
        {normalizedTab === "historial" && (
          <ViewTransition enter="s-vt-pestana-ficha" exit="s-vt-pestana-ficha" default="none">
          <div data-testid="workbench-historial-panel" className="s-isla-cuerpo space-y-4">
            {historialNode ? (
              historialNode
            ) : childrenTabs ? (
              childrenTabs
            ) : (
              <div className="space-y-2">
                {historialPlanes && historialPlanes.length > 0 ? (
                  historialPlanes.map((plan) => (
                    <div
                      key={plan.id}
                      className="s-bloque flex items-center justify-between gap-2"
                    >
                      <div>
                        <span className="s-t-strong text-foreground">{plan.nombre}</span>
                        <p className="s-t-sec text-subtle-foreground">
                          Creada el {fechaCorta(plan.created_at)}
                        </p>
                      </div>
                      <Badge variant="outline">
                        {plan.estado === "ACTIVO" ? "Activa" : plan.estado === "BORRADOR" ? "Borrador" : "Inactiva"}
                      </Badge>
                    </div>
                  ))
                ) : (
                  <EmptyState size="compact" bordered={false} title="Sin rutinas anteriores." />
                )}
              </div>
            )}
          </div>
          </ViewTransition>
        )}

        {/* CONTENIDO TAB 3: Registros */}
        {normalizedTab === "registros" && (
          <ViewTransition enter="s-vt-pestana-ficha" exit="s-vt-pestana-ficha" default="none">
          <div data-testid="panel-registros-sesiones" className="s-isla-cuerpo space-y-4">
            {registrosNode ? (
              registrosNode
            ) : childrenTabs ? (
              childrenTabs
            ) : (
              <div className="space-y-2">
                {historialCargas && historialCargas.length > 0 ? (
                  historialCargas.slice(0, 10).map((entry, idx) => (
                    <div
                      key={idx}
                      className="s-bloque flex items-center justify-between gap-2"
                    >
                      <div>
                        <span className="s-t-strong tabular-nums text-foreground">{entry.sesion.fecha}</span>
                        <p className="s-t-sec text-subtle-foreground">
                          {entry.series.length} series registradas
                        </p>
                      </div>
                      {onOpenHistoricalLoads && (
                        <StudioButton
                          plano
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={onOpenHistoricalLoads}
                        >
                          Ver cargas
                        </StudioButton>
                      )}
                    </div>
                  ))
                ) : (
                  <EmptyState size="compact" bordered={false} title="Sin registros de sesiones cargados." />
                )}
              </div>
            )}
          </div>
          </ViewTransition>
        )}
      </div>

      {/* Modal de sustitución de ejercicio ante dolor */}
      <QuickSwapModal
        isOpen={quickSwapData.isOpen}
        onClose={() => setQuickSwapData((prev) => ({ ...prev, isOpen: false }))}
        alumnoNombre={effectiveAlumnoNombre}
        alumnoId={effectiveAlumnoId}
        ejercicioActual={quickSwapData.ejercicioActual}
        ejercicioActualId={quickSwapData.ejercicioActualId}
        ejercicioEnRutinaId={quickSwapData.ejercicioEnRutinaId}
        planId={rutinaActiva?.id}
        alertaId={quickSwapData.alertaId}
        reporteDolorId={quickSwapData.reporteDolorId}
        dolorDetalle={quickSwapData.dolorDetalle}
        zona={quickSwapData.zona}
        catalogoEjercicios={ejerciciosCatalogo}
        onSwapSuccess={(orig, nuevo, motivo) => {
          onSwapSuccess?.(orig, nuevo, motivo);
          setQuickSwapData((prev) => ({ ...prev, isOpen: false }));
        }}
      />
    </IslaCardShell>
  );
}

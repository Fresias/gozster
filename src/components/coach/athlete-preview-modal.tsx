"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { StudioButton } from "@/components/coach/glass";
import { Checkbox } from "@/components/ui/checkbox";
import { ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Select } from "@/components/ui/select";
import { useArbolDePlan } from "@/lib/arbol-de-plan";
import type { LiveSupabaseDataset } from "@/services/alumnos-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type {
  DiaRutina,
  Ejercicio,
  EjercicioEnRutina,
  Perfil,
  PlanEntrenamiento,
} from "@/types/database.types";

export interface AthletePreviewModalProps {
  isOpen: boolean;
  alumnoId?: string | null;
  alumnoNombre?: string | null;
  onClose: () => void;
  dataset: LiveSupabaseDataset;
  onSelectAlumno?: (alumnoId: string) => void;
}

export function AthletePreviewModal({
  isOpen,
  alumnoId,
  alumnoNombre,
  onClose,
  dataset,
  onSelectAlumno,
}: AthletePreviewModalProps) {
  const storeAlumnos = useCoachStudioStore((s) => s.alumnos);
  const storePlanes = useCoachStudioStore((s) => s.planes);
  const storeDias = useCoachStudioStore((s) => s.dias);
  const storeEjerciciosEnRutina = useCoachStudioStore((s) => s.ejerciciosEnRutina);
  const storeEjercicios = useCoachStudioStore((s) => s.ejercicios);
  const isLiveDatabase = useCoachStudioStore((s) => s.isLiveDatabase);

  // ADR-007 T05b: si se abre la vista previa tras un arranque liviano (`sync_studio`),
  // cargar planes/árbol y directorio completo bajo demanda sin arrays vacíos silenciosos.
  React.useEffect(() => {
    if (!isOpen || !isLiveDatabase) return;
    const st = useCoachStudioStore.getState();
    if (dataset.alumnos.length === 0 || st.hayMasAlumnosDirectorio) {
      void st.asegurarAlumnosDirectorio();
    }
    // OPT-15 (GOZS-1667): acá solo la lista de planes; el árbol se pide para el plan que se muestra.
    if (dataset.planes.length === 0 || st.planesPendientes) {
      void st.asegurarPlanesRutinas();
    }
  }, [isOpen, isLiveDatabase, dataset.alumnos.length, dataset.planes.length]);

  const alumnosEfectivos = dataset.alumnos.length > 0 ? dataset.alumnos : storeAlumnos;
  const planesEfectivos = dataset.planes.length > 0 ? dataset.planes : storePlanes;
  const diasEfectivos = dataset.dias.length > 0 ? dataset.dias : storeDias;
  const ejerciciosEnRutinaEfectivos =
    dataset.ejerciciosEnRutina.length > 0 ? dataset.ejerciciosEnRutina : storeEjerciciosEnRutina;
  const ejerciciosEfectivos = dataset.ejercicios.length > 0 ? dataset.ejercicios : storeEjercicios;

  // Encontrar alumno por id o por nombre aproximado (ej: "Alumno")
  const alumno: Perfil | undefined = React.useMemo(() => {
    if (alumnoId) {
      const found = alumnosEfectivos.find((a) => a.id === alumnoId);
      if (found) return found;
    }
    if (alumnoNombre) {
      const q = alumnoNombre.trim().toLowerCase();
      const found = alumnosEfectivos.find(
        (a) =>
          a.nombre_completo.toLowerCase().includes(q) ||
          a.nombre_completo.toLowerCase().startsWith(q),
      );
      if (found) return found;
    }
    // Fallback: primer alumno con plan o primero de la lista
    return alumnosEfectivos[0];
  }, [alumnoId, alumnoNombre, alumnosEfectivos]);

  // Plan activo o primer plan del alumno
  const plan: PlanEntrenamiento | undefined = React.useMemo(() => {
    if (!alumno) return undefined;
    return (
      planesEfectivos.find((p) => p.alumno_id === alumno.id && p.estado === "ACTIVO") ??
      planesEfectivos.find((p) => p.alumno_id === alumno.id)
    );
  }, [alumno, planesEfectivos]);

  const arbolPlan = useArbolDePlan(isOpen ? plan?.id : null);

  const dias: DiaRutina[] = React.useMemo(() => {
    if (!plan) return [];
    return diasEfectivos
      .filter((d) => d.plan_id === plan.id)
      .sort((a, b) => a.orden - b.orden);
  }, [plan, diasEfectivos]);

  const [selectedDiaId, setSelectedDiaId] = React.useState<string | null>(null);
  const [completedSeries, setCompletedSeries] = React.useState<Record<string, boolean>>({});

  // Resetear día seleccionado cuando cambia el alumno o plan
  React.useEffect(() => {
    if (dias.length > 0) {
      setSelectedDiaId(dias[0]!.id);
    } else {
      setSelectedDiaId(null);
    }
  }, [alumno?.id, plan?.id, dias]);

  if (!isOpen) return null;

  const currentDia = dias.find((d) => d.id === selectedDiaId) ?? dias[0];

  const ejerciciosDia: EjercicioEnRutina[] = currentDia
    ? ejerciciosEnRutinaEfectivos
        .filter((e) => e.dia_id === currentDia.id)
        .sort((a, b) => a.orden - b.orden)
    : [];

  const getEjercicioCatalogo = (ejId: string): Ejercicio | undefined => {
    return ejerciciosEfectivos.find((e) => e.id === ejId);
  };

  const nombreMostrado = alumno?.nombre_completo ?? alumnoNombre ?? "Alumno";

  const toggleSerie = (clave: string) => {
    setCompletedSeries((prev) => ({ ...prev, [clave]: !prev[clave] }));
  };

  return (
    <Dialog open onOpenChange={(abierto) => !abierto && onClose()}>
      <DialogContent
        layout="sections"
        fullOnMobile
        closeLabel="Cerrar vista previa"
        data-testid="athlete-simulator-modal"
      >
        <DialogHeader data-testid="banner-modo-entrenador">
          <DialogTitle>Modo Entrenador: Vista previa de {nombreMostrado}</DialogTitle>
          <DialogDescription>Así ve su rutina en GOZSter Athlete. Lo que marques acá no se guarda.</DialogDescription>
        </DialogHeader>

        <DialogBody data-testid="athlete-preview-content">
          <Field label="Alumno" htmlFor="preview-alumno-select">
            <Select
              id="preview-alumno-select"
              value={alumno?.id ?? ""}
              onChange={(e) => {
                if (onSelectAlumno && e.target.value) onSelectAlumno(e.target.value);
              }}
              data-testid="preview-selector-alumno"
            >
              {alumnosEfectivos.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre_completo}
                </option>
              ))}
            </Select>
          </Field>

          <div className="s-bloque s-bloque--borde grid gap-4" data-testid="mobile-device-frame">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="s-t-sec text-muted-foreground">Hola, {nombreMostrado.split(" ")[0]}</p>
                <h3 className="s-t-bs m-0 break-words text-foreground">{plan?.nombre ?? "Rutina de entrenamiento"}</h3>
              </div>
              {plan?.estado && (
                <Badge variant={plan.estado === "ACTIVO" ? "success" : "secondary"}>
                  {plan.estado === "ACTIVO" ? "Activo" : "Inactivo"}
                </Badge>
              )}
            </div>

            {dias.length > 0 ? (
              <>
                <div
                  className="flex gap-2 overflow-x-auto"
                  role="group"
                  aria-label="Días de la rutina"
                  data-testid="preview-dias-list"
                >
                  {dias.map((d, index) => (
                    <ChipButton
                      key={d.id}
                      pressed={currentDia?.id === d.id}
                      onClick={() => setSelectedDiaId(d.id)}
                      className="shrink-0"
                      data-testid={`preview-dia-tab-${index}`}
                    >
                      {d.nombre || `Día ${d.orden || index + 1}`}
                    </ChipButton>
                  ))}
                </div>

                {plan?.comentarios && (
                  <div className="s-bloque" data-testid="preview-coach-notes">
                    <p className="s-t-strong m-0 text-foreground">Notas del entrenador</p>
                    <p className="s-t-sec m-0 whitespace-pre-line text-muted-foreground">{plan.comentarios}</p>
                  </div>
                )}

                {ejerciciosDia.length === 0 ? (
                  <EmptyState size="compact" bordered={false} title="Este día todavía no tiene ejercicios." />
                ) : (
                  <ol className="m-0 grid list-none gap-3 p-0" aria-label="Ejercicios del día">
                    {ejerciciosDia.map((ej, ejIdx) => {
                      const catalogo = getEjercicioCatalogo(ej.ejercicio_id);
                      const descanso =
                        ej.descanso_max_segundos && ej.descanso_max_segundos > ej.descanso_segundos
                          ? `${ej.descanso_segundos}/${ej.descanso_max_segundos}`
                          : ej.descanso_segundos || 90;
                      return (
                        <li key={ej.id} className="s-bloque grid gap-2" data-testid={`preview-exercise-card-${ejIdx}`}>
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <h4 className="s-t-strong m-0 break-words text-foreground">
                                {catalogo?.nombre || ej.notas || "Ejercicio"}
                              </h4>
                              {catalogo?.musculos_principales && (
                                <p className="s-t-sec m-0 text-muted-foreground">
                                  {catalogo.musculos_principales.join(", ")}
                                </p>
                              )}
                            </div>
                            <span className="s-t-sec shrink-0 text-muted-foreground">{descanso} s descanso</span>
                          </div>
                          {ej.notas && <p className="s-t-sec m-0 text-muted-foreground">{ej.notas}</p>}
                          <ul className="m-0 grid list-none gap-1 p-0">
                            {Array.from({ length: ej.series || 3 }, (_, i) => i + 1).map((num) => {
                              const serieKey = `${ej.id}-${num}`;
                              return (
                                <li key={num}>
                                  <Checkbox
                                    checked={!!completedSeries[serieKey]}
                                    onChange={() => toggleSerie(serieKey)}
                                    data-testid={`check-serie-${serieKey}`}
                                    label={
                                      <span>
                                        Serie {num} · {ej.repeticiones || "10"} reps
                                        {ej.rpe_objetivo ? ` · RPE ${ej.rpe_objetivo}` : ""}
                                      </span>
                                    }
                                  />
                                </li>
                              );
                            })}
                          </ul>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </>
            ) : plan && !arbolPlan.listo ? (
              <div className="grid justify-items-start gap-3" data-testid="preview-cargando-arbol" role="status">
                <p className="s-t-sec m-0 text-muted-foreground">
                  {arbolPlan.error ? "No pudimos cargar los días de la rutina." : "Cargando la rutina…"}
                </p>
                {arbolPlan.error && (
                  <StudioButton variant="outline" size="sm" onClick={arbolPlan.reintentar}>
                    Reintentar
                  </StudioButton>
                )}
              </div>
            ) : (
              <EmptyState
                size="compact"
                bordered={false}
                title={`${nombreMostrado} no tiene un plan activo con días cargados.`}
              />
            )}
          </div>
        </DialogBody>

        <DialogFooter>
          <StudioButton variant="outline" onClick={onClose} data-testid="return-to-studio-btn">
            Volver a Studio
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

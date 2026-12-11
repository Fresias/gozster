"use client";

import * as React from "react";
import type { Perfil } from "@/types/database.types";
import { Alert } from "@/components/ui/alert";
import { Chip } from "@/components/ui/chip";
import { DescriptionItem, DescriptionList } from "@/components/ui/description-list";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, Info, Zap } from "@/components/ui/icons";
import { OptionCard, OptionCardGroup } from "@/components/ui/option-card";
import { StudioButton } from "@/components/coach/glass";
import {
  PLANTILLAS_GENERICAS,
  type PlantillaGenerica,
} from "@/services/plantillas-genericas";
import { obtenerPlantillasGenericasDisponibles } from "@/services/rutinas-service";
import { useVolverFoco } from "./use-volver-foco";

export interface AssignRoutinePreviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  alumno: Perfil | null;
  onConfirmAssign: (alumnoId: string, plantillaId: string) => Promise<void>;
  plantillas?: PlantillaGenerica[];
  /**
   * Ids de plantillas que existen en la base (GOZS-1381). `undefined`: el modal los consulta al
   * abrirse; `null`: todavía cargando. Solo se ofrecen las plantillas cuyo id está en la lista.
   */
  idsDisponibles?: readonly string[] | null;
}

/**
 * Modal de Previsualización y Confirmación de Rutinas Genéricas (GOZS-245).
 * Criterios de Aceptación:
 * - GIVEN un alumno sin rutina
 * - WHEN toca Asignar rutina (rayito)
 * - THEN se abre un preview con las rutinas genéricas, el coach elige una,
 *   se muestra confirmación y recién entonces se asigna.
 */
export function AssignRoutinePreviewModal({
  isOpen,
  onClose,
  alumno,
  onConfirmAssign,
  plantillas: catalogo = PLANTILLAS_GENERICAS,
  idsDisponibles: idsDisponiblesProp,
}: AssignRoutinePreviewModalProps) {
  const [idsCargados, setIdsCargados] = React.useState<readonly string[] | null>(null);
  const idsDisponibles = idsDisponiblesProp !== undefined ? idsDisponiblesProp : idsCargados;
  // Solo se ofrece lo que existe en la base: una plantilla sin fila da GZ010 al asignar.
  const plantillas = React.useMemo(
    () => (idsDisponibles ? catalogo.filter((p) => idsDisponibles.includes(p.id)) : []),
    [catalogo, idsDisponibles],
  );
  const cargando = idsDisponibles === null;
  const [selectedPlantillaId, setSelectedPlantillaId] = React.useState<string>(
    plantillas[0]?.id || "",
  );
  const [showConfirmation, setShowConfirmation] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorAsignacion, setErrorAsignacion] = React.useState<string | null>(null);
  /** M19: el paso 1 entra desde la izquierda solo cuando se vuelve desde la confirmación. */
  const [volvio, setVolvio] = React.useState(false);

  React.useEffect(() => {
    if (!isOpen || idsDisponiblesProp !== undefined) return;
    let vigente = true;
    setIdsCargados(null);
    obtenerPlantillasGenericasDisponibles().then((ids) => {
      if (vigente) setIdsCargados(ids);
    });
    return () => {
      vigente = false;
    };
  }, [isOpen, idsDisponiblesProp]);

  // Sincronizar selección inicial al abrir el modal
  React.useEffect(() => {
    if (isOpen) {
      setSelectedPlantillaId(plantillas[0]?.id || "");
      setShowConfirmation(false);
      setIsSubmitting(false);
      setErrorAsignacion(null);
      setVolvio(false);
    }
  }, [isOpen, plantillas]);

  const plantillaSeleccionada: PlantillaGenerica | undefined =
    plantillas.find((p) => p.id === selectedPlantillaId) || plantillas[0];

  const abierto = isOpen && alumno !== null;
  useVolverFoco(abierto);
  // Durante la salida (M3) el padre ya pudo soltar al alumno: se dibuja el último.
  const ultimoAlumno = React.useRef<Perfil | null>(alumno);
  if (alumno) ultimoAlumno.current = alumno;
  const alumnoVisible = alumno ?? ultimoAlumno.current;

  if (!isOpen && !ultimoAlumno.current) return null;
  if (!alumnoVisible) return null;

  const handleProcederConfirmacion = () => {
    if (!plantillaSeleccionada) return;
    setShowConfirmation(true);
  };

  const handleVolverAlPreview = () => {
    setVolvio(true);
    setShowConfirmation(false);
  };

  const handleEjecutarAsignacion = async () => {
    if (!plantillaSeleccionada) return;
    setIsSubmitting(true);
    setErrorAsignacion(null);
    try {
      await onConfirmAssign(alumnoVisible.id, plantillaSeleccionada.id);
      onClose();
    } catch (err) {
      setErrorAsignacion(
        err instanceof Error ? err.message : "No pudimos asignar la rutina. Intenta de nuevo.",
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const totalEjercicios =
    plantillaSeleccionada?.dias.reduce((acc, d) => acc + d.ejercicios.length, 0) ?? 0;

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        layout="sections"
        size="lg"
        fullOnMobile
        aria-labelledby="assign-routine-preview-title"
      >
        <DialogHeader>
          <DialogTitle id="assign-routine-preview-title" className="inline-flex items-center gap-2">
            <Zap className="s-ic s-ic-20" aria-hidden="true" />
            Asignar Rutina a {alumnoVisible.nombre_completo}
          </DialogTitle>
          <DialogDescription>
            Previsualizá y elegí entre las plantillas genéricas antes de confirmar la asignación.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          {!showConfirmation || !plantillaSeleccionada ? (
            /* PASO 1: SELECCIÓN Y PREVIEW DE RUTINAS GENÉRICAS */
            <div
              className={volvio ? "s-paso-vista space-y-5" : "space-y-5"}
              data-dir={volvio ? "atras" : undefined}
              data-testid="seccion-preview-rutinas"
            >
              <div className="space-y-2">
                <p id="assign-routine-plantillas-rotulo" className="s-t-label text-muted-foreground">
                  Plantillas Genéricas Disponibles ({plantillas.length})
                </p>
                {cargando && (
                  <p className="s-t-sec text-muted-foreground" role="status" data-testid="plantillas-genericas-cargando">
                    Buscando plantillas disponibles…
                  </p>
                )}
                {!cargando && plantillas.length === 0 && (
                  <Alert data-testid="plantillas-genericas-vacio">
                    No hay plantillas genéricas cargadas en esta base. Asigná una rutina desde «Mis Plantillas».
                  </Alert>
                )}
                <OptionCardGroup aria-labelledby="assign-routine-plantillas-rotulo">
                  {plantillas.map((plantilla) => {
                    const isSelected = plantilla.id === selectedPlantillaId;
                    return (
                      <OptionCard
                        key={plantilla.id}
                        name="assign-routine-plantilla"
                        value={plantilla.id}
                        checked={isSelected}
                        onChange={() => setSelectedPlantillaId(plantilla.id)}
                        data-testid={`opcion-plantilla-${plantilla.id}`}
                        title={
                          <span className="inline-flex flex-wrap items-center gap-2">
                            {plantilla.nombre}
                            <Chip>{plantilla.categoria}</Chip>
                            {isSelected && (
                              <span className="s-t-sec inline-flex items-center gap-1 text-foreground">
                                <Check className="s-ic s-ic-16" aria-hidden="true" />
                                Seleccionada
                              </span>
                            )}
                          </span>
                        }
                        description={plantilla.descripcion}
                      />
                    );
                  })}
                </OptionCardGroup>
              </div>

              {/* Caja de Previsualización Quirúrgica de la Rutina (M21: fundido al cambiar de opción) */}
              {plantillaSeleccionada && (
                <div
                  key={plantillaSeleccionada.id}
                  className="s-bloque--borde s-cambia space-y-4"
                  data-testid="preview-rutina-generica"
                >
                  <div className="border-b border-border pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="s-t-label text-muted-foreground">
                        Previsualización de la Rutina
                      </span>
                      <span className="s-t-sec text-subtle-foreground">
                        {plantillaSeleccionada.dias.length} Día(s) · {totalEjercicios} Ejercicios
                      </span>
                    </div>
                    <h3 className="s-t-bs mt-1 text-foreground">{plantillaSeleccionada.nombre}</h3>
                    {plantillaSeleccionada.comentarios && (
                      <p className="s-t-sec mt-1 text-muted-foreground">
                        "{plantillaSeleccionada.comentarios}"
                      </p>
                    )}
                  </div>

                  {/* Detalle de Días y Ejercicios */}
                  <div className="space-y-4">
                    {plantillaSeleccionada.dias.map((dia) => (
                      <div key={dia.id} className="s-bloque space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="s-t-strong flex items-center gap-1.5 text-foreground">
                            <span className="s-dot" aria-hidden="true" />
                            {dia.nombre}
                          </h4>
                          <span className="s-t-sec text-subtle-foreground">
                            {dia.ejercicios.length} ejercicios
                          </span>
                        </div>

                        <div className="divide-y divide-border">
                          {dia.ejercicios.map((ej) => (
                            <div
                              key={ej.orden}
                              className="s-t-body flex flex-col justify-between gap-1 py-2.5 first:pt-1 last:pb-1 sm:flex-row sm:items-center"
                            >
                              <div className="flex min-w-0 items-start gap-2.5">
                                <span className="s-t-num shrink-0 text-muted-foreground">{ej.orden}</span>
                                <div className="min-w-0">
                                  <span className="s-t-strong text-foreground">{ej.nombre}</span>
                                  {ej.notas && (
                                    <p className="s-t-sec text-subtle-foreground">{ej.notas}</p>
                                  )}
                                </div>
                              </div>

                              <div className="flex shrink-0 items-center gap-2 pl-7 text-muted-foreground sm:pl-0">
                                <span className="s-t-num text-foreground">
                                  {ej.series} × {ej.repeticiones}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{ej.descanso_segundos}s desc.</span>
                                {ej.rpe_objetivo && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <Chip>RPE {ej.rpe_objetivo}</Chip>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            /* PASO 2: CONFIRMACIÓN EXPLÍCITA ANTES DE ASIGNAR (M19: avanza sobre el eje X) */
            <div
              className="s-paso-vista s-bloque space-y-4 text-center"
              data-testid="seccion-confirmacion-asignacion"
            >
              <AlertTriangle className="s-ic s-ic-24 s-c-aviso mx-auto" aria-hidden="true" />

              <div>
                <h3 className="s-t-bs text-foreground">¿Confirmar asignación de rutina?</h3>
                <p className="s-t-body mx-auto mt-1 max-w-md text-muted-foreground">
                  Estás a punto de asignar la rutina genérica a{" "}
                  <strong className="s-t-strong text-foreground">{alumnoVisible.nombre_completo}</strong>.
                </p>
              </div>

              <div className="s-card mx-auto max-w-md space-y-2 p-3 text-left">
                <DescriptionList>
                  <DescriptionItem label="Atleta:">{alumnoVisible.nombre_completo}</DescriptionItem>
                  <DescriptionItem label="Rutina a clonar:">{plantillaSeleccionada.nombre}</DescriptionItem>
                  <DescriptionItem label="Estado resultante:">
                    <Chip variant="success">ACTIVO</Chip>
                  </DescriptionItem>
                </DescriptionList>
                <p className="s-t-sec flex items-start gap-1.5 border-t border-border pt-2 text-subtle-foreground">
                  <Info className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
                  Esta rutina se clonará de forma independiente para el atleta. Podrás ajustarla luego según su evolución.
                </p>
              </div>
            </div>
          )}

          {errorAsignacion && (
            <Alert variant="destructive" className="mt-4">
              {errorAsignacion}
            </Alert>
          )}
        </DialogBody>

        <DialogFooter className="s-dialogo__pie--entre">
          {!showConfirmation ? (
            <>
              <StudioButton
                variant="secondary"
                onClick={onClose}
                data-testid="btn-cancelar-preview"
              >
                Cancelar
              </StudioButton>
              <StudioButton
                variant="default"
                disabled={!plantillaSeleccionada}
                onClick={handleProcederConfirmacion}
                data-testid="btn-continuar-confirmacion"
              >
                Elegir esta rutina
                <ArrowRight className="s-ic s-ic-16" aria-hidden="true" />
              </StudioButton>
            </>
          ) : (
            <>
              <StudioButton
                variant="secondary"
                disabled={isSubmitting}
                onClick={handleVolverAlPreview}
                data-testid="btn-volver-preview"
              >
                <ArrowLeft className="s-ic s-ic-16" aria-hidden="true" />
                Volver al Preview
              </StudioButton>
              <StudioButton
                variant="default"
                loading={isSubmitting}
                onClick={handleEjecutarAsignacion}
                data-testid="btn-confirmar-asignacion"
              >
                {isSubmitting ? "Asignando rutina..." : "Confirmar y Asignar"}
              </StudioButton>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

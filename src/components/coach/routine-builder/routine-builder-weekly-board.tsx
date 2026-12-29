"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Dialog, DialogBody, DialogContent, DialogHeader } from "@/components/ui/dialog";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { RutinaGuardada } from "@/services/rutinas-service";
import type { Ejercicio, DiaRutina, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import { ConfirmarBorrarDia } from "./confirmar-borrar-dia";
import { QuickSwapDeRutina } from "./constructor-comunes";
import type { BuilderDay, BuilderExercise, SaveMode } from "./constructor-tipos";
import { ExercisePreviewModal, type ExercisePreviewData } from "./exercise-preview-modal";
import { TableroBiblioteca, useBibliotecaTablero } from "./tablero-biblioteca";
import { TableroCabecera } from "./tablero-cabecera";
import { TableroDias } from "./tablero-dias";
import { TableroEjercicios } from "./tablero-ejercicios";
import { TableroTarjetaEjercicio } from "./tablero-tarjeta-ejercicio";
import { useCatalogoDeRutina } from "./use-catalogo-de-rutina";
import { useFiltrosCatalogo } from "./use-filtros-catalogo";
import { useRenombrarDia, useTableroEdicion } from "./use-tablero-edicion";
import { useTableroGuardado } from "./use-tablero-guardado";
import { InterruptorRepetible } from "./dia-repetible";

export interface RoutineBuilderWeeklyBoardProps {
  isOpen?: boolean;
  embedded?: boolean;
  onClose?: () => void;
  catalogoEjercicios: Ejercicio[];
  alumnoId?: string;
  alumnoNombre?: string;
  planInicial?: PlanEntrenamiento | null;
  diasIniciales?: DiaRutina[];
  ejerciciosEnRutinaIniciales?: EjercicioEnRutina[];
  onRoutineSaved?: (guardada: RutinaGuardada) => void;
  soloLectura?: boolean;
  nombresExistentes?: string[];

  // Props controladas opcionales (cuando se embebe dentro de RoutineBuilderModal para compartir estado)
  planName?: string;
  onPlanNameChange?: (name: string) => void;
  comentarios?: string;
  onComentariosChange?: (comentarios: string) => void;
  selectedTags?: string[];
  onToggleTag?: (tag: string) => void;
  estado?: "BORRADOR" | "ACTIVO";
  onEstadoChange?: (estado: "BORRADOR" | "ACTIVO") => void;
  days?: BuilderDay[];
  onDaysChange?: (days: BuilderDay[]) => void;
  selectedDayIdx?: number;
  onSelectDayIdx?: (idx: number) => void;
  onAddDay?: () => void;
  onRemoveDay?: (idx?: number) => void;
  onAddExerciseToCurrentDay?: (ej: Ejercicio) => void;
  onUpdateExercise?: (exId: string, field: keyof BuilderExercise, value: any) => void;
  onUpdateSeries?: (exId: string, value: number | null) => void;
  onUpdateReps?: (exId: string, value: string) => void;
  onUpdateDescanso?: (exId: string, value: number | null) => void;
  onRemoveExercise?: (exId: string) => void;
  onMoveExercise?: (exId: string, dir: "UP" | "DOWN") => void;
  /** Arrastrar y soltar: `exId` queda en el lugar de `destinoId`. */
  onDropExercise?: (exId: string, destinoId: string) => void;
  onToggleSuperserie?: (exId: string) => void;
  onSave?: (modo?: SaveMode) => Promise<void>;
  isSaving?: boolean;
  saveSuccess?: boolean;
  errorMessage?: string | null;
  /** Nombre de la copia creada en "Mis plantillas" tras "Guardar como plantilla". */
  plantillaGuardada?: string | null;
  /** GOZS-1497: nombre de la plantilla creada con «Guardar también como plantilla». */
  copiaPlantilla?: string | null;
  /** GOZS-1497: casilla «Guardar también como plantilla» (solo rutina nueva de un alumno). */
  tambienPlantilla?: boolean;
  onTambienPlantillaChange?: (valor: boolean) => void;
  onSwitchToClassic?: () => void;
  /**
   * GOZS-1488: dentro de RoutineBuilderModal el tablero dibuja la misma tarjeta de ejercicio, el mismo
   * catálogo, los comentarios/etiquetas, el orden de días y las ventanas de la vista diaria (mismo estado).
   */
  renderEjercicio?: (ej: BuilderExercise, index: number) => React.ReactNode;
  onOpenCatalog?: () => void;
  extrasPlan?: React.ReactNode;
  accionesDia?: React.ReactNode;
  ventanas?: React.ReactNode;
}

export function RoutineBuilderWeeklyBoard(props: RoutineBuilderWeeklyBoardProps) {
  const {
    isOpen = true,
    embedded = false,
    onClose,
    catalogoEjercicios,
    alumnoId,
    alumnoNombre = "Plantilla maestra",
    planInicial,
    soloLectura = false,
    copiaPlantilla,
    tambienPlantilla,
    onTambienPlantillaChange,
    onSwitchToClassic,
    renderEjercicio,
    onOpenCatalog,
    extrasPlan,
    accionesDia,
    ventanas,
  } = props;
  // Editando el plan asignado de un alumno: los cambios aplican solo a ese plan
  const esEdicionAlumno = Boolean(planInicial?.alumno_id) && !soloLectura;

  const edicion = useTableroEdicion(props);
  const { days, handleAddExerciseToCurrentDay, diaABorrar, setDiaABorrar, borrarDia } = edicion;
  const guardado = useTableroGuardado(props, edicion);
  const renombrar = useRenombrarDia(edicion);

  // Sincronización Zustand bidireccional
  const setStudioBuilderMode = useCoachStudioStore((s) => s.setRoutineBuilderMode);

  // Filtros de biblioteca lateral
  const filtros = useFiltrosCatalogo(catalogoEjercicios, "Todos");
  const panel = useBibliotecaTablero();
  const [swapTarget, setSwapTarget] = React.useState<BuilderExercise | null>(null);
  const [previewEjercicio, setPreviewEjercicio] = React.useState<ExercisePreviewData | null>(null);
  const [draggedExerciseId, setDraggedExerciseId] = React.useState<string | null>(null);
  const { catalogoPorId, ejerciciosArchivadosEnRutina } = useCatalogoDeRutina(days, catalogoEjercicios);

  if (!isOpen && embedded) return null;

  const cabecera = (
    <TableroCabecera
      embedded={embedded}
      soloLectura={soloLectura}
      alumnoNombre={alumnoNombre}
      esEdicionAlumno={esEdicionAlumno}
      edicion={edicion}
      guardado={guardado}
      ejerciciosArchivados={ejerciciosArchivadosEnRutina}
      onClose={onClose}
      copiaPlantilla={copiaPlantilla}
      tambienPlantilla={tambienPlantilla}
      onTambienPlantillaChange={onTambienPlantillaChange}
      onVistaClasica={
        onSwitchToClassic &&
        (() => {
          setStudioBuilderMode("modal");
          onSwitchToClassic();
        })
      }
    />
  );

  const renderFila = (ex: BuilderExercise, exIdx: number, lista: BuilderExercise[]) =>
    renderEjercicio ? renderEjercicio(ex, exIdx) : (
      <TableroTarjetaEjercicio
        ex={ex}
        exIdx={exIdx}
        lista={lista}
        soloLectura={soloLectura}
        catalogoPorId={catalogoPorId}
        edicion={edicion}
        onPreview={setPreviewEjercicio}
        onSustituir={setSwapTarget}
      />
    );

  const cuerpo = (
    <div className="space-y-4">
      {extrasPlan && <div className="grid grid-cols-1 gap-4 md:grid-cols-2">{extrasPlan}</div>}
      <TableroDias edicion={edicion} renombrar={renombrar} accionesDia={accionesDia} />
      {edicion.currentDay && (
        <InterruptorRepetible
          repetible={edicion.currentDay.repetible ?? false}
          disabled={soloLectura || guardado.isSaving}
          onChange={(repetible) =>
            edicion.setDays(days.map((d, i) => (i === edicion.selectedDayIdx ? { ...d, repetible } : d)))
          }
        />
      )}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <TableroEjercicios
          soloLectura={soloLectura}
          edicion={edicion}
          catalogoActivosCount={filtros.activosCount}
          draggedExerciseId={draggedExerciseId}
          setDraggedExerciseId={setDraggedExerciseId}
          setIsCatalogDrawerOpen={panel.setIsCatalogDrawerOpen}
          renderEjercicio={renderFila}
          onOpenCatalog={onOpenCatalog}
        />
        <TableroBiblioteca
          soloLectura={soloLectura}
          filtros={filtros}
          edicion={edicion}
          panel={panel}
          setDraggedExerciseId={setDraggedExerciseId}
        />
      </div>
    </div>
  );

  /* Vista previa de video de un ejercicio y Quick Swap */
  const vistaPrevia = (
    <>
      {previewEjercicio && (
        <ExercisePreviewModal
          isOpen={true}
          exercise={previewEjercicio}
          onClose={() => setPreviewEjercicio(null)}
          catalogoEjercicios={catalogoEjercicios}
          onAddExercise={(data) => {
            const ejEncontrado =
              (data.id ? catalogoPorId.get(data.id) : undefined) ??
              catalogoEjercicios.find((e) => e.nombre === data.nombre);
            if (ejEncontrado) handleAddExerciseToCurrentDay(ejEncontrado);
            setPreviewEjercicio(null);
          }}
        />
      )}
      <QuickSwapDeRutina
        swapTarget={swapTarget}
        setSwapTarget={setSwapTarget}
        alumnoId={alumnoId}
        alumnoNombre={alumnoNombre}
        catalogoEjercicios={catalogoEjercicios}
        onReemplazar={edicion.handleReplaceExerciseFromSwap}
      />
      <ConfirmarBorrarDia
        dia={diaABorrar === null ? undefined : days[diaABorrar]}
        onCancelar={() => setDiaABorrar(null)}
        onConfirmar={() => {
          if (diaABorrar !== null) borrarDia(diaABorrar);
          setDiaABorrar(null);
        }}
      />
    </>
  );

  if (embedded) {
    return (
      <Card
        className="flex w-full flex-col"
        style={{ minHeight: 640 }}
        data-testid="routine-builder-weekly-board"
        data-constructor-rutina=""
      >
        <header className="border-b border-border p-4 lg:p-6">{cabecera}</header>
        <div className="p-4 lg:p-6">{cuerpo}</div>
        {vistaPrevia}
        {ventanas}
      </Card>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={(abierto) => !abierto && onClose?.()}>
      <DialogContent
        layout="sections"
        size="work"
        fullOnMobile
        aria-label="Tablero semanal de rutinas"
        data-testid="routine-builder-weekly-board"
      >
        <DialogHeader>{cabecera}</DialogHeader>
        <DialogBody>{cuerpo}</DialogBody>
        {vistaPrevia}
        {ventanas}
      </DialogContent>
    </Dialog>
  );
}

"use client";

import * as React from "react";
import { asignarGrupo, moverEjercicio, normalizarSuperseries } from "@/lib/superseries";
import { sustituirEjercicioEnDias } from "@/lib/sugerir-sustitutos";
import type { Ejercicio } from "@/types/database.types";
import { DEFAULT_BUILDER_DAYS, type BuilderDay, type BuilderExercise } from "./constructor-tipos";
import { conCampos, conSeries, crearDia, crearEjercicio, llevarEjercicioA } from "./edicion-dias";
import { mapPlanToBuilderDays } from "./rutina-payload";
import type { RoutineBuilderWeeklyBoardProps } from "./routine-builder-weekly-board";

/** Datos y acciones del tablero: los del constructor si llegan por props, propios si se usa suelto. */
export function useTableroEdicion({
  catalogoEjercicios,
  planInicial,
  diasIniciales,
  ejerciciosEnRutinaIniciales,

  // Props controladas
  planName: controlledPlanName,
  onPlanNameChange: controlledSetPlanName,
  comentarios: controlledComentarios,
  selectedTags: controlledSelectedTags,
  estado: controlledEstado,
  onEstadoChange: controlledSetEstado,
  days: controlledDays,
  onDaysChange: controlledSetDays,
  selectedDayIdx: controlledSelectedDayIdx,
  onSelectDayIdx: controlledSetSelectedDayIdx,
  onAddDay: controlledAddDay,
  onRemoveDay: controlledRemoveDay,
  onAddExerciseToCurrentDay: controlledAddExercise,
  onUpdateExercise: controlledUpdateExercise,
  onUpdateSeries: controlledUpdateSeries,
  onUpdateReps: controlledUpdateReps,
  onUpdateDescanso: controlledUpdateDescanso,
  onRemoveExercise: controlledRemoveExercise,
  onMoveExercise: controlledMoveExercise,
  onDropExercise: controlledDropExercise,
  onToggleSuperserie: controlledToggleSuperserie,
}: RoutineBuilderWeeklyBoardProps) {
  // Estado local si se usa como componente no controlado
  const [internalPlanName, setInternalPlanName] = React.useState(() => planInicial?.nombre ?? "");
  const [internalComentarios] = React.useState(() => planInicial?.comentarios ?? "");
  const [internalSelectedTags] = React.useState<string[]>(
    () => (planInicial as any)?.tags ?? []
  );
  const [internalEstado, setInternalEstado] = React.useState<"BORRADOR" | "ACTIVO">(
    () => (planInicial?.estado === "ACTIVO" ? "ACTIVO" : "BORRADOR")
  );
  const [internalDays, setInternalDays] = React.useState<BuilderDay[]>(() => {
    if (planInicial) {
      return mapPlanToBuilderDays(
        planInicial.id,
        diasIniciales ?? [],
        ejerciciosEnRutinaIniciales ?? [],
        catalogoEjercicios
      );
    }
    return DEFAULT_BUILDER_DAYS.length > 0
      ? DEFAULT_BUILDER_DAYS
      : [
          {
            id: `builder-day-${Date.now()}`,
            nombre: "Día 1 · Principal",
            orden: 1,
            repetible: false,
            ejercicios: [],
          },
        ];
  });
  const [internalSelectedDayIdx, setInternalSelectedDayIdx] = React.useState(0);
  const [diaABorrar, setDiaABorrar] = React.useState<number | null>(null);

  // Selector efectivo (controlado vs interno)
  const isControlled = controlledDays !== undefined;
  const planName = isControlled ? controlledPlanName ?? "" : internalPlanName;
  const setPlanName = isControlled ? controlledSetPlanName ?? (() => {}) : setInternalPlanName;
  const comentarios = isControlled ? controlledComentarios ?? "" : internalComentarios;
  const selectedTags = isControlled ? controlledSelectedTags ?? [] : internalSelectedTags;
  const estado = isControlled ? controlledEstado ?? "BORRADOR" : internalEstado;
  const setEstado = isControlled ? controlledSetEstado ?? (() => {}) : setInternalEstado;
  const days = isControlled ? controlledDays ?? [] : internalDays;
  const setDays = isControlled ? controlledSetDays ?? (() => {}) : setInternalDays;
  const selectedDayIdx = isControlled ? controlledSelectedDayIdx ?? 0 : internalSelectedDayIdx;
  const setSelectedDayIdx = isControlled ? controlledSetSelectedDayIdx ?? (() => {}) : setInternalSelectedDayIdx;

  const currentDay = days[selectedDayIdx] ?? days[0] ?? null;

  // Handlers para modo no controlado
  const handleAddDay = () => {
    if (controlledAddDay) {
      controlledAddDay();
    } else {
      const newDay = crearDia(days.length + 1);
      const updated = normalizarSuperseries([...days, newDay], null);
      setInternalDays(updated);
      setSelectedDayIdx(days.length);
    }
  };

  const handleRemoveDay = (idx: number = selectedDayIdx) => {
    if (controlledRemoveDay) {
      controlledRemoveDay(idx);
    } else {
      if (days.length <= 1) return;
      if ((days[idx]?.ejercicios.length ?? 0) > 0) setDiaABorrar(idx);
      else borrarDia(idx);
    }
  };

  const borrarDia = (idx: number) => {
    const updated = days.filter((_, i) => i !== idx).map((d, i) => ({ ...d, orden: i + 1 }));
    setInternalDays(normalizarSuperseries(updated, null));
    setSelectedDayIdx(Math.max(0, Math.min(idx, updated.length - 1)));
  };

  const handleAddExerciseToCurrentDay = (ej: Ejercicio) => {
    if (controlledAddExercise) {
      controlledAddExercise(ej);
    } else {
      if (!currentDay) return;
      const newExercise = crearEjercicio(ej, {
        id: `be-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        series: 3,
        repeticiones: "10",
        es_superserie: false,
        grupo_superserie: null,
      });
      setInternalDays((prev) =>
        prev.map((d, i) => (i === selectedDayIdx ? { ...d, ejercicios: [...d.ejercicios, newExercise] } : d))
      );
    }
  };

  const handleUpdateExercise = (exId: string, field: keyof BuilderExercise, value: any) => {
    if (controlledUpdateExercise) {
      controlledUpdateExercise(exId, field, value);
    } else {
      setInternalDays((prev) => conCampos(prev, selectedDayIdx, exId, { [field]: value }));
    }
  };

  const handleUpdateSeries = (exId: string, val: number | null) => {
    if (controlledUpdateSeries) {
      controlledUpdateSeries(exId, val);
    } else {
      setInternalDays((prev) => conSeries(prev, selectedDayIdx, exId, val));
    }
  };

  const handleUpdateReps = (exId: string, val: string) => {
    if (controlledUpdateReps) {
      controlledUpdateReps(exId, val);
    } else {
      handleUpdateExercise(exId, "repeticiones", val);
    }
  };

  const handleUpdateDescanso = (exId: string, val: number | null) => {
    if (controlledUpdateDescanso) {
      controlledUpdateDescanso(exId, val);
    } else {
      handleUpdateExercise(exId, "descanso_segundos", val);
    }
  };

  const handleUpdateRangoDescanso = (exId: string, min: number | null, max: number | null) => {
    if (controlledUpdateDescanso || controlledUpdateExercise) {
      handleUpdateDescanso(exId, min);
      handleUpdateExercise(exId, "descanso_max_segundos", max);
      return;
    }
    // GOZS-1499: mínimo y tope juntos, para no pisar un rango a medio escribir ("60/")
    setInternalDays((prev) =>
      conCampos(prev, selectedDayIdx, exId, { descanso_segundos: min, descanso_max_segundos: max })
    );
  };

  const handleRemoveExercise = (exId: string) => {
    if (controlledRemoveExercise) {
      controlledRemoveExercise(exId);
    } else {
      setInternalDays((prev) =>
        prev.map((d, i) =>
          i === selectedDayIdx
            ? {
                ...d,
                ejercicios: d.ejercicios.filter((e) => e.id !== exId),
              }
            : d
        )
      );
    }
  };

  const handleMoveExercise = (exId: string, dir: "UP" | "DOWN") => {
    if (controlledMoveExercise) {
      controlledMoveExercise(exId, dir);
    } else {
      if (!currentDay) return;
      const idx = currentDay.ejercicios.findIndex((e) => e.id === exId);
      if (idx < 0) return;
      const updatedList = moverEjercicio(currentDay.ejercicios, idx, dir);
      setInternalDays((prev) =>
        prev.map((d, i) => (i === selectedDayIdx ? { ...d, ejercicios: updatedList } : d))
      );
    }
  };

  const handleDropExercise = (exId: string, destinoId: string) => {
    if (controlledDropExercise) {
      controlledDropExercise(exId, destinoId);
    } else {
      setInternalDays((prev) =>
        prev.map((d, i) =>
          i === selectedDayIdx ? { ...d, ejercicios: llevarEjercicioA(d.ejercicios, exId, destinoId) } : d
        )
      );
    }
  };

  const handleToggleSuperserie = (exId: string) => {
    if (controlledToggleSuperserie) {
      controlledToggleSuperserie(exId);
    } else {
      if (!currentDay) return;
      const ex = currentDay.ejercicios.find((e) => e.id === exId);
      if (!ex) return;
      let nuevoGrupo: number | null = null;
      if (!ex.es_superserie || ex.grupo_superserie === null) {
        // Encontrar siguiente número de grupo disponible en el día
        const maxGrupo = Math.max(0, ...currentDay.ejercicios.map((e) => e.grupo_superserie ?? 0));
        nuevoGrupo = maxGrupo + 1;
      }
      const updated = asignarGrupo(currentDay.ejercicios, exId, nuevoGrupo);
      setInternalDays((prev) =>
        prev.map((d, i) => (i === selectedDayIdx ? { ...d, ejercicios: updated } : d))
      );
    }
  };

  const handleReplaceExerciseFromSwap = (builderExId: string, nuevo: Ejercicio) => {
    setDays(sustituirEjercicioEnDias(days, builderExId, nuevo));
  };

  return {
    isControlled,
    planName, setPlanName,
    comentarios,
    selectedTags,
    estado, setEstado,
    days, setDays,
    selectedDayIdx, setSelectedDayIdx,
    currentDay,
    diaABorrar, setDiaABorrar,
    borrarDia,
    handleAddDay,
    handleRemoveDay,
    handleAddExerciseToCurrentDay,
    handleUpdateExercise,
    handleUpdateSeries,
    handleUpdateReps,
    handleUpdateRangoDescanso,
    handleRemoveExercise,
    handleMoveExercise,
    handleDropExercise,
    handleToggleSuperserie,
    handleReplaceExerciseFromSwap,
  };
}

export type TableroEdicion = ReturnType<typeof useTableroEdicion>;

/** Renombrar un día desde su ficha: Enter o salir confirma, Escape descarta. */
export function useRenombrarDia({ days, setDays }: Pick<TableroEdicion, "days" | "setDays">) {
  const [editingDayNameIdx, setEditingDayNameIdx] = React.useState<number | null>(null);
  const [tempDayName, setTempDayName] = React.useState("");

  const handleStartRenameDay = (idx: number) => {
    setEditingDayNameIdx(idx);
    setTempDayName(days[idx]?.nombre ?? `Día ${idx + 1}`);
  };

  const handleConfirmRenameDay = (idx: number) => {
    if (tempDayName.trim() !== "") {
      setDays(
        days.map((d, i) => (i === idx ? { ...d, nombre: tempDayName.trim() } : d))
      );
    }
    setEditingDayNameIdx(null);
  };

  return {
    editingDayNameIdx, setEditingDayNameIdx,
    tempDayName, setTempDayName,
    handleStartRenameDay,
    handleConfirmRenameDay,
  };
}

export type RenombrarDia = ReturnType<typeof useRenombrarDia>;

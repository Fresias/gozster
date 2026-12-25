"use client";

import * as React from "react";
import {
  asignarGrupo,
  igualarSeriesAlPrimero,
  moverEjercicio,
  normalizarSuperseries,
} from "@/lib/superseries";
import { duplicarDia } from "@/lib/copiar-dia";
import { parsePyramidSeriesCount } from "@/lib/routine-helpers";
import { sustituirEjercicioEnDias } from "@/lib/sugerir-sustitutos";
import type { Ejercicio } from "@/types/database.types";
import type { BuilderDay, BuilderExercise } from "./constructor-tipos";
import { conCampos, conSeries, crearDia, crearEjercicio, llevarEjercicioA } from "./edicion-dias";

/** Día elegido, circuito de superserie abierto y todas las acciones sobre días y ejercicios. */
export function useEdicionDias({
  days,
  setDays,
  onPedirBorrarDia,
}: {
  days: BuilderDay[];
  setDays: React.Dispatch<React.SetStateAction<BuilderDay[]>>;
  /** El día tiene ejercicios: se confirma antes de borrarlo. */
  onPedirBorrarDia: (index: number) => void;
}) {
  const [selectedDayIdx, setSelectedDayIdx] = React.useState(0);
  // Grupo del circuito de superserie abierto: los ejercicios nuevos entran hasta cerrarlo
  const [openCircuit, setOpenCircuit] = React.useState<number | null>(null);

  const currentDay = days[selectedDayIdx] || days[0];

  // Toda acción sobre el día actual termina normalizando: ningún grupo queda de 1 ni partido,
  // y cada superserie toma las series de su primer ejercicio (sumar, unir, mover o quitar)
  const actualizarDiaActual = (fn: (lista: BuilderExercise[]) => BuilderExercise[]) => {
    setDays((prev) =>
      normalizarSuperseries(
        prev.map((d, idx) => (idx === selectedDayIdx ? { ...d, ejercicios: fn(d.ejercicios) } : d)),
        openCircuit
      ).map((d, idx) => (idx === selectedDayIdx ? { ...d, ejercicios: igualarSeriesAlPrimero(d.ejercicios) } : d))
    );
  };

  // Cambiar de día cierra el circuito abierto (no puede cruzar días)
  const irADia = (idx: number) => {
    setOpenCircuit(null);
    setDays((prev) => normalizarSuperseries(prev, null));
    setSelectedDayIdx(idx);
  };

  const handleAddDay = () => {
    const newDay = crearDia(days.length + 1);
    setOpenCircuit(null);
    setDays(normalizarSuperseries([...days, newDay], null));
    setSelectedDayIdx(days.length);
  };

  const handleMoveDay = (index: number, direction: "UP" | "DOWN") => {
    const targetIdx = direction === "UP" ? index - 1 : index + 1;
    if (targetIdx < 0 || targetIdx >= days.length) return;
    const list = [...days];
    const [moved] = list.splice(index, 1);
    if (!moved) return;
    list.splice(targetIdx, 0, moved);
    setDays(list.map((d, i) => ({ ...d, orden: i + 1 })));
    setSelectedDayIdx(targetIdx);
  };

  const handleRemoveDay = (index: number = selectedDayIdx) => {
    const dia = days[index];
    if (!dia || days.length <= 1) return;
    if (dia.ejercicios.length > 0) {
      onPedirBorrarDia(index);
      return;
    }
    borrarDia(index);
  };

  const borrarDia = (index: number) => {
    setOpenCircuit(null);
    setDays(days.filter((_, i) => i !== index).map((d, i) => ({ ...d, orden: i + 1 })));
    setSelectedDayIdx(Math.min(selectedDayIdx > index ? selectedDayIdx - 1 : selectedDayIdx, days.length - 2));
  };

  // GOZS-1498: la copia (IDs y superseries propias) entra a continuación del día y queda seleccionada
  const handleDuplicateDay = (index: number = selectedDayIdx) => {
    if (!days[index]) return;
    setOpenCircuit(null);
    setDays(normalizarSuperseries(duplicarDia(days, index), null));
    setSelectedDayIdx(index + 1);
  };

  const agregarEjercicioAlDia = (ej: Ejercicio) => {
    const newExercise = crearEjercicio(ej, {
      id: `be-${Date.now()}`,
      series: openCircuit !== null ? 0 : null,
      repeticiones: "",
      es_superserie: openCircuit !== null,
      grupo_superserie: openCircuit,
    });

    // Entra al final del día; con un circuito abierto queda en él y se acomoda con ▲/▼ o al guardar
    actualizarDiaActual((lista) => [...lista, newExercise]);
  };

  // GOZS-1499: campos que cambian juntos (mínimo y tope de un rango) en una sola actualización
  const handleUpdateCampos = (exId: string, campos: Partial<BuilderExercise>) => {
    setDays((prev) => conCampos(prev, selectedDayIdx, exId, campos));
  };

  const handleUpdateExercise = (
    exId: string,
    field: keyof BuilderExercise,
    value: any
  ) => {
    handleUpdateCampos(exId, { [field]: value });
  };

  const handleUpdateSeries = (exId: string, value: number | null) => {
    setDays((prev) => conSeries(prev, selectedDayIdx, exId, value));
  };

  const handleUpdateReps = (exId: string, value: string) => {
    const pyramidCount = parsePyramidSeriesCount(value);

    setDays((prev) =>
      prev.map((d, idx) => {
        if (idx !== selectedDayIdx) return d;
        const targetEx = d.ejercicios.find((e) => e.id === exId);
        if (!targetEx) return d;

        const nuevoSeries = pyramidCount !== null ? pyramidCount : targetEx.series;

        if (
          pyramidCount !== null &&
          targetEx.es_superserie &&
          targetEx.grupo_superserie !== null
        ) {
          const circuito = d.ejercicios.filter(
            (e) => e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie
          );
          const esPrimero = circuito.length > 0 && circuito[0]!.id === exId;
          if (esPrimero) {
            return {
              ...d,
              ejercicios: d.ejercicios.map((e) => {
                if (e.id === exId) {
                  return { ...e, repeticiones: value, series: nuevoSeries };
                }
                if (e.es_superserie && e.grupo_superserie === targetEx.grupo_superserie) {
                  return { ...e, series: nuevoSeries };
                }
                return e;
              }),
            };
          }
        }

        return {
          ...d,
          ejercicios: d.ejercicios.map((e) =>
            e.id === exId
              ? {
                  ...e,
                  repeticiones: value,
                  ...(pyramidCount !== null ? { series: pyramidCount } : {}),
                }
              : e
          ),
        };
      })
    );
  };

  const handleUpdateMedicion = (exId: string, tipo: "REPS" | "TIEMPO") => {
    setDays((prev) =>
      prev.map((d, idx) =>
        idx === selectedDayIdx
          ? {
              ...d,
              ejercicios: d.ejercicios.map((e) => {
                if (e.id !== exId) return e;
                if (tipo === "TIEMPO") {
                  const seg = e.tiempo_objetivo_segundos ?? 30;
                  return {
                    ...e,
                    tipo_medicion: "TIEMPO",
                    tiempo_objetivo_segundos: seg,
                    repeticiones: String(seg),
                  };
                } else {
                  return {
                    ...e,
                    tipo_medicion: "REPS",
                    tiempo_objetivo_segundos: null,
                    repeticiones:
                      e.repeticiones && !isNaN(Number(e.repeticiones))
                        ? e.repeticiones
                        : "10",
                  };
                }
              }),
            }
          : d
      )
    );
  };

  const handleRemoveExercise = (exId: string) => {
    actualizarDiaActual((lista) => lista.filter((e) => e.id !== exId));
  };

  const handleMoveExercise = (index: number, direction: "UP" | "DOWN") => {
    actualizarDiaActual((lista) => moverEjercicio(lista, index, direction));
  };

  const handleDropExercise = (exId: string, destinoId: string) => {
    actualizarDiaActual((lista) => llevarEjercicioA(lista, exId, destinoId));
  };

  // Superserie como circuito: tocar abre uno nuevo, tocar de nuevo lo cierra
  const handleToggleSuperset = (exId: string) => {
    if (!currentDay) return;
    const ex = currentDay.ejercicios.find((e) => e.id === exId);
    if (!ex) return;

    if (openCircuit !== null) {
      if (ex.grupo_superserie === openCircuit) {
        // Cerrar circuito: si quedó de 1 pasa a ser normal
        setOpenCircuit(null);
        setDays((prev) => normalizarSuperseries(prev, null));
      } else {
        // Un ejercicio existente (suelto o de otra superserie) se une al circuito abierto
        actualizarDiaActual((lista) => asignarGrupo(lista, exId, openCircuit));
      }
      return;
    }
    if (ex.es_superserie) {
      actualizarDiaActual((lista) => asignarGrupo(lista, exId, null));
      return;
    }
    const group = Math.max(0, ...days.flatMap((d) => d.ejercicios.map((e) => e.grupo_superserie ?? 0))) + 1;
    setOpenCircuit(group);
    setDays((prev) =>
      normalizarSuperseries(
        prev.map((d, idx) =>
          idx === selectedDayIdx
            ? {
                ...d,
                ejercicios: d.ejercicios.map((e) =>
                  e.id === exId
                    ? {
                        ...e,
                        es_superserie: true,
                        grupo_superserie: group,
                        series: e.series ?? 0,
                      }
                    : e
                ),
              }
            : d
        ),
        group
      )
    );
  };

  // Mover a otra superserie del mismo día (select nativo)
  const handleMoveToGroup = (exId: string, value: string) => {
    actualizarDiaActual((lista) => asignarGrupo(lista, exId, value === "" ? null : Number(value)));
  };

  const handleToggleTipoSerie = (exId: string, tipo: "WARMUP" | "DROPSET") => {
    const ex = currentDay?.ejercicios.find((e) => e.id === exId);
    if (!ex) return;
    const nuevoTipo = ex.tipo_serie === tipo ? "NORMAL" : tipo;
    const esSuperserieWarmup =
      tipo === "WARMUP" && Boolean(ex.es_superserie && ex.grupo_superserie !== null);

    setDays((prev) =>
      prev.map((d, idx) =>
        idx === selectedDayIdx
          ? {
              ...d,
              ejercicios: d.ejercicios.map((e) => {
                const esAfectado =
                  e.id === exId ||
                  (esSuperserieWarmup &&
                    Boolean(e.es_superserie && e.grupo_superserie === ex.grupo_superserie));

                if (!esAfectado) return e;

                if (nuevoTipo === "DROPSET") {
                  return {
                    ...e,
                    tipo_serie: "DROPSET",
                    repeticiones: "AL FALLO",
                    descanso_segundos: 0,
                  };
                }
                if (e.tipo_serie === "DROPSET") {
                  return {
                    ...e,
                    tipo_serie: nuevoTipo,
                    repeticiones: e.repeticiones === "AL FALLO" ? "10" : e.repeticiones,
                    descanso_segundos: e.descanso_segundos === 0 ? 90 : e.descanso_segundos,
                  };
                }
                return { ...e, tipo_serie: nuevoTipo };
              }),
            }
          : d
      )
    );
  };

  const handleReplaceExerciseFromSwap = (builderExId: string, nuevo: Ejercicio) => {
    setDays((prev) => sustituirEjercicioEnDias(prev, builderExId, nuevo));
  };

  /** Nombre del día actual (vista clásica). */
  const renombrarDiaActual = (val: string) => {
    setDays((prev) =>
      prev.map((d, idx) => (idx === selectedDayIdx ? { ...d, nombre: val } : d))
    );
  };

  return {
    selectedDayIdx,
    currentDay,
    openCircuit,
    irADia,
    handleAddDay,
    handleMoveDay,
    handleRemoveDay,
    borrarDia,
    handleDuplicateDay,
    renombrarDiaActual,
    agregarEjercicioAlDia,
    handleUpdateExercise,
    handleUpdateCampos,
    handleUpdateSeries,
    handleUpdateReps,
    handleUpdateMedicion,
    handleRemoveExercise,
    handleMoveExercise,
    handleDropExercise,
    handleToggleSuperset,
    handleMoveToGroup,
    handleToggleTipoSerie,
    handleReplaceExerciseFromSwap,
  };
}

export type EdicionDias = ReturnType<typeof useEdicionDias>;

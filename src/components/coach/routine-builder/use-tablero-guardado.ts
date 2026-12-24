"use client";

import * as React from "react";
import { supabase } from "@/lib/supabase/client";
import { nombreUnico } from "@/lib/rutinas-biblioteca";
import { normalizarSuperseries } from "@/lib/superseries";
import { validarRutina } from "@/lib/validar-rutina";
import { guardarRutinaConArbol } from "@/services/rutinas-service";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import type { SaveMode } from "./constructor-tipos";
import { buildGuardarRutinaPayload, clasificarErrorGuardado } from "./rutina-payload";
import type { RoutineBuilderWeeklyBoardProps } from "./routine-builder-weekly-board";
import type { TableroEdicion } from "./use-tablero-edicion";

/** Guardado del tablero: el del constructor si llega por props; si no, uno propio más simple. */
export function useTableroGuardado(
  {
    onClose,
    alumnoId,
    planInicial,
    onRoutineSaved,
    nombresExistentes,
    onSave: controlledSave,
    isSaving: controlledIsSaving,
    saveSuccess: controlledSaveSuccess,
    errorMessage: controlledErrorMessage,
    plantillaGuardada: controlledPlantillaGuardada,
  }: RoutineBuilderWeeklyBoardProps,
  { isControlled, planName, comentarios, selectedTags, estado, days }: TableroEdicion,
) {
  const [internalPlantillaGuardada, setInternalPlantillaGuardada] = React.useState<string | null>(null);
  const plantillaGuardada = controlledPlantillaGuardada !== undefined ? controlledPlantillaGuardada : internalPlantillaGuardada;
  const [internalIsSaving, setInternalIsSaving] = React.useState(false);
  const [internalSaveSuccess, setInternalSaveSuccess] = React.useState(false);
  const [internalErrorMessage, setInternalErrorMessage] = React.useState<string | null>(null);
  const aplicarRutinaGuardada = useCoachStudioStore((s) => s.aplicarRutinaGuardada);
  const isSaving = isControlled ? controlledIsSaving ?? false : internalIsSaving;
  const saveSuccess = isControlled ? controlledSaveSuccess ?? false : internalSaveSuccess;
  const errorMessage = isControlled ? controlledErrorMessage ?? null : internalErrorMessage;

  // Candado para guardado interno
  const lockRef = React.useRef(false);
  const versionRef = React.useRef<string | undefined>(planInicial?.updated_at);

  const handleSaveInternal = async (modo: SaveMode = "guardar") => {
    if (controlledSave) {
      return controlledSave(modo);
    }
    if (lockRef.current) return;
    lockRef.current = true;
    setInternalIsSaving(true);
    setInternalErrorMessage(null);
    setInternalPlantillaGuardada(null);
    const comoPlantilla = modo === "plantilla";

    const payload = buildGuardarRutinaPayload({
      planId: planInicial?.id,
      version: versionRef.current,
      comoNueva: modo !== "guardar" && !comoPlantilla,
      comoPlantilla,
      nombre: (modo === "nueva" || comoPlantilla) && nombresExistentes ? nombreUnico(planName, nombresExistentes) : planName,
      comentarios,
      tags: selectedTags,
      alumnoId: comoPlantilla ? undefined : alumnoId,
      estado: comoPlantilla ? "ACTIVO" : estado,
      days: normalizarSuperseries(days, null, true),
    });

    try {
      const validacion = validarRutina({ nombre: planName, days });
      const claves = Object.keys(validacion.errores);
      if (claves.length > 0) {
        throw { code: "GZ010", message: `Revisá los campos obligatorios (${claves.length} errores).`, details: claves.join(", ") };
      }

      // OPT-07: un viaje; la RPC devuelve el plan con su árbol y los otros planes que tocó.
      const guardada = await guardarRutinaConArbol(payload, undefined, supabase);

      if (comoPlantilla) setInternalPlantillaGuardada(payload.nombre);
      else if (guardada.plan.updated_at) versionRef.current = guardada.plan.updated_at;
      setInternalSaveSuccess(true);
      if (onRoutineSaved) {
        onRoutineSaved(guardada);
      } else {
        await aplicarRutinaGuardada(guardada);
      }
      setTimeout(() => {
        setInternalSaveSuccess(false);
        if (onClose) onClose();
      }, 1200);
    } catch (err: any) {
      const { mensaje } = clasificarErrorGuardado(err, modo);
      setInternalErrorMessage(mensaje);
    } finally {
      lockRef.current = false;
      setInternalIsSaving(false);
    }
  };

  return { plantillaGuardada, isSaving, saveSuccess, errorMessage, handleSaveInternal };
}

export type TableroGuardado = ReturnType<typeof useTableroGuardado>;

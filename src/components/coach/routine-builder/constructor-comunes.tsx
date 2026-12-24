"use client";

import * as React from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Chip, ChipButton } from "@/components/ui/chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AlertCircle, AlertTriangle } from "@/components/ui/icons";
import { TEXTO_EJERCICIO_PROPIO, TEXTO_RUTINA_CON_ARCHIVADOS } from "@/lib/catalogo-ejercicios-v12";
import type { Ejercicio } from "@/types/database.types";
import { QuickSwapModal } from "../quick-swap-modal";
import type { BuilderExercise } from "./constructor-tipos";
import type { FiltrosCatalogo } from "./use-filtros-catalogo";

/** Piezas idénticas en la vista clásica y en el Tablero semanal. Lo que difiere entra por parámetro. */

/** K11 · Ayuda de un control: reemplaza al `title` nativo. Sin texto, deja pasar el hijo tal cual. */
export function Ayuda({ texto, children }: { texto?: string; children: React.ReactElement }) {
  if (!texto) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent>{texto}</TooltipContent>
    </Tooltip>
  );
}

/** `consejo` sigue a los nombres (empieza con el punto): cada vista lo redacta distinto. */
export function AlertaArchivados({
  ejercicios,
  consejo,
  className,
}: {
  ejercicios: Ejercicio[];
  consejo: string;
  className?: string;
}) {
  if (ejercicios.length === 0) return null;
  return (
    <Alert
      variant="warning"
      icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
      data-testid="alerta-rutina-ejercicios-archivados"
      className={className}
    >
      <AlertTitle>{TEXTO_RUTINA_CON_ARCHIVADOS}</AlertTitle>
      <AlertDescription>
        {ejercicios.map((e) => e.nombre).join(", ")}{consejo}
      </AlertDescription>
    </Alert>
  );
}

export function ChipEjercicioPropio({ "data-testid": testId }: { "data-testid": string }) {
  return (
    <Chip
      variant="warning"
      icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
      title={TEXTO_EJERCICIO_PROPIO}
      data-testid={testId}
    >
      (!) {TEXTO_EJERCICIO_PROPIO}
    </Chip>
  );
}

export function ChipsFiltroCatalogo({
  filtros,
  testIdPrefix,
}: {
  filtros: FiltrosCatalogo;
  testIdPrefix: "catalog" | "board";
}) {
  const { soloUnilateral, setSoloUnilateral, soloAltoRendimiento, setSoloAltoRendimiento } = filtros;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <ChipButton
        pressed={soloUnilateral}
        onClick={() => setSoloUnilateral((v) => !v)}
        data-testid={`${testIdPrefix}-filtro-unilateral`}
      >
        Unilateral
      </ChipButton>
      <ChipButton
        pressed={soloAltoRendimiento}
        onClick={() => setSoloAltoRendimiento((v) => !v)}
        data-testid={`${testIdPrefix}-filtro-alto-rendimiento`}
      >
        Alto rendimiento
      </ChipButton>
    </div>
  );
}

/** Sustitución por molestia de una fila de la rutina. */
export function QuickSwapDeRutina({
  swapTarget,
  setSwapTarget,
  alumnoId,
  alumnoNombre,
  catalogoEjercicios,
  onReemplazar,
}: {
  swapTarget: BuilderExercise | null;
  setSwapTarget: (ej: BuilderExercise | null) => void;
  alumnoId?: string;
  alumnoNombre: string;
  catalogoEjercicios: Ejercicio[];
  onReemplazar: (filaId: string, nuevo: Ejercicio) => void;
}) {
  return (
    <QuickSwapModal
      isOpen={swapTarget !== null}
      onClose={() => setSwapTarget(null)}
      alumnoNombre={alumnoNombre}
      alumnoId={alumnoId ?? ""}
      ejercicioActual={swapTarget?.nombre ?? ""}
      ejercicioActualId={swapTarget?.ejercicio_id}
      catalogoEjercicios={catalogoEjercicios}
      onSelectEjercicio={(nuevo) => {
        if (swapTarget) onReemplazar(swapTarget.id, nuevo);
      }}
      onSwapSuccess={() => setSwapTarget(null)}
    />
  );
}

export function mensajeRutinaGuardada(plantillaGuardada: string | null, copiaPlantilla?: string | null): string {
  return plantillaGuardada
      ? `Guardada como plantilla “${plantillaGuardada}” en Mis plantillas. La rutina del alumno no cambió.`
      : copiaPlantilla
      ? `Rutina guardada. También quedó la plantilla “${copiaPlantilla}” en Plantillas: son independientes.`      : "Rutina guardada.";
}

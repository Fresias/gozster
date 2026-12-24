"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { DraftNumberInput } from "@/components/ui/draft-number-input";
import { Field } from "@/components/ui/field";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { RangoSegundosInput } from "@/components/ui/rango-segundos-input";
import { AlertCircle, ArrowRightLeft, ChevronDown, ChevronUp, GripVertical, Trash2, Video } from "@/components/ui/icons";
import { StudioButton } from "@/components/coach/glass";
import { esEjercicioArchivado, esEjercicioPropio } from "@/lib/catalogo-ejercicios-v12";
import { etiquetaSuperserieDelDia } from "@/lib/superseries";
import { mensajeErrorReps, pistaRangoReps } from "@/lib/validar-rutina";
import type { Ejercicio } from "@/types/database.types";
import { ChipEjercicioPropio } from "./chip-ejercicio-propio";
import type { BuilderExercise } from "./constructor-tipos";
import type { ExercisePreviewData } from "./exercise-preview-modal";
import type { TableroEdicion } from "./use-tablero-edicion";

/** Fila propia del tablero suelto. Dentro del constructor se usa `TarjetaEjercicio` (GOZS-1488). */
export function TableroTarjetaEjercicio({
  ex,
  exIdx,
  lista,
  soloLectura,
  catalogoPorId,
  edicion,
  onPreview: setPreviewEjercicio,
  onSustituir: setSwapTarget,
}: {
  ex: BuilderExercise;
  exIdx: number;
  /** Ejercicios del día, para numerar la superserie. */
  lista: BuilderExercise[];
  soloLectura: boolean;
  catalogoPorId: Map<string, Ejercicio>;
  edicion: TableroEdicion;
  onPreview: (data: ExercisePreviewData) => void;
  onSustituir: (ex: BuilderExercise) => void;
}) {
  const {
    handleUpdateExercise,
    handleUpdateSeries,
    handleUpdateReps,
    handleUpdateRangoDescanso,
    handleRemoveExercise,
    handleMoveExercise,
    handleToggleSuperserie,
  } = edicion;
  const esSuperserie = ex.es_superserie && ex.grupo_superserie !== null;
  const errorReps = ex.repeticiones.trim() !== "" ? mensajeErrorReps(ex.repeticiones) : null;
  const pistaReps = pistaRangoReps(ex.repeticiones);
  return (
    <Card selected={Boolean(esSuperserie)} className="flex flex-col gap-3 p-3 lg:p-4">
      {/* Fila superior: asa, orden, nombre, ficha de superserie y controles */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="s-orden__asa" aria-hidden="true">
          <GripVertical className="s-ic s-ic-16" />
        </span>

        <span className="s-t-num grid size-6 shrink-0 place-items-center rounded-full bg-muted text-foreground">
          {exIdx + 1}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="s-t-strong truncate text-foreground" data-testid={`board-exercise-name-${ex.id}`}>
              {ex.nombre}
            </span>
            {catalogoPorId.get(ex.ejercicio_id) &&
              esEjercicioArchivado(catalogoPorId.get(ex.ejercicio_id)!) && (
                <Chip variant="warning" data-testid={`board-badge-archivado-${ex.id}`}>
                  Archivado
                </Chip>
              )}
            {catalogoPorId.get(ex.ejercicio_id) &&
              esEjercicioPropio(catalogoPorId.get(ex.ejercicio_id)!) && (
              <ChipEjercicioPropio data-testid={`board-indicador-propio-${ex.id}`} />
              )}
            {ex.url_video && (
              <IconButton
                size="sm"
                aria-label={`Ver video de ${ex.nombre}`}
                onClick={() => {
                  const cat = catalogoPorId.get(ex.ejercicio_id);
                  setPreviewEjercicio({
                    ...(cat ?? {}),
                    id: ex.ejercicio_id,
                    nombre: ex.nombre,
                    musculos_principales: cat?.musculos_principales ?? [],
                    url_video: ex.url_video ?? cat?.url_video ?? null,
                    url_video_2: cat?.url_video_2 ?? null,
                  });
                }}
                data-testid={`board-exercise-video-btn-${ex.id}`}
              >
                <Video className="s-ic s-ic-16" aria-hidden="true" />
              </IconButton>
            )}
            {!soloLectura && (
              <StudioButton
                plano
                variant="ghost"
                size="sm"
                onClick={() => setSwapTarget(ex)}
                data-testid={`board-quick-swap-btn-${ex.id}`}
              >
                <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                Sustituir
              </StudioButton>
            )}
          </div>

          {/* Ficha de superserie agrupada */}
          {esSuperserie && (
            <div className="mt-1">
              <Chip variant="ink" data-testid={`board-superserie-badge-${ex.id}`}>
                {etiquetaSuperserieDelDia(lista, ex)}
              </Chip>
            </div>
          )}
        </div>

        {/* Controles de orden y acciones */}
        <div className="ml-auto flex items-center gap-1">
          <StudioButton
            plano
            variant={esSuperserie ? "secondary" : "ghost"}
            size="sm"
            aria-pressed={Boolean(esSuperserie)}
            onClick={() => handleToggleSuperserie(ex.id)}
            data-testid={`board-toggle-superserie-${ex.id}`}
          >
            {esSuperserie ? "Desagrupar" : "Superserie"}
          </StudioButton>
          <IconButton
            aria-label="Subir"
            disabled={exIdx === 0}
            onClick={() => handleMoveExercise(ex.id, "UP")}
            data-testid={`board-move-up-${ex.id}`}
          >
            <ChevronUp className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>
          <IconButton
            aria-label="Bajar"
            disabled={exIdx === lista.length - 1}
            onClick={() => handleMoveExercise(ex.id, "DOWN")}
            data-testid={`board-move-down-${ex.id}`}
          >
            <ChevronDown className="s-ic s-ic-20" aria-hidden="true" />
          </IconButton>
          <IconButton
            aria-label="Quitar ejercicio"
            onClick={() => handleRemoveExercise(ex.id)}
            data-testid={`board-remove-exercise-${ex.id}`}
          >
            <Trash2 className="s-ic s-ic-20 text-danger-soft-foreground" aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {/* Fila inferior: campos editables en línea (series, repeticiones, descanso, RPE) */}
      <div className="grid grid-cols-2 gap-3 border-t border-border pt-3 md:grid-cols-4">
        <Field label="Series">
          {(control) => (
            <NumberField
              control={
                <DraftNumberInput
                  min="1"
                  max="20"
                  step="1"
                  value={ex.series}
                  onValue={(n) => handleUpdateSeries(ex.id, n)}
                  data-testid={`board-exercise-series-input-${ex.id}`}
                  {...control}
                />
              }
            />
          )}
        </Field>

        <div className="space-y-1">
          <Field label="Reps">
            {(control) => (
              <Input
                type="text"
                className="s-t-num"
                value={ex.repeticiones}
                placeholder="10 · 10-8-6 · 8/12"
                maxLength={20}
                pattern="^\d{1,3}(-\d{1,3})*$|^\d{1,2}x\d{1,3}$|^\d{1,3}\/\d{1,3}$|^AL FALLO$|^al fallo$"
                onChange={(e) => handleUpdateReps(ex.id, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === " " && ex.tipo_serie !== "DROPSET") e.preventDefault();
                }}
                invalid={Boolean(errorReps)}
                data-testid={`board-exercise-reps-input-${ex.id}`}
                {...control}
              />
            )}
          </Field>
          {errorReps ? (
            <span
              role="alert"
              className="s-field__error"
              data-testid={`board-exercise-reps-error-${ex.id}`}
            >
              <AlertCircle className="s-ic s-ic-16" aria-hidden="true" />
              {errorReps}
            </span>
          ) : pistaReps ? (
            <span
              className="s-field__ayuda"
              data-testid={`board-exercise-reps-range-hint-${ex.id}`}
            >
              {pistaReps}
            </span>
          ) : null}
        </div>

        <Field label="Descanso (s)">
          {(control) => (
            <NumberField
              control={
                <RangoSegundosInput
                  value={{ min: ex.descanso_segundos, max: ex.descanso_max_segundos ?? null }}
                    onValue={({ min, max }) => handleUpdateRangoDescanso(ex.id, min, max)}
                  placeholder="90 · 60/90"
                  data-testid={`board-exercise-rest-input-${ex.id}`}
                  {...control}
                />
              }
            />
          )}
        </Field>

        {/* RPE opcional: visible también en celular, en la fila de abajo */}
        <Field label="RPE obj.">
          <Input
            type="text"
            className="s-t-num"
            value={ex.rpe_objetivo ?? ""}
            placeholder="Ej.: 8 o 7.5"
            onChange={(e) => handleUpdateExercise(ex.id, "rpe_objetivo", e.target.value)}
            data-testid={`board-exercise-rpe-input-${ex.id}`}
          />
        </Field>
      </div>
    </Card>
  );
}

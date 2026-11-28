"use client";

import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { IndicacionesBloque } from "@/components/athlete/exercise-notes-modal";
import { parseIndicaciones, tieneIndicaciones } from "@/lib/athlete/indicaciones";
import { getYouTubeEmbedUrl } from "@/lib/youtube";
import type { LiveWorkoutExercise } from "@/store/use-athlete-store";

export interface ExercisePreviewCardProps {
  exercise: LiveWorkoutExercise | null;
  onClose: () => void;
}

/**
 * GOZS-938: card flotante que abre la pulsación larga sobre una fila de la rutina.
 * Muestra el video demostrativo y las indicaciones del coach sin iniciar el registro.
 */
export function ExercisePreviewCard({ exercise, onClose }: ExercisePreviewCardProps) {
  if (!exercise) return null;

  const embedUrl = getYouTubeEmbedUrl(exercise.url_video);
  const coachNotes = exercise.notas?.trim() || "";
  const libraryNotes = exercise.comentario?.trim() || "";
  const principalNotes = coachNotes || libraryNotes;
  const hasNotes = Boolean(principalNotes) && tieneIndicaciones(parseIndicaciones(principalNotes));
  const hasBoth = Boolean(coachNotes && libraryNotes && coachNotes !== libraryNotes);
  const subtitle =
    exercise.musculos_principales.length > 0
      ? exercise.musculos_principales.join(", ")
      : undefined;

  return (
    <AthleteSheet
      isOpen
      center
      onClose={onClose}
      title={exercise.nombre}
      subtitle={subtitle}
      closeAriaLabel="Cerrar"
      dialogTestId="exercise-preview-modal"
      closeTestId="close-preview-modal-btn"
      backdropTestId="exercise-preview-backdrop"
    >
      {embedUrl && (
        <div className="a-vframe">
          <iframe
            src={embedUrl}
            title={`Video demostrativo de ${exercise.nombre}`}
            className="absolute inset-0 h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
            tabIndex={-1}
            data-testid="preview-youtube-iframe"
          />
        </div>
      )}

      {hasNotes && (
        <div className="a-ind" data-testid="exercise-preview-notes">
          <IndicacionesBloque texto={principalNotes} />
          {hasBoth && (
            <section>
              <h3 className="a-t-label a-muted">De la biblioteca</h3>
              <IndicacionesBloque texto={libraryNotes} />
            </section>
          )}
        </div>
      )}

      {!embedUrl && !hasNotes && (
        <p className="a-t-sec a-muted" data-testid="exercise-preview-empty">
          Tu coach todavía no cargó video ni indicaciones para este ejercicio.
        </p>
      )}
    </AthleteSheet>
  );
}

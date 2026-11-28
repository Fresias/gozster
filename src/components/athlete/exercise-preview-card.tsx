"use client";

import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { IndicacionesBloque } from "@/components/athlete/exercise-notes-modal";
import { Play } from "@/components/athlete/icons";
import { getYouTubeEmbedUrl } from "@/lib/youtube";
import type { LiveWorkoutExercise } from "@/store/use-athlete-store";

export const LONG_PRESS_MS = 400;
export const LONG_PRESS_TOLERANCIA_PX = 10;

export interface ControlLongPress {
  down: (x: number, y: number) => void;
  move: (x: number, y: number) => void;
  up: () => void;
  cancel: () => void;
  /** `true` si el click que llega tras soltar debe ignorarse (ya se disparó el long-press). */
  consumirClick: () => boolean;
  /** `true` mientras hay un gesto en curso o recién disparado (bloquea el menú contextual nativo). */
  bloquearMenu: () => boolean;
}

/**
 * Gesto de pulsación larga sin dependencias (GOZS-939): dispara `onLongPress`
 * a los `delayMs` si el puntero no se movió más de `toleranciaPx` (scroll).
 */
export function crearControlLongPress(
  onLongPress: () => void,
  delayMs = LONG_PRESS_MS,
  toleranciaPx = LONG_PRESS_TOLERANCIA_PX,
): ControlLongPress {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inicio: { x: number; y: number } | null = null;
  let suprimir = false;

  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    inicio = null;
  };

  return {
    down(x, y) {
      cancel();
      suprimir = false;
      inicio = { x, y };
      timer = setTimeout(() => {
        timer = null;
        inicio = null;
        suprimir = true;
        onLongPress();
      }, delayMs);
    },
    move(x, y) {
      if (!inicio) return;
      if (Math.hypot(x - inicio.x, y - inicio.y) > toleranciaPx) cancel();
    },
    up() {
      cancel();
      // Si el dedo se soltó fuera de la fila, el click nunca llega: liberar la supresión
      // para que el próximo Enter/tap no quede tragado.
      if (suprimir) setTimeout(() => (suprimir = false), 300);
    },
    cancel,
    consumirClick() {
      if (!suprimir) return false;
      suprimir = false;
      return true;
    },
    bloquearMenu() {
      return timer !== null || suprimir;
    },
  };
}

export interface ExercisePreviewCardProps {
  exercise: LiveWorkoutExercise | null;
  onClose: () => void;
}

/** Card flotante de vista previa (long-press en la rutina del día): video + indicaciones. */
export function ExercisePreviewCard({ exercise, onClose }: ExercisePreviewCardProps) {
  if (!exercise) return null;

  const embedUrl = exercise.url_video?.trim() ? getYouTubeEmbedUrl(exercise.url_video) : null;
  const coachNotes = exercise.notas?.trim() || "";
  const libraryNotes = exercise.comentario?.trim() || "";
  const hasBoth = Boolean(coachNotes && libraryNotes && coachNotes !== libraryNotes);
  const principalNotes = coachNotes || libraryNotes;
  const musculos = exercise.musculos_principales;

  return (
    <AthleteSheet
      isOpen
      center
      onClose={onClose}
      title={exercise.nombre}
      subtitle={musculos.length > 0 ? musculos.join(", ") : undefined}
      titleId="exercise-preview-title"
      closeAriaLabel="Cerrar vista previa"
      backdropTestId="exercise-preview-backdrop"
      dialogTestId="exercise-preview-card"
      closeTestId="close-exercise-preview-btn"
    >
      {embedUrl ? (
        <div className="a-vframe">
          <iframe
            src={embedUrl}
            title={`Video demostrativo de ${exercise.nombre}`}
            className="absolute inset-0 h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
            tabIndex={-1}
            data-testid="exercise-preview-video"
          />
        </div>
      ) : (
        <p className="a-t-sec a-muted" data-testid="exercise-preview-no-video">
          <Play width={14} height={14} className="a-i" /> Tu coach no cargó video para este ejercicio.
        </p>
      )}

      {principalNotes ? (
        <div className="a-ind" data-testid="exercise-preview-notes">
          <IndicacionesBloque texto={principalNotes} />
          {hasBoth && (
            <section>
              <h3 className="a-t-label a-muted">De la biblioteca</h3>
              <IndicacionesBloque texto={libraryNotes} />
            </section>
          )}
        </div>
      ) : (
        <p className="a-t-sec a-muted" data-testid="exercise-preview-no-notes">
          Sin indicaciones del entrenador.
        </p>
      )}
    </AthleteSheet>
  );
}

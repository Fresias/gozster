"use client";

import * as React from "react";
import { AthleteSheet } from "@/components/athlete/athlete-sheet";
import { Play } from "@/components/athlete/icons";
import { getYouTubeEmbedUrl } from "@/lib/youtube";
import type { LiveWorkoutExercise } from "@/store/use-athlete-store";

export interface ExerciseVideoModalProps {
  exercise: LiveWorkoutExercise | null;
  isOpen: boolean;
  onClose: () => void;
}

export function ExerciseVideoModal({
  exercise,
  isOpen,
  onClose,
}: ExerciseVideoModalProps) {
  const [slot, setSlot] = React.useState<1 | 2>(1);

  React.useEffect(() => {
    setSlot(1);
  }, [exercise?.id, isOpen]);

  if (!isOpen || !exercise) {
    return null;
  }

  const embedUrl1 = getYouTubeEmbedUrl(exercise.url_video);
  const embedUrl2 = getYouTubeEmbedUrl(exercise.url_video_2);
  const hasTwoVideos = Boolean(embedUrl1 && embedUrl2);
  const activeEmbedUrl = slot === 2 && embedUrl2 ? embedUrl2 : (embedUrl1 ?? embedUrl2);

  return (
    <AthleteSheet
      isOpen={isOpen}
      onClose={onClose}
      title="Video del ejercicio"
      subtitle={exercise.nombre}
      titleId="video-modal-title"
      closeAriaLabel="Cerrar"
      dialogTestId="exercise-video-modal"
      closeTestId="close-video-modal-btn"
    >
      {hasTwoVideos && (
        <div
          className="flex gap-2"
          role="group"
          aria-label="Elegir video demostrativo"
          data-testid="athlete-video-switcher"
        >
          <button
            type="button"
            className={`a-btn flex-1 select-none touch-manipulation min-h-[44px] ${slot === 1 ? "a-prim" : "a-soft"}`}
            aria-pressed={slot === 1}
            onClick={() => setSlot(1)}
            data-testid="athlete-video-tab-1"
          >
            Video 1
          </button>
          <button
            type="button"
            className={`a-btn flex-1 select-none touch-manipulation min-h-[44px] ${slot === 2 ? "a-prim" : "a-soft"}`}
            aria-pressed={slot === 2}
            onClick={() => setSlot(2)}
            data-testid="athlete-video-tab-2"
          >
            Video 2
          </button>
        </div>
      )}

      {activeEmbedUrl ? (
        <div className="a-vframe">
          <iframe
            key={activeEmbedUrl}
            src={activeEmbedUrl}
            title={`Video demostrativo de ${exercise.nombre}`}
            className="absolute inset-0 h-full w-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowFullScreen
            loading="lazy"
            tabIndex={-1}
            data-testid="youtube-iframe"
          />
        </div>
      ) : (
        <div className="a-vframe" data-testid="video-demo-frame">
          <span className="a-pl">
            <Play width={24} height={24} className="a-i" />
          </span>
        </div>
      )}

      <span className="a-t-sec a-muted">
        {hasTwoVideos
          ? "Elegí entre los 2 ángulos demostrativos disponibles."
          : "Video demostrativo que cargó tu coach."}
      </span>

      <button
        type="button"
        className="a-btn a-soft"
        onClick={onClose}
        data-testid="return-to-workout-btn"
      >
        Volver al ejercicio
      </button>
    </AthleteSheet>
  );
}

"use client";

import * as React from "react";
import { Chip } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { BookOpen, Clapperboard, ExternalLink, Lightbulb, Plus } from "@/components/ui/icons";
import { VideoFrame } from "@/components/ui/video-frame";
import { StudioButton } from "@/components/coach/glass";
import { getYouTubeEmbedUrl, getYouTubeSearchUrl } from "@/lib/youtube";
import { useVolverFoco } from "../use-volver-foco";

export interface ExercisePreviewData {
  id?: string;
  nombre: string;
  musculos_principales: string[];
  musculos_secundarios?: string[];
  url_video?: string | null;
  comentario?: string | null;
  notas?: string | null;
}

export interface ExercisePreviewModalProps {
  exercise: ExercisePreviewData | null;
  isOpen: boolean;
  onClose: () => void;
  onAddExercise?: (exercise: ExercisePreviewData) => void;
}

export function ExercisePreviewModal({
  exercise,
  isOpen,
  onClose,
  onAddExercise,
}: ExercisePreviewModalProps) {
  const abierto = isOpen && exercise !== null;
  useVolverFoco(abierto);
  // Durante la salida (M3) el padre ya pudo soltar el ejercicio: se dibuja el último.
  const ultimo = React.useRef<ExercisePreviewData | null>(exercise);
  if (exercise) ultimo.current = exercise;
  const ej = exercise ?? ultimo.current;
  if (!ej) return null;

  // Desmontar el iframe al cerrar detiene el audio en segundo plano: `Dialog` lo desmonta al terminar la salida.
  const embedUrl = getYouTubeEmbedUrl(ej.url_video);
  const secundarios = ej.musculos_secundarios ?? [];

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        layout="sections"
        aria-labelledby="exercise-preview-title"
        data-testid="exercise-preview-modal"
      >
        <DialogHeader>
          <Chip icon={<Clapperboard className="s-ic s-ic-16" aria-hidden="true" />}>Guía Técnica</Chip>
          <DialogTitle id="exercise-preview-title">{ej.nombre}</DialogTitle>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {embedUrl ? (
            <VideoFrame>
              <iframe
                src={embedUrl}
                title={`Técnica de ${ej.nombre}`}
                className="absolute inset-0 h-full w-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                allowFullScreen
                loading="lazy"
                data-testid="exercise-preview-iframe"
              />
            </VideoFrame>
          ) : (
            <div
              className="s-vacio s-vacio--compacto space-y-2 text-center"
              data-testid="exercise-preview-no-video"
            >
              <p className="s-vacio__titulo s-t-strong text-foreground">
                Sin video oficial en el catálogo
              </p>
              <a
                href={getYouTubeSearchUrl(ej.nombre)}
                target="_blank"
                rel="noopener noreferrer"
                className="s-btn s-btn--primario s-btn--sm inline-flex items-center gap-1.5"
              >
                Buscar técnica en YouTube
                <ExternalLink className="s-ic s-ic-16" aria-hidden="true" />
              </a>
            </div>
          )}

          <div className="space-y-1.5">
            <span className="s-t-label block text-muted-foreground">Músculos involucrados</span>
            <div className="flex flex-wrap gap-1.5" data-testid="exercise-preview-muscles">
              {ej.musculos_principales.map((m) => (
                <Chip key={`p-${m}`}>{m}</Chip>
              ))}
              {secundarios.map((m) => (
                <Chip key={`s-${m}`}>{m}</Chip>
              ))}
            </div>
          </div>

          {ej.comentario && (
            <div className="s-bloque space-y-1" data-testid="exercise-preview-comentario">
              <p className="s-t-strong inline-flex items-center gap-1.5 text-foreground">
                <BookOpen className="s-ic s-ic-16" aria-hidden="true" />
                Guía biomecánica
              </p>
              <p className="s-t-body whitespace-pre-line text-muted-foreground">
                {ej.comentario}
              </p>
            </div>
          )}

          {ej.notas && (
            <div className="s-bloque space-y-1" data-testid="exercise-preview-notas">
              <p className="s-t-strong inline-flex items-center gap-1.5 text-foreground">
                <Lightbulb className="s-ic s-ic-16" aria-hidden="true" />
                Indicaciones del coach
              </p>
              <p className="s-t-body whitespace-pre-line text-foreground">{ej.notas}</p>
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <StudioButton
            variant="secondary"
            onClick={onClose}
            data-testid="close-exercise-preview-btn"
          >
            Cerrar
          </StudioButton>
          {onAddExercise && (
            <StudioButton
              variant="default"
              onClick={() => {
                onAddExercise(ej);
                onClose();
              }}
              data-testid="exercise-preview-add-btn"
            >
              <Plus className="s-ic s-ic-16" aria-hidden="true" />
              Añadir a la Rutina
            </StudioButton>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

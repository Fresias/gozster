"use client";

import * as React from "react";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { getYouTubeEmbedUrl } from "@/lib/youtube";
import { EmptyState } from "@/components/ui/empty-state";
import { IconButton } from "@/components/ui/icon-button";
import { VideoFrame } from "@/components/ui/video-frame";
import { Video, X, Play, Pencil } from "@/components/ui/icons";
import { StudioIconButton, StudioButton } from "@/components/coach/glass";
import type { Ejercicio } from "@/types/database.types";

interface PropsPanelVistaPrevia {
  activePreview: Ejercicio | null;
  isPlayingInPanel: boolean;
  setIsPlayingInPanel: React.Dispatch<React.SetStateAction<boolean>>;
  setPinnedEjercicio: React.Dispatch<React.SetStateAction<Ejercicio | null>>;
  activeThumbnailUrl: string | null;
  abrirVisor: (ej: Ejercicio) => void;
  puedeEditar: ((ej: Ejercicio) => boolean) | undefined;
  handleOpenEdit: (ej: Ejercicio) => void;
}

/** Panel lateral con el video del ejercicio señalado o fijado. */
export function PanelVistaPrevia({
  activePreview,
  isPlayingInPanel,
  setIsPlayingInPanel,
  setPinnedEjercicio,
  activeThumbnailUrl,
  abrirVisor,
  puedeEditar,
  handleOpenEdit,
}: PropsPanelVistaPrevia) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <aside
      className="sticky top-20 hidden lg:block"
      data-testid="video-preview-sidebar"
      aria-label="Panel de previsualización de video"
    >
      {activePreview ? (
        <Card
          key={activePreview.id}
          className="s-cambia space-y-3 p-4"
          data-testid="video-preview-active-content"
        >
          <div className="flex items-center justify-between border-b border-border pb-2.5">
            <div className="s-t-label flex items-center gap-1.5 text-muted-foreground">
              <Video className="s-ic s-ic-16" aria-hidden="true" />
              <span>Vista previa técnica</span>
            </div>
            {isPlayingInPanel && (
              <Chip variant="success" dot>
                Reproduciendo
              </Chip>
            )}
          </div>

          <div>
            <h3 data-testid="video-preview-title" className="s-t-bs line-clamp-1 text-foreground">
              {activePreview.nombre}
            </h3>
            <div className="mt-1.5 flex flex-wrap gap-1" data-testid="video-preview-muscles">
              {(activePreview.musculos_principales || []).map((m, idx) => (
                <Chip key={`prev-p-${idx}`}>{m}</Chip>
              ))}
              {(activePreview.musculos_secundarios || []).map((m, idx) => (
                <Chip key={`prev-s-${idx}`} variant="outline">
                  {m}
                </Chip>
              ))}
            </div>
          </div>

          {/* Visor Multimedia (K51) */}
          {isPlayingInPanel && activePreview.url_video ? (
            <VideoFrame>
              <iframe
                src={getYouTubeEmbedUrl(activePreview.url_video)!}
                title={`Video de técnica para ${activePreview.nombre}`}
                className="absolute inset-0 h-full w-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
                data-testid="video-preview-iframe"
              />
              <StudioIconButton
                variant="outline"
                onClick={() => {
                  setIsPlayingInPanel(false);
                  setPinnedEjercicio(null);
                }}
                className="s-video__detener"
                aria-label="Detener"
                data-testid="btn-stop-preview-video"
              >
                <X className="s-ic s-ic-16" aria-hidden="true" />
              </StudioIconButton>
            </VideoFrame>
          ) : activeThumbnailUrl ? (
            <VideoFrame
              caption={
                <span className="inline-flex items-center gap-1">
                  <Video className="s-ic s-ic-16" aria-hidden="true" /> Clic para reproducir
                </span>
              }
            >
              <img
                src={activeThumbnailUrl}
                alt={`Portada de video para ${activePreview.nombre}`}
                className="h-full w-full object-cover"
                data-testid="video-preview-thumbnail"
              />
              <IconButton
                shape="round"
                onClick={() => {
                  setPinnedEjercicio(activePreview);
                  setIsPlayingInPanel(true);
                }}
                className="s-video__play"
                data-testid="btn-play-preview-video"
                aria-label={`Reproducir video de ${activePreview.nombre}`}
              >
                <Play className="s-ic s-ic-24" aria-hidden="true" />
              </IconButton>
            </VideoFrame>
          ) : (
            <VideoFrame empty emptyText="Sin video disponible" />
          )}

          {/* Biomecánica principal */}
          {activePreview.comentario && (
            <div className="s-bloque space-y-1" data-testid="video-preview-comentario">
              <span className="s-t-label block text-foreground">Biomecánica y ejecución</span>
              <p className="s-t-sec line-clamp-4 whitespace-pre-line text-muted-foreground">
                {activePreview.comentario}
              </p>
            </div>
          )}

          {/* Acciones del preview */}
          <div className="flex items-center justify-end gap-1.5 border-t border-border pt-2">
            <StudioButton
              variant="ghost"
              size="sm"
              onClick={() => abrirVisor(activePreview)}
              data-testid="btn-expand-modal-preview"
            >
              Ampliar visor
            </StudioButton>
            {(!puedeEditar || puedeEditar(activePreview)) && (
              <StudioButton
                variant="outline"
                size="sm"
                onClick={() => handleOpenEdit(activePreview)}
                data-testid="btn-edit-from-preview"
              >
                <Pencil className="s-ic s-ic-16" aria-hidden="true" />
                Editar
              </StudioButton>
            )}
          </div>
        </Card>
      ) : (
        <Card className="space-y-3 p-4" data-testid="video-preview-sidebar-container">
          <div className="s-t-label flex items-center gap-1.5 border-b border-border pb-2.5 text-muted-foreground">
            <Video className="s-ic s-ic-16" aria-hidden="true" />
            <span>Vista previa de técnica</span>
          </div>

          <EmptyState
            size="compact"
            bordered={false}
            icon={<Video className="s-ic s-ic-24" aria-hidden="true" />}
            title="Explorador de video"
            description="Pasá el cursor sobre un ejercicio con video para ver su portada y su biomecánica sin salir del catálogo."
            data-testid="video-preview-empty-state"
          />
        </Card>
      )}
    </aside>
  );
}

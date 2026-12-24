"use client";

import * as React from "react";
import { ViewTransition } from "react";
import { ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
  DialogFooter,
} from "@/components/ui/dialog";
import { getYouTubeEmbedUrl } from "@/lib/youtube";
import { VideoFrame } from "@/components/ui/video-frame";
import { nombreVt } from "@/lib/transicion-pestana";
import { StudioButton } from "@/components/coach/glass";
import type { Ejercicio } from "@/types/database.types";

interface PropsVisorTecnica {
  videoPreviewEjercicio: Ejercicio | null;
  cerrarVisor: () => void;
  visorVideoSlot: 1 | 2;
  setVisorVideoSlot: React.Dispatch<React.SetStateAction<1 | 2>>;
  visorRelaciones: { regresiones: Ejercicio[]; progresiones: Ejercicio[]; };
  setVideoPreviewEjercicio: React.Dispatch<React.SetStateAction<Ejercicio | null>>;
}

/** Visor de técnica: videos, regresiones y progresiones. */
export function VisorTecnica({
  videoPreviewEjercicio,
  cerrarVisor,
  visorVideoSlot,
  setVisorVideoSlot,
  visorRelaciones,
  setVideoPreviewEjercicio,
}: PropsVisorTecnica) {
  "use no memo"; // Igual que la biblioteca antes de partirla: sin React Compiler.
  return (
    <Dialog
      open={Boolean(videoPreviewEjercicio)}
      onOpenChange={(open) => !open && cerrarVisor()}
    >
      <DialogContent
        layout="sections"
        className="s-visor"
        aria-labelledby="visor-tecnica-nombre"
        data-vt-visor={videoPreviewEjercicio ? "" : undefined}
        data-testid="modal-video-preview"
      >
        <DialogHeader>
          {videoPreviewEjercicio ? (
            <ViewTransition
              name={`ej-nombre-${nombreVt(videoPreviewEjercicio.id)}`}
              share="s-vt-compartido"
              default="none"
            >
              <DialogTitle id="visor-tecnica-nombre" data-testid="visor-tecnica-titulo">{videoPreviewEjercicio.nombre}</DialogTitle>
            </ViewTransition>
          ) : (
            <DialogTitle />
          )}
          <DialogDescription>Vista previa del video técnico</DialogDescription>
        </DialogHeader>

        <DialogBody>
          {(() => {
            const v1 = videoPreviewEjercicio ? getYouTubeEmbedUrl(videoPreviewEjercicio.url_video) : null;
            const v2 = videoPreviewEjercicio ? getYouTubeEmbedUrl(videoPreviewEjercicio.url_video_2) : null;
            const activeSrc = visorVideoSlot === 2 && v2 ? v2 : (v1 ?? v2);
            return (
              <>
                {v1 && v2 && (
                  <div className="flex flex-wrap gap-1.5" data-testid="visor-video-switcher">
                    <ChipButton
                      pressed={visorVideoSlot === 1}
                      onClick={() => setVisorVideoSlot(1)}
                      data-testid="visor-video-tab-1"
                    >
                      Video 1
                    </ChipButton>
                    <ChipButton
                      pressed={visorVideoSlot === 2}
                      onClick={() => setVisorVideoSlot(2)}
                      data-testid="visor-video-tab-2"
                    >
                      Video 2 (alternativo)
                    </ChipButton>
                  </div>
                )}
                {videoPreviewEjercicio && activeSrc ? (
                  <div className="w-full">
                    <VideoFrame className="w-full">
                      <iframe
                        key={activeSrc}
                        src={activeSrc}
                        title={`Video de técnica para ${videoPreviewEjercicio.nombre}`}
                        className="h-full w-full border-0"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        data-testid="youtube-preview-iframe"
                      />
                    </VideoFrame>
                  </div>
                ) : (
                  <div className="w-full">
                    <VideoFrame empty emptyText="No hay una URL válida de YouTube para este ejercicio." />
                  </div>
                )}
              </>
            );
          })()}

          {(visorRelaciones.regresiones.length > 0 || visorRelaciones.progresiones.length > 0) && (
            <div className="s-bloque space-y-3" data-testid="visor-relaciones">
              {visorRelaciones.regresiones.length > 0 && (
                <div className="space-y-1.5">
                  <span className="s-t-label block text-muted-foreground">Regresiones</span>
                  <div className="flex flex-wrap gap-1.5">
                    {visorRelaciones.regresiones.map((rel) => (
                      <ChipButton
                        key={`v-reg-${rel.id}`}
                        onClick={() => {
                          setVisorVideoSlot(1);
                          setVideoPreviewEjercicio(rel);
                        }}
                        data-testid={`visor-regresion-${rel.codigo ?? rel.id}`}
                      >
                        {rel.codigo ? `${rel.codigo} · ` : ""}
                        {rel.nombre}
                      </ChipButton>
                    ))}
                  </div>
                </div>
              )}
              {visorRelaciones.progresiones.length > 0 && (
                <div className="space-y-1.5">
                  <span className="s-t-label block text-muted-foreground">Progresiones</span>
                  <div className="flex flex-wrap gap-1.5">
                    {visorRelaciones.progresiones.map((rel) => (
                      <ChipButton
                        key={`v-prog-${rel.id}`}
                        onClick={() => {
                          setVisorVideoSlot(1);
                          setVideoPreviewEjercicio(rel);
                        }}
                        data-testid={`visor-progresion-${rel.codigo ?? rel.id}`}
                      >
                        {rel.codigo ? `${rel.codigo} · ` : ""}
                        {rel.nombre}
                      </ChipButton>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <StudioButton variant="outline" onClick={cerrarVisor}>
            Cerrar
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

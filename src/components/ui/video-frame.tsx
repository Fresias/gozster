import * as React from "react";
import { cn } from "@/lib/utils";
import { Play, Video, X } from "./icons";

export interface VideoFrameProps extends Omit<React.HTMLAttributes<HTMLDivElement>, "onPlay"> {
  /** El medio: `<iframe>`, `<video>` o `<img>` de portada. Ocupa todo el marco. */
  children?: React.ReactNode;
  /** Rótulo abajo a la izquierda. */
  caption?: React.ReactNode;
  /** Sin video: marco hundido con ícono y una frase. */
  empty?: boolean;
  emptyText?: React.ReactNode;
  /** Si se pasa, dibuja el botón central de reproducir. */
  onPlay?: React.MouseEventHandler<HTMLButtonElement>;
  playLabel?: string;
  /** Si se pasa, dibuja «Detener» arriba a la derecha. */
  onStop?: React.MouseEventHandler<HTMLButtonElement>;
  stopLabel?: string;
  /** Los botones emiten `<base>-reproducir` y `<base>-detener`. */
  "data-testid"?: string;
}

/** K51 · Marco de video 16:9. No reproduce: muestra el medio que recibe y avisa de reproducir y detener. */
export const VideoFrame = React.forwardRef<HTMLDivElement, VideoFrameProps>(
  (
    {
      caption,
      empty = false,
      emptyText = "Todavía no hay video",
      onPlay,
      playLabel = "Reproducir",
      onStop,
      stopLabel = "Detener",
      className,
      children,
      "data-testid": dataTestId,
      ...props
    },
    ref,
  ) => (
    <div
      ref={ref}
      className={cn("s-video", empty && "s-video--vacio", className)}
      data-testid={dataTestId}
      {...props}
    >
      {empty ? (
        <div className="s-vacio s-vacio--compacto">
          <Video className="s-ic s-ic-24" />
          <span className="s-vacio__texto">{emptyText}</span>
        </div>
      ) : (
        <>
          {children}
          {onPlay && (
            <button
              type="button"
              className="s-video__play"
              aria-label={playLabel}
              data-testid={dataTestId ? `${dataTestId}-reproducir` : undefined}
              onClick={onPlay}
            >
              <Play className="s-ic s-ic-24" />
            </button>
          )}
          {onStop && (
            <button
              type="button"
              className="s-icon-btn s-icon-btn--contorno s-video__detener"
              aria-label={stopLabel}
              data-testid={dataTestId ? `${dataTestId}-detener` : undefined}
              onClick={onStop}
            >
              <X className="s-ic s-ic-16" />
            </button>
          )}
          {caption != null && <span className="s-video__rot">{caption}</span>}
        </>
      )}
    </div>
  ),
);

VideoFrame.displayName = "VideoFrame";

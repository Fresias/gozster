"use client";

import * as React from "react";
import { Chip, ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertCircle,
  ArrowRightLeft,
  BookOpen,
  ChevronLeft,
  Clapperboard,
  ExternalLink,
  Lightbulb,
  Plus,
  Video,
} from "@/components/ui/icons";
import { VideoFrame } from "@/components/ui/video-frame";
import { StudioButton } from "@/components/coach/glass";
import {
  esEjercicioArchivado,
  esEjercicioPropio,
  resolverRelacionesEjercicio,
  TEXTO_EJERCICIO_PROPIO,
} from "@/lib/catalogo-ejercicios-v12";
import { getYouTubeEmbedUrl, getYouTubeSearchUrl, getYouTubeThumbnailUrl } from "@/lib/youtube";
import type { Ejercicio } from "@/types/database.types";
import { useVolverFoco } from "../use-volver-foco";

export interface ExercisePreviewData {
  id?: string;
  codigo?: string | null;
  nombre: string;
  musculos_principales: string[];
  musculos_secundarios?: string[];
  grupo_muscular_macro?: string[];
  bloque_num?: number | null;
  bloque?: string | null;
  familia?: string | null;
  nivel?: string | null;
  lateralidad?: string | null;
  equipamiento_tags?: string[];
  alto_rendimiento?: boolean;
  cuidar_molestia?: string[];
  regresiones_codigos?: string[];
  progresiones_codigos?: string[];
  url_video?: string | null;
  url_video_2?: string | null;
  comentario?: string | null;
  que_cambia?: string | null;
  notas?: string | null;
  creado_por?: string | null;
  archivado?: boolean;
}

export interface ExercisePreviewModalProps {
  exercise: ExercisePreviewData | null;
  isOpen: boolean;
  onClose: () => void;
  onAddExercise?: (exercise: ExercisePreviewData) => void;
  /** Catálogo completo para resolver y navegar regresiones/progresiones. */
  catalogoEjercicios?: Ejercicio[];
  /** Acción opcional de Quick Swap desde la ficha del ejercicio. */
  onQuickSwap?: (exercise: ExercisePreviewData) => void;
}

export function ExercisePreviewModal({
  exercise,
  isOpen,
  onClose,
  onAddExercise,
  catalogoEjercicios = [],
  onQuickSwap,
}: ExercisePreviewModalProps) {
  const abierto = isOpen && exercise !== null;
  useVolverFoco(abierto);

  // Pila interna de navegación por regresiones/progresiones
  const [navStack, setNavStack] = React.useState<ExercisePreviewData[]>([]);
  const [activeVideoSlot, setActiveVideoSlot] = React.useState<1 | 2>(1);

  React.useEffect(() => {
    setNavStack([]);
    setActiveVideoSlot(1);
  }, [exercise?.id, exercise?.nombre, isOpen]);

  // Durante la salida (M3) el padre ya pudo soltar el ejercicio: se dibuja el último.
  const ultimo = React.useRef<ExercisePreviewData | null>(exercise);
  if (exercise) ultimo.current = exercise;

  const baseEj = exercise ?? ultimo.current;
  const ejRaw = navStack.length > 0 ? navStack[navStack.length - 1]! : baseEj;

  // Enriquecer con la fila del catálogo si solo vino un subconjunto desde una rutina
  const ejEnriquecido = React.useMemo<ExercisePreviewData | null>(() => {
    if (!ejRaw) return null;
    const match =
      (ejRaw.id ? catalogoEjercicios.find((c) => c.id === ejRaw.id) : undefined) ??
      (ejRaw.codigo
        ? catalogoEjercicios.find((c) => c.codigo?.toUpperCase() === ejRaw.codigo?.toUpperCase())
        : undefined);
    if (!match) return ejRaw;
    return {
      ...match,
      ...ejRaw,
      musculos_principales:
        ejRaw.musculos_principales.length > 0
          ? ejRaw.musculos_principales
          : match.musculos_principales,
      musculos_secundarios: ejRaw.musculos_secundarios ?? match.musculos_secundarios,
      url_video: ejRaw.url_video ?? match.url_video,
      url_video_2: ejRaw.url_video_2 ?? match.url_video_2,
      comentario: ejRaw.comentario ?? match.comentario,
      regresiones_codigos: ejRaw.regresiones_codigos ?? match.regresiones_codigos,
      progresiones_codigos: ejRaw.progresiones_codigos ?? match.progresiones_codigos,
      cuidar_molestia: ejRaw.cuidar_molestia ?? match.cuidar_molestia,
      equipamiento_tags: ejRaw.equipamiento_tags ?? match.equipamiento_tags,
      grupo_muscular_macro: ejRaw.grupo_muscular_macro ?? match.grupo_muscular_macro,
      codigo: ejRaw.codigo ?? match.codigo,
      bloque_num: ejRaw.bloque_num ?? match.bloque_num,
      bloque: ejRaw.bloque ?? match.bloque,
      familia: ejRaw.familia ?? match.familia,
      nivel: ejRaw.nivel ?? match.nivel,
      lateralidad: ejRaw.lateralidad ?? match.lateralidad,
      alto_rendimiento: ejRaw.alto_rendimiento ?? match.alto_rendimiento,
      creado_por: ejRaw.creado_por !== undefined ? ejRaw.creado_por : match.creado_por,
      archivado: ejRaw.archivado ?? match.archivado,
    };
  }, [ejRaw, catalogoEjercicios]);

  if (!ejEnriquecido) return null;
  const ej = ejEnriquecido;

  // Desmontar el iframe al cerrar detiene el audio en segundo plano: `Dialog` lo desmonta al terminar la salida.
  const embedUrl1 = getYouTubeEmbedUrl(ej.url_video);
  const embedUrl2 = getYouTubeEmbedUrl(ej.url_video_2);
  const tieneAmbosVideos = Boolean(embedUrl1 && embedUrl2);
  const activeEmbedUrl =
    activeVideoSlot === 2 && embedUrl2 ? embedUrl2 : (embedUrl1 ?? embedUrl2);

  const secundarios = ej.musculos_secundarios ?? [];
  const esPropio = esEjercicioPropio({ creado_por: ej.creado_por ?? null });
  const esArchivado = esEjercicioArchivado({ archivado: ej.archivado });

  const { regresiones, progresiones } = resolverRelacionesEjercicio(
    {
      regresiones_codigos: ej.regresiones_codigos,
      progresiones_codigos: ej.progresiones_codigos,
    },
    catalogoEjercicios,
  );

  const molestiasACuidar = (ej.cuidar_molestia ?? []).filter(
    (m) => m && !/^ninguna/i.test(m.trim()),
  );

  const navegarA = (destino: Ejercicio) => {
    setNavStack((prev) => [...prev, destino]);
    setActiveVideoSlot(1);
  };

  const volverAnterior = () => {
    setNavStack((prev) => prev.slice(0, -1));
    setActiveVideoSlot(1);
  };

  return (
    <Dialog open={abierto} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        layout="sections"
        aria-labelledby="exercise-preview-title"
        data-testid="exercise-preview-modal"
      >
        <DialogHeader>
          <div className="flex flex-wrap items-center gap-1.5">
            {navStack.length > 0 && (
              <StudioButton
                variant="ghost"
                size="sm"
                onClick={volverAnterior}
                data-testid="exercise-preview-nav-back"
              >
                <ChevronLeft className="s-ic s-ic-16" aria-hidden="true" />
                Volver
              </StudioButton>
            )}
            <Chip icon={<Clapperboard className="s-ic s-ic-16" aria-hidden="true" />}>
              Guía Técnica
            </Chip>
            {ej.codigo && (
              <Chip variant="outline" className="font-mono" data-testid="exercise-preview-codigo">
                {ej.codigo}
              </Chip>
            )}
            {ej.nivel && <Chip variant="outline">{ej.nivel}</Chip>}
            {ej.alto_rendimiento && <Chip variant="ink">Alto rendimiento</Chip>}
            {esArchivado && (
              <Chip variant="warning" data-testid="exercise-preview-archivado">
                Archivado
              </Chip>
            )}
          </div>
          <DialogTitle id="exercise-preview-title">{ej.nombre}</DialogTitle>
          {(ej.bloque || ej.familia) && (
            <p className="s-t-sec text-muted-foreground">
              {[ej.bloque, ej.familia].filter(Boolean).join(" · ")}
            </p>
          )}
          {esPropio && (
            <div className="pt-1">
              <Chip
                variant="warning"
                icon={<AlertCircle className="s-ic s-ic-16" aria-hidden="true" />}
                data-testid="exercise-preview-propio"
              >
                (!) {TEXTO_EJERCICIO_PROPIO}
              </Chip>
            </div>
          )}
        </DialogHeader>

        <DialogBody>
          {tieneAmbosVideos && (
            <div
              className="flex flex-wrap items-center gap-1.5"
              role="group"
              aria-label="Seleccionar video demostrativo"
              data-testid="exercise-preview-video-switcher"
            >
              <ChipButton
                pressed={activeVideoSlot === 1}
                icon={<Video className="s-ic s-ic-16" aria-hidden="true" />}
                onClick={() => setActiveVideoSlot(1)}
                data-testid="exercise-preview-video-tab-1"
              >
                Video 1
              </ChipButton>
              <ChipButton
                pressed={activeVideoSlot === 2}
                icon={<Video className="s-ic s-ic-16" aria-hidden="true" />}
                onClick={() => setActiveVideoSlot(2)}
                data-testid="exercise-preview-video-tab-2"
              >
                Video 2 (alternativo)
              </ChipButton>
            </div>
          )}

          {activeEmbedUrl ? (
            <div className="w-full">
              <VideoFrame className="w-full" data-testid="exercise-preview-video-frame">
                <iframe
                  key={activeEmbedUrl}
                  src={activeEmbedUrl}
                  title={`Técnica de ${ej.nombre}`}
                  className="absolute inset-0 h-full w-full border-0"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  loading="lazy"
                  data-testid="exercise-preview-iframe"
                />
              </VideoFrame>
            </div>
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
                <Chip key={`s-${m}`} variant="outline">
                  {m}
                </Chip>
              ))}
            </div>
          </div>

          {((ej.equipamiento_tags && ej.equipamiento_tags.length > 0) || ej.lateralidad) && (
            <div className="space-y-1.5">
              <span className="s-t-label block text-muted-foreground">
                Equipamiento y lateralidad
              </span>
              <div className="flex flex-wrap gap-1.5" data-testid="exercise-preview-equipamiento">
                {(ej.equipamiento_tags ?? []).map((tag) => (
                  <Chip key={`eq-${tag}`}>{tag}</Chip>
                ))}
                {ej.lateralidad && <Chip variant="outline">{ej.lateralidad}</Chip>}
              </div>
            </div>
          )}

          {molestiasACuidar.length > 0 && (
            <div className="space-y-1.5">
              <span className="s-t-label block text-muted-foreground">Cuidar si hay molestia</span>
              <div className="flex flex-wrap gap-1.5" data-testid="exercise-preview-molestias">
                {molestiasACuidar.map((z) => (
                  <Chip key={`mol-${z}`} variant="warning">
                    {z}
                  </Chip>
                ))}
              </div>
            </div>
          )}

          {(ej.comentario || ej.que_cambia) && (
            <div className="s-bloque space-y-1" data-testid="exercise-preview-comentario">
              <p className="s-t-strong inline-flex items-center gap-1.5 text-foreground">
                <BookOpen className="s-ic s-ic-16" aria-hidden="true" />
                Guía biomecánica
              </p>
              <p className="s-t-body whitespace-pre-line text-muted-foreground">
                {ej.comentario || ej.que_cambia}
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

          {(regresiones.length > 0 || progresiones.length > 0) && (
            <div
              className="s-bloque space-y-3"
              data-testid="exercise-preview-relaciones"
            >
              {regresiones.length > 0 && (
                <div className="space-y-1.5" data-testid="exercise-preview-regresiones">
                  <span className="s-t-label block text-muted-foreground">
                    Regresiones (más accesibles)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {regresiones.map((rel) => (
                      <ChipButton
                        key={`reg-${rel.id}`}
                        onClick={() => navegarA(rel)}
                        data-testid={`nav-regresion-${rel.codigo ?? rel.id}`}
                      >
                        {rel.codigo ? `${rel.codigo} · ` : ""}
                        {rel.nombre}
                      </ChipButton>
                    ))}
                  </div>
                </div>
              )}

              {progresiones.length > 0 && (
                <div className="space-y-1.5" data-testid="exercise-preview-progresiones">
                  <span className="s-t-label block text-muted-foreground">
                    Progresiones (mayor demanda)
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {progresiones.map((rel) => (
                      <ChipButton
                        key={`prog-${rel.id}`}
                        onClick={() => navegarA(rel)}
                        data-testid={`nav-progresion-${rel.codigo ?? rel.id}`}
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
          <StudioButton
            variant="secondary"
            onClick={onClose}
            data-testid="close-exercise-preview-btn"
          >
            Cerrar
          </StudioButton>
          {onQuickSwap && (
            <StudioButton
              variant="outline"
              onClick={() => {
                onQuickSwap(ej);
                onClose();
              }}
              data-testid="exercise-preview-quick-swap-btn"
            >
              <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
              Sustituir por molestia
            </StudioButton>
          )}
          {onAddExercise && !esArchivado && (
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

/**
 * Resumen de la ficha para la vista previa al pasar el mouse (GOZS-1486): miniatura del video
 * y datos clave, con los mismos bloques que `ExercisePreviewModal`. Es solo lectura: no agrega nada.
 */
export function ExerciseHoverPreview({
  exercise,
  className,
}: {
  exercise: ExercisePreviewData;
  className?: string;
}) {
  const miniatura = getYouTubeThumbnailUrl(exercise.url_video) ?? getYouTubeThumbnailUrl(exercise.url_video_2);
  const musculos = [...exercise.musculos_principales, ...(exercise.musculos_secundarios ?? [])];
  const equipamiento = exercise.equipamiento_tags ?? [];
  return (
    <div
      className={`space-y-2 rounded-lg border border-border bg-background p-3 shadow-m3-2 ${className ?? ""}`}
      data-testid="exercise-hover-preview"
    >
      {miniatura ? (
        <VideoFrame className="w-full">
          <img
            src={miniatura}
            alt={`Video de ${exercise.nombre}`}
            className="absolute inset-0 h-full w-full object-cover"
            loading="lazy"
          />
        </VideoFrame>
      ) : (
        <VideoFrame className="w-full" empty emptyText="Sin video en el catálogo" />
      )}
      <p className="s-t-strong text-foreground">{exercise.nombre}</p>
      {(exercise.codigo || exercise.nivel || exercise.lateralidad) && (
        <div className="flex flex-wrap gap-1.5">
          {exercise.codigo && (
            <Chip variant="outline" className="font-mono">
              {exercise.codigo}
            </Chip>
          )}
          {exercise.nivel && <Chip variant="outline">{exercise.nivel}</Chip>}
          {exercise.lateralidad && <Chip variant="outline">{exercise.lateralidad}</Chip>}
        </div>
      )}
      {(exercise.bloque || exercise.familia) && (
        <p className="s-t-sec text-muted-foreground">
          {[exercise.bloque, exercise.familia].filter(Boolean).join(" · ")}
        </p>
      )}
      {musculos.length > 0 && (
        <p className="s-t-sec text-muted-foreground">
          <span className="s-t-label">Músculos: </span>
          {musculos.join(", ")}
        </p>
      )}
      {equipamiento.length > 0 && (
        <p className="s-t-sec text-muted-foreground">
          <span className="s-t-label">Equipamiento: </span>
          {equipamiento.join(", ")}
        </p>
      )}
    </div>
  );
}

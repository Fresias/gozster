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
  /** Soltar el dedo sobre la fila: cancela el timer o, si ya se disparó, inicia el release. */
  up: () => void;
  /**
   * El puntero salió de la fila (o el navegador canceló el puntero): solo cancela el timer
   * pendiente. Si el long-press ya se disparó, la card se montó bajo el dedo todavía apoyado
   * y el release real lo detectan los listeners de `window` (GOZS-952).
   */
  leave: () => void;
  cancel: () => void;
  /** `true` si el click que llega tras soltar debe ignorarse (ya se disparó el long-press). */
  consumirClick: () => boolean;
  /** `true` mientras hay un gesto en curso o recién disparado (bloquea el menú contextual nativo). */
  bloquearMenu: () => boolean;
}

/** Subconjunto de `window` que usa el gesto (inyectable en tests SSR/node). */
export interface EntornoGesto {
  addEventListener: (tipo: string, fn: (e: Event) => void, captura: boolean) => void;
  removeEventListener: (tipo: string, fn: (e: Event) => void, captura: boolean) => void;
  getSelection?: () => { removeAllRanges: () => void } | null;
  requestAnimationFrame?: (fn: () => void) => number;
  document?: { documentElement: { classList: { add: (c: string) => void; remove: (c: string) => void } } };
}

/** Clase en `<html>` mientras el dedo sigue apoyado tras el long-press: nada es seleccionable. */
export const CLASE_GESTO_ACTIVO = "a-lp-activo";
/** Margen tras soltar en el que se sigue bloqueando selección/menú y se traga el click sintético. */
export const LONG_PRESS_RELEASE_MS = 350;

const BLOQUEAR = ["selectstart", "contextmenu"] as const;
const RELEASE = ["pointerup", "pointercancel", "touchend", "touchcancel"] as const;

/**
 * Gesto de pulsación larga sin dependencias (GOZS-939): dispara `onLongPress`
 * a los `delayMs` si el puntero no se movió más de `toleranciaPx` (scroll).
 *
 * GOZS-952: al dispararse, la card se monta bajo el dedo todavía apoyado y a los ~500 ms
 * el SO lanza su long-press nativo (selección / menú). Por eso, desde el disparo y hasta
 * el release real del dedo (+`LONG_PRESS_RELEASE_MS`), se bloquean `selectstart` y
 * `contextmenu` en `window` (fase capture), se limpia la selección y se traga el click
 * sintético del soltar (que abriría el ejercicio o cerraría la card por el backdrop).
 */
export function crearControlLongPress(
  onLongPress: () => void,
  delayMs = LONG_PRESS_MS,
  toleranciaPx = LONG_PRESS_TOLERANCIA_PX,
  entorno: EntornoGesto | undefined = typeof window === "undefined" ? undefined : window,
): ControlLongPress {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inicio: { x: number; y: number } | null = null;
  let suprimir = false;
  let disparado = false;
  let guardiaActiva = false;
  let finGuardia: ReturnType<typeof setTimeout> | null = null;
  let finSuprimir: ReturnType<typeof setTimeout> | null = null;

  const limpiarSeleccion = () => {
    entorno?.getSelection?.()?.removeAllRanges();
  };
  const bloquear = (e: Event) => e.preventDefault();
  const tragarClick = (e: Event) => {
    e.preventDefault();
    e.stopPropagation();
    suprimir = false;
    quitarGuardia();
  };
  const onRelease = (e: Event) => {
    // En touch, Chrome puede lanzar `pointercancel` con el dedo aún apoyado: esperar al `touchend`.
    if (e.type === "pointercancel" && (e as PointerEvent).pointerType === "touch") return;
    soltar();
  };

  function ponerGuardia() {
    if (!entorno || guardiaActiva) return;
    guardiaActiva = true;
    for (const t of BLOQUEAR) entorno.addEventListener(t, bloquear, true);
    for (const t of RELEASE) entorno.addEventListener(t, onRelease, true);
    entorno.addEventListener("click", tragarClick, true);
    entorno.document?.documentElement.classList.add(CLASE_GESTO_ACTIVO);
  }

  function quitarGuardia() {
    if (finGuardia) clearTimeout(finGuardia);
    finGuardia = null;
    if (!entorno || !guardiaActiva) return;
    guardiaActiva = false;
    for (const t of BLOQUEAR) entorno.removeEventListener(t, bloquear, true);
    for (const t of RELEASE) entorno.removeEventListener(t, onRelease, true);
    entorno.removeEventListener("click", tragarClick, true);
    entorno.document?.documentElement.classList.remove(CLASE_GESTO_ACTIVO);
  }

  /** Release real del dedo tras un long-press disparado (idempotente). */
  function soltar() {
    if (!disparado) return;
    disparado = false;
    limpiarSeleccion();
    if (guardiaActiva && entorno) {
      for (const t of RELEASE) entorno.removeEventListener(t, onRelease, true);
      finGuardia = setTimeout(quitarGuardia, LONG_PRESS_RELEASE_MS);
    }
    // Si el click nunca llega (se soltó fuera de la fila), liberar la supresión
    // para que el próximo Enter/tap no quede tragado.
    if (finSuprimir) clearTimeout(finSuprimir);
    finSuprimir = setTimeout(() => {
      finSuprimir = null;
      suprimir = false;
    }, 300);
  }

  const cancelTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    inicio = null;
  };

  const cancel = () => {
    cancelTimer();
    disparado = false;
    quitarGuardia();
    if (finSuprimir) clearTimeout(finSuprimir);
    finSuprimir = null;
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
        disparado = true;
        ponerGuardia();
        limpiarSeleccion();
        entorno?.requestAnimationFrame?.(limpiarSeleccion);
        onLongPress();
      }, delayMs);
    },
    move(x, y) {
      if (!inicio) return;
      if (Math.hypot(x - inicio.x, y - inicio.y) > toleranciaPx) cancelTimer();
    },
    up() {
      cancelTimer();
      soltar();
    },
    leave() {
      cancelTimer();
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
  const [slot, setSlot] = React.useState<1 | 2>(1);

  React.useEffect(() => {
    setSlot(1);
  }, [exercise?.id]);

  if (!exercise) return null;

  const embedUrl1 = exercise.url_video?.trim() ? getYouTubeEmbedUrl(exercise.url_video) : null;
  const embedUrl2 = exercise.url_video_2?.trim() ? getYouTubeEmbedUrl(exercise.url_video_2) : null;
  const hasTwoVideos = Boolean(embedUrl1 && embedUrl2);
  const embedUrl = slot === 2 && embedUrl2 ? embedUrl2 : (embedUrl1 ?? embedUrl2);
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
      {hasTwoVideos && (
        <div
          className="flex gap-2"
          role="group"
          aria-label="Elegir video demostrativo"
          data-testid="exercise-preview-video-switcher"
        >
          <button
            type="button"
            className={`a-btn flex-1 select-none touch-manipulation min-h-[44px] ${slot === 1 ? "a-prim" : "a-soft"}`}
            aria-pressed={slot === 1}
            onClick={() => setSlot(1)}
            data-testid="exercise-preview-video-tab-1"
          >
            Video 1
          </button>
          <button
            type="button"
            className={`a-btn flex-1 select-none touch-manipulation min-h-[44px] ${slot === 2 ? "a-prim" : "a-soft"}`}
            aria-pressed={slot === 2}
            onClick={() => setSlot(2)}
            data-testid="exercise-preview-video-tab-2"
          >
            Video 2
          </button>
        </div>
      )}

      {embedUrl ? (
        <div className="a-vframe">
          <iframe
            key={embedUrl}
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

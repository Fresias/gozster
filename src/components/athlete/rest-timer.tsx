"use client";

import * as React from "react";
import { useAthleteStore } from "@/store/use-athlete-store";
import { Play, Pause } from "@/components/athlete/icons";

const fmt = (t: number) => `${Math.floor(Math.max(0, t) / 60)}:${String(Math.max(0, Math.round(t)) % 60).padStart(2, "0")}`;

export type RestTimerPhase = "running" | "warning" | "done" | "paused";

/** Resuelve la fase visual del cronómetro de descanso (GOZS-1105). */
export function resolverFaseDescanso(secondsRemaining: number, isPaused: boolean): RestTimerPhase {
  if (secondsRemaining <= 0) return "done";
  if (isPaused) return "paused";
  if (secondsRemaining <= 10) return "warning";
  return "running";
}

// Panel de descanso v7 (.a-restbar): cuenta regresiva dominante (AAA a 2 m) + fase semántica.
export function RestTimer() {
  const {
    restTimer,
    mostrarTimerDescanso,
    startRestTimer,
    tickTimer,
    pauseTimer,
    resumeTimer,
    stopTimer,
    addTimerSeconds,
  } = useAthleteStore();

  const [justFinished, setJustFinished] = React.useState(false);
  const prevActiveRef = React.useRef(restTimer.isActive);

  React.useEffect(() => {
    if (restTimer.isActive) {
      setJustFinished(false);
    } else if (
      prevActiveRef.current &&
      restTimer.secondsRemaining === 0 &&
      restTimer.totalSeconds > 0
    ) {
      setJustFinished(true);
    }
    prevActiveRef.current = restTimer.isActive;
  }, [restTimer.isActive, restTimer.secondsRemaining, restTimer.totalSeconds]);

  React.useEffect(() => {
    if (!restTimer.isActive || restTimer.isPaused || mostrarTimerDescanso === false) {
      return;
    }

    const interval = setInterval(() => {
      tickTimer();
    }, 1000);

    // Al desbloquear/volver a la app, refleja de inmediato el tiempo real transcurrido.
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const { restTimer: t } = useAthleteStore.getState();
      if (t.endsAt != null && Math.ceil((t.endsAt - Date.now()) / 1000) < t.secondsRemaining) {
        tickTimer();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [restTimer.isActive, restTimer.isPaused, mostrarTimerDescanso, tickTimer]);

  if ((!restTimer.isActive && !justFinished) || mostrarTimerDescanso === false) {
    return null;
  }

  const total = restTimer.totalSeconds;
  const faltan = Math.max(0, restTimer.secondsRemaining);
  const transcurrido = Math.max(0, total - faltan);
  const pausado = restTimer.isPaused;
  const phase = resolverFaseDescanso(faltan, pausado);
  const remainingPercent = total > 0 ? Math.max(0, Math.min(100, (faltan / total) * 100)) : 0;
  const barPercent = phase === "done" ? 100 : remainingPercent;
  const nextSetNumber = restTimer.setNumber > 0 ? restTimer.setNumber + 1 : 0;
  const phaseLabel =
    phase === "done"
      ? nextSetNumber > 0
        ? `¡Listo! A la serie ${nextSetNumber}`
        : "¡Listo! A la serie"
      : phase === "paused"
        ? "Pausado"
        : phase === "warning"
          ? "Últimos segundos"
          : "Descanso";

  const handleSubtract30 = () => {
    const deduct = Math.min(30, restTimer.secondsRemaining);
    if (deduct > 0) {
      addTimerSeconds(-deduct);
    }
  };

  const handleAdd30 = () => {
    if (!restTimer.isActive && justFinished) {
      setJustFinished(false);
      startRestTimer(30, restTimer.exerciseName, restTimer.setNumber);
      return;
    }
    addTimerSeconds(30);
  };

  const handleDismiss = () => {
    setJustFinished(false);
    stopTimer();
  };

  return (
    <aside
      role="timer"
      aria-label="Descanso"
      data-testid="rest-timer-banner"
      data-phase={phase}
      className="a-restbar"
    >
      <div
        role="progressbar"
        aria-label="Progreso del descanso"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={transcurrido}
        className="a-rb-track"
      >
        <i style={{ width: `${barPercent}%` }} />
      </div>
      <div className="a-rb-top">
        <span className="a-rt a-rb-meta">
          <span className="a-rb-phase a-t-label" data-testid="rest-timer-phase">
            {phaseLabel}
          </span>
          <small className="a-t-sec a-muted">
            {restTimer.exerciseName} · Serie {restTimer.setNumber}
          </small>
          <small className="a-t-sec a-muted a-mono" data-testid="rest-timer-secondary">
            Total {fmt(total)} · Transc. {fmt(transcurrido)}
          </small>
        </span>
        <span className="a-rb-countdown-wrap">
          <span className="a-rb-countdown" data-testid="rest-timer-elapsed">
            {fmt(faltan)}
          </span>
          <small className="a-t-label a-muted">
            {phase === "done" ? "Completo" : "Restante"}
          </small>
        </span>
      </div>
      <div className="a-rb-ctrl">
        <button
          type="button"
          aria-label="Restar 30 segundos"
          disabled={faltan <= 5 || phase === "done"}
          onClick={handleSubtract30}
        >
          −30 s
        </button>
        <button type="button" aria-label="Sumar 30 segundos" onClick={handleAdd30}>
          +30 s
        </button>
        <button
          type="button"
          className="a-pp"
          disabled={phase === "done"}
          aria-label={pausado ? "Reanudar descanso" : "Pausar descanso"}
          onClick={pausado ? resumeTimer : pauseTimer}
        >
          {pausado ? <Play className="size-5" /> : <Pause className="size-5" />}
        </button>
        <button type="button" className="a-rb-skip" onClick={handleDismiss}>
          {phase === "done" ? "A entrenar" : "Omitir"}
        </button>
      </div>
    </aside>
  );
}

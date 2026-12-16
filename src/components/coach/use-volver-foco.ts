"use client";

import * as React from "react";

/** Corre antes que el efecto del `Dialog` que mueve el foco adentro. */
const useEfectoTemprano = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/**
 * Studio v3 (K9, `RESPUESTAS-PM-2.md` 12): al cerrar una ventana controlada desde afuera
 * (sin `DialogTrigger`), el foco vuelve al elemento que la abrió, se cierre como se cierre.
 */
export function useVolverFoco(abierto: boolean): void {
  const disparador = React.useRef<HTMLElement | null>(null);
  useEfectoTemprano(() => {
    if (typeof document === "undefined") return;
    if (abierto) {
      const activo = document.activeElement;
      disparador.current = activo instanceof HTMLElement && activo !== document.body ? activo : null;
      return;
    }
    const el = disparador.current;
    disparador.current = null;
    if (el && el.isConnected) el.focus();
  }, [abierto]);
}

const COOLDOWN_VOLVER_FOCO_MS = 3_000;

/**
 * ADR-007 T06 (GOZS-1544): ejecuta `onVolverFoco` cuando la pestaña recupera el foco o vuelve a ser
 * visible (`window.focus` / `document.visibilitychange`), con enfriamiento anti-ráfaga para evitar
 * llamadas duplicadas cuando el navegador dispara ambos eventos seguidos.
 */
export function useAlVolverFocoVentana(
  onVolverFoco: () => void,
  opciones?: { activo?: boolean; cooldownMs?: number },
): void {
  const activo = opciones?.activo ?? true;
  const cooldownMs = opciones?.cooldownMs ?? COOLDOWN_VOLVER_FOCO_MS;
  const callbackRef = React.useRef(onVolverFoco);
  callbackRef.current = onVolverFoco;
  const ultimoDisparoRef = React.useRef(0);

  React.useEffect(() => {
    if (!activo || typeof window === "undefined" || typeof document === "undefined") return;

    const disparar = () => {
      if (document.visibilityState === "hidden") return;
      const ahora = Date.now();
      if (cooldownMs > 0 && ahora - ultimoDisparoRef.current < cooldownMs) return;
      ultimoDisparoRef.current = ahora;
      callbackRef.current();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") disparar();
    };

    window.addEventListener("focus", disparar);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("focus", disparar);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [activo, cooldownMs]);
}

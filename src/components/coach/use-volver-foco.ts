"use client";

import * as React from "react";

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

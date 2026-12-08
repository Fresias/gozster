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

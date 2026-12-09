"use client";

import * as React from "react";

/** Marca de la entrada de historial que agrega un overlay abierto del atleta. */
export const OVERLAY_HISTORY_KEY = "gozsOverlay";

function esEntradaDeOverlay(state: unknown): boolean {
  return Boolean(
    state && typeof state === "object" && (state as Record<string, unknown>)[OVERLAY_HISTORY_KEY],
  );
}

/**
 * Botón Atrás del navegador/sistema sobre un overlay del atleta (C5).
 *
 * Al abrir, suma una entrada de historial con la misma URL; Atrás la consume y cierra
 * el overlay sin abandonar la ruta (p. ej. `/athlete`) ni dejarlo montado interceptando
 * toques. Si el overlay se cierra por otro camino (X, Escape, backdrop), retira esa entrada
 * para que el próximo Atrás no quede "vacío".
 */
export function useCerrarConAtras(abierto: boolean, cerrar: () => void): void {
  const cerrarRef = React.useRef(cerrar);
  cerrarRef.current = cerrar;

  React.useEffect(() => {
    if (!abierto) return;
    // Next.js (App Router) conserva su estado interno al envolver pushState.
    window.history.pushState({ [OVERLAY_HISTORY_KEY]: true }, "");
    let cerradoPorAtras = false;

    const onPopState = (event: PopStateEvent) => {
      // Si todavía estamos sobre una entrada de overlay (p. ej. doble montaje de StrictMode),
      // el Atrás no salió del overlay: no cerrar.
      if (esEntradaDeOverlay(event.state)) return;
      cerradoPorAtras = true;
      cerrarRef.current();
    };

    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (!cerradoPorAtras && esEntradaDeOverlay(window.history.state)) {
        window.history.back();
      }
    };
  }, [abierto]);
}

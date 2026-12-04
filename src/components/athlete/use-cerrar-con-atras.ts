"use client";

import * as React from "react";

// Overlays abiertos que reservaron una entrada de historial (tolera el doble efecto de StrictMode).
let overlaysActivos = 0;

function esEntradaOverlay(): boolean {
  return Boolean((window.history.state as { gozOverlay?: boolean } | null)?.gozOverlay);
}

/**
 * Atrás del navegador cierra el overlay en vez de abandonar la ruta (Dogfood C5, GOZS-1097).
 * Al abrir agrega una entrada de historial con la misma URL; `popstate` la consume cerrando el overlay.
 * Si el overlay se cierra por otra vía (X, Escape), se descarta esa entrada para no dejar un Atrás "muerto".
 */
export function useCerrarConAtras(abierto: boolean, cerrar: () => void) {
  const cerrarRef = React.useRef(cerrar);
  React.useEffect(() => {
    cerrarRef.current = cerrar;
  }, [cerrar]);

  React.useEffect(() => {
    if (!abierto) return;
    overlaysActivos += 1;
    if (!esEntradaOverlay()) {
      window.history.pushState({ ...(window.history.state ?? {}), gozOverlay: true }, "");
    }
    let cerradoPorAtras = false;
    const onPopState = () => {
      cerradoPorAtras = true;
      cerrarRef.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      overlaysActivos -= 1;
      window.removeEventListener("popstate", onPopState);
      if (cerradoPorAtras) return;
      setTimeout(() => {
        if (overlaysActivos === 0 && esEntradaOverlay()) window.history.back();
      }, 0);
    };
  }, [abierto]);
}

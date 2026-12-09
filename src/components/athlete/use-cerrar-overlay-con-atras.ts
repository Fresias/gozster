"use client";

import * as React from "react";

/**
 * Hace que el botón Atrás del navegador cierre un overlay (modal/drawer) en vez de abandonar
 * `/athlete`. Al abrir apila una entrada de historial (conservando `history.state` de Next);
 * Atrás la consume y cierra. Si el overlay se cierra por otra vía, desapila su entrada para
 * no dejar una entrada fantasma ni un overlay interceptando toques al volver.
 */
export function useCerrarOverlayConAtras(abierto: boolean, onClose: () => void): void {
  const onCloseRef = React.useRef(onClose);
  React.useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  React.useEffect(() => {
    if (!abierto) return;
    window.history.pushState({ ...window.history.state, aOverlay: true }, "");
    let cerradoPorAtras = false;
    const onPopState = () => {
      cerradoPorAtras = true;
      onCloseRef.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (!cerradoPorAtras && window.history.state?.aOverlay) window.history.back();
    };
  }, [abierto]);
}

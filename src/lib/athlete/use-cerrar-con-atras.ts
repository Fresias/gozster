import * as React from "react";

/**
 * Mientras un overlay (modal/drawer) está abierto, apila una entrada de historial para que el
 * botón Atrás del navegador lo cierre en vez de abandonar la pantalla actual.
 * Si el overlay se cierra por otra vía, retira la entrada que apiló.
 */
export function useCerrarConAtras(abierto: boolean, cerrar: () => void): void {
  const cerrarRef = React.useRef(cerrar);
  React.useEffect(() => {
    cerrarRef.current = cerrar;
  });

  React.useEffect(() => {
    if (!abierto) return;
    window.history.pushState({ ...(window.history.state ?? {}), gozsterOverlay: true }, "");
    let cerradoPorAtras = false;
    const onPopState = () => {
      cerradoPorAtras = true;
      cerrarRef.current();
    };
    window.addEventListener("popstate", onPopState, { once: true });
    return () => {
      window.removeEventListener("popstate", onPopState);
      if (!cerradoPorAtras && window.history.state?.gozsterOverlay) window.history.back();
    };
  }, [abierto]);
}

"use client";

import * as React from "react";

const CLAVE_OVERLAY = "__gozsOverlay";

/**
 * Hace que el botón Atrás del navegador (o el gesto de Android) cierre un overlay abierto
 * (hoja de Configuración, chat con el coach) en vez de abandonar la pantalla (GOZS-1097 · C5).
 *
 * Al abrir, apila una entrada de historial con la misma URL; Atrás la consume y cierra el overlay.
 * Si el overlay se cierra por otra vía (X, Escape, tocar afuera), retira esa entrada para que el
 * siguiente Atrás no quede "muerto". La entrada copia el `history.state` de Next para que el
 * router la reconozca como propia.
 *
 * StrictMode monta → desmonta → monta: el retiro de la entrada se difiere un tick y se cancela si
 * el efecto vuelve a montarse, para no apilar ni consumir entradas de más.
 */
export function useCerrarConAtras(abierto: boolean, cerrar: () => void): void {
  const cerrarRef = React.useRef(cerrar);
  const marcaRef = React.useRef<string | null>(null);
  const retiroPendienteRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    cerrarRef.current = cerrar;
  }, [cerrar]);

  React.useEffect(() => {
    if (!abierto) return;

    if (retiroPendienteRef.current !== null && marcaRef.current) {
      window.clearTimeout(retiroPendienteRef.current);
      retiroPendienteRef.current = null;
    } else {
      const marca = `overlay-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const estadoActual =
        window.history.state && typeof window.history.state === "object"
          ? (window.history.state as Record<string, unknown>)
          : {};
      window.history.pushState({ ...estadoActual, [CLAVE_OVERLAY]: marca }, "");
      marcaRef.current = marca;
    }
    const marca = marcaRef.current;

    let cerradoPorAtras = false;
    const onPopState = () => {
      // Si nuestra entrada sigue vigente, Atrás cerró otro overlay apilado encima: no es para este.
      const estado = window.history.state as Record<string, unknown> | null;
      if (estado && estado[CLAVE_OVERLAY] === marca) return;
      cerradoPorAtras = true;
      marcaRef.current = null;
      cerrarRef.current();
    };
    window.addEventListener("popstate", onPopState);

    return () => {
      window.removeEventListener("popstate", onPopState);
      if (cerradoPorAtras) return;
      retiroPendienteRef.current = window.setTimeout(() => {
        retiroPendienteRef.current = null;
        marcaRef.current = null;
        const estado = window.history.state as Record<string, unknown> | null;
        if (estado && estado[CLAVE_OVERLAY] === marca) window.history.back();
      }, 0);
    };
  }, [abierto]);
}

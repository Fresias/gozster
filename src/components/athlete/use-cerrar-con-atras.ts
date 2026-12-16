"use client";

import * as React from "react";

// Niveles de historial reservados por los overlays abiertos (Día = 1, Ejercicio = 2, hojas encima).
const nivelesAbiertos = new Set<number>();
let conciliacionPendiente = false;

function nivelDeEntrada(): number {
  const state = window.history.state as { gozNivel?: number } | null;
  return typeof state?.gozNivel === "number" ? state.gozNivel : 0;
}

function nivelMasAlto(): number {
  return nivelesAbiertos.size === 0 ? 0 : Math.max(...nivelesAbiertos);
}

/**
 * Descarta las entradas de historial de overlays que se cerraron por otra vía (X, Escape, CTA),
 * para no dejar un Atrás "muerto". Se difiere un tick para tolerar el re-montaje de StrictMode
 * y para cerrar varios niveles a la vez con un solo salto.
 */
function programarConciliacion() {
  if (conciliacionPendiente) return;
  conciliacionPendiente = true;
  setTimeout(() => {
    conciliacionPendiente = false;
    const sobrantes = nivelDeEntrada() - nivelMasAlto();
    if (sobrantes === 1) window.history.back();
    else if (sobrantes > 1) window.history.go(-sobrantes);
  }, 0);
}

/**
 * Atrás del navegador cierra el overlay en vez de abandonar la ruta (Dogfood C5, GOZS-1097 y GOZS-1382).
 * Cada overlay abierto reserva un nivel de historial con la misma URL, apilado sobre el anterior:
 * Atrás cierra solo el de arriba (hoja → Ejercicio → Día → Inicio).
 */
export function useCerrarConAtras(abierto: boolean, cerrar: () => void) {
  const cerrarRef = React.useRef(cerrar);
  React.useEffect(() => {
    cerrarRef.current = cerrar;
  }, [cerrar]);

  React.useEffect(() => {
    if (!abierto) return;
    const nivel = nivelMasAlto() + 1;
    nivelesAbiertos.add(nivel);
    if (nivelDeEntrada() < nivel) {
      window.history.pushState({ ...(window.history.state ?? {}), gozOverlay: true, gozNivel: nivel }, "");
    }
    const onPopState = () => {
      if (nivelDeEntrada() < nivel) cerrarRef.current();
    };
    window.addEventListener("popstate", onPopState);
    return () => {
      nivelesAbiertos.delete(nivel);
      window.removeEventListener("popstate", onPopState);
      programarConciliacion();
    };
  }, [abierto]);
}

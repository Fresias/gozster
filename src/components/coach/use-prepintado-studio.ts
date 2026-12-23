"use client";

import * as React from "react";
import { leerUsuarioIdDesdeCookieSupabase } from "@/lib/session-scope";
import {
  cargaPendienteVisible,
  guardarPrepintadoStudio,
  ID_PREPINTADO_STUDIO,
  SELECTOR_OCULTO,
} from "@/lib/studio-prepintado";

/** Tope: si el contenido real no se completa (sin red, error), la pintura previa igual se retira. */
export const TOPE_PREPINTADO_MS = 4_000;

declare global {
  interface Window {
    /** El armazón ya hidrató: el script inline no pinta (llegó tarde). */
    __gozsHidratado?: boolean;
  }
}

/** true si el contenido real de `<main>` (fuera del contenedor de la pintura previa) ya está completo. */
export function contenidoRealCompleto(main: HTMLElement): boolean {
  let hayContenido = false;
  for (const hijo of main.children) {
    if (hijo.id === ID_PREPINTADO_STUDIO || hijo.tagName === "SCRIPT" || hijo.matches(SELECTOR_OCULTO)) continue;
    // GOZS-1567: las secciones ocultas (`<Activity mode="hidden">`) no cuentan.
    if (cargaPendienteVisible(hijo)) return false;
    if (hijo.childElementCount > 0 || (hijo.textContent ?? "").trim()) hayContenido = true;
  }
  return hayContenido;
}

/**
 * GOZS-1608: guarda una sola vez por salida. En una recarga el navegador emite `pagehide` y enseguida
 * `visibilitychange` (hidden): guardar en los dos repetía el clonado y la escritura en el documento que
 * se va, y eso demora la carga siguiente. Una pestaña que solo se oculta también guarda.
 */
export function registrarGuardadoAlSalir(guardar: () => void): () => void {
  let recienGuardado = false;
  const alSalir = () => {
    recienGuardado = true;
    guardar();
  };
  const alCambiarVisibilidad = () => {
    if (document.visibilityState === "hidden" && !recienGuardado) guardar();
    // Si la página vuelve (bfcache), la próxima vez que se oculte guarda de nuevo.
    recienGuardado = false;
  };
  window.addEventListener("pagehide", alSalir);
  document.addEventListener("visibilitychange", alCambiarVisibilidad);
  return () => {
    window.removeEventListener("pagehide", alSalir);
    document.removeEventListener("visibilitychange", alCambiarVisibilidad);
  };
}

/**
 * ADR-007 T10b (GOZS-1560): ciclo de vida de la pintura previa a la hidratación del Inicio.
 * - Al hidratar: si el script inline pintó `#gozs-prepintado`, lo vacía en el mismo cuadro en que el
 *   contenido real ya no tiene esqueletos ni marcadores de carga (o al tope de seguridad).
 * - Al salir de la página: guarda la vista de `<main>` para la próxima carga de esta cuenta.
 */
export function usePrepintadoStudio(mainRef: React.RefObject<HTMLElement | null>, pathname: string): void {
  React.useLayoutEffect(() => {
    window.__gozsHidratado = true;
    const main = mainRef.current;
    const host = main?.querySelector<HTMLElement>(`#${ID_PREPINTADO_STUDIO}`);
    if (!main || !host || !host.firstChild) return;
    let tope: ReturnType<typeof setTimeout> | null = null;
    const retirar = () => {
      observador.disconnect();
      if (tope) clearTimeout(tope);
      host.innerHTML = "";
    };
    const revisar = () => {
      if (contenidoRealCompleto(main)) retirar();
    };
    // Las mutaciones se atienden antes de pintar: nunca hay un cuadro con el contenido real a medias.
    const observador = new MutationObserver(revisar);
    observador.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-busy", "data-carga-diferida", "data-testid"] });
    tope = setTimeout(retirar, TOPE_PREPINTADO_MS);
    revisar();
    return retirar;
  }, [mainRef, pathname]);

  React.useEffect(() => {
    const guardar = () => {
      guardarPrepintadoStudio(leerUsuarioIdDesdeCookieSupabase(), mainRef.current, {
        pathname: window.location.pathname,
        search: window.location.search,
      });
    };
    return registrarGuardadoAlSalir(guardar);
  }, [mainRef]);
}

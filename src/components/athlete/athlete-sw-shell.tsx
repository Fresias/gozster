"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { SECCIONES_ATHLETE } from "@/components/athlete/athlete-bottom-nav";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { createClient } from "@/lib/supabase/browser";
import { descartarShellYRecargar, esChunkLoadError, esFalloDeRed } from "@/lib/sw-shell-documento";

export { MARCA_SHELL_DESCARTADO } from "@/lib/sw-shell-documento";

/** La revalidación del shell terminó en /login: si la identidad tampoco tiene sesión, va a /login. */
async function confirmarSinSesion(): Promise<void> {
  const res = await obtenerIdentidadAlumno(createClient());
  if (res.userId || esFalloDeRed(res)) return;
  const destino = window.location.pathname + window.location.search;
  window.location.replace(`/login?redirectTo=${encodeURIComponent(destino)}`);
}

/**
 * GOZS-1441 (T-10): conversa con el service worker que sirve el shell de /athlete desde caché.
 * No pinta nada.
 */
export function AthleteSwShell() {
  const router = useRouter();

  React.useEffect(() => {
    const sw = navigator.serviceWorker;
    const alMensajeSw = (event: MessageEvent) => {
      if (event.data?.type === "gozs:sin-sesion") void confirmarSinSesion();
    };
    const alError = (event: ErrorEvent) => {
      if (esChunkLoadError(event.error ?? event.message)) void descartarShellYRecargar();
    };
    const alRechazo = (event: PromiseRejectionEvent) => {
      if (esChunkLoadError(event.reason)) void descartarShellYRecargar();
    };

    // Con señal y en reposo: las 4 pestañas quedan precargadas para navegar entre ellas sin red.
    let prefetchHecho = false;
    let cancelarIdle: (() => void) | null = null;
    const prefetchPestanas = () => {
      if (prefetchHecho || navigator.onLine === false) return;
      prefetchHecho = true;
      for (const { href } of SECCIONES_ATHLETE) router.prefetch(href);
    };
    const programarPrefetch = () => {
      if (prefetchHecho || navigator.onLine === false) return;
      const enReposo = (window as Partial<Window>).requestIdleCallback;
      if (typeof enReposo === "function") {
        const id = enReposo.call(window, prefetchPestanas, { timeout: 5_000 });
        cancelarIdle = () => window.cancelIdleCallback(id);
      } else {
        const id = setTimeout(prefetchPestanas, 1);
        cancelarIdle = () => clearTimeout(id);
      }
    };

    sw?.addEventListener("message", alMensajeSw);
    // El aviso de sin sesión pudo llegar antes de montar: el SW lo repite al recibir `gozs:listo`.
    sw?.controller?.postMessage({ type: "gozs:listo" });
    window.addEventListener("error", alError);
    window.addEventListener("unhandledrejection", alRechazo);
    window.addEventListener("online", programarPrefetch);
    programarPrefetch();

    return () => {
      sw?.removeEventListener("message", alMensajeSw);
      window.removeEventListener("error", alError);
      window.removeEventListener("unhandledrejection", alRechazo);
      window.removeEventListener("online", programarPrefetch);
      cancelarIdle?.();
    };
  }, [router]);

  return null;
}

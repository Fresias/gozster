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

/** Build de la página en pantalla (<meta name="gozs-build"> del layout raíz). */
export function buildDeLaPagina(): string {
  return document.querySelector<HTMLMetaElement>('meta[name="gozs-build"]')?.content || "sin-build";
}

/**
 * GOZS-1593: hay versión nueva si el SW guardó un shell completo de otro build que el de esta
 * página. Sin build conocido de un lado o del otro, no se ofrece (no se sabe si es más nuevo).
 */
export function hayVersionNueva(buildGuardado: unknown, buildPagina: string): boolean {
  if (typeof buildGuardado !== "string" || !buildGuardado || buildGuardado === "sin-build") return false;
  if (!buildPagina || buildPagina === "sin-build") return false;
  return buildGuardado !== buildPagina;
}

/**
 * GOZS-1593: "Hay una versión nueva · Actualizar" cuando el SW guardó completo un build distinto
 * del de esta página. Va en el flujo del shell, debajo del encabezado (no tapa Configuración ni
 * Cerrar sesión); recarga solo al tocar Actualizar y "Ahora no" lo oculta hasta la próxima apertura.
 */
export function AvisoVersionNueva() {
  const [versionNueva, setVersionNueva] = React.useState(false);
  const [descartado, setDescartado] = React.useState(false);

  React.useEffect(() => {
    const sw = navigator.serviceWorker;
    const alMensajeSw = (event: MessageEvent) => {
      if (event.data?.type === "gozs:version-guardada" && hayVersionNueva(event.data.build, buildDeLaPagina())) {
        setVersionNueva(true);
      }
    };
    sw?.addEventListener("message", alMensajeSw);
    return () => sw?.removeEventListener("message", alMensajeSw);
  }, []);

  if (!versionNueva || descartado) return null;
  return (
    <div role="status" aria-live="polite" className="a-version-nueva" data-testid="aviso-version-nueva">
      <span className="a-t-bs">Hay una versión nueva</span>
      <button
        type="button"
        className="a-link"
        onClick={() => setDescartado(true)}
        data-testid="aviso-version-nueva-ahora-no"
      >
        Ahora no
      </button>
      <button
        type="button"
        className="a-btn a-pill"
        onClick={() => window.location.reload()}
        data-testid="aviso-version-nueva-actualizar"
      >
        Actualizar
      </button>
    </div>
  );
}

/**
 * GOZS-1441 (T-10): conversa con el service worker que sirve el shell de /athlete desde caché.
 * No pinta nada (el aviso de versión nueva lo pinta `AvisoVersionNueva`, dentro del shell).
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

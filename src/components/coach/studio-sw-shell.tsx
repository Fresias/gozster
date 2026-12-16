"use client";

import * as React from "react";
import { obtenerIdentidadAlumno } from "@/lib/identidad-alumno";
import { obtenerSupabase } from "@/lib/supabase/perezoso";
import { descartarShellYRecargar, esChunkLoadError, esFalloDeRed } from "@/lib/sw-shell-documento";

/** La revalidación del documento terminó en /login: si Auth tampoco tiene sesión, va a /login. */
async function confirmarSinSesion(): Promise<void> {
  const res = await obtenerIdentidadAlumno(await obtenerSupabase());
  if (res.userId || esFalloDeRed(res)) return;
  const destino = window.location.pathname + window.location.search;
  window.location.replace(`/login?redirectTo=${encodeURIComponent(destino)}`);
}

/**
 * ADR-007 T10b (GOZS-1560): el service worker sirve el documento de `/studio` desde caché (como el
 * de `/athlete`). Como el proxy ya no ve esa carga, este componente cubre lo que él hacía:
 * - `gozs:sin-sesion` (la revalidación terminó en /login) → confirma con Auth y va a /login.
 * - ChunkLoadError (documento de un build que ya no está en Vercel) → descarta el documento
 *   guardado y recarga una sola vez por sesión.
 * No pinta nada.
 */
export function StudioSwShell() {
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
    sw?.addEventListener("message", alMensajeSw);
    // El aviso pudo llegar antes de montar: el SW lo repite al recibir `gozs:listo`.
    sw?.controller?.postMessage({ type: "gozs:listo" });
    window.addEventListener("error", alError);
    window.addEventListener("unhandledrejection", alRechazo);
    return () => {
      sw?.removeEventListener("message", alMensajeSw);
      window.removeEventListener("error", alError);
      window.removeEventListener("unhandledrejection", alRechazo);
    };
  }, []);
  return null;
}

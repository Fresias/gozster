/**
 * GOZS-1441 (T-10) / GOZS-1560 (T10b): lo que la página necesita para convivir con el documento que
 * el service worker sirve desde caché (`/athlete` y `/studio`). Sin dependencias de Supabase ni de
 * React: lo importan los dos armazones sin sumar peso al JS inicial.
 */

/** Marca en sessionStorage: el shell ya se descartó una vez en esta sesión (evita bucles de recarga). */
export const MARCA_SHELL_DESCARTADO = "gozs:shell-descartado";
export const ESPERA_CONFIRMACION_SW_MS = 2_000;

export function esChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const { name, message } =
    typeof error === "string" ? { name: "", message: error } : (error as { name?: string; message?: string });
  if (name === "ChunkLoadError") return true;
  return typeof message === "string" && /Loading (CSS )?chunk [\w-]+ failed|Failed to load chunk/i.test(message);
}

export function esFalloDeRed(res: { error: unknown; excepcion?: boolean }): boolean {
  if (res.excepcion) return true;
  const err = res.error as { name?: string; status?: number; message?: string } | null;
  if (!err || typeof err !== "object") return false;
  return (
    err.name === "AuthRetryableFetchError" ||
    err.status === 0 ||
    (typeof err.message === "string" && /fetch|network|offline|internet/i.test(err.message))
  );
}

/** Tras un ChunkLoadError: descarta el shell guardado y recarga, una sola vez por sesión. */
export async function descartarShellYRecargar(): Promise<void> {
  try {
    if (window.sessionStorage.getItem(MARCA_SHELL_DESCARTADO)) return;
    window.sessionStorage.setItem(MARCA_SHELL_DESCARTADO, "1");
  } catch {
    return; // sin sessionStorage no hay cómo cortar un bucle de recargas
  }
  const sw = navigator.serviceWorker?.controller;
  if (sw) {
    await new Promise<void>((resolve) => {
      const canal = new MessageChannel();
      const tope = window.setTimeout(resolve, ESPERA_CONFIRMACION_SW_MS);
      canal.port1.onmessage = () => {
        window.clearTimeout(tope);
        canal.port1.close();
        resolve();
      };
      sw.postMessage({ type: "gozs:descartar-shell" }, [canal.port2]);
    });
  }
  window.location.reload();
}

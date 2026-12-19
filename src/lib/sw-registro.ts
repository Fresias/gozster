/**
 * GOZS-1593: registro del Service Worker, independiente de Web Push. El shell offline y el aviso
 * de versión nueva dependen de este registro; no hace falta aceptar notificaciones para tenerlo.
 */
export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === "undefined" || !("serviceWorker" in navigator)) {
    return null;
  }
  try {
    return await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  } catch (err) {
    console.warn("No se pudo registrar el Service Worker:", err);
    return null;
  }
}

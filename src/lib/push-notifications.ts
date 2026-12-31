/**
 * Utilidades de registro de Push Notifications (PWA Web Push) para GOZSter
 * Soporte Offline-First: persistencia local y sincronización con Supabase.
 */

import { obtenerSupabase, supabaseSiCargado } from "@/lib/supabase/perezoso";
import { registerServiceWorker } from "@/lib/sw-registro";

export { registerServiceWorker };

export interface PushSubscriptionInfo {
  endpoint: string;
  p256dh: string;
  auth: string;
  usuario_id: string;
  created_at: string;
}

export interface PushStatus {
  isSupported: boolean;
  permission: NotificationPermission | "unsupported";
  isSubscribed: boolean;
  subscription: PushSubscriptionInfo | null;
}

/** Push apagado en el lanzamiento; se reactiva con NEXT_PUBLIC_ENABLE_PUSH="true" (PL-1). */
export function pushHabilitado(): boolean {
  return process.env.NEXT_PUBLIC_ENABLE_PUSH === "true";
}

const STORAGE_KEY_PREFIX = "gozs_push_sub_";

function getStorage(): Storage | null {
  if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  if (typeof localStorage !== "undefined") return localStorage;
  return null;
}

/** Clave pública VAPID (base64url) -> bytes para pushManager.subscribe. */
export function urlBase64ToBytes(base64Url: string): Uint8Array {
  const base64 = (base64Url + "=".repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

/** GOZS-1837: clave pública VAPID del build; null si falta (sin ella el navegador rechaza la suscripción). */
export function clavePublicaVapid(): string | null {
  const clave = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  return clave ? clave : null;
}

export const MENSAJE_SIN_VAPID =
  "Los avisos todavía no están disponibles en esta versión de la app. Ya lo estamos resolviendo; probá de nuevo más adelante.";
export const MENSAJE_ERROR_SUSCRIPCION = "No pudimos activar los avisos. Probá de nuevo en unos minutos.";
export const MENSAJE_ERROR_GUARDADO = "No pudimos guardar tus avisos. Revisá la conexión y probá de nuevo.";

function mismaClave(actual: ArrayBuffer | null | undefined, esperada: Uint8Array): boolean {
  if (!actual) return false;
  const a = new Uint8Array(actual);
  return a.length === esperada.length && a.every((b, i) => b === esperada[i]);
}

export function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}


export async function requestPushPermission(): Promise<NotificationPermission | "unsupported"> {
  if (!isPushSupported()) return "unsupported";
  try {
    const permission = await Notification.requestPermission();
    return permission;
  } catch (err) {
    console.warn("Error al solicitar permisos de notificación:", err);
    return "denied";
  }
}

export async function getPushSubscriptionStatus(usuarioId: string): Promise<PushStatus> {
  if (!isPushSupported()) {
    return {
      isSupported: false,
      permission: "unsupported",
      isSubscribed: false,
      subscription: null,
    };
  }

  const permission = Notification.permission;

  // Revisar caché local primero (Offline-First)
  let cachedSub: PushSubscriptionInfo | null = null;
  try {
    const raw = getStorage()?.getItem(`${STORAGE_KEY_PREFIX}${usuarioId}`);
    if (raw) cachedSub = JSON.parse(raw);
  } catch {
    // ignorar error de parseo local
  }

  let swSub: PushSubscription | null = null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      swSub = await reg.pushManager.getSubscription();
    }
  } catch {
    // continuar con datos de caché
  }

  // GOZS-1837: si el navegador tiene suscripción y hay señal, se reenvía al servidor (idempotente) para
  // recuperar las que quedaron solo locales (activadas sin señal o con un guardado fallido).
  const swJson = swSub?.toJSON();
  if (swJson?.endpoint && swJson.keys?.p256dh && swJson.keys?.auth && navigator.onLine) {
    try {
      const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
      await (supabase as any).from("push_suscripciones").upsert(
        { usuario_id: usuarioId, endpoint: swJson.endpoint, p256dh: swJson.keys.p256dh, auth: swJson.keys.auth },
        { onConflict: "usuario_id,endpoint" },
      );
    } catch {
      // se reintenta al próximo chequeo
    }
  }

  const isSubscribed = Boolean(swSub || cachedSub);

  return {
    isSupported: true,
    permission,
    isSubscribed,
    subscription: cachedSub,
  };
}

export async function subscribeToPush(
  usuarioId: string,
): Promise<{ success: boolean; subscription?: PushSubscriptionInfo; error?: string }> {
  if (!isPushSupported()) {
    return { success: false, error: "Tu navegador no soporta notificaciones push PWA." };
  }

  // GOZS-1837: sin clave VAPID el navegador responde un error crudo en inglés; se corta antes y sin pedir permiso.
  const vapid = clavePublicaVapid();
  if (!vapid) {
    return { success: false, error: MENSAJE_SIN_VAPID };
  }

  const permission = await requestPushPermission();
  if (permission !== "granted") {
    return {
      success: false,
      error: "Permiso de notificaciones no concedido. Habilitalo en los ajustes de tu navegador.",
    };
  }

  try {
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    const reg = (await navigator.serviceWorker.getRegistration()) || (await registerServiceWorker());
    if (!reg) {
      return { success: false, error: "No se pudo inicializar el Service Worker." };
    }

    const claveServidor = urlBase64ToBytes(vapid);
    let sub = await reg.pushManager.getSubscription();
    // Una suscripción hecha con otra clave (o sin clave) no la acepta enviar-push: se rehace con la vigente.
    if (sub && !mismaClave(sub.options?.applicationServerKey, claveServidor)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: claveServidor as BufferSource,
      });
    }

    const subJson = sub.toJSON();
    if (!subJson.endpoint || !subJson.keys?.p256dh || !subJson.keys?.auth) {
      return { success: false, error: "El navegador no devolvió una suscripción push válida." };
    }
    const subInfo: PushSubscriptionInfo = {
      usuario_id: usuarioId,
      endpoint: subJson.endpoint,
      p256dh: subJson.keys.p256dh,
      auth: subJson.keys.auth,
      created_at: new Date().toISOString(),
    };

    // 1. Persistir localmente en Offline-First
    try {
      getStorage()?.setItem(`${STORAGE_KEY_PREFIX}${usuarioId}`, JSON.stringify(subInfo));
    } catch {
      // safe storage fallback
    }

    // 2. Guardar en Supabase si hay conexión. GOZS-1837: upsert no lanza, devuelve `error`; antes se
    // ignoraba y la app decía "Avisos activos" sin fila en push_suscripciones (el push nunca salía).
    if (navigator.onLine) {
      let errorGuardado: unknown = null;
      try {
        const { error } = await (supabase as any).from("push_suscripciones").upsert(
          {
            usuario_id: subInfo.usuario_id,
            endpoint: subInfo.endpoint,
            p256dh: subInfo.p256dh,
            auth: subInfo.auth,
          },
          { onConflict: "usuario_id,endpoint" },
        );
        errorGuardado = error ?? null;
      } catch (err) {
        errorGuardado = err;
      }
      if (errorGuardado) {
        console.warn("No se pudo guardar la suscripción push:", errorGuardado);
        getStorage()?.removeItem(`${STORAGE_KEY_PREFIX}${usuarioId}`);
        return { success: false, error: MENSAJE_ERROR_GUARDADO };
      }
    }

    return { success: true, subscription: subInfo };
  } catch (err) {
    // El texto del navegador (en inglés, técnico) va a la consola, no a la pantalla.
    console.warn("Error al suscribir push:", err);
    return { success: false, error: MENSAJE_ERROR_SUSCRIPCION };
  }
}

export async function unsubscribeFromPush(usuarioId: string): Promise<boolean> {
  try {
    const supabase = supabaseSiCargado() ?? (await obtenerSupabase());
    getStorage()?.removeItem(`${STORAGE_KEY_PREFIX}${usuarioId}`);
    if (typeof window !== "undefined") {
      if ("serviceWorker" in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          const sub = await reg.pushManager.getSubscription();
          if (sub) await sub.unsubscribe();
        }
      }
      if (navigator.onLine) {
        await (supabase as any).from("push_suscripciones").delete().eq("usuario_id", usuarioId);
      }
    }
    return true;
  } catch {
    return false;
  }
}

import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { getRegisteredScopedStores } from "@/lib/session-store-registry";
import { getStorageUser, purgeStoredUserData, setStorageUser } from "@/lib/user-storage";
import { olvidarIdentidadAlumno } from "@/lib/identidad-alumno";
import { olvidarVigiliaCatalogo, sincronizarUsuarioCatalogo } from "@/lib/catalogo-ejercicios-cache";
import {
  olvidarVigiliaSnapshotStudio,
  purgarSnapshotStudio,
  sincronizarUsuarioSnapshotStudio,
} from "@/lib/studio-snapshot-cache";
import { cancelarRealtimeDiferido } from "@/lib/realtime-lazy";

export function resetStores() {
  // ADR-007 T06: avanza generación y purga `gozs-studio-snapshot-v1` al reiniciar stores en memoria.
  void purgarSnapshotStudio();
  // Cada store activo en este bundle se autoregistra en `session-store-registry.ts`, evitando
  // arrastrar stores de otras áreas (p. ej. `useAthleteStore` y `useRankingStore` en Studio y /login).
  for (const s of getRegisteredScopedStores()) {
    s.reset();
  }
}

/** Purgar cookies de autenticación de Supabase en SSR */
export function purgeAuthCookies() {
  if (typeof document === "undefined" || !document.cookie) return;
  try {
    const cookies = document.cookie.split(";");
    for (const cookie of cookies) {
      const eqPos = cookie.indexOf("=");
      const name = (eqPos > -1 ? cookie.slice(0, eqPos) : cookie).trim();
      if (!name) continue;
      if (
        name.startsWith("sb-") ||
        name.includes("auth-token") ||
        name.includes("supabase") ||
        name.startsWith("sb:")
      ) {
        document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT; SameSite=Lax`;
        document.cookie = `${name}=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT;`;
      }
    }
  } catch {
    // Ignorar si el entorno no permite mutar cookies
  }
}

const SUPABASE_AUTH_COOKIE_RE = /^(sb-[a-z0-9-]+-auth-token)(?:\.(\d+))?$/i;

function decodificarBase64UrlUtf8(valor: string): string | null {
  try {
    const normalizado = valor.replace(/-/g, "+").replace(/_/g, "/");
    const pad = normalizado.length % 4 === 0 ? "" : "=".repeat(4 - (normalizado.length % 4));
    const bin = atob(normalizado + pad);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function extraerSubDesdeJwt(token: unknown): string | null {
  if (typeof token !== "string") return null;
  const partes = token.split(".");
  if (partes.length < 2 || !partes[1]) return null;
  const decoded = decodificarBase64UrlUtf8(partes[1]);
  if (!decoded) return null;
  try {
    const payload = JSON.parse(decoded) as { sub?: unknown };
    return typeof payload.sub === "string" && payload.sub.trim().length > 0
      ? payload.sub.trim()
      : null;
  } catch {
    return null;
  }
}

/**
 * Extrae el ID de usuario autenticado desde la cookie local de `@supabase/ssr`
 * (`sb-<ref>-auth-token` o chunks `.0`, `.1`, …) sin tráfico de red.
 * Solo sirve para rehidratar el storage local del propio alumno cuando recarga offline;
 * `cerrarSesion()` purga estas cookies (`purgeAuthCookies`) preservando el aislamiento.
 */
export function leerUsuarioIdDesdeCookieSupabase(cookieOverride?: string): string | null {
  const rawCookie =
    cookieOverride ?? (typeof document !== "undefined" ? document.cookie : "");
  if (!rawCookie) return null;

  const grupos = new Map<string, Map<number, string>>();
  for (const parte of rawCookie.split(";")) {
    const eq = parte.indexOf("=");
    if (eq === -1) continue;
    const nombre = parte.slice(0, eq).trim();
    const valorRaw = parte.slice(eq + 1).trim();
    const match = SUPABASE_AUTH_COOKIE_RE.exec(nombre);
    if (!match || !match[1]) continue;
    const base = match[1];
    const idx = match[2] !== undefined ? Number(match[2]) : 0;
    let valor = valorRaw;
    try {
      valor = decodeURIComponent(valorRaw);
    } catch {
      // Conservar valor original si no está URI-encoded
    }
    if (!grupos.has(base)) grupos.set(base, new Map());
    grupos.get(base)!.set(idx, valor);
  }

  for (const chunks of grupos.values()) {
    const unido = [...chunks.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v)
      .join("");
    if (!unido) continue;
    const jsonTexto = unido.startsWith("base64-")
      ? decodificarBase64UrlUtf8(unido.slice("base64-".length))
      : unido;
    if (!jsonTexto) continue;
    try {
      const parsed: unknown = JSON.parse(jsonTexto);
      if (Array.isArray(parsed)) {
        const sub = extraerSubDesdeJwt(parsed[0]);
        if (sub) return sub;
      } else if (parsed && typeof parsed === "object") {
        const obj = parsed as { user?: { id?: unknown }; access_token?: unknown };
        if (typeof obj.user?.id === "string" && obj.user.id.trim().length > 0) {
          return obj.user.id.trim();
        }
        const sub = extraerSubDesdeJwt(obj.access_token);
        if (sub) return sub;
      }
    } catch {
      // Cookie malformada: ignorar
    }
  }
  return null;
}

/**
 * Resuelve el `user.id` de la sesión local sin depender de red:
 * primero vía `supabase.auth.getSession()` y, si falla (p. ej. token vencido sin señal),
 * leyendo la cookie local de Supabase.
 */
export async function resolverUsuarioSesionLocal(
  client?: { auth?: { getSession?: () => Promise<{ data?: { session?: { user?: { id?: string } | null } | null } | null }> } },
): Promise<string | null> {
  try {
    const authClient = client ?? (await obtenerClienteNavegador());
    if (typeof authClient?.auth?.getSession === "function") {
      const { data } = await authClient.auth.getSession();
      const sessionUserId = data?.session?.user?.id;
      if (typeof sessionUserId === "string" && sessionUserId.trim().length > 0) {
        return sessionUserId.trim();
      }
    }
  } catch {
    // Fallback a cookie local si getSession falla sin red
  }
  return leerUsuarioIdDesdeCookieSupabase();
}

/** Fija el usuario activo: descarta el estado en memoria del anterior y rehidrata el propio. */
export async function activarUsuarioStorage(userId: string) {
  if (getStorageUser() === userId) return;
  void sincronizarUsuarioCatalogo(userId);
  void sincronizarUsuarioSnapshotStudio(userId);
  setStorageUser(null); // el reset se escribe en memoria, nunca sobre los datos del usuario previo
  resetStores();
  purgeStoredUserData(null); // claves legado sin id de usuario
  setStorageUser(userId);
  const registered = getRegisteredScopedStores();
  await Promise.all(registered.map((s) => s.rehydrate?.()));
  if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
    for (const s of registered) {
      s.onAfterRehydrateOnline?.(navigator.onLine);
    }
  }
}

/**
 * Logout Universal (Coach Studio, Athlete App y Landing):
 * 1. Invoca supabase.auth.signOut()
 * 2. Purga todas las cookies de autenticación de Supabase en SSR
 * 3. Purga localStorage y sessionStorage de datos de usuario (purgeStoredUserData)
 * 4. Resetea los stores en memoria de Zustand
 * 5. Elimina entradas sensibles de caches del Service Worker
 * 6. Redirige de inmediato a /login (`?sesionExpirada=1` si la sesión venció, GOZS-1576)
 */
export async function cerrarSesion(opts?: { sesionExpirada?: boolean }) {
  // ADR-007 T07: el SDK se pide diferido; si su chunk no baja (sin señal), el cierre local sigue igual.
  const client = await obtenerClienteNavegador().catch(() => null);
  let userId = getStorageUser();
  if (!userId && client) {
    try {
      const { data } = await client.auth.getUser();
      if (data?.user?.id) userId = data.user.id;
    } catch {
      // ignore
    }
  }

  olvidarIdentidadAlumno();
  // ADR-007 T07: ningún canal Realtime (pendiente de idle o abierto) sobrevive al cierre de sesión.
  cancelarRealtimeDiferido();
  olvidarVigiliaCatalogo();
  olvidarVigiliaSnapshotStudio();
  // GOZS-1443: el canal de la señal del plan no sobrevive al cierre de sesión.
  // ADR-007 T07: el módulo de la señal (Athlete) no viaja en el JS inicial de Studio; si nunca se
  // cargó, no hay canal que cerrar.
  await import("@/lib/athlete/senal-plan").then((m) => m.cerrarSenalPlan()).catch(() => {});

  // 1. Invoca supabase.auth.signOut()
  await client?.auth.signOut().catch(() => {});

  // 2. Purga cookies SSR
  purgeAuthCookies();

  // 3. Desvincula usuario activo y resetea stores en memoria de Zustand
  setStorageUser(null);
  resetStores();

  // 4. Purga localStorage y sessionStorage de datos de usuario
  purgeStoredUserData(userId);

  // 5. Elimina el snapshot local de Studio y entradas de caches del Service Worker antes de redirigir
  await purgarSnapshotStudio();
  if (typeof caches !== "undefined") {
    await caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k)))).catch(() => {});
  }

  // 6. Redirige de inmediato a /login
  if (typeof window !== "undefined" && window.location) {
    window.location.replace(opts?.sesionExpirada === true ? "/login?sesionExpirada=1" : "/login");
  }
}

/** Alias para compatibilidad con código existente */
export const cerrarSesionAlumno = cerrarSesion;
export const cerrarSesionUniversal = cerrarSesion;

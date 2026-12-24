import type { Ejercicio } from "@/types/database.types";

/**
 * Copia del catálogo de ejercicios en este navegador, por entrenador y con la versión con la que
 * se leyó. Sirve para no volver a bajar más de 800 filas en cada carga de Studio: se muestra la
 * copia y solo se relee si la versión de la base cambió.
 *
 * Vive en la Cache API del navegador (no en `localStorage`, que comparte 5 MB con la cola sin
 * conexión). Se purga en `cerrarSesion`, ante `SIGNED_OUT` (sesión vencida o cerrada fuera de
 * `cerrarSesion`) y ante cambio de `userId` autenticado en este navegador. Si el navegador no la
 * ofrece (contexto no seguro, pruebas), todo esto no hace nada y el catálogo se lee siempre.
 */
export const NOMBRE_CACHE_CATALOGO = "gozs-catalogo-ejercicios-v1";
const NOMBRE_CACHE = NOMBRE_CACHE_CATALOGO;

export interface CatalogoGuardado {
  version: string;
  ejercicios: Ejercicio[];
}

export interface ClienteAuthCatalogo {
  auth?: {
    onAuthStateChange?: (
      cb: (event: string, session: { user?: { id?: string } | null } | null) => void,
    ) => unknown;
  } | null;
}

const clave = (userId: string) => `/__catalogo-ejercicios/${encodeURIComponent(userId)}`;

let usuarioActivoCache: string | null = null;
let generacionCache = 0;
let authsEscuchados = new WeakSet<object>();

function almacen(): CacheStorage | null {
  return typeof caches === "undefined" ? null : caches;
}

function normalizarUserId(userId: string | null | undefined): string | null {
  return typeof userId === "string" && userId.trim().length > 0 ? userId.trim() : null;
}

function coincideConUsuario(entrada: Request | string, userId: string): boolean {
  const raw = typeof entrada === "string" ? entrada : entrada.url;
  const esperada = clave(userId);
  if (raw === esperada || raw.endsWith(esperada)) return true;
  try {
    return new URL(raw, "https://gozster.local").pathname === esperada;
  } catch {
    return false;
  }
}

async function tieneEntradasDeOtroUsuario(cache: Cache, userId: string): Promise<boolean> {
  if (typeof cache.keys !== "function") return false;
  const entradas = await cache.keys();
  return entradas.some((entrada) => !coincideConUsuario(entrada, userId));
}

async function existeCacheCatalogo(cacheStorage: CacheStorage): Promise<boolean> {
  if (typeof cacheStorage.has === "function") {
    return cacheStorage.has(NOMBRE_CACHE);
  }
  if (typeof cacheStorage.keys === "function") {
    const nombres = await cacheStorage.keys();
    return nombres.includes(NOMBRE_CACHE);
  }
  return true;
}

/** Generación monotónica de sesión del catálogo: cambia en `SIGNED_OUT` o cambio de usuario. */
export function obtenerGeneracionCatalogo(): number {
  return generacionCache;
}

/** Purga completa de `gozs-catalogo-ejercicios-v1` en la Cache API. */
export async function purgarCatalogoGuardado(): Promise<void> {
  const cacheStorage = almacen();
  if (!cacheStorage) return;
  try {
    if (!(await existeCacheCatalogo(cacheStorage))) return;
    if (typeof cacheStorage.delete === "function") {
      await cacheStorage.delete(NOMBRE_CACHE);
      return;
    }
    const cache = await cacheStorage.open(NOMBRE_CACHE);
    if (typeof cache.keys === "function" && typeof cache.delete === "function") {
      const entradas = await cache.keys();
      await Promise.all(entradas.map((entrada) => cache.delete(entrada)));
    }
  } catch {
    // Sin permiso o sin soporte: no bloquear el flujo de sesión.
  }
}

async function purgarSiTieneOtroUsuario(userId: string): Promise<void> {
  const cacheStorage = almacen();
  if (!cacheStorage) return;
  try {
    if (!(await existeCacheCatalogo(cacheStorage))) return;
    const cache = await cacheStorage.open(NOMBRE_CACHE);
    if (await tieneEntradasDeOtroUsuario(cache, userId)) {
      await purgarCatalogoGuardado();
    }
  } catch {
    // Sin permiso o sin soporte: la lectura siguiente valida igual.
  }
}

/**
 * Registra el `userId` autenticado actual y purga `gozs-catalogo-ejercicios-v1` si el usuario cambió
 * (en memoria o respecto a una copia dejada en disco por otro usuario).
 */
export async function sincronizarUsuarioCatalogo(userId: string | null | undefined): Promise<void> {
  const id = normalizarUserId(userId);
  if (!id) return;
  if (usuarioActivoCache === id) return;
  const cambioEnMemoria = usuarioActivoCache !== null;
  usuarioActivoCache = id;
  if (cambioEnMemoria) {
    generacionCache++;
    await purgarCatalogoGuardado();
    return;
  }
  await purgarSiTieneOtroUsuario(id);
}

/**
 * Suscribe el listener de auth (una vez por cliente) para purgar `gozs-catalogo-ejercicios-v1`
 * ante `SIGNED_OUT` o cambio de `userId` autenticado en este navegador.
 */
export function vigilarSesionCatalogo(
  client: ClienteAuthCatalogo | null | undefined,
  userIdInicial?: string | null,
): void {
  const idInicial = normalizarUserId(userIdInicial);
  if (idInicial) {
    void sincronizarUsuarioCatalogo(idInicial);
  }
  const auth = client?.auth;
  if (!auth || authsEscuchados.has(auth) || typeof auth.onAuthStateChange !== "function") return;
  authsEscuchados.add(auth);
  try {
    auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        usuarioActivoCache = null;
        generacionCache++;
        void purgarCatalogoGuardado();
        return;
      }
      const nuevoId = normalizarUserId(session?.user?.id);
      if (nuevoId) {
        void sincronizarUsuarioCatalogo(nuevoId);
      }
    });
  } catch {
    // Sin suscripción: cerrarSesion y sincronizarUsuarioCatalogo igualmente purgan la caché.
  }
}

/** Reinicia el estado en memoria de vigilancia de sesión (logout y pruebas). */
export function olvidarVigiliaCatalogo(): void {
  usuarioActivoCache = null;
  generacionCache++;
  authsEscuchados = new WeakSet<object>();
}

export async function leerCatalogoGuardado(userId: string | null | undefined): Promise<CatalogoGuardado | null> {
  const cacheStorage = almacen();
  const id = normalizarUserId(userId);
  if (!cacheStorage || !id) return null;
  try {
    if (usuarioActivoCache && usuarioActivoCache !== id) {
      usuarioActivoCache = id;
      generacionCache++;
      await purgarCatalogoGuardado();
      return null;
    }
    const cache = await cacheStorage.open(NOMBRE_CACHE);
    if (await tieneEntradasDeOtroUsuario(cache, id)) {
      usuarioActivoCache = id;
      generacionCache++;
      await purgarCatalogoGuardado();
      return null;
    }
    const respuesta = await cache.match(clave(id));
    if (!respuesta) return null;
    const guardado = (await respuesta.json()) as Partial<CatalogoGuardado> | null;
    if (!guardado || typeof guardado.version !== "string" || !Array.isArray(guardado.ejercicios)) return null;
    if (guardado.ejercicios.length === 0) return null;
    usuarioActivoCache = id;
    return { version: guardado.version, ejercicios: guardado.ejercicios };
  } catch {
    return null;
  }
}

export async function guardarCatalogo(
  userId: string | null | undefined,
  version: string | null,
  ejercicios: Ejercicio[],
): Promise<void> {
  const cacheStorage = almacen();
  const id = normalizarUserId(userId);
  if (!cacheStorage || !id || !version || ejercicios.length === 0) return;
  const generacion = generacionCache;
  try {
    let cache = await cacheStorage.open(NOMBRE_CACHE);
    if (
      (usuarioActivoCache && usuarioActivoCache !== id) ||
      (await tieneEntradasDeOtroUsuario(cache, id))
    ) {
      await purgarCatalogoGuardado();
      cache = await cacheStorage.open(NOMBRE_CACHE);
    }
    // La sesión se cerró mientras se abría la caché: escribir ahora dejaría la copia después de la purga.
    if (generacion !== generacionCache) return;
    usuarioActivoCache = id;
    const cuerpo: CatalogoGuardado = { version, ejercicios };
    await cache.put(
      clave(id),
      new Response(JSON.stringify(cuerpo), { headers: { "content-type": "application/json" } }),
    );
  } catch {
    // Sin lugar o sin permiso: la próxima carga lee el catálogo de la base, como si no hubiera copia.
  }
}

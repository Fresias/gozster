import type { Ejercicio } from "@/types/database.types";

/**
 * Copia del catálogo de ejercicios en este navegador, por entrenador y con la versión con la que
 * se leyó. Sirve para no volver a bajar más de 800 filas en cada carga de Studio: se muestra la
 * copia y solo se relee si la versión de la base cambió.
 *
 * Vive en la Cache API del navegador (no en `localStorage`, que comparte 5 MB con la cola sin
 * conexión). `cerrarSesion` borra todas las cachés, así que se va al cerrar sesión. Si el navegador
 * no la ofrece (contexto no seguro, pruebas), todo esto no hace nada y el catálogo se lee siempre.
 */
const NOMBRE_CACHE = "gozs-catalogo-ejercicios-v1";

export interface CatalogoGuardado {
  version: string;
  ejercicios: Ejercicio[];
}

const clave = (userId: string) => `/__catalogo-ejercicios/${encodeURIComponent(userId)}`;

function almacen(): CacheStorage | null {
  return typeof caches === "undefined" ? null : caches;
}

export async function leerCatalogoGuardado(userId: string | null | undefined): Promise<CatalogoGuardado | null> {
  const cacheStorage = almacen();
  if (!cacheStorage || !userId) return null;
  try {
    const cache = await cacheStorage.open(NOMBRE_CACHE);
    const respuesta = await cache.match(clave(userId));
    if (!respuesta) return null;
    const guardado = (await respuesta.json()) as Partial<CatalogoGuardado> | null;
    if (!guardado || typeof guardado.version !== "string" || !Array.isArray(guardado.ejercicios)) return null;
    if (guardado.ejercicios.length === 0) return null;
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
  if (!cacheStorage || !userId || !version || ejercicios.length === 0) return;
  try {
    const cache = await cacheStorage.open(NOMBRE_CACHE);
    const cuerpo: CatalogoGuardado = { version, ejercicios };
    await cache.put(
      clave(userId),
      new Response(JSON.stringify(cuerpo), { headers: { "content-type": "application/json" } }),
    );
  } catch {
    // Sin lugar o sin permiso: la próxima carga lee el catálogo de la base, como si no hubiera copia.
  }
}

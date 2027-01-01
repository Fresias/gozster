/**
 * ADR-007 T06 (GOZS-1544): Snapshot local-first de Coach Studio en la Cache API del navegador.
 *
 * Sigue el patrón auditado de `src/lib/catalogo-ejercicios-cache.ts`:
 * - Clave aislada por `userId` (`/__studio-snapshot/<userId>`).
 * - Nunca usa `localStorage` (reservado a la cola offline de Athlete).
 * - Generación monotónica: invalida respuestas y escrituras en vuelo ante `SIGNED_OUT`,
 *   `resetStores()`, `cerrarSesion()` o cambio de usuario en PC compartida (R-01).
 */

import { CLAVES_BLOQUES_INICIO, type BloquesInicioStudio } from "@/store/use-inicio-studio-sync";
import { purgarPrepintadoStudio } from "@/lib/studio-prepintado";

export const NOMBRE_CACHE_STUDIO = "gozs-studio-snapshot-v1";
/**
 * Altos recordados de los paneles de la ficha (`src/lib/ficha-altos-cache.ts`). La clave vive acá para purgarla
 * sin traer ese módulo al JS inicial de /studio (ADR-007); su copia en memoria se invalida con la generación.
 */
export const CLAVE_ALTOS_FICHA = "gozs:ficha-altos";
export const VERSION_ESQUEMA_STUDIO = 1;

export interface VersionesStudio {
  perfil?: string;
  staff?: string;
  planes_membresia?: string;
  directorio?: string;
  catalogo?: string;
  // GOZS-1560 (OPT-02): bloques del Inicio, opcionales por presencia de clave.
  dolor_activo?: string;
  clases_hoy?: string;
  estancados?: string;
  kpis_mes?: string;
  entrenando_ahora?: string;
  actividad?: string;
}

export interface ContadoresDirectorioSnapshot {
  todos: number;
  activos: number;
  nuevos: number;
  al_dia: number;
  pendiente: number;
  debe: number;
  inactivos: number;
  baja: number;
}

export interface StudioSnapshotGuardado {
  esquema: number;
  userId: string;
  guardadoEn: number;
  versiones: VersionesStudio;
  perfil: {
    user_id: string;
    rol: string;
    nombre_completo: string;
    acceso_financiero: boolean;
    /** GOZS-1560: bandera «También entrena» del propio perfil (ausente en snapshots anteriores). */
    tambien_entrena?: boolean;
  };
  staff: unknown[];
  planes_membresia: unknown[];
  contadores: Partial<ContadoresDirectorioSnapshot>;
  directorio_p1: {
    filas: unknown[];
    siguiente: unknown | null;
  };
  /** GOZS-1560 (OPT-02): bloques del Inicio (molestias, clases de hoy, estancados, KPIs del mes). */
  inicio?: BloquesInicioStudio;
}

export interface SyncStudioRespuesta {
  sin_cambios: boolean;
  versiones: VersionesStudio;
  bloques: Partial<{
    perfil: StudioSnapshotGuardado["perfil"];
    staff: unknown[];
    planes_membresia: unknown[];
    contadores: Partial<ContadoresDirectorioSnapshot>;
    directorio_p1: { filas: unknown[]; siguiente: unknown | null };
  }> &
    BloquesInicioStudio;
}

/** Bloque que llegó: reemplaza. Bloque ausente (sin cambios, con error o no pedido): queda lo anterior. */
function bloquesInicioDe(
  previo: StudioSnapshotGuardado | null,
  b: SyncStudioRespuesta["bloques"],
): BloquesInicioStudio {
  const inicio: Record<string, unknown> = { ...(previo?.inicio ?? {}) };
  for (const clave of CLAVES_BLOQUES_INICIO) {
    if (b[clave] !== undefined) inicio[clave] = b[clave];
  }
  return inicio as BloquesInicioStudio;
}

/** Fusiona una respuesta de `sync_studio` sobre el snapshot previo (bloque y versión van juntos). */
export function fusionarSyncEnSnapshot(
  previo: StudioSnapshotGuardado | null,
  userId: string,
  resp: SyncStudioRespuesta,
): StudioSnapshotGuardado {
  const b = resp.bloques ?? {};
  const versiones = { ...(previo?.versiones ?? {}), ...(resp.versiones ?? {}) };
  return {
    esquema: VERSION_ESQUEMA_STUDIO,
    userId,
    guardadoEn: Date.now(),
    versiones,
    perfil: b.perfil ?? previo?.perfil ?? {
      user_id: userId,
      rol: "ENTRENADOR",
      nombre_completo: "",
      acceso_financiero: false,
    },
    staff: b.staff ?? previo?.staff ?? [],
    planes_membresia: b.planes_membresia ?? previo?.planes_membresia ?? [],
    contadores: b.contadores ?? previo?.contadores ?? {},
    directorio_p1: b.directorio_p1 ?? previo?.directorio_p1 ?? { filas: [], siguiente: null },
    inicio: bloquesInicioDe(previo, b),
  };
}

export interface ClienteAuthSnapshot {
  auth?: {
    onAuthStateChange?: (
      cb: (event: string, session: { user?: { id?: string } | null } | null) => void,
    ) => unknown;
  } | null;
}

const clave = (userId: string) => `/__studio-snapshot/${encodeURIComponent(userId)}`;

let usuarioActivo: string | null = null;
let generacion = 0;
let authsEscuchados = new WeakSet<object>();
const listenersInvalidacion = new Set<
  (motivo: "SIGNED_OUT" | "USER_CHANGE", nuevoUserId: string | null) => void
>();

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

function notificarInvalidacion(
  motivo: "SIGNED_OUT" | "USER_CHANGE",
  nuevoUserId: string | null = null,
): void {
  for (const listener of [...listenersInvalidacion]) {
    try {
      listener(motivo, nuevoUserId);
    } catch {
      // Un listener defectuoso no debe impedir purgar el resto.
    }
  }
}

/** Suscribe un callback a invalidaciones de sesión (SIGNED_OUT / cambio de usuario). */
export function suscribirInvalidacionSnapshotStudio(
  listener: (motivo: "SIGNED_OUT" | "USER_CHANGE", nuevoUserId: string | null) => void,
): () => void {
  listenersInvalidacion.add(listener);
  return () => {
    listenersInvalidacion.delete(listener);
  };
}

/** Generación monotónica de sesión del snapshot: avanza en purga, SIGNED_OUT o cambio de cuenta. */
export function obtenerGeneracionSnapshotStudio(): number {
  return generacion;
}

async function existeCacheSnapshot(cacheStorage: CacheStorage): Promise<boolean> {
  if (typeof cacheStorage.has === "function") {
    return cacheStorage.has(NOMBRE_CACHE_STUDIO);
  }
  if (typeof cacheStorage.keys === "function") {
    const nombres = await cacheStorage.keys();
    return nombres.includes(NOMBRE_CACHE_STUDIO);
  }
  return true;
}

/** Purga atómica de `gozs-studio-snapshot-v1` y avance sincrónico de generación. */
export async function purgarSnapshotStudio(): Promise<void> {
  generacion += 1;
  usuarioActivo = null;
  // GOZS-1560 (R-01): la pintura previa del Inicio se va con el snapshot, sincrónicamente.
  purgarPrepintadoStudio();
  // R-01: los altos recordados de los paneles de la ficha son de la cuenta que se va (la memoria de
  // `ficha-altos-cache` cae sola porque avanzó la generación).
  try {
    if (typeof window !== "undefined") window.localStorage?.removeItem(CLAVE_ALTOS_FICHA);
  } catch {
    // Sin permiso de almacenamiento: no hay nada guardado.
  }
  const cacheStorage = almacen();
  if (!cacheStorage) return;
  try {
    if (!(await existeCacheSnapshot(cacheStorage))) return;
    if (typeof cacheStorage.delete === "function") {
      await cacheStorage.delete(NOMBRE_CACHE_STUDIO);
      return;
    }
    const cache = await cacheStorage.open(NOMBRE_CACHE_STUDIO);
    const entradas = await cache.keys();
    await Promise.all(entradas.map((e) => cache.delete(e)));
  } catch {
    // Entorno sin permiso o sin soporte Cache API: degradación limpia.
  }
}

/**
 * Registra el `userId` autenticado actual y purga `gozs-studio-snapshot-v1` si el usuario cambió
 * en memoria o si existen entradas previas de otro usuario en la Cache API.
 */
export async function sincronizarUsuarioSnapshotStudio(
  userId: string | null | undefined,
): Promise<void> {
  const normalizado = normalizarUserId(userId);
  if (!normalizado) {
    await purgarSnapshotStudio();
    return;
  }
  if (usuarioActivo && usuarioActivo !== normalizado) {
    await purgarSnapshotStudio();
  }
  usuarioActivo = normalizado;

  const cacheStorage = almacen();
  if (!cacheStorage) return;
  try {
    const cache = await cacheStorage.open(NOMBRE_CACHE_STUDIO);
    const entradas = await cache.keys();
    if (entradas.some((e) => !coincideConUsuario(e, normalizado))) {
      await purgarSnapshotStudio();
      usuarioActivo = normalizado;
    }
  } catch {
    // Ignorar fallos de Cache API.
  }
}

/**
 * Suscribe `onAuthStateChange` (una vez por instancia de cliente) para purgar inmediatamente
 * `gozs-studio-snapshot-v1` ante `SIGNED_OUT` o cambio de cuenta en el mismo navegador.
 */
export function vigilarSesionSnapshotStudio(
  cliente: ClienteAuthSnapshot | null | undefined,
  userId?: string | null,
): void {
  if (userId) {
    void sincronizarUsuarioSnapshotStudio(userId);
  }
  const auth = cliente?.auth;
  if (!auth || typeof auth.onAuthStateChange !== "function") return;
  if (authsEscuchados.has(auth)) return;
  authsEscuchados.add(auth);

  try {
    auth.onAuthStateChange((event, session) => {
      const nextUserId = normalizarUserId(session?.user?.id);
      if (event === "SIGNED_OUT" || !nextUserId) {
        void purgarSnapshotStudio();
        notificarInvalidacion("SIGNED_OUT");
        return;
      }
      if (usuarioActivo && usuarioActivo !== nextUserId) {
        void purgarSnapshotStudio();
        usuarioActivo = nextUserId;
        notificarInvalidacion("USER_CHANGE", nextUserId);
        return;
      }
      usuarioActivo = nextUserId;
    });
  } catch {
    // Sin suscripción: cerrarSesion y sincronizarUsuarioSnapshotStudio siguen purgando la caché.
  }
}

/** Reinicia el estado en memoria de vigilancia de sesión (logout y pruebas). */
export function olvidarVigiliaSnapshotStudio(): void {
  generacion += 1;
  usuarioActivo = null;
  authsEscuchados = new WeakSet<object>();
}

/** Lee el snapshot local del `userId` indicado; si hay restos de otra cuenta, purga y retorna `null`. */
export async function leerSnapshotStudio(
  userId: string | null | undefined,
): Promise<StudioSnapshotGuardado | null> {
  const normalizado = normalizarUserId(userId);
  if (!normalizado) return null;
  await sincronizarUsuarioSnapshotStudio(normalizado);

  const cacheStorage = almacen();
  if (!cacheStorage) return null;

  try {
    const cache = await cacheStorage.open(NOMBRE_CACHE_STUDIO);
    const resp = await cache.match(clave(normalizado));
    if (!resp) return null;
    const data = (await resp.json()) as Partial<StudioSnapshotGuardado>;
    if (
      data?.esquema !== VERSION_ESQUEMA_STUDIO ||
      data?.userId !== normalizado ||
      !data?.perfil
    ) {
      return null;
    }
    return data as StudioSnapshotGuardado;
  } catch {
    return null;
  }
}

interface PrecargaSnapshot {
  userId: string;
  generacion: number;
  promesa: Promise<StudioSnapshotGuardado | null>;
  resuelta: boolean;
  snapshot: StudioSnapshotGuardado | null;
}

let precarga: PrecargaSnapshot | null = null;

/**
 * GOZS-1554 (T06b): arranca la lectura de `gozs-studio-snapshot-v1` apenas se evalúa el chunk de
 * Studio, antes de hidratar, para que el proveedor encuentre el snapshot ya leído al montar. Repetir
 * la llamada con el mismo `userId` devuelve la misma lectura mientras la generación no cambie.
 */
export function precargarSnapshotStudio(
  userId: string | null | undefined,
): Promise<StudioSnapshotGuardado | null> {
  const normalizado = normalizarUserId(userId);
  if (!normalizado || !almacen()) return Promise.resolve(null);
  if (precarga && precarga.userId === normalizado && precarga.generacion === generacion) {
    return precarga.promesa;
  }
  const entrada: PrecargaSnapshot = {
    userId: normalizado,
    generacion,
    promesa: Promise.resolve(null),
    resuelta: false,
    snapshot: null,
  };
  entrada.promesa = (async () => {
    // Purgar restos de otra cuenta avanza la generación: la entrada vale para la que queda después
    // de esa purga. Una purga posterior (SIGNED_OUT en el medio de la lectura) la deja vieja.
    await sincronizarUsuarioSnapshotStudio(normalizado);
    entrada.generacion = generacion;
    const snapshot = await leerSnapshotStudio(normalizado);
    entrada.resuelta = true;
    entrada.snapshot = snapshot;
    return snapshot;
  })();
  precarga = entrada;
  return entrada.promesa;
}

/**
 * Resultado ya resuelto de la precarga del `userId`: el snapshot, `null` si no hay, o `undefined`
 * si la lectura sigue en curso, nunca empezó o quedó vieja por una purga o un cambio de cuenta.
 */
export function snapshotPrecargado(
  userId: string | null | undefined,
): StudioSnapshotGuardado | null | undefined {
  const normalizado = normalizarUserId(userId);
  if (!normalizado || !precarga || !precarga.resuelta) return undefined;
  if (precarga.userId !== normalizado || precarga.generacion !== generacion) return undefined;
  return precarga.snapshot;
}

/** El proveedor ya usó la precarga: las lecturas siguientes van a la Cache API vigente. */
export function olvidarPrecargaSnapshotStudio(): void {
  precarga = null;
}

/**
 * GOZS-1568: todas las escrituras del snapshot pasan por esta cola, de a una. La lectura-modificación-
 * escritura de `actualizarSnapshotStudioLocal` no puede intercalarse con el `guardarSnapshotStudio` de
 * un `sync_studio`: si lo hiciera, la escritura que termina última pisa a la otra con datos viejos.
 */
let colaEscrituras: Promise<unknown> = Promise.resolve();

function enColaEscritura<T>(tarea: () => Promise<T>): Promise<T> {
  const resultado = colaEscrituras.then(tarea, tarea);
  colaEscrituras = resultado.catch(() => undefined);
  return resultado;
}

async function escribirSnapshot(
  snapshot: StudioSnapshotGuardado,
  generacionEsperada: number | undefined,
): Promise<boolean> {
  const normalizado = normalizarUserId(snapshot.userId);
  if (!normalizado) return false;
  if (generacionEsperada !== undefined && generacionEsperada !== generacion) {
    return false;
  }
  const cacheStorage = almacen();
  if (!cacheStorage) return false;

  try {
    await sincronizarUsuarioSnapshotStudio(normalizado);
    if (generacionEsperada !== undefined && generacionEsperada !== generacion) {
      return false;
    }
    const cache = await cacheStorage.open(NOMBRE_CACHE_STUDIO);
    // Una purga pudo colarse durante el `open`: se repite el chequeo justo antes del `put`.
    if (generacionEsperada !== undefined && generacionEsperada !== generacion) {
      return false;
    }
    const body = JSON.stringify({
      ...snapshot,
      esquema: VERSION_ESQUEMA_STUDIO,
      userId: normalizado,
    });
    await cache.put(
      clave(normalizado),
      new Response(body, { headers: { "content-type": "application/json" } }),
    );
    return true;
  } catch {
    return false;
  }
}

/** Guarda el snapshot en Cache API si la generación sigue vigente; retorna `false` si fue invalidada. */
export function guardarSnapshotStudio(
  snapshot: StudioSnapshotGuardado,
  generacionEsperada?: number,
): Promise<boolean> {
  return enColaEscritura(() => escribirSnapshot(snapshot, generacionEsperada));
}

type ClaveVersion = keyof VersionesStudio;

/** Qué partes del snapshot cubre cada versión de `sync_studio`. */
const PARTES_POR_VERSION: ReadonlyArray<
  [ClaveVersion, (s: StudioSnapshotGuardado) => readonly unknown[]]
> = [
  ["perfil", (s) => [s.perfil]],
  ["staff", (s) => [s.staff]],
  ["planes_membresia", (s) => [s.planes_membresia]],
  ["directorio", (s) => [s.directorio_p1, s.contadores]],
  ...CLAVES_BLOQUES_INICIO.map(
    (k) => [k, (s: StudioSnapshotGuardado) => [s.inicio?.[k]]] as [
      ClaveVersion,
      (s: StudioSnapshotGuardado) => readonly unknown[],
    ],
  ),
];

/**
 * GOZS-1568: un bloque que cambió sin que cambiara su versión ya no es el que describe esa versión
 * (es una edición local). Se le quita la versión: el próximo `sync_studio` lo vuelve a pedir, en vez de
 * contestar `sin_cambios` y dejar datos de otra versión. Si el cambio trae su propia versión (fusión de
 * una respuesta del servidor), bloque y versión ya van juntos y se conservan.
 */
function versionesCoherentes(
  antes: StudioSnapshotGuardado,
  despues: StudioSnapshotGuardado,
): VersionesStudio {
  const versiones: VersionesStudio = { ...(despues.versiones ?? {}) };
  for (const [claveVersion, partes] of PARTES_POR_VERSION) {
    const previas = partes(antes);
    const nuevas = partes(despues);
    const cambio = nuevas.some((parte, i) => parte !== previas[i]);
    if (cambio && versiones[claveVersion] === antes.versiones?.[claveVersion]) {
      delete versiones[claveVersion];
    }
  }
  return versiones;
}

/**
 * Actualiza el snapshot local guardado del coach tras una mutación confirmada en Supabase.
 * Si no existe snapshot previo o la sesión cambió en el medio, no escribe nada y retorna `false`.
 * La lectura y la escritura van juntas en la cola: `updater` siempre recibe el último snapshot guardado.
 */
export function actualizarSnapshotStudioLocal(
  userId: string | null | undefined,
  updater: (actual: StudioSnapshotGuardado) => StudioSnapshotGuardado,
): Promise<boolean> {
  const normalizado = normalizarUserId(userId);
  if (!normalizado) return Promise.resolve(false);
  const gen = obtenerGeneracionSnapshotStudio();
  return enColaEscritura(async () => {
    const actual = await leerSnapshotStudio(normalizado);
    if (!actual || obtenerGeneracionSnapshotStudio() !== gen) {
      return false;
    }
    const siguiente = updater(actual);
    return escribirSnapshot(
      {
        ...siguiente,
        versiones: versionesCoherentes(actual, siguiente),
        esquema: VERSION_ESQUEMA_STUDIO,
        userId: normalizado,
        guardadoEn: Date.now(),
      },
      gen,
    );
  });
}

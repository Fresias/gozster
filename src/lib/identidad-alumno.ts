import { resetSyncAlumno } from "@/lib/athlete/sync-alumno";
import { getStorageUser } from "@/lib/user-storage";

/**
 * GOZS-1254: identidad del alumno resuelta UNA vez por carga y compartida por shell, slices y stores.
 *
 * La única validación en vivo (`auth.getUser()` → `GET /auth/v1/user`) la hace la primera
 * llamada de la carga; las llamadas concurrentes se suman a esa misma petición y las posteriores
 * reutilizan el resultado. Se mantiene `getUser()` (y no solo `getSession()`) para esa primera
 * resolución porque es lo que detecta una sesión revocada o un rol bajado y deja el flujo en
 * `/login`, igual que antes. Las escrituras siguen protegidas por RLS con el JWT vigente.
 *
 * Solo se publica un resultado positivo: sin usuario o con error se devuelve tal cual y la próxima
 * llamada vuelve a preguntar (mismo comportamiento que antes del cambio). `cerrarSesion()` y un
 * `SIGNED_OUT` / cambio de usuario descartan la identidad publicada.
 */

export interface ResultadoIdentidad {
  userId: string | null;
  error: unknown;
  /** `getUser()` lanzó (p. ej. sin red) en lugar de devolver `{ error }`. */
  excepcion?: boolean;
}

type GetUserRes = { data?: { user?: { id?: unknown } | null } | null; error?: unknown } | null | undefined;

export interface ClienteAuth {
  auth?: {
    getUser?: () => Promise<GetUserRes>;
    onAuthStateChange?: (
      cb: (event: string, session: { user?: { id?: string } | null } | null) => void,
    ) => unknown;
  } | null;
}

// Clave = objeto `auth` + su `getUser`: otro cliente (o un getUser reemplazado) no reutiliza la identidad.
let publicada: { auth: object; getUser: unknown; userId: string } | null = null;
let enCurso: { auth: object; promesa: Promise<ResultadoIdentidad> } | null = null;
const authsEscuchados = new WeakSet<object>();

function escucharCambiosDeSesion(auth: NonNullable<ClienteAuth["auth"]>): void {
  if (authsEscuchados.has(auth) || typeof auth.onAuthStateChange !== "function") return;
  authsEscuchados.add(auth);
  try {
    auth.onAuthStateChange((event, session) => {
      if (!publicada || publicada.auth !== auth) return;
      const nuevoId = session?.user?.id;
      if (event === "SIGNED_OUT" || (typeof nuevoId === "string" && nuevoId !== publicada.userId)) {
        publicada = null;
      }
    });
  } catch {
    // Sin suscripción: cerrarSesion() igual invalida explícitamente.
  }
}

/** Descarta la identidad publicada (logout, cambio de usuario). */
export function olvidarIdentidadAlumno(): void {
  publicada = null;
  enCurso = null;
  // GOZS-1442: la respuesta compartida de `sync_alumno` es del usuario que se olvida.
  resetSyncAlumno();
}

/**
 * Publica una identidad que el servidor ya validó en esta misma carga (el layout de Studio la
 * resuelve con `getClaims()` y la manda al navegador). Con eso, la primera llamada a
 * `obtenerIdentidadAlumno` no hace el viaje a `GET /auth/v1/user`. Logout y cambio de usuario la
 * descartan igual que a cualquier identidad publicada.
 */
export function publicarIdentidadValidada(client: ClienteAuth, userId: string): void {
  const auth = client?.auth;
  if (!userId || !auth || typeof auth.getUser !== "function") return;
  if (publicada && publicada.auth === auth && publicada.userId === userId) return;
  publicada = { auth, getUser: auth.getUser, userId };
  escucharCambiosDeSesion(auth);
}

/**
 * Devuelve el `user.id` autenticado haciendo como máximo una petición `GET /auth/v1/user` por
 * carga. `revalidar: true` ignora la identidad publicada (pero se suma a una petición en curso).
 */
export async function obtenerIdentidadAlumno(
  client: ClienteAuth,
  opciones: { revalidar?: boolean } = {},
): Promise<ResultadoIdentidad> {
  const auth = client?.auth;
  if (!auth || typeof auth.getUser !== "function") return { userId: null, error: null };

  if (!opciones.revalidar && publicada && publicada.auth === auth && publicada.getUser === auth.getUser) {
    const storageUser = getStorageUser();
    if (!storageUser || storageUser === publicada.userId) {
      return { userId: publicada.userId, error: null };
    }
    publicada = null;
  }

  if (enCurso && enCurso.auth === auth) return enCurso.promesa;

  const getUserOriginal = auth.getUser;
  const getUser = getUserOriginal.bind(auth);
  const promesa = (async (): Promise<ResultadoIdentidad> => {
    try {
      const res = await getUser();
      const id = res?.data?.user?.id;
      const userId = typeof id === "string" && id.length > 0 ? id : null;
      if (userId) {
        publicada = { auth, getUser: getUserOriginal, userId };
        escucharCambiosDeSesion(auth);
      }
      return { userId, error: userId ? null : (res?.error ?? null) };
    } catch (error) {
      return { userId: null, error, excepcion: true };
    }
  })();

  const registro = { auth, promesa };
  enCurso = registro;
  void promesa.finally(() => {
    if (enCurso === registro) enCurso = null;
  });
  return promesa;
}

/**
 * OPT-11 (c): único punto de entrada para "quién soy" en caminos de datos (escrituras, registro de
 * errores, carga del dataset). Usa la identidad ya validada en esta carga: tras la primera
 * validación no hay más `GET /auth/v1/user`. Nunca lanza; sin usuario devuelve null.
 * Fuera de este archivo, `auth.getUser()` directo solo vive en la lista blanca del test de guardia.
 */
export async function idUsuarioValidado(client: ClienteAuth): Promise<string | null> {
  try {
    return (await obtenerIdentidadAlumno(client)).userId;
  } catch {
    return null;
  }
}

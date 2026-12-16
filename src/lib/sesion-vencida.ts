/**
 * GOZS-1576 (C5): distingue «sesión vencida o revocada» (401 / JWT inválido) de «falta de permiso»
 * (403 / 42501). Un 401 cierra la sesión y lleva a /login con «Tu sesión expiró»; un 403 no toca la
 * sesión y deja el mensaje de permisos de cada pantalla.
 */
export const MENSAJE_SESION_VENCIDA = "Tu sesión expiró. Iniciá sesión de nuevo.";

/** Códigos de PostgREST para JWT vencido, ausente o inválido. */
const CODIGOS_JWT = new Set(["PGRST301", "PGRST302", "PGRST303"]);
const RE_JWT = /jwt (expired|is expired|malformed)|invalid jwt|invalid (refresh|access) token|refresh token not found|session (not found|expired)|auth session missing/i;

function statusDe(err: any): number | undefined {
  const s = err?.context?.status ?? err?.status;
  return typeof s === "number" ? s : undefined;
}

/** Error que por sí solo prueba que la sesión no sirve (401, códigos JWT de PostgREST). */
export function esErrorDeSesionVencida(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { code?: unknown; message?: unknown };
  if (statusDe(e) === 401) return true;
  if (typeof e.code === "string" && CODIGOS_JWT.has(e.code)) return true;
  return typeof e.message === "string" && RE_JWT.test(e.message);
}

/** 403 o RLS/privilegios (42501): falta de permiso… o un pedido que salió como `anon` sin sesión. */
function esErrorDePermiso(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  return statusDe(err) === 403 || (err as { code?: unknown }).code === "42501";
}

type ClienteAuth = { auth: { getUser: () => Promise<{ data: { user: unknown } | null; error: any }> } };

/**
 * ¿El error se debe a una sesión vencida o revocada? Un 401 alcanza. Un 403/42501 es ambiguo: si
 * el refresh falló, supabase-js sigue con la clave `anon` y el servidor responde «sin permiso».
 * Solo entonces se consulta a Auth: si confirma que no hay sesión, es vencida; si hay usuario, es
 * falta de permiso real. Un fallo de red al consultar no cierra la sesión.
 */
export async function esSesionVencida(err: unknown, client: ClienteAuth): Promise<boolean> {
  if (esErrorDeSesionVencida(err)) return true;
  if (!esErrorDePermiso(err)) return false;
  try {
    const { data, error } = await client.auth.getUser();
    if (error) {
      const status = typeof error.status === "number" ? error.status : 0;
      return status === 401 || status === 403 || esErrorDeSesionVencida(error);
    }
    return !data?.user;
  } catch {
    return false;
  }
}

/** Cierra la sesión (purga snapshot y cachés, R-01) y lleva a /login con «Tu sesión expiró». */
export async function cerrarPorSesionVencida(): Promise<void> {
  // Import diferido: el módulo queda liviano para Athlete (video-subida) y sin ciclo con session-scope.
  const { cerrarSesion } = await import("@/lib/session-scope");
  await cerrarSesion({ sesionExpirada: true });
}

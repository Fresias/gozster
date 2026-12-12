import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database.types";

const ROLES_VALIDOS = new Set(["ADMIN", "ENTRENADOR", "ALUMNO"]);

export interface IdentidadStudio {
  userId: string | null;
  /** `app_metadata.rol` normalizado (copia de `perfiles.rol`, GOZS-1075); null si falta o no es válido. */
  rolClaim: string | null;
}

function rolValido(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const rol = raw.trim().toUpperCase();
  return ROLES_VALIDOS.has(rol) ? rol : null;
}

function rolDeAppMetadata(appMetadata: unknown): string | null {
  if (!appMetadata || typeof appMetadata !== "object" || Array.isArray(appMetadata)) return null;
  return rolValido((appMetadata as Record<string, unknown>).rol);
}

/**
 * GOZS-1276: identidad para los Server Components de /studio sin viaje a Auth cuando se puede.
 * Igual que `resolveMiddlewareIdentity`: `getClaims()` primero (JWKS local con JWT asimétrico) y
 * `getUser()` solo si `getClaims()` falla o no existe. El middleware ya validó la sesión, exigió rol
 * de coach y aplicó `must_change_password` antes de llegar acá; esto solo identifica al usuario.
 */
export async function resolverIdentidadStudio(client: SupabaseClient<Database>): Promise<IdentidadStudio> {
  if (typeof client.auth.getClaims === "function") {
    try {
      const { data, error } = await client.auth.getClaims();
      const claims = data?.claims;
      if (claims && typeof claims.sub === "string" && claims.sub.trim().length > 0) {
        return { userId: claims.sub, rolClaim: rolDeAppMetadata(claims.app_metadata) };
      }
      if (!error) return { userId: null, rolClaim: null };
    } catch {
      // Respaldo a getUser() ante un error de compatibilidad de getClaims().
    }
  }
  try {
    const { data } = await client.auth.getUser();
    const user = data?.user;
    return user?.id ? { userId: user.id, rolClaim: rolDeAppMetadata(user.app_metadata) } : { userId: null, rolClaim: null };
  } catch {
    return { userId: null, rolClaim: null };
  }
}

/** Rol del usuario: el del JWT, o `perfiles.rol` si la sesión es previa al backfill (una consulta). */
export async function resolverRolStudio(
  client: SupabaseClient<Database>,
  identidad: IdentidadStudio,
): Promise<string | null> {
  if (identidad.rolClaim || !identidad.userId) return identidad.rolClaim;
  const { data } = await client.from("perfiles").select("rol").eq("id", identidad.userId).maybeSingle();
  return rolValido(data?.rol);
}

/** Opciones de auth para los fetchers del dataset: sin rol conocido, el servicio lo resuelve. */
export function opcionesAuthDataset(identidad: IdentidadStudio): { userId: string | null; userRol?: string } {
  return identidad.rolClaim ? { userId: identidad.userId, userRol: identidad.rolClaim } : { userId: identidad.userId };
}

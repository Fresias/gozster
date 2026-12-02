import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase/browser";

const COACH_ROLES = ["ENTRENADOR", "ADMIN"];

interface AuthIdentity {
  userId: string;
  appMetadata?: Record<string, unknown>;
}

/**
 * Resuelve la identidad autenticada priorizando `getClaims()` (verificación JWKS local
 * en 0 RTTs con Asymmetric JWT y fallback interno a `getUser()` en HS256 legacy).
 * Si el cliente/mock no expone `getClaims` o devuelve un error recuperable de
 * compatibilidad, cae defensivamente a `getUser()` de forma fail-closed.
 */
async function resolveMiddlewareIdentity(
  supabase: ReturnType<typeof createServerClient>,
): Promise<AuthIdentity | null> {
  const auth = supabase.auth as typeof supabase.auth & {
    getClaims?: () => Promise<{
      data?: { claims?: Record<string, unknown> | null } | null;
      error?: unknown;
    }>;
  };

  if (typeof auth.getClaims === "function") {
    try {
      const claimsRes = await auth.getClaims();
      const claims = claimsRes?.data?.claims;
      if (claims && typeof claims.sub === "string" && claims.sub.trim().length > 0) {
        const appMetadata =
          claims.app_metadata && typeof claims.app_metadata === "object"
            ? (claims.app_metadata as Record<string, unknown>)
            : undefined;
        return { userId: claims.sub, appMetadata };
      }
      // Sin sesión (data: null, error: null): evitar RTT adicional innecesario a getUser().
      if (!claimsRes?.error) {
        return null;
      }
    } catch {
      // Fallback defensivo a getUser() ante error de compatibilidad en getClaims().
    }
  }

  if (typeof auth.getUser !== "function") {
    return null;
  }

  try {
    const userRes = await auth.getUser();
    const user = userRes?.data?.user;
    if (!user?.id) {
      return null;
    }
    const appMetadata =
      user.app_metadata && typeof user.app_metadata === "object"
        ? (user.app_metadata as Record<string, unknown>)
        : undefined;
    return { userId: user.id, appMetadata };
  } catch {
    return null;
  }
}

function normalizeRol(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toUpperCase();
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Middleware de sesión + RBAC.
 * 1. Valida y refresca la sesión de Supabase Auth en cada request protegida (cookies sincronizadas).
 * 2. Protege Coach Studio (/studio) y la Athlete App (/athlete) usando `app_metadata.rol`
 *    (0 queries a `perfiles`) con fallback zero-downtime a `perfiles.rol` para sesiones previas al backfill.
 */
export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });

  const identity = await resolveMiddlewareIdentity(supabase);

  const { pathname } = request.nextUrl;
  const isStudio = pathname === "/studio" || pathname.startsWith("/studio/");
  const isAthlete = pathname === "/athlete" || pathname.startsWith("/athlete/");

  // Sin sesión: redirigir a login conservando el destino original.
  if (isStudio && !identity) {
    return redirectToLogin(request, "/studio");
  }
  if (isAthlete && !identity) {
    return redirectToLogin(request, "/athlete");
  }

  // Contraseña temporal (alta o reset del coach): bloquear cualquier área protegida hasta
  // que elija su clave definitiva. Se lee de app_metadata (solo service_role la escribe;
  // user_metadata la edita el propio usuario), sin consultas extra. Las Edge Functions
  // `alta-alumno-directa` y `resetear-password-alumno` la setean; el cambio de clave la baja.
  if (identity && (isStudio || isAthlete)) {
    if (identity.appMetadata?.must_change_password === true) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("forceChange", "1");
      return NextResponse.redirect(url);
    }
  }

  // Coach Studio exige rol ENTRENADOR o ADMIN; un ALUMNO no es redirigido en bucle a /athlete,
  // sino a /login?roleMismatch=1 para informarle con claridad y ofrecerle cambio de cuenta o volver a su rutina.
  // Si app_metadata.rol está presente, evita la consulta a `perfiles`; solo hace fallback a DB
  // si está ausente/vacío (sesión emitida antes del backfill que aún no refrescó su JWT).
  if (isStudio && identity) {
    let rol = normalizeRol(identity.appMetadata?.rol);

    if (!rol) {
      const { data: perfil } = await supabase
        .from("perfiles")
        .select("rol")
        .eq("id", identity.userId)
        .maybeSingle();
      rol = normalizeRol(perfil?.rol);
    }

    if (rol === "ALUMNO") {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = "";
      url.searchParams.set("roleMismatch", "1");
      return NextResponse.redirect(url);
    }
    if (!rol || !COACH_ROLES.includes(rol)) {
      return redirectToLogin(request, "/studio");
    }
  }

  return response;
}

function redirectToLogin(request: NextRequest, redirectTo: string) {
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  url.searchParams.set("redirectTo", redirectTo);
  return NextResponse.redirect(url);
}

export const config = {
  // Solo las áreas protegidas; evita ejecutar en assets estáticos y rutas públicas.
  matcher: ["/studio/:path*", "/athlete/:path*"],
};

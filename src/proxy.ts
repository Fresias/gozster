import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "@/lib/supabase/browser";
import { medir } from "@/lib/perf-supabase";

const COACH_ROLES = ["ENTRENADOR", "ADMIN"];

interface AuthIdentity {
  userId: string;
  appMetadata?: Record<string, unknown>;
}

function extractAppMetadata(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return undefined;
  }
  return raw as Record<string, unknown>;
}

/**
 * Resuelve la identidad autenticada priorizando `getClaims()` (verificación JWKS local
 * en 0 RTTs con Asymmetric JWT y fallback interno a `getUser()` en HS256 legacy).
 * Cuando `claims.app_metadata` viene ausente o marca `must_change_password === true`,
 * confirma/enriquece la identidad en vivo vía `getUser()` de forma fail-closed.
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

  let pendingMustChangeIdentity: AuthIdentity | null = null;

  if (typeof auth.getClaims === "function") {
    try {
      const claimsRes = await auth.getClaims();
      const claims = claimsRes?.data?.claims;
      if (claims && typeof claims.sub === "string" && claims.sub.trim().length > 0) {
        const appMetadata = extractAppMetadata(claims.app_metadata);
        if (appMetadata && appMetadata.must_change_password !== true) {
          return { userId: claims.sub, appMetadata };
        }
        if (appMetadata?.must_change_password === true) {
          pendingMustChangeIdentity = { userId: claims.sub, appMetadata };
        }
        // `claims.app_metadata` ausente (p. ej. JWT sin app_metadata o reset remoto) o
        // `must_change_password === true`: confirmar estado vivo vía `getUser()`.
      } else if (!claimsRes?.error) {
        // Sin sesión (data: null, error: null): evitar RTT adicional innecesario a getUser().
        return null;
      }
    } catch {
      // Fallback defensivo a getUser() ante error de compatibilidad en getClaims().
    }
  }

  if (typeof auth.getUser !== "function") {
    return pendingMustChangeIdentity;
  }

  try {
    const userRes = await auth.getUser();
    if (userRes?.error) {
      return null;
    }
    if (!userRes || typeof userRes !== "object" || !("data" in userRes)) {
      return pendingMustChangeIdentity;
    }
    const user = userRes.data?.user;
    if (!user?.id) {
      return null;
    }
    return {
      userId: user.id,
      appMetadata: extractAppMetadata(user.app_metadata),
    };
  } catch {
    return pendingMustChangeIdentity;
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
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });

  const { pathname } = request.nextUrl;
  const isStudio = pathname === "/studio" || pathname.startsWith("/studio/");
  const isAthlete = pathname === "/athlete" || pathname.startsWith("/athlete/");

  // Rutas públicas (ej. /legal/privacidad): devolver 200 sin validar sesión ni redirigir.
  if (!isStudio && !isAthlete) {
    return response;
  }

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

  // GOZS-1436 (T-03): las lecturas del proxy se resuelven antes del primer byte, así que su
  // duración viaja en `Server-Timing` (red función → Supabase, M-02 y T-01).
  const serverTiming: string[] = [];
  const { valor: identity, ms: msAuth } = await medir(() => resolveMiddlewareIdentity(supabase));
  serverTiming.push(`sb-auth;dur=${msAuth}`);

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

  // GOZS-1374: un alumno en baja administrativa no entra a la Athlete App. El claim lo copia
  // el trigger de perfiles.estado_cuenta (20261213110000), sin consultas extra; la baja además
  // revoca sus sesiones y la RLS le oculta los ejercicios del plan.
  if (isAthlete && identity?.appMetadata?.estado_cuenta === "BAJA_ADMINISTRATIVA") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("baja", "1");
    return NextResponse.redirect(url);
  }

  // Coach Studio exige rol ENTRENADOR o ADMIN; un ALUMNO no es redirigido en bucle a /athlete,
  // sino a /login?roleMismatch=1 para informarle con claridad y ofrecerle cambio de cuenta o volver a su rutina.
  // Si app_metadata.rol está presente, evita la consulta a `perfiles`; solo hace fallback a DB
  // si está ausente/vacío (sesión emitida antes del backfill que aún no refrescó su JWT).
  if (isStudio && identity) {
    let rol = normalizeRol(identity.appMetadata?.rol);

    if (!rol) {
      const {
        valor: { data: perfil },
        ms: msPerfiles,
      } = await medir(() => supabase.from("perfiles").select("rol").eq("id", identity.userId).maybeSingle());
      serverTiming.push(`sb-perfiles;dur=${msPerfiles}`);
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

  response.headers.set("Server-Timing", serverTiming.join(", "));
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

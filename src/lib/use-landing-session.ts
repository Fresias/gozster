"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/browser";
import type { Database } from "@/types/database.types";

export type RolUsuario = Database["public"]["Enums"]["rol_usuario"];

export interface LandingUser {
  id: string;
  email: string;
  displayName: string;
  rol: RolUsuario;
}

export interface LandingSessionState {
  user: LandingUser | null;
  loading: boolean;
}

const ROLES: readonly RolUsuario[] = ["ALUMNO", "ENTRENADOR", "ADMIN"];

function rolDeClaims(appMetadata: Record<string, unknown> | undefined): RolUsuario | null {
  const rol = typeof appMetadata?.rol === "string" ? appMetadata.rol.trim().toUpperCase() : "";
  return (ROLES as readonly string[]).includes(rol) ? (rol as RolUsuario) : null;
}

/**
 * Usuario de la landing a partir de la sesión de la cookie (OPT-05): `getSession()` es una lectura
 * local, sin red. Solo decide qué botón se muestra: el control de acceso lo hace `src/proxy.ts`
 * en cada ruta protegida. `perfiles` se lee solo si falta `rol` en los claims (1 viaje).
 */
export async function leerUsuarioLanding(
  supabase: Pick<ReturnType<typeof createClient>, "auth" | "from">,
): Promise<LandingUser | null> {
  const { data: auth, error: authError } = await supabase.auth.getSession();
  const authUser = authError ? null : auth?.session?.user;
  if (!authUser) return null;

  const rolClaim = rolDeClaims(authUser.app_metadata);
  const perfil = rolClaim
    ? null
    : (
        await supabase
          .from("perfiles")
          .select("rol, nombre_completo")
          .eq("id", authUser.id)
          .maybeSingle()
      ).data;

  const email = authUser.email ?? "";
  const fallbackName = email ? (email.split("@")[0] ?? "Usuario") : "Usuario";
  const nombreMeta = authUser.user_metadata?.nombre_completo;
  const displayName =
    (typeof nombreMeta === "string" && nombreMeta.trim()) || perfil?.nombre_completo || fallbackName;
  const rol: RolUsuario = rolClaim ?? ((perfil?.rol as RolUsuario) || "ALUMNO");

  return { id: authUser.id, email, displayName, rol };
}

/**
 * Hook para consultar de forma idempotente y reactiva la sesión activa
 * del usuario para el cabezal inteligente y CTAs de la landing unificada.
 */
export function useLandingSession(): LandingSessionState {
  /*
   * SSR Instantáneo: Se inicializa con user: null y loading: false para que el
   * renderizado en servidor (SSR) y el primer paint en el cliente desplieguen de inmediato
   * el CTA público ("Quiero entrenar") sin demoras de red ni saltos de layout.
   * La rehidratación con sesión autenticada se efectúa asíncronamente en segundo plano.
   */
  const [session, setSession] = React.useState<LandingSessionState>({
    user: null,
    loading: false,
  });

  React.useEffect(() => {
    let activo = true;
    const sinSesion = () =>
      setSession((prev) => (prev.user === null && !prev.loading ? prev : { user: null, loading: false }));

    // createClient() dentro de la promesa: si falla, cae al catch como antes.
    Promise.resolve()
      .then(() => leerUsuarioLanding(createClient()))
      .then((user) => {
        if (!activo) return;
        if (user) setSession({ user, loading: false });
        else sinSesion();
      })
      .catch(() => {
        if (activo) sinSesion();
      });

    return () => {
      activo = false;
    };
  }, []);

  return session;
}

"use client";

import * as React from "react";
import { createClient } from "@/lib/supabase/browser";
import { Button } from "@/components/ui/button";
import { MIN_PASSWORD_LENGTH, MENSAJE_LARGO_MINIMO, mensajeWeakPassword } from "@/lib/password-policy";

export interface ForcePasswordChangeProps {
  /** Email del alumno, sólo para mostrarlo como contexto (no editable). */
  email?: string | null;
  /**
   * Se invoca tras guardar la nueva contraseña con éxito (p. ej. redirigir a /athlete).
   * Recibe el usuario de la sesión ya rotada: `rol` sale de `app_metadata.rol` (null si falta).
   */
  onSuccess: (usuario: UsuarioTrasCambio) => void | Promise<void>;
  /** Recuperación por email: cambia los textos (no es un primer login con clave temporal). */
  recovery?: boolean;
}

export interface UsuarioTrasCambio {
  id: string;
  rol: string | null;
}

function rolDeAppMetadata(user: { app_metadata?: Record<string, unknown> | null }): string | null {
  const rol = user.app_metadata?.rol;
  return typeof rol === "string" && rol.trim() ? rol.trim().toUpperCase() : null;
}

/**
 * Rol para redirigir tras el cambio de clave (OPT-05): el de `app_metadata` de la sesión recién
 * rotada; solo si falta se lee `perfiles` (1 viaje). Si eso falla, null (respaldo del llamador).
 */
export async function rolTrasCambio(
  usuario: UsuarioTrasCambio,
  supabase: Pick<ReturnType<typeof createClient>, "from"> = createClient(),
): Promise<string | null> {
  if (usuario.rol) return usuario.rol;
  try {
    const { data: perfil } = await supabase
      .from("perfiles")
      .select("rol")
      .eq("id", usuario.id)
      .maybeSingle();
    return perfil?.rol ?? null;
  } catch {
    return null;
  }
}

/**
 * OPT-05: 2 viajes. `updateUser` cambia la clave y, en la misma transacción, los triggers de
 * `auth.users` bajan `perfiles.debe_cambiar_password` y `app_metadata.must_change_password`;
 * `refreshSession` rota el JWT (el middleware lee la marca de los claims) y trae el rol.
 */
export async function completeForcePasswordChange(
  supabase: ReturnType<typeof createClient>,
  password: string,
  onSuccess: (usuario: UsuarioTrasCambio) => void | Promise<void>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: userData, error: updateError } = await supabase.auth.updateUser({
    password,
    data: { must_change_password: false },
  });

  if (updateError || !userData.user) {
    return {
      ok: false,
      error:
        mensajeWeakPassword(updateError) ??
        (updateError?.message ||
          "No se pudo actualizar la contraseña. Intentá de nuevo en unos segundos."),
    };
  }

  // Rotar el JWT en cookie para que refleje app_metadata actualizado sin must_change_password.
  // Protegido contra fallos no fatales para no bloquear el flujo si el entorno no rota el token.
  let usuario = userData.user;
  try {
    if (typeof supabase.auth.refreshSession === "function") {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed?.user) usuario = refreshed.user;
    }
  } catch {
    // Fallback seguro: el middleware confirma el estado vivo vía getUser().
  }

  await onSuccess({ id: usuario.id, rol: rolDeAppMetadata(usuario) });
  return { ok: true };
}

/**
 * Pantalla bloqueante de "Primer inicio de sesión: elegí tu contraseña definitiva".
 * Se muestra cuando `perfiles.debe_cambiar_password === true` (o `must_change_password`
 * en el metadata del usuario). No tiene botón de cerrar a propósito: el alumno no puede
 * seguir navegando a /athlete ni a /studio hasta definir su clave definitiva.
 *
 * Al guardar: `supabase.auth.updateUser({ password, data: { must_change_password: false } })`
 * (el trigger de `auth.users` baja `perfiles.debe_cambiar_password`), `refreshSession()` y
 * `onSuccess(usuario)`.
 */
export function ForcePasswordChange({ email, onSuccess, recovery = false }: ForcePasswordChangeProps) {
  const [password, setPassword] = React.useState("");
  const [confirm, setConfirm] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);

  // Validación en vivo (sin mostrar el error antes de que el usuario escriba).
  const largoOk = password.length >= MIN_PASSWORD_LENGTH;
  const coincide = confirm.length > 0 && password === confirm;
  const esValido = largoOk && coincide;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!largoOk) {
      setError(MENSAJE_LARGO_MINIMO);
      return;
    }
    if (password !== confirm) {
      setError("Las contraseñas no coinciden. Revisá ambos campos.");
      return;
    }

    setLoading(true);
    try {
      const supabase = createClient();
      const result = await completeForcePasswordChange(supabase, password, onSuccess);
      if (!result.ok) {
        setError(result.error);
        setLoading(false);
        return;
      }
    } catch {
      setError("No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.");
      setLoading(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="force-password-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] backdrop-blur-sm"
    >
      <div className="flex max-h-full w-full max-w-md flex-col overflow-y-auto rounded-xl border border-border bg-card text-card-foreground shadow-2xl">
        <div className="border-b border-border p-5">
          <h2
            id="force-password-title"
            className="flex items-center gap-2 text-lg font-bold tracking-tight text-foreground"
          >
            <span aria-hidden="true">🔐</span>{" "}
            {recovery ? "Restablecé tu contraseña" : "Primer inicio de sesión"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {recovery
              ? "Elegí una contraseña nueva para volver a ingresar."
              : "Elegí tu contraseña definitiva para seguir. No vas a poder entrenar hasta reemplazar la contraseña temporal."}
          </p>
          {email && (
            <p className="mt-2 text-xs text-muted-foreground">
              Cuenta: <span className="font-semibold text-foreground">{email}</span>
            </p>
          )}
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="force-password"
              className="block text-xs font-semibold text-foreground"
            >
              Nueva contraseña <span className="text-destructive">*</span>
            </label>
            <div className="relative">
              <input
                id="force-password"
                name="new-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={`Mínimo ${MIN_PASSWORD_LENGTH} caracteres`}
                aria-describedby="force-password-hint"
                className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 pr-12 text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                aria-pressed={showPassword}
                className="absolute right-0 top-1/2 flex min-h-12 min-w-12 -translate-y-1/2 items-center justify-center rounded-lg text-sm text-muted-foreground hover:text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <span aria-hidden="true">{showPassword ? "🙈" : "👁️"}</span>
              </button>
            </div>
            <p
              id="force-password-hint"
              className={`text-xs ${largoOk ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}
            >
              {largoOk ? "✓ Largo suficiente" : `Debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`}
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="force-password-confirm"
              className="block text-xs font-semibold text-foreground"
            >
              Repetir contraseña <span className="text-destructive">*</span>
            </label>
            <input
              id="force-password-confirm"
              name="confirm-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              required
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Repetí la contraseña"
              aria-describedby="force-password-match"
              className="min-h-12 w-full rounded-xl border border-input bg-background px-3.5 text-sm text-foreground placeholder:text-muted-foreground shadow-xs focus:outline-none focus:ring-2 focus:ring-primary"
            />
            {confirm.length > 0 && (
              <p
                id="force-password-match"
                className={`text-xs ${coincide ? "text-emerald-600 dark:text-emerald-400" : "text-destructive"}`}
              >
                {coincide ? "✓ Las contraseñas coinciden" : "Las contraseñas no coinciden."}
              </p>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
            >
              {error}
            </div>
          )}

          <Button
            type="submit"
            size="lg"
            disabled={loading || !esValido}
            className="w-full"
            data-testid="force-password-submit"
          >
            {loading ? "Guardando..." : "Guardar contraseña"}
          </Button>
        </form>
      </div>
    </div>
  );
}

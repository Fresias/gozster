import type { createClient } from "@/lib/supabase/browser";
import { mensajeWeakPassword, validarLargoPassword } from "@/lib/password-policy";

/**
 * Valida y guarda la contraseña elegida desde el enlace de invitación.
 * No lanza: devuelve un mensaje en español listo para mostrar, y el formulario queda
 * disponible para corregir y reintentar.
 */
export async function guardarPasswordInvitacion(
  supabase: ReturnType<typeof createClient>,
  password: string,
  confirm: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const errorLargo = validarLargoPassword(password);
  if (errorLargo) return { ok: false, error: errorLargo };
  if (password !== confirm) return { ok: false, error: "Las contraseñas no coinciden." };

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    return {
      ok: false,
      error:
        mensajeWeakPassword(error) ??
        "No pudimos guardar tu contraseña. El enlace pudo haber expirado; pedí una nueva invitación.",
    };
  }
  return { ok: true };
}

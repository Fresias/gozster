/**
 * Política de contraseña compartida por los formularios donde el usuario elige su clave
 * (invitación y cambio obligatorio del primer login). Supabase Auth exige 10 caracteres como
 * mínimo en dev y prod; el cliente valida lo mismo para no mandar algo que el servidor rechaza.
 */
export const MIN_PASSWORD_LENGTH = 10;

export const MENSAJE_LARGO_MINIMO = `La contraseña debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`;

const MENSAJE_POR_RAZON: Record<string, string> = {
  length: `Tiene que tener al menos ${MIN_PASSWORD_LENGTH} caracteres.`,
  characters: "Combiná mayúsculas, minúsculas, números y símbolos.",
  pwned: "Esa contraseña apareció en filtraciones, elegí otra.",
};

const MENSAJE_GENERICO =
  "La contraseña no cumple los requisitos de seguridad. Probá con una más larga y que combine distintos tipos de caracteres.";

/** Devuelve el mensaje de error de largo, o `null` si alcanza el mínimo. */
export function validarLargoPassword(password: string): string | null {
  return password.length < MIN_PASSWORD_LENGTH ? MENSAJE_LARGO_MINIMO : null;
}

/**
 * Si el error de Supabase es un rechazo `weak_password`, devuelve un mensaje en español armado
 * con cada `reason` que mandó el servidor (sin suponer qué reglas están activas). Para razones
 * desconocidas o ausentes, un mensaje genérico. Si no es `weak_password`, devuelve `null`.
 */
export function mensajeWeakPassword(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const e = error as { code?: unknown; name?: unknown; reasons?: unknown };
  if (e.code !== "weak_password" && e.name !== "AuthWeakPasswordError") return null;

  const razones = Array.isArray(e.reasons) ? e.reasons : [];
  const mensajes: string[] = [];
  let hayDesconocida = razones.length === 0;
  for (const r of razones) {
    const m = typeof r === "string" ? MENSAJE_POR_RAZON[r] : undefined;
    if (m) {
      if (!mensajes.includes(m)) mensajes.push(m);
    } else {
      hayDesconocida = true;
    }
  }
  if (mensajes.length === 0) return MENSAJE_GENERICO;
  if (hayDesconocida) mensajes.push(MENSAJE_GENERICO);
  return `Elegí una contraseña más segura. ${mensajes.join(" ")}`;
}

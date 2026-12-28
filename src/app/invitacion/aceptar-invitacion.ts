import { validarLargoPassword } from "@/lib/password-policy";

/** GOZS-1781: rol con el que queda la persona al aceptar una invitación a la organización. */
export type RolAceptado = "HEAD_COACH" | "COACH" | "ALUMNO";

export const MENSAJE_RED = "No pudimos conectar con el servidor. Revisá tu conexión e intentá otra vez.";

/** Cliente mínimo: en tests se inyecta uno falso. */
export interface ClienteAceptar {
  functions: {
    invoke: (fn: string, opts: { body: Record<string, unknown> }) => PromiseLike<{ data: unknown; error: unknown }>;
  };
  auth: {
    signInWithPassword: (c: { email: string; password: string }) => PromiseLike<{ error: unknown }>;
  };
}

export type ResultadoAceptar =
  | { ok: true; email: string; rol: RolAceptado; sesion: boolean }
  | { ok: false; error: string };

/** Destino después de aceptar: el staff entra a Studio; el alumno, a la Athlete App. */
export const destinoPorRol = (rol: RolAceptado) => (rol === "ALUMNO" ? "/athlete" : "/studio");

/**
 * Valida en el borde (nombre vacío no es un nombre), acepta la invitación en la Edge Function
 * `invitacion-miembro` y abre la sesión con la contraseña elegida. No lanza: devuelve el mensaje listo
 * para mostrar. El error de token usado, vencido o ajeno es el genérico que manda la función.
 */
export async function aceptarInvitacionOrg(
  cliente: ClienteAceptar,
  datos: { token: string; nombre: string; password: string; confirm: string },
): Promise<ResultadoAceptar> {
  const nombre = datos.nombre.trim();
  if (!nombre) return { ok: false, error: "Ingresá tu nombre." };
  const errorLargo = validarLargoPassword(datos.password);
  if (errorLargo) return { ok: false, error: errorLargo };
  if (datos.password !== datos.confirm) return { ok: false, error: "Las contraseñas no coinciden." };

  let respuesta: { data: unknown; error: unknown };
  try {
    respuesta = await cliente.functions.invoke("invitacion-miembro", {
      body: { accion: "aceptar", token: datos.token, nombre_completo: nombre, password: datos.password },
    });
  } catch {
    return { ok: false, error: MENSAJE_RED };
  }
  if (respuesta.error) {
    const ctx = (respuesta.error as { context?: { json?: () => Promise<unknown> } }).context;
    if (!ctx || typeof ctx.json !== "function") return { ok: false, error: MENSAJE_RED };
    try {
      const cuerpo = (await ctx.json()) as { error?: unknown } | null;
      if (typeof cuerpo?.error === "string" && cuerpo.error) return { ok: false, error: cuerpo.error };
    } catch {
      // Sin JSON legible.
    }
    return { ok: false, error: "No pudimos aceptar la invitación. Intentá de nuevo." };
  }

  const d = (respuesta.data ?? {}) as { email?: unknown; rol?: unknown };
  const rol: RolAceptado = d.rol === "HEAD_COACH" || d.rol === "COACH" ? d.rol : "ALUMNO";
  const email = typeof d.email === "string" ? d.email : "";
  let sesion = false;
  try {
    const { error } = await cliente.auth.signInWithPassword({ email, password: datos.password });
    sesion = !error;
  } catch {
    sesion = false;
  }
  return { ok: true, email, rol, sesion };
}

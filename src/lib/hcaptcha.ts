// GOZS-1720 (SEC-06): hCaptcha opt-in en login y recuperación de clave.
// Sin NEXT_PUBLIC_HCAPTCHA_SITEKEY el login funciona igual que sin CAPTCHA.

export const HCAPTCHA_SCRIPT_URL = "https://js.hcaptcha.com/1/api.js?render=explicit";

export const MENSAJE_CAPTCHA_NO_CARGO =
  "No pudimos cargar la verificación de seguridad. Revisá tu conexión y reintentá.";

declare global {
  interface Window {
    hcaptcha?: {
      render: (el: HTMLElement, opts: Record<string, unknown>) => string;
      reset: (id?: string) => void;
      remove: (id: string) => void;
    };
  }
}

type DocumentoMinimo = Pick<Document, "createElement" | "head">;

let promesa: Promise<void> | null = null;

/**
 * Inyecta el script de hCaptcha una sola vez. Si falla (red, bloqueo), rechaza, saca el
 * script y limpia la promesa para que un reintento vuelva a intentar la carga.
 */
export function cargarHCaptcha(
  doc: DocumentoMinimo = document,
  yaCargado: () => boolean = () => Boolean(window.hcaptcha),
): Promise<void> {
  if (yaCargado()) return Promise.resolve();
  if (promesa) return promesa;
  promesa = new Promise<void>((resolve, reject) => {
    const s = doc.createElement("script");
    s.src = HCAPTCHA_SCRIPT_URL;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => {
      promesa = null;
      s.remove();
      reject(new Error("hcaptcha-script-error"));
    };
    doc.head.appendChild(s);
  });
  return promesa;
}

export const MENSAJE_CAPTCHA_RECHAZADO =
  "No pudimos validar la verificación de seguridad. Resolvela de nuevo e intentá otra vez.";

/** Supabase Auth rechazó el token de CAPTCHA (vencido, inválido o ausente). */
export function esErrorCaptcha(error: { code?: string } | null | undefined): boolean {
  return error?.code === "captcha_failed";
}

/** Con CAPTCHA activo, el submit exige un token resuelto. */
export function captchaBloqueaEnvio(activo: boolean, token: string | null): boolean {
  return activo && !token;
}

/** Argumentos de `signInWithPassword`; con token, Supabase Auth recibe `captchaToken`. */
export function argsSignIn(
  email: string,
  password: string,
  token: string | null,
): { email: string; password: string; options?: { captchaToken: string } } {
  return token ? { email, password, options: { captchaToken: token } } : { email, password };
}

/** Opciones de `resetPasswordForEmail`; con token, Supabase Auth recibe `captchaToken`. */
export function opcionesReset(
  redirectTo: string,
  token: string | null,
): { redirectTo: string; captchaToken?: string } {
  return token ? { redirectTo, captchaToken: token } : { redirectTo };
}

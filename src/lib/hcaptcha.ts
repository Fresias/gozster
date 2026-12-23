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

/** Con CAPTCHA activo, el submit exige un token resuelto. */
export function captchaBloqueaEnvio(activo: boolean, token: string | null): boolean {
  return activo && !token;
}

type AuthConCaptcha = {
  signInWithPassword: (args: {
    email: string;
    password: string;
    options?: { captchaToken: string };
  }) => Promise<unknown>;
  resetPasswordForEmail: (
    email: string,
    options: { redirectTo: string; captchaToken?: string },
  ) => Promise<unknown>;
};

/** Login con contraseña; con token, Supabase Auth recibe `captchaToken`. */
export function iniciarSesion<A extends AuthConCaptcha>(
  auth: A,
  email: string,
  password: string,
  token: string | null,
): ReturnType<A["signInWithPassword"]> {
  return auth.signInWithPassword({
    email,
    password,
    ...(token ? { options: { captchaToken: token } } : {}),
  }) as ReturnType<A["signInWithPassword"]>;
}

/** Email de recuperación; con token, Supabase Auth recibe `captchaToken`. */
export function pedirRecuperacion<A extends AuthConCaptcha>(
  auth: A,
  email: string,
  redirectTo: string,
  token: string | null,
): ReturnType<A["resetPasswordForEmail"]> {
  return auth.resetPasswordForEmail(
    email,
    token ? { redirectTo, captchaToken: token } : { redirectTo },
  ) as ReturnType<A["resetPasswordForEmail"]>;
}

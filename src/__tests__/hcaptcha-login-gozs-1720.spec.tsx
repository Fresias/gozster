// GOZS-1720 (SEC-06) · hCaptcha opt-in en login y recuperación: CSP, carga del script con
// manejo de error, bloqueo del submit sin token y `captchaToken` hacia Supabase Auth.
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/login",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const HCAPTCHA = ["https://hcaptcha.com", "https://*.hcaptcha.com"];

async function directivas(): Promise<Map<string, string[]>> {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://abcdefghij.supabase.co");
  const cfg = (await import("../../next.config")).default;
  const reglas = (await cfg.headers?.()) ?? [];
  const csp = reglas[0]?.headers.find((h) => h.key === "Content-Security-Policy")?.value ?? "";
  return new Map(
    csp
      .split(";")
      .map((p) => p.trim().split(/\s+/))
      .map(([nombre, ...fuentes]) => [nombre, fuentes] as [string, string[]]),
  );
}

describe("GOZS-1720 · CSP permite hCaptcha", () => {
  it.each(["script-src", "style-src", "connect-src", "frame-src"])(
    "GIVEN la CSP WHEN se lee %s THEN incluye hcaptcha.com y sus subdominios",
    async (nombre) => {
      const fuentes = (await directivas()).get(nombre) ?? [];
      for (const o of HCAPTCHA) expect(fuentes).toContain(o);
    },
  );

  it("GIVEN la CSP WHEN se lee el resto THEN conserva img-src de #1225 y no abre otras directivas", async () => {
    const d = await directivas();
    expect(d.get("img-src")).not.toContain("https://*.hcaptcha.com");
    expect(d.get("img-src")).toContain("https://images.unsplash.com");
    expect(d.get("default-src")).toEqual(["'self'"]);
    expect(d.get("frame-src")).toContain("https://www.youtube-nocookie.com");
    expect(d.get("connect-src")).toContain("https://abcdefghij.supabase.co");
  });
});

type ScriptFalso = {
  src: string;
  async: boolean;
  defer: boolean;
  onload: (() => void) | null;
  onerror: (() => void) | null;
  remove: ReturnType<typeof vi.fn>;
};

function documentoFalso() {
  const scripts: ScriptFalso[] = [];
  const doc = {
    createElement: () => {
      const s: ScriptFalso = {
        src: "",
        async: false,
        defer: false,
        onload: null,
        onerror: null,
        remove: vi.fn(),
      };
      return s;
    },
    head: { appendChild: (s: ScriptFalso) => scripts.push(s) },
  } as unknown as Pick<Document, "createElement" | "head">;
  return { doc, scripts };
}

describe("GOZS-1720 · carga del script de hCaptcha", () => {
  it("GIVEN el script carga WHEN se pide dos veces THEN se inyecta una sola vez y resuelve", async () => {
    const { cargarHCaptcha, HCAPTCHA_SCRIPT_URL } = await import("@/lib/hcaptcha");
    const { doc, scripts } = documentoFalso();
    const a = cargarHCaptcha(doc, () => false);
    const b = cargarHCaptcha(doc, () => false);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]!.src).toBe(HCAPTCHA_SCRIPT_URL);
    scripts[0]!.onload?.();
    await expect(Promise.all([a, b])).resolves.toBeDefined();
  });

  it("GIVEN el script falla WHEN se reintenta THEN rechaza, saca el script y vuelve a inyectarlo", async () => {
    const { cargarHCaptcha } = await import("@/lib/hcaptcha");
    const { doc, scripts } = documentoFalso();
    const primero = cargarHCaptcha(doc, () => false);
    scripts[0]!.onerror?.();
    await expect(primero).rejects.toThrow("hcaptcha-script-error");
    expect(scripts[0]!.remove).toHaveBeenCalled();

    const reintento = cargarHCaptcha(doc, () => false);
    expect(scripts).toHaveLength(2);
    scripts[1]!.onload?.();
    await expect(reintento).resolves.toBeUndefined();
  });

  it("GIVEN hCaptcha ya está en window WHEN se pide THEN no inyecta nada", async () => {
    const { cargarHCaptcha } = await import("@/lib/hcaptcha");
    const { doc, scripts } = documentoFalso();
    await cargarHCaptcha(doc, () => true);
    expect(scripts).toHaveLength(0);
  });
});

describe("GOZS-1720 · submit y captchaToken hacia Supabase Auth", () => {
  it("GIVEN CAPTCHA activo WHEN no hay token THEN bloquea el envío; resuelto, lo habilita", async () => {
    const { captchaBloqueaEnvio } = await import("@/lib/hcaptcha");
    expect(captchaBloqueaEnvio(true, null)).toBe(true);
    expect(captchaBloqueaEnvio(true, "tok")).toBe(false);
    expect(captchaBloqueaEnvio(false, null)).toBe(false);
  });

  function authFalso() {
    return {
      signInWithPassword: vi.fn().mockResolvedValue({ data: {}, error: null }),
      resetPasswordForEmail: vi.fn().mockResolvedValue({ error: null }),
    };
  }

  it("GIVEN un token WHEN inicia sesión o recupera clave THEN Supabase recibe captchaToken", async () => {
    const { iniciarSesion, pedirRecuperacion } = await import("@/lib/hcaptcha");
    const auth = authFalso();
    await iniciarSesion(auth, "a@b.com", "clave", "tok-1");
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      email: "a@b.com",
      password: "clave",
      options: { captchaToken: "tok-1" },
    });
    await pedirRecuperacion(auth, "a@b.com", "https://app/auth/callback", "tok-2");
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("a@b.com", {
      redirectTo: "https://app/auth/callback",
      captchaToken: "tok-2",
    });
  });

  it("GIVEN sitekey ausente (sin token) WHEN inicia sesión o recupera clave THEN la llamada es la de siempre", async () => {
    const { iniciarSesion, pedirRecuperacion } = await import("@/lib/hcaptcha");
    const auth = authFalso();
    await iniciarSesion(auth, "a@b.com", "clave", null);
    expect(auth.signInWithPassword).toHaveBeenCalledWith({ email: "a@b.com", password: "clave" });
    await pedirRecuperacion(auth, "a@b.com", "https://app/auth/callback", null);
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("a@b.com", {
      redirectTo: "https://app/auth/callback",
    });
  });
});

async function renderLogin(sitekey?: string): Promise<string> {
  vi.resetModules();
  if (sitekey) vi.stubEnv("NEXT_PUBLIC_HCAPTCHA_SITEKEY", sitekey);
  else vi.stubEnv("NEXT_PUBLIC_HCAPTCHA_SITEKEY", "");
  const { default: LoginPage } = await import("@/app/login/page");
  return renderToStaticMarkup(React.createElement(LoginPage));
}

describe("GOZS-1720 · /login con y sin sitekey", () => {
  it("GIVEN sitekey ausente WHEN carga /login THEN no hay widget y el form es el de siempre", async () => {
    const html = await renderLogin();
    expect(html).toContain('data-testid="login-submit"');
    expect(html).not.toContain('data-testid="hcaptcha-login"');
  });

  it("GIVEN sitekey presente WHEN carga /login THEN aparece el contenedor del widget antes del botón", async () => {
    const html = await renderLogin("10000000-ffff-ffff-ffff-000000000001");
    const widget = html.indexOf('data-testid="hcaptcha-login"');
    expect(widget).toBeGreaterThan(-1);
    expect(widget).toBeLessThan(html.indexOf('data-testid="login-submit"'));
  });
});

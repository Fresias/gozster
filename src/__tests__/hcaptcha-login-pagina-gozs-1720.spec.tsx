// @vitest-environment jsdom
// GOZS-1720 (SEC-06) · /login con hCaptcha, probado sobre la página montada: sin token el submit
// queda deshabilitado; con token, el login y la recuperación mandan `captchaToken` a Supabase Auth.
import * as React from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const signInWithPassword = vi.fn();
const resetPasswordForEmail = vi.fn();

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/login",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signInWithPassword,
      resetPasswordForEmail,
      signOut: vi.fn().mockResolvedValue({}),
      getUser: vi.fn().mockResolvedValue({ data: { user: null } }),
    },
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let contenedor: HTMLDivElement | null = null;

beforeEach(() => {
  signInWithPassword.mockReset().mockResolvedValue({
    data: { user: null },
    error: { code: "invalid_credentials", message: "Invalid login credentials" },
  });
  resetPasswordForEmail.mockReset().mockResolvedValue({ data: {}, error: null });
});

afterEach(() => {
  act(() => root?.unmount());
  contenedor?.remove();
  root = null;
  contenedor = null;
  delete window.hcaptcha;
  vi.unstubAllEnvs();
  vi.resetModules();
});

/** hCaptcha falso: con `token`, resuelve el desafío apenas se renderiza el widget. */
const renderWidget = vi.fn();

function instalarHCaptchaFalso(token: string | null) {
  renderWidget.mockReset().mockImplementation((_el: HTMLElement, opts: Record<string, unknown>) => {
    if (token) (opts.callback as (t: string) => void)(token);
    return "widget-1";
  });
  window.hcaptcha = { render: renderWidget, reset: vi.fn(), remove: vi.fn() };
}

/** Espera a que la página monte el widget n veces (la carga del script es asíncrona). */
async function esperarWidget(veces: number) {
  await act(async () => {
    await vi.waitFor(() => expect(renderWidget).toHaveBeenCalledTimes(veces));
  });
}

async function montarLogin() {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_HCAPTCHA_SITEKEY", "10000000-ffff-ffff-ffff-000000000001");
  const { default: LoginPage } = await import("@/app/login/page");
  contenedor = document.createElement("div");
  document.body.appendChild(contenedor);
  root = createRoot(contenedor);
  await act(async () => {
    root!.render(React.createElement(LoginPage));
  });
  await esperarWidget(1);
}

function porTestId<T extends HTMLElement>(id: string): T {
  const el = document.querySelector<T>(`[data-testid="${id}"]`);
  if (!el) throw new Error(`No está [data-testid="${id}"]`);
  return el;
}

function escribir(input: HTMLInputElement, valor: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setter.call(input, valor);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function clic(el: HTMLElement) {
  await act(async () => {
    el.click();
  });
}

describe("GOZS-1720 · /login montado con sitekey", () => {
  it("GIVEN sitekey y CAPTCHA sin resolver WHEN completa email y clave THEN el botón Ingresar sigue deshabilitado y no llama a Supabase", async () => {
    instalarHCaptchaFalso(null);
    await montarLogin();
    escribir(document.querySelector<HTMLInputElement>("#email")!, "a@b.com");
    escribir(document.querySelector<HTMLInputElement>("#password")!, "clave-segura");

    const boton = porTestId<HTMLButtonElement>("login-submit");
    expect(boton.disabled).toBe(true);
    await clic(boton);
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it("GIVEN CAPTCHA resuelto con \"tok\" WHEN inicia sesión THEN Supabase recibe captchaToken: \"tok\"", async () => {
    instalarHCaptchaFalso("tok");
    await montarLogin();
    escribir(document.querySelector<HTMLInputElement>("#email")!, "A@B.com");
    escribir(document.querySelector<HTMLInputElement>("#password")!, "clave-segura");

    const boton = porTestId<HTMLButtonElement>("login-submit");
    expect(boton.disabled).toBe(false);
    await clic(boton);

    expect(signInWithPassword).toHaveBeenCalledTimes(1);
    expect(signInWithPassword).toHaveBeenCalledWith({
      email: "a@b.com",
      password: "clave-segura",
      options: { captchaToken: "tok" },
    });
  });

  it("GIVEN CAPTCHA resuelto con \"tok\" WHEN pide recuperar la clave THEN Supabase recibe captchaToken: \"tok\"", async () => {
    instalarHCaptchaFalso("tok");
    await montarLogin();
    await clic(porTestId("olvide-password"));
    // El widget del form de recuperación se monta de nuevo y resuelve otra vez.
    await esperarWidget(2);
    escribir(document.querySelector<HTMLInputElement>("#reset-email")!, "a@b.com");

    const boton = porTestId<HTMLButtonElement>("reset-submit");
    expect(boton.disabled).toBe(false);
    await clic(boton);

    expect(resetPasswordForEmail).toHaveBeenCalledTimes(1);
    expect(resetPasswordForEmail).toHaveBeenCalledWith(
      "a@b.com",
      expect.objectContaining({ captchaToken: "tok" }),
    );
  });

  it("GIVEN CAPTCHA sin resolver WHEN abre la recuperación THEN Enviar enlace queda deshabilitado", async () => {
    instalarHCaptchaFalso(null);
    await montarLogin();
    await clic(porTestId("olvide-password"));
    await esperarWidget(2);
    escribir(document.querySelector<HTMLInputElement>("#reset-email")!, "a@b.com");

    const boton = porTestId<HTMLButtonElement>("reset-submit");
    expect(boton.disabled).toBe(true);
    await clic(boton);
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
  });
});

import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// SSR (React 19): leer el estado vigente del store en vez del snapshot inicial.
vi.mock("@/store/use-cobros-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-cobros-store")>();
  const real = actual.useCobrosStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCobrosStore: hook };
});

import {
  AltaExitosaResumen,
  InviteStudentModal,
  esMontoSuscripcionValido,
  mensajeWhatsApp,
  resolverMensajeAlta,
  resolverUrlLogin,
  type AltaExitosa,
} from "@/components/coach/invite-student-modal";
import { useCobrosStore } from "@/store/use-cobros-store";

const DEV_ORIGIN = "https://gozster-git-develop-fresias-projects.vercel.app";
const PROD_LOGIN_URL = "https://gozster.vercel.app/login";

const ALTA_SIN_EMAIL: AltaExitosa = {
  alumno_id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  email: "dogfood@gozster.test",
  password_temporal: "Temp-9xQ2",
  email_enviado: false,
  mensaje: `Alumno creado. Compartile sus credenciales: deberá cambiar la contraseña al ingresar en ${PROD_LOGIN_URL}.`,
};

describe("GOZS-1098 · C1: Arancel mensual obligatorio (*) en InviteStudentModal", () => {
  beforeEach(() => {
    useCobrosStore.setState({ planes: [], isLiveMode: true });
  });

  it("GIVEN modal Alta de alumno con arancel vacío THEN muestra *, required/aria-required, mensaje explicativo y botón deshabilitado", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );

    expect(html).toMatch(
      /Arancel mensual \/ Suscripción \(\$\)\s*<span[^>]*aria-hidden="true"[^>]*>\*<\/span>/,
    );

    const inputMatch = html.match(/<input[^>]*data-testid="alta-monto-suscripcion"[^>]*>/);
    expect(inputMatch, "debe renderizar input alta-monto-suscripcion").not.toBeNull();
    expect(inputMatch![0]).toContain('required=""');
    expect(inputMatch![0]).toContain('aria-required="true"');
    expect(inputMatch![0]).toContain('aria-invalid="true"');
    expect(inputMatch![0]).toContain('aria-describedby="alta-monto-suscripcion-ayuda"');

    const hintMatch = html.match(/<p[^>]*data-testid="alta-monto-obligatorio-hint"[^>]*>[\s\S]*?<\/p>/);
    expect(hintMatch, "debe mostrar el mensaje de arancel obligatorio").not.toBeNull();
    expect(hintMatch![0]).toContain('id="alta-monto-suscripcion-ayuda"');
    expect(hintMatch![0]).toContain("obligatorio");
    expect(hintMatch![0]).toContain("Dar de alta");
    expect(hintMatch![0]).toContain("0");

    const submitMatch = html.match(/<button[^>]*data-testid="invite-student-submit"[^>]*>/);
    expect(submitMatch, "debe renderizar botón Dar de alta").not.toBeNull();
    expect(submitMatch![0]).toContain('disabled=""');
  });

  it("esMontoSuscripcionValido rechaza vacío/negativo/NaN y acepta 0 (sin cargo/becado) o montos positivos", () => {
    expect(esMontoSuscripcionValido("")).toBe(false);
    expect(esMontoSuscripcionValido("   ")).toBe(false);
    expect(esMontoSuscripcionValido("-100")).toBe(false);
    expect(esMontoSuscripcionValido("abc")).toBe(false);
    expect(esMontoSuscripcionValido("0")).toBe(true);
    expect(esMontoSuscripcionValido("15000")).toBe(true);
  });
});

describe("GOZS-1098 · C6: Origen dinámico de /login en AltaExitosaResumen", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("GIVEN gozster-dev (window.location.origin) con email_enviado: false WHEN se renderiza AltaExitosaResumen THEN reemplaza el origin hardcodeado por el actual", () => {
    vi.stubGlobal("window", { location: { origin: DEV_ORIGIN } });

    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA_SIN_EMAIL} />);

    expect(html).toContain(`${DEV_ORIGIN}/login`);
    expect(html).not.toContain(PROD_LOGIN_URL);
  });

  it("GIVEN localhost WHEN se renderiza AltaExitosaResumen y mensajeWhatsApp THEN ambos usan http://localhost:3000/login", () => {
    vi.stubGlobal("window", { location: { origin: "http://localhost:3000" } });

    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA_SIN_EMAIL} />);
    const wa = mensajeWhatsApp(ALTA_SIN_EMAIL, "Ana");

    expect(html).toContain("http://localhost:3000/login");
    expect(html).not.toContain(PROD_LOGIN_URL);
    expect(wa).toContain("http://localhost:3000/login");
    expect(wa).not.toContain(PROD_LOGIN_URL);
  });

  it("GIVEN entorno sin window (fallback) WHEN se resuelve URL/mensaje THEN conserva https://gozster.vercel.app/login", () => {
    vi.stubGlobal("window", undefined);

    expect(resolverUrlLogin()).toBe(PROD_LOGIN_URL);
    expect(resolverUrlLogin("null")).toBe(PROD_LOGIN_URL);
    expect(resolverMensajeAlta(ALTA_SIN_EMAIL.mensaje)).toContain(PROD_LOGIN_URL);

    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA_SIN_EMAIL} />);
    expect(html).toContain(PROD_LOGIN_URL);
  });

  it("GIVEN email_enviado: true (mensaje sin URL) WHEN se renderiza AltaExitosaResumen THEN mantiene el mensaje intacto", () => {
    vi.stubGlobal("window", { location: { origin: DEV_ORIGIN } });
    const altaConEmail: AltaExitosa = {
      ...ALTA_SIN_EMAIL,
      email_enviado: true,
      mensaje: "Alumno creado. Le enviamos sus credenciales a dogfood@gozster.test.",
    };

    const html = renderToStaticMarkup(<AltaExitosaResumen alta={altaConEmail} />);
    expect(html).toContain("Alumno creado. Le enviamos sus credenciales a dogfood@gozster.test.");
  });
});

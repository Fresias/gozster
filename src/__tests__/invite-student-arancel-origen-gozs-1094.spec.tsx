import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/store/use-coach-studio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/store/use-coach-studio")>();
  const real = actual.useCoachStudioStore;
  const hook = Object.assign(
    (selector?: (s: ReturnType<typeof real.getState>) => unknown) =>
      selector ? selector(real.getState()) : real.getState(),
    real,
  );
  return { ...actual, useCoachStudioStore: hook };
});

import {
  AltaExitosaResumen,
  InviteStudentModal,
  type AltaExitosa,
} from "@/components/coach/invite-student-modal";

const PREVIEW = "https://gozster-git-develop-fresias-projects.vercel.app";
const FIJO = "https://gozster.vercel.app";

const ALTA: AltaExitosa = {
  alumno_id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  email: "nuevo@alumno.test",
  password_temporal: "Temp-9xQ2",
  email_enviado: false,
  mensaje: `Alumno creado. Pasale el acceso: ${FIJO}/login`,
};

describe("Alta de alumno: arancel obligatorio (C1) y origen del login (C6)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("C1: arancel vacío muestra * accesible, aria-required y mensaje de obligatoriedad", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen={true} onClose={vi.fn()} onInvited={vi.fn()} />,
    );
    expect(html).toContain('aria-required="true"');
    expect(html).toMatch(/Arancel mensual \/ Suscripción \(\$\)<span aria-hidden="true"[^>]*>\*<\/span>/);
    expect(html).toContain('data-testid="alta-monto-suscripcion-error"');
    expect(html).toContain("El arancel es obligatorio");
    expect(html).toContain("0 si el alumno es becado");
    expect(html).toContain('aria-describedby="alta-monto-suscripcion-ayuda"');
  });

  it("C6: el banner usa window.location.origin y nunca el dominio fijo", () => {
    vi.stubGlobal("window", { location: { origin: PREVIEW } });
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} />);
    expect(html).toContain(`${PREVIEW}/login`);
    expect(html).not.toContain(`${FIJO}/login`);
  });

  it("C6: sin window usa el origen por defecto", () => {
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} />);
    expect(html).toContain(`${FIJO}/login`);
  });
});

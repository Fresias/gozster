import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import {
  AltaExitosaResumen,
  InviteStudentModal,
  type AltaExitosa,
} from "@/components/coach/invite-student-modal";

const ORIGEN = "https://gozster-git-develop-fresias-projects.vercel.app";
const FIJA = "https://gozster.vercel.app/login";

const ALTA: AltaExitosa = {
  alumno_id: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
  email: "nuevo@alumno.test",
  password_temporal: "Temp-9xQ2",
  email_enviado: false,
  mensaje: `Alumno creado. Ingresá en ${FIJA} con la contraseña temporal.`,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GOZS-1094 · C6: banner con el origen actual", () => {
  it("GIVEN origin de preview y email_enviado=false THEN muestra el login del origen actual, nunca el fijo", () => {
    vi.stubGlobal("window", { location: { origin: ORIGEN } });
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} />);
    expect(html).toContain(`${ORIGEN}/login`);
    expect(html).not.toContain(FIJA);
  });

  it("GIVEN sin window THEN cae a https://gozster.vercel.app", () => {
    vi.stubGlobal("window", undefined);
    const html = renderToStaticMarkup(<AltaExitosaResumen alta={ALTA} />);
    expect(html).toContain(FIJA);
  });

  it("GIVEN email_enviado=true THEN no reescribe el mensaje", () => {
    vi.stubGlobal("window", { location: { origin: ORIGEN } });
    const html = renderToStaticMarkup(
      <AltaExitosaResumen alta={{ ...ALTA, email_enviado: true }} />,
    );
    expect(html).toContain(FIJA);
  });
});

describe("GOZS-1094 · C1: arancel obligatorio", () => {
  it("GIVEN modal con Arancel vacío THEN muestra *, aria-required y mensaje de obligatorio con aviso de 0 para becados", () => {
    const html = renderToStaticMarkup(
      <InviteStudentModal isOpen onClose={() => {}} onInvited={() => {}} />,
    );
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('id="alta-monto-suscripcion-error"');
    expect(html).toContain("El arancel es obligatorio");
    expect(html).toContain("0");
  });
});

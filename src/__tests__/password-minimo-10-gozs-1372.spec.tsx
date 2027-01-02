import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Estado inyectado: cada entrada reemplaza, en orden, el valor inicial de un useState del
// componente bajo prueba (undefined = usar el valor inicial real). Así renderizamos lo que
// el usuario ve con una contraseña tipeada o después de un rechazo, sin DOM.
const { estadoInyectado } = vi.hoisted(() => ({ estadoInyectado: [] as unknown[] }));

vi.mock("react", async (importOriginal) => {
  const R = await importOriginal<typeof import("react")>();
  const useState = (<T,>(init: T | (() => T)) => {
    if (estadoInyectado.length > 0) {
      const v = estadoInyectado.shift();
      if (v !== undefined) return [v as T, () => {}] as const;
    }
    // oxlint-disable-next-line react/rules-of-hooks -- mock de React.useState, no es un componente
    return R.useState(init);
  }) as typeof R.useState;
  return { ...R, default: { ...R, useState }, useState };
});

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: {} }),
}));

import { MIN_PASSWORD_LENGTH, mensajeWeakPassword, validarLargoPassword } from "@/lib/password-policy";
import { guardarPasswordInvitacion } from "@/app/invitacion/guardar-password";
import InvitacionPage from "@/app/invitacion/page";
import { completeForcePasswordChange, ForcePasswordChange } from "@/components/auth/force-password-change";

const NUEVE = "Abcdefg1!"; // 9 caracteres
const DIEZ = "Abcdefgh1!"; // 10 caracteres

/** Error tal como lo arma supabase-js para `weak_password` (AuthWeakPasswordError). */
function weakPassword(reasons: string[]) {
  return Object.assign(new Error("Password should contain at least one character of each"), {
    name: "AuthWeakPasswordError",
    code: "weak_password",
    status: 422,
    reasons,
  });
}

function supabaseFake(respuestas: Array<{ error: unknown }>) {
  const updateUser = vi.fn(async () => {
    const r = respuestas.shift() ?? { error: null };
    return r.error ? { data: { user: null }, error: r.error } : { data: { user: { id: "u-1" } }, error: null };
  });
  const eq = vi.fn(async () => ({ error: null }));
  const from = vi.fn(() => ({ update: vi.fn(() => ({ eq })) }));
  const refreshSession = vi.fn(async () => ({ data: { session: {} }, error: null }));
  return { client: { auth: { updateUser, refreshSession }, from } as never, updateUser };
}

beforeEach(() => {
  estadoInyectado.length = 0;
});

describe("GOZS-1372 · política de contraseña compartida", () => {
  it("el mínimo es 10: 9 caracteres se rechaza y 10 pasa", () => {
    expect(MIN_PASSWORD_LENGTH).toBe(10);
    expect(validarLargoPassword(NUEVE)).toMatch(/al menos 10 caracteres/);
    expect(validarLargoPassword(DIEZ)).toBeNull();
  });

  it("traduce cada reason de weak_password a un mensaje en español", () => {
    expect(mensajeWeakPassword(weakPassword(["length"]))).toMatch(/al menos 10 caracteres/);
    expect(mensajeWeakPassword(weakPassword(["characters"]))).toMatch(
      /Combiná mayúsculas, minúsculas, números y símbolos/,
    );
    expect(mensajeWeakPassword(weakPassword(["pwned"]))).toMatch(/apareció en filtraciones, elegí otra/);
    const varias = mensajeWeakPassword(weakPassword(["length", "characters"]))!;
    expect(varias).toMatch(/al menos 10 caracteres/);
    expect(varias).toMatch(/Combiná mayúsculas/);
  });

  it("razón desconocida o ausente → mensaje genérico, nunca el error crudo", () => {
    const desconocida = mensajeWeakPassword(weakPassword(["nueva_regla"]))!;
    expect(desconocida).toMatch(/no cumple los requisitos de seguridad/);
    expect(desconocida).not.toMatch(/nueva_regla|Password should/);
    // AuthApiError plano con code weak_password y sin reasons.
    expect(mensajeWeakPassword({ code: "weak_password", message: "weak" })).toMatch(
      /no cumple los requisitos de seguridad/,
    );
  });

  it("otros errores no se interpretan como weak_password", () => {
    expect(mensajeWeakPassword({ code: "session_not_found", message: "x" })).toBeNull();
    expect(mensajeWeakPassword(null)).toBeNull();
  });
});

describe("GOZS-1372 · invitación", () => {
  it("9 caracteres: no envía a Supabase y muestra 'al menos 10 caracteres'", async () => {
    const { client, updateUser } = supabaseFake([]);
    const r = await guardarPasswordInvitacion(client, NUEVE, NUEVE);
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/al menos 10 caracteres/) });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("weak_password [characters]: mensaje de tipos de caracteres y el reintento funciona", async () => {
    const { client, updateUser } = supabaseFake([{ error: weakPassword(["characters"]) }, { error: null }]);
    const primero = await guardarPasswordInvitacion(client, "abcdefghij", "abcdefghij");
    expect(primero).toEqual({ ok: false, error: expect.stringMatching(/Combiná mayúsculas, minúsculas/) });

    const reintento = await guardarPasswordInvitacion(client, DIEZ, DIEZ);
    expect(reintento).toEqual({ ok: true });
    expect(updateUser).toHaveBeenCalledTimes(2);
  });

  it("renderiza el mensaje de rechazo y deja el formulario habilitado para reintentar", () => {
    // estado, email, password, confirm, error, saving
    estadoInyectado.push("listo", "alumno@qa.test", DIEZ, DIEZ, mensajeWeakPassword(weakPassword(["characters"])), false);
    const html = renderToStaticMarkup(<InvitacionPage />);
    expect(html).toMatch(/role="alert"[^>]*>Elegí una contraseña más segura\. Combiná mayúsculas/);
    expect(html).toContain('placeholder="Mínimo 10 caracteres"');
    const submit = html.match(/<button[^>]*data-testid="invitacion-submit"[^>]*>/)![0];
    expect(submit).not.toMatch(/ disabled=""/);
  });
});

describe("GOZS-1372 · cambio obligatorio del primer login", () => {
  it("con 9 caracteres el botón queda deshabilitado y se ve 'al menos 10 caracteres'", () => {
    // password, confirm
    estadoInyectado.push(NUEVE, NUEVE);
    const html = renderToStaticMarkup(<ForcePasswordChange onSuccess={() => {}} />);
    expect(html).toContain("Debe tener al menos 10 caracteres.");
    expect(html).toContain('placeholder="Mínimo 10 caracteres"');
    const submit = html.match(/<button[^>]*data-testid="force-password-submit"[^>]*>/)![0];
    expect(submit).toMatch(/ disabled=""/);
  });

  it("con 10 caracteres coincidentes el botón se habilita", () => {
    estadoInyectado.push(DIEZ, DIEZ);
    const html = renderToStaticMarkup(<ForcePasswordChange onSuccess={() => {}} />);
    expect(html).toContain("✓ Largo suficiente");
    const submit = html.match(/<button[^>]*data-testid="force-password-submit"[^>]*>/)![0];
    expect(submit).not.toMatch(/ disabled=""/);
  });

  it("weak_password [characters]: mensaje en español, no sale del cambio obligatorio y puede reintentar", async () => {
    const { client } = supabaseFake([{ error: weakPassword(["characters"]) }, { error: null }]);
    const onSuccess = vi.fn();

    const primero = await completeForcePasswordChange(client, "abcdefghij", onSuccess);
    expect(primero).toEqual({ ok: false, error: expect.stringMatching(/Combiná mayúsculas, minúsculas/) });
    expect(onSuccess).not.toHaveBeenCalled();

    const reintento = await completeForcePasswordChange(client, DIEZ, onSuccess);
    expect(reintento).toEqual({ ok: true });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("el rechazo se muestra en el formulario y el botón sigue habilitado para reintentar", () => {
    // password, confirm, showPassword, error, loading
    estadoInyectado.push(DIEZ, DIEZ, undefined, mensajeWeakPassword(weakPassword(["pwned"])), false);
    const html = renderToStaticMarkup(<ForcePasswordChange onSuccess={() => {}} />);
    expect(html).toMatch(/role="alert"[^>]*>Elegí una contraseña más segura\. Esa contraseña apareció en filtraciones/);
    const submit = html.match(/<button[^>]*data-testid="force-password-submit"[^>]*>/)![0];
    expect(submit).not.toMatch(/ disabled=""/);
  });

  it("contraseña válida: sale del cambio obligatorio (onSuccess) igual que hoy", async () => {
    const { client } = supabaseFake([{ error: null }]);
    const onSuccess = vi.fn();
    expect(await completeForcePasswordChange(client, DIEZ, onSuccess)).toEqual({ ok: true });
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});

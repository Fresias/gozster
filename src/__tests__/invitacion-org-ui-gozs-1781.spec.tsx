import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({ auth: { getSession: async () => ({ data: { session: null } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } }),
}));

import { aceptarInvitacionOrg, destinoPorRol, type ClienteAceptar } from "@/app/invitacion/aceptar-invitacion";
import { AceptarInvitacionOrg } from "@/app/invitacion/aceptar-invitacion-org";
import InvitacionPage from "@/app/invitacion/page";
import { FormularioInvitar } from "@/components/coach/organizacion/invitar-miembro";
import * as servicio from "@/services/organizacion-service";
import type { ClienteOrg } from "@/services/organizacion-service";
import { fireEvent, render } from "@/test-utils/no-demo-literals";

// GOZS-1781 · UI de invitaciones: /invitacion?token= (nombre y contraseña) y el diálogo de invitar que
// muestra el enlace cuando el mail no salió.

const TOKEN = "A".repeat(43);
const GENERICO = "El enlace de invitación no es válido o ya venció. Pedí uno nuevo a quien te invitó.";

/** Error como lo arma supabase-js (FunctionsHttpError: context es la Response). */
const errorHttp = (status: number, body: unknown) => ({ context: new Response(JSON.stringify(body), { status }) });

function clienteAceptar(respuesta: { data: unknown; error: unknown }, signInError: unknown = null) {
  const invoke = vi.fn(async () => respuesta);
  const signInWithPassword = vi.fn(async () => ({ error: signInError }));
  return { cliente: { functions: { invoke }, auth: { signInWithPassword } } as ClienteAceptar, invoke, signInWithPassword };
}

/** Drena microtareas (invoke, json() del error y signIn son promesas ya resueltas): sin temporizadores. */
async function flush() {
  for (let i = 0; i < 50; i++) await Promise.resolve();
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GOZS-1781 · aceptar la invitación (lógica)", () => {
  it("nombre vacío, contraseña corta o distinta: no llama a la función", async () => {
    const { cliente, invoke } = clienteAceptar({ data: null, error: null });
    expect(await aceptarInvitacionOrg(cliente, { token: TOKEN, nombre: "  ", password: "Clave-segura-1", confirm: "Clave-segura-1" })).toEqual({ ok: false, error: "Ingresá tu nombre." });
    expect((await aceptarInvitacionOrg(cliente, { token: TOKEN, nombre: "N", password: "corta", confirm: "corta" })).ok).toBe(false);
    expect(await aceptarInvitacionOrg(cliente, { token: TOKEN, nombre: "N", password: "Clave-segura-1", confirm: "Clave-segura-2" })).toEqual({ ok: false, error: "Las contraseñas no coinciden." });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("acepta con el token, el nombre limpio y la contraseña, y abre la sesión con el mail de la invitación", async () => {
    const { cliente, invoke, signInWithPassword } = clienteAceptar({ data: { email: "nora@ficticio.ar", rol: "COACH" }, error: null });
    const r = await aceptarInvitacionOrg(cliente, { token: TOKEN, nombre: " Nora ", password: "Clave-segura-1", confirm: "Clave-segura-1" });
    expect(invoke).toHaveBeenCalledWith("invitacion-miembro", {
      body: { accion: "aceptar", token: TOKEN, nombre_completo: "Nora", password: "Clave-segura-1" },
    });
    expect(signInWithPassword).toHaveBeenCalledWith({ email: "nora@ficticio.ar", password: "Clave-segura-1" });
    expect(r).toEqual({ ok: true, email: "nora@ficticio.ar", rol: "COACH", sesion: true });
    expect(destinoPorRol("COACH")).toBe("/studio");
    expect(destinoPorRol("HEAD_COACH")).toBe("/studio");
    expect(destinoPorRol("ALUMNO")).toBe("/athlete");
  });

  it("token usado o vencido: muestra el error genérico que manda la función", async () => {
    const { cliente } = clienteAceptar({ data: null, error: errorHttp(400, { error: GENERICO }) });
    expect(await aceptarInvitacionOrg(cliente, { token: TOKEN, nombre: "N", password: "Clave-segura-1", confirm: "Clave-segura-1" })).toEqual({ ok: false, error: GENERICO });
  });
});

describe("GOZS-1781 · /invitacion?token=", () => {
  function llenar(r: ReturnType<typeof render>) {
    fireEvent.change(r.getByTestId("invitacion-org-nombre"), { target: { value: "Nora Coach" } });
    fireEvent.change(r.getByTestId("invitacion-org-password"), { target: { value: "Clave-segura-1" } });
    fireEvent.change(r.getByTestId("invitacion-org-confirm"), { target: { value: "Clave-segura-1" } });
  }

  it("la página con ?token= muestra el formulario de nombre y contraseña (no el de la invitación de Supabase)", () => {
    vi.stubGlobal("window", { location: { search: `?token=${TOKEN}`, assign: vi.fn() } });
    const r = render(<InvitacionPage />);
    expect(r.getByTestId("invitacion-org-form")).toBeTruthy();
    expect(r.getByTestId("invitacion-org-nombre")).toBeTruthy();
    expect(r.queryByTestId("invitacion-submit")).toBeNull();
    expect(r.container.textContent).toContain("Aceptá tu invitación");
  });

  it("Gherkin 1: completa nombre y contraseña, acepta y entra a Studio como coach", async () => {
    const { cliente } = clienteAceptar({ data: { email: "nora@ficticio.ar", rol: "COACH" }, error: null });
    const irA = vi.fn();
    const r = render(<AceptarInvitacionOrg token={TOKEN} crearCliente={() => cliente} irA={irA} />);
    llenar(r);
    fireEvent.click(r.getByTestId("invitacion-org-aceptar"));
    await flush();
    expect(irA).toHaveBeenCalledWith("/studio");
  });

  it("Gherkin 2: token rechazado → error genérico a la vista y no navega", async () => {
    const { cliente } = clienteAceptar({ data: null, error: errorHttp(400, { error: GENERICO }) });
    const irA = vi.fn();
    const r = render(<AceptarInvitacionOrg token={TOKEN} crearCliente={() => cliente} irA={irA} />);
    llenar(r);
    fireEvent.click(r.getByTestId("invitacion-org-aceptar"));
    await flush();
    expect(r.getByTestId("invitacion-org-error").textContent).toBe(GENERICO);
    expect(irA).not.toHaveBeenCalled();
  });

  it("si la cuenta se creó pero la sesión no abrió, ofrece ir a iniciar sesión", async () => {
    const { cliente } = clienteAceptar({ data: { email: "nora@ficticio.ar", rol: "COACH" }, error: null }, { message: "x" });
    const irA = vi.fn();
    const r = render(<AceptarInvitacionOrg token={TOKEN} crearCliente={() => cliente} irA={irA} />);
    llenar(r);
    fireEvent.click(r.getByTestId("invitacion-org-aceptar"));
    await flush();
    expect(r.getByTestId("invitacion-org-creada").textContent).toContain("Ingresá con tu mail");
    expect(irA).not.toHaveBeenCalled();
  });
});

describe("GOZS-1781 · invitar muestra el enlace cuando el mail no salió", () => {
  it("sin mail: queda a la vista el enlace para copiar y «Listo» cierra avisando que no salió el mail", async () => {
    const enlace = `https://dev.gozster.test/invitacion?token=${TOKEN}`;
    const onListo = vi.fn();
    const r = render(
      <FormularioInvitar onInvitar={() => Promise.resolve({ ok: true as const, data: { emailEnviado: false, enlace } })} onListo={onListo} onCancelar={vi.fn()} />,
    );
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "Nora@Ficticio.ar" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    await flush();
    expect(onListo).not.toHaveBeenCalled();
    expect(r.getByTestId("invitar-sin-mail").textContent).toContain("No pudimos mandar el mail");
    expect((r.getByTestId("invitar-enlace") as unknown as { value: string }).value).toBe(enlace);
    fireEvent.click(r.getByTestId("invitar-enlace-listo"));
    expect(onListo).toHaveBeenCalledWith("nora@ficticio.ar", false);
  });

  it("con mail enviado: cierra directo, sin enlace", async () => {
    const onListo = vi.fn();
    const r = render(
      <FormularioInvitar onInvitar={() => Promise.resolve({ ok: true as const, data: { emailEnviado: true, enlace: null } })} onListo={onListo} onCancelar={vi.fn()} />,
    );
    fireEvent.change(r.getByTestId("invitar-email"), { target: { value: "nora@ficticio.ar" } });
    await fireEvent.click(r.getByTestId("invitar-enviar"));
    await flush();
    expect(onListo).toHaveBeenCalledWith("nora@ficticio.ar", true);
    expect(r.queryByTestId("invitar-enlace")).toBeNull();
  });
});

describe("GOZS-1781 · invitarMiembro usa la Edge Function", () => {
  function clienteOrg(respuesta: { data: unknown; error: unknown }) {
    const invoke = vi.fn(async () => respuesta);
    return { cliente: { rpc: vi.fn(), from: vi.fn(), functions: { invoke } } as unknown as ClienteOrg, invoke };
  }

  it("manda la acción enviar con el rol y nunca `tambien_entrena` con otro rol que head coach", async () => {
    const { cliente, invoke } = clienteOrg({ data: { email_enviado: false, enlace: "https://x/invitacion?token=t" }, error: null });
    const r = await servicio.invitarMiembro({ email: " Pablo@Ficticio.ar ", rol: "COACH", tambienEntrena: true }, cliente);
    expect(invoke).toHaveBeenCalledWith("invitacion-miembro", {
      body: { accion: "enviar", email: "pablo@ficticio.ar", rol: "COACH", tambien_entrena: false },
    });
    expect(r).toEqual({ ok: true, data: { emailEnviado: false, enlace: "https://x/invitacion?token=t" } });
    await servicio.invitarMiembro({ email: "x@ficticio.ar", rol: "HEAD_COACH", tambienEntrena: true, organizacionId: "org-pirulo" }, cliente);
    expect(invoke).toHaveBeenLastCalledWith("invitacion-miembro", {
      body: { accion: "enviar", email: "x@ficticio.ar", rol: "HEAD_COACH", tambien_entrena: true, organizacion_id: "org-pirulo" },
    });
  });

  it("mail de otra org (409) se traduce al mensaje genérico; un coach que invita coach (403), a sin permiso", async () => {
    const otra = clienteOrg({ data: null, error: errorHttp(409, { error: "Esa persona ya pertenece a otra organización.", code: "23505" }) });
    expect(await servicio.invitarMiembro({ email: "a@ficticio.ar", rol: "COACH", tambienEntrena: false }, otra.cliente)).toEqual({
      ok: false,
      error: { codigo: "otra_organizacion", mensaje: "Esa persona ya pertenece a otra organización." },
    });
    const coach = clienteOrg({ data: null, error: errorHttp(403, { error: "Un coach solo puede invitar alumnos", code: "42501" }) });
    expect((await servicio.invitarMiembro({ email: "a@ficticio.ar", rol: "COACH", tambienEntrena: false }, coach.cliente)).ok).toBe(false);
    expect(await servicio.invitarMiembro({ email: "a@ficticio.ar", rol: "COACH", tambienEntrena: false }, coach.cliente)).toEqual({
      ok: false,
      error: { codigo: "sin_permiso", mensaje: "No tenés permiso para esta acción." },
    });
  });
});

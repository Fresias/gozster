import { fuentePantalla } from "@/__tests__/helpers/fuente-pantallas";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { emailDeLaSesion } from "@/lib/email-sesion";

// Carga de Studio · el email del menú de cuenta sale de la sesión local: abrir Studio no hace
// `GET /auth/v1/user` solo para mostrar un rótulo.

const usuarioAuth = { data: { user: { email: "desde.auth@gozster.test" } } };

describe("Carga de Studio · email del armazón sin viaje a Auth", () => {
  it("GIVEN una sesión local con email THEN devuelve ese email y no llama a getUser", async () => {
    const getUser = vi.fn().mockResolvedValue(usuarioAuth);
    const getSession = vi.fn().mockResolvedValue({ data: { session: { user: { email: "sesion.local@gozster.test" } } } });

    await expect(emailDeLaSesion({ getSession, getUser })).resolves.toBe("sesion.local@gozster.test");
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(getUser).not.toHaveBeenCalled();
  });

  it("GIVEN una sesión local vacía THEN pregunta a Auth 1 vez, como antes", async () => {
    const getUser = vi.fn().mockResolvedValue(usuarioAuth);
    const getSession = vi.fn().mockResolvedValue({ data: { session: null } });

    await expect(emailDeLaSesion({ getSession, getUser })).resolves.toBe("desde.auth@gozster.test");
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it("GIVEN un getSession que falla THEN pregunta a Auth", async () => {
    const getUser = vi.fn().mockResolvedValue(usuarioAuth);
    const getSession = vi.fn().mockRejectedValue(new Error("almacenamiento ilegible"));

    await expect(emailDeLaSesion({ getSession, getUser })).resolves.toBe("desde.auth@gozster.test");
  });

  it("GIVEN un cliente sin getSession THEN usa getUser, como antes", async () => {
    const getUser = vi.fn().mockResolvedValue(usuarioAuth);

    await expect(emailDeLaSesion({ getUser })).resolves.toBe("desde.auth@gozster.test");
    expect(getUser).toHaveBeenCalledTimes(1);
  });

  it("GIVEN ni sesión ni usuario THEN devuelve null", async () => {
    const getUser = vi.fn().mockResolvedValue({ data: { user: null } });

    await expect(emailDeLaSesion({ getUser })).resolves.toBeNull();
  });

  it("el armazón resuelve el email con emailDeLaSesion y ya no llama a getUser por su cuenta", () => {
    const armazon = fuentePantalla("studio-shell.tsx");

    // ADR-007 T07: el cliente llega diferido (`obtenerClienteNavegador`); el email sigue saliendo de la sesión local.
    expect(armazon).toContain("emailDeLaSesion(cliente.auth)");
    expect(armazon).not.toMatch(/\.auth\s*\.getUser\(\)/);
    expect(armazon).not.toMatch(/\n\s*\.auth\.getUser\(\)/);
  });
});

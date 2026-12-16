// GOZS-1576 (C5): sesión vencida (401 / JWT inválido) ≠ falta de permiso (403 / 42501).
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FunctionsHttpError } from "@supabase/supabase-js";

const mockSignOut = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const mockGetUser = vi.hoisted(() => vi.fn().mockResolvedValue({ data: { user: null } }));
const params = vi.hoisted(() => ({ value: "" }));

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => ({
    auth: {
      signOut: mockSignOut,
      getUser: mockGetUser,
      onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
    },
  }),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(params.value),
}));

import { esErrorDeSesionVencida, esSesionVencida, MENSAJE_SESION_VENCIDA } from "@/lib/sesion-vencida";
import { cerrarSesion } from "@/lib/session-scope";
import { setStorageUser } from "@/lib/user-storage";
import { mensajeErrorReset, resetearPasswordAlumno } from "@/components/coach/student-detail/reset-password-alumno";
import LoginPage from "@/app/login/page";

const mem = new Map<string, string>();
const replace = vi.fn();
const COACH = "00000000-0000-4000-8000-0000000000c1";

function httpError(status: number) {
  return new FunctionsHttpError(new Response(JSON.stringify({ error: "x" }), { status }));
}
const clienteCon = (getUser: () => Promise<unknown>) => ({ auth: { getUser } }) as any;

beforeEach(() => {
  mem.clear();
  replace.mockClear();
  mockSignOut.mockClear();
  mockGetUser.mockReset().mockResolvedValue({ data: { user: null } });
  params.value = "";
  setStorageUser(null);
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
    },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {}, clear() {} },
    location: { replace },
  });
  vi.stubGlobal("document", { cookie: "" });
});

describe("clasificación del error", () => {
  it("401 de una Edge Function y JWT vencido de PostgREST son sesión vencida", () => {
    expect(esErrorDeSesionVencida(httpError(401))).toBe(true);
    expect(esErrorDeSesionVencida({ code: "PGRST301", message: "JWT expired" })).toBe(true);
    expect(esErrorDeSesionVencida({ code: "PGRST303", message: "JWT claims validation failed" })).toBe(true);
  });

  it("403, 42501 y errores de red no son sesión vencida por sí solos", () => {
    expect(esErrorDeSesionVencida(httpError(403))).toBe(false);
    expect(esErrorDeSesionVencida({ code: "42501", message: "No autorizado" })).toBe(false);
    expect(esErrorDeSesionVencida(new TypeError("Failed to fetch"))).toBe(false);
    expect(esErrorDeSesionVencida(null)).toBe(false);
  });

  it("401: es sesión vencida sin consultar a Auth", async () => {
    const getUser = vi.fn();
    expect(await esSesionVencida(httpError(401), clienteCon(getUser))).toBe(true);
    expect(getUser).not.toHaveBeenCalled();
  });

  it("trampa: 403 / 42501 con usuario vigente es falta de permiso, no sesión vencida", async () => {
    const conUsuario = clienteCon(async () => ({ data: { user: { id: COACH } }, error: null }));
    expect(await esSesionVencida(httpError(403), conUsuario)).toBe(false);
    expect(await esSesionVencida({ code: "42501", message: "No autorizado" }, conUsuario)).toBe(false);
  });

  it("403 / 42501 sin sesión detrás (el refresh falló y el pedido salió como anon) es sesión vencida", async () => {
    const sinSesion = clienteCon(async () => ({ data: { user: null }, error: { status: 400, message: "Auth session missing!" } }));
    const revocada = clienteCon(async () => ({ data: { user: null }, error: { status: 403, message: "Session not found" } }));
    expect(await esSesionVencida({ code: "42501", message: "No autorizado" }, sinSesion)).toBe(true);
    expect(await esSesionVencida(httpError(403), revocada)).toBe(true);
  });

  it("un fallo de red al consultar a Auth no cierra la sesión", async () => {
    const sinRed = clienteCon(async () => ({ data: { user: null }, error: { status: 0, message: "Failed to fetch" } }));
    const lanza = clienteCon(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await esSesionVencida(httpError(403), sinRed)).toBe(false);
    expect(await esSesionVencida(httpError(403), lanza)).toBe(false);
    // Un error ajeno a permisos (500, red) no consulta a Auth.
    const getUser = vi.fn();
    expect(await esSesionVencida(httpError(500), clienteCon(getUser))).toBe(false);
    expect(getUser).not.toHaveBeenCalled();
  });
});

describe("cierre por sesión vencida", () => {
  it("purga el snapshot del usuario y lleva a /login?sesionExpirada=1", async () => {
    setStorageUser(COACH);
    mem.set(`gozster-cobros:${COACH}`, "{}");
    mem.set(`gozster-offline-queue:${COACH}`, "{}");
    await cerrarSesion({ sesionExpirada: true });
    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect([...mem.keys()].filter((k) => k.includes(COACH))).toEqual([]);
    expect(replace).toHaveBeenCalledWith("/login?sesionExpirada=1");
  });

  it("el cierre manual sigue yendo a /login sin aviso", async () => {
    await cerrarSesion();
    expect(replace).toHaveBeenCalledWith("/login");
  });
});

describe("Studio · reset de contraseña", () => {
  it("401 muestra «Tu sesión expiró» y cierra la sesión", async () => {
    const r = await resetearPasswordAlumno({ functions: { invoke: async () => ({ data: null, error: httpError(401) }) } } as any, "a");
    expect(r).toEqual({ ok: false, error: MENSAJE_SESION_VENCIDA });
    await vi.waitFor(() => expect(replace).toHaveBeenCalledWith("/login?sesionExpirada=1"));
  });

  it("trampa: 403 mantiene el mensaje de permisos y no cierra la sesión", async () => {
    const r = await resetearPasswordAlumno({ functions: { invoke: async () => ({ data: null, error: httpError(403) }) } } as any, "a");
    expect(r).toEqual({ ok: false, error: mensajeErrorReset(403) });
    expect(mensajeErrorReset(403)).toContain("No tenés permisos para resetear");
    // El cierre carga `session-scope` con import diferido: se espera a que no quede ninguno pendiente.
    await vi.dynamicImportSettled();
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("/login", () => {
  it("con ?sesionExpirada=1 muestra «Tu sesión expiró»", () => {
    params.value = "sesionExpirada=1";
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).toContain('data-testid="login-sesion-expirada"');
    expect(html).toContain("Tu sesión expiró");
  });

  it("sin el parámetro no muestra el aviso", () => {
    const html = renderToStaticMarkup(<LoginPage />);
    expect(html).not.toContain("Tu sesión expiró");
  });
});

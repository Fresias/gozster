// GOZS-1641 (OPT-05): el cambio forzado de contraseña hace 2 viajes (updateUser + refreshSession).
// La bandera del perfil la baja el trigger de auth.users (ver primer-login-trigger.db.spec.ts);
// el rol para redirigir sale de app_metadata de la sesión rotada y `perfiles` es solo respaldo.
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Llamada = string;

const estado = vi.hoisted(() => ({
  llamadas: [] as string[],
  rolClaim: "ALUMNO" as string | null,
  rolPerfil: "ENTRENADOR" as string | null,
  refreshFalla: false,
  onSuccess: null as null | ((u: { id: string; rol: string | null }) => void | Promise<void>),
}));

function fakeClient() {
  const usuario = () => ({
    id: "user-1",
    app_metadata: estado.rolClaim ? { rol: estado.rolClaim } : {},
  });
  return {
    auth: {
      updateUser: vi.fn(async () => {
        estado.llamadas.push("auth.updateUser");
        return { data: { user: usuario() }, error: null };
      }),
      refreshSession: vi.fn(async () => {
        estado.llamadas.push("auth.refreshSession");
        if (estado.refreshFalla) throw new Error("refresh caído");
        return { data: { user: usuario(), session: {} }, error: null };
      }),
      getUser: vi.fn(async () => {
        estado.llamadas.push("auth.getUser");
        return { data: { user: usuario() }, error: null };
      }),
    },
    from: vi.fn((tabla: string) => {
      const chain = {
        select: (cols: string) => {
          estado.llamadas.push(`${tabla}.select(${cols})`);
          return chain;
        },
        update: () => {
          estado.llamadas.push(`${tabla}.update`);
          return chain;
        },
        eq: () => chain,
        maybeSingle: async () => ({ data: { rol: estado.rolPerfil }, error: null }),
      };
      return chain;
    }),
  };
}

vi.mock("@/lib/supabase/browser", () => ({
  createClient: () => fakeClient(),
  SUPABASE_URL: "http://localhost",
  SUPABASE_ANON_KEY: "x",
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn(), replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams("recovery=1"),
}));
// Se conserva la lógica real (completeForcePasswordChange, rolTrasCambio); solo se captura el
// `onSuccess` que la página de login le pasa al modal.
vi.mock("@/components/auth/force-password-change", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/components/auth/force-password-change")>();
  return {
    ...real,
    ForcePasswordChange: (props: { onSuccess: typeof estado.onSuccess }) => {
      estado.onSuccess = props.onSuccess;
      return null;
    },
  };
});

import { completeForcePasswordChange } from "@/components/auth/force-password-change";
import LoginPage from "@/app/login/page";

const assign = vi.fn();

/** Corre el flujo completo: el modal guarda la clave y llama al onSuccess real de /login. */
async function cambiarPassword() {
  renderToStaticMarkup(<LoginPage />);
  expect(estado.onSuccess).toBeTypeOf("function");
  const result = await completeForcePasswordChange(
    fakeClient() as never,
    "Definitiva-4Rt8",
    estado.onSuccess!,
  );
  expect(result).toEqual({ ok: true });
}

const cuenta = (prefijo: Llamada) => estado.llamadas.filter((l) => l.startsWith(prefijo)).length;

beforeEach(() => {
  estado.llamadas = [];
  estado.rolClaim = "ALUMNO";
  estado.rolPerfil = "ENTRENADOR";
  estado.refreshFalla = false;
  estado.onSuccess = null;
  assign.mockReset();
  vi.stubGlobal("window", { location: { assign, replace: vi.fn(), origin: "http://localhost" } });
});

describe("OPT-05 · el cambio forzado hace dos viajes", () => {
  it("con rol en app_metadata: 1 updateUser + 1 refreshSession, sin getUser ni perfiles", async () => {
    await cambiarPassword();

    expect(estado.llamadas).toEqual(["auth.updateUser", "auth.refreshSession"]);
    expect(cuenta("auth.getUser")).toBe(0);
    expect(cuenta("perfiles")).toBe(0);
    expect(assign).toHaveBeenCalledWith("/athlete");
  });

  it("sin rol en los claims: 1 lectura de perfiles.rol y la redirección usa ese rol", async () => {
    estado.rolClaim = null;
    estado.rolPerfil = "ENTRENADOR";

    await cambiarPassword();

    expect(estado.llamadas).toEqual(["auth.updateUser", "auth.refreshSession", "perfiles.select(rol)"]);
    expect(cuenta("auth.getUser")).toBe(0);
    expect(assign).toHaveBeenCalledWith("/studio");
  });

  it("si refreshSession falla, usa el rol de updateUser y no bloquea la redirección", async () => {
    estado.refreshFalla = true;
    estado.rolClaim = "ENTRENADOR";

    await cambiarPassword();

    expect(estado.llamadas).toEqual(["auth.updateUser", "auth.refreshSession"]);
    expect(assign).toHaveBeenCalledWith("/studio");
  });
});

describe("OPT-05 · completeForcePasswordChange pasa el usuario de la sesión rotada", () => {
  it("onSuccess recibe id y rol de app_metadata (refreshSession manda sobre updateUser)", async () => {
    const onSuccess = vi.fn();
    const client = {
      auth: {
        updateUser: vi.fn(async () => ({ data: { user: { id: "u-9", app_metadata: {} } }, error: null })),
        refreshSession: vi.fn(async () => ({
          data: { user: { id: "u-9", app_metadata: { rol: "admin" } } },
          error: null,
        })),
      },
      from: vi.fn(),
    };

    await completeForcePasswordChange(client as never, "Definitiva-4Rt8", onSuccess);

    expect(onSuccess).toHaveBeenCalledWith({ id: "u-9", rol: "ADMIN" });
    expect(client.from).not.toHaveBeenCalled();
  });

  it("si updateUser falla no rota la sesión ni llama a onSuccess", async () => {
    const onSuccess = vi.fn();
    const refreshSession = vi.fn();
    const result = await completeForcePasswordChange(
      {
        auth: {
          updateUser: vi.fn(async () => ({ data: { user: null }, error: { message: "weak" } })),
          refreshSession,
        },
        from: vi.fn(),
      } as never,
      "Definitiva-4Rt8",
      onSuccess,
    );

    expect(result).toEqual({ ok: false, error: "weak" });
    expect(refreshSession).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

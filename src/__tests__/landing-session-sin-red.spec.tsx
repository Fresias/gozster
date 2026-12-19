// GOZS-1641 (OPT-05): la landing decide el botón con la sesión local (getSession), sin red.
// Se usa el cliente real de supabase-js con la sesión en el storage y un `fetch` espía:
// cualquier pedido a /auth/v1/user o /rest/v1/perfiles queda registrado.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import HomePage from "@/app/page";
import * as landingSessionModule from "@/lib/use-landing-session";
import { leerUsuarioLanding } from "@/lib/use-landing-session";

const STORAGE_KEY = "sb-test-auth-token";
const USER_ID = "00000000-0000-4000-8000-0000000000a1";

function b64url(o: unknown) {
  return Buffer.from(JSON.stringify(o)).toString("base64url");
}

function clienteConSesion(appMetadata: Record<string, unknown>, userMetadata: Record<string, unknown> = {}) {
  const expiresAt = Math.floor(Date.now() / 1000) + 3600;
  const user = {
    id: USER_ID,
    aud: "authenticated",
    role: "authenticated",
    email: "gonzalo@gozster.test",
    app_metadata: appMetadata,
    user_metadata: userMetadata,
    created_at: "2026-01-01T00:00:00Z",
  };
  const session = {
    access_token: `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url({ sub: USER_ID, exp: expiresAt, role: "authenticated", app_metadata: appMetadata })}.sig`,
    refresh_token: "r",
    token_type: "bearer",
    expires_in: 3600,
    expires_at: expiresAt,
    user,
  };
  const mem = new Map<string, string>([[STORAGE_KEY, JSON.stringify(session)]]);
  const pedidos: string[] = [];
  const fetchEspia = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    pedidos.push(new URL(url).pathname);
    if (url.includes("/rest/v1/perfiles")) {
      return new Response(JSON.stringify({ rol: "ALUMNO", nombre_completo: "Desde Perfiles" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify(user), { status: 200, headers: { "content-type": "application/json" } });
  });
  const supabase = createClient("http://supabase.test", "anon", {
    auth: {
      storageKey: STORAGE_KEY,
      storage: {
        getItem: (k) => mem.get(k) ?? null,
        setItem: (k, v) => void mem.set(k, v),
        removeItem: (k) => void mem.delete(k),
      },
      persistSession: true,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: { fetch: fetchEspia as unknown as typeof fetch },
  });
  return { supabase, pedidos };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("OPT-05 · la landing no usa la red para decidir el botón", () => {
  it("con rol ADMIN en app_metadata: 0 pedidos y se muestra el acceso al Studio", async () => {
    const { supabase, pedidos } = clienteConSesion({ rol: "ADMIN" }, { nombre_completo: "Gonzalo Salas" });

    const user = await leerUsuarioLanding(supabase as never);

    expect(pedidos).toEqual([]);
    expect(user).toEqual({ id: USER_ID, email: "gonzalo@gozster.test", displayName: "Gonzalo Salas", rol: "ADMIN" });

    vi.spyOn(landingSessionModule, "useLandingSession").mockReturnValue({ user, loading: false });
    const html = renderToStaticMarkup(createElement(HomePage));
    expect(html).toContain("Ir a Coach Studio");
    expect(html).toContain('href="/studio"');
  });

  it("con rol ENTRENADOR en app_metadata: 0 pedidos y el rol sale de los claims", async () => {
    const { supabase, pedidos } = clienteConSesion({ rol: "ENTRENADOR" });

    const user = await leerUsuarioLanding(supabase as never);

    expect(pedidos).toEqual([]);
    expect(user?.rol).toBe("ENTRENADOR");
    // Sin nombre en user_metadata: respaldo existente, la parte local del email.
    expect(user?.displayName).toBe("gonzalo");
  });

  it("sin rol en los claims: un solo pedido de respaldo a perfiles, nunca a /auth/v1/user", async () => {
    const { supabase, pedidos } = clienteConSesion({});

    const user = await leerUsuarioLanding(supabase as never);

    expect(pedidos).toEqual(["/rest/v1/perfiles"]);
    expect(user).toMatchObject({ rol: "ALUMNO", displayName: "Desde Perfiles" });
  });

  it("sin sesión en la cookie: null y sin pedidos", async () => {
    const { supabase, pedidos } = clienteConSesion({ rol: "ADMIN" });
    await supabase.auth.signOut({ scope: "local" });
    pedidos.length = 0;

    expect(await leerUsuarioLanding(supabase as never)).toBeNull();
    expect(pedidos).toEqual([]);
  });
});

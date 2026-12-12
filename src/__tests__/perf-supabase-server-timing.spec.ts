import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// GOZS-1436 (T-03): duración de cada lectura de Supabase en el servidor de Studio.
// Lo que se resuelve antes del primer byte (proxy) va en `Server-Timing`; lo que viaja en streaming,
// en el log de la función con el prefijo fijo `[perf]`.

vi.mock("@supabase/ssr", () => ({ createServerClient: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ getAll: () => [], set: () => {} }) }));

import { createServerClient } from "@supabase/ssr";
import { crearFetchMedido, recursoSupabase } from "@/lib/perf-supabase";
import { createClient } from "@/lib/supabase/server";
import { proxy } from "@/proxy";

const UUID = "5f0c2a8e-1b3d-4e6f-9a7b-0c1d2e3f4a5b";
const BASE = "https://proyecto.supabase.co";

describe("GOZS-1436 · [perf] por lectura a Supabase", () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("recursoSupabase nombra tabla, RPC o Auth sin query ni ids", () => {
    expect(recursoSupabase(`${BASE}/rest/v1/perfiles?select=rol&id=eq.${UUID}`)).toBe("rest:perfiles");
    expect(recursoSupabase(`${BASE}/rest/v1/rpc/dataset_studio`)).toBe("rpc:dataset_studio");
    expect(recursoSupabase(`${BASE}/auth/v1/user`)).toBe("auth:user");
    expect(recursoSupabase(`${BASE}/auth/v1/admin/users/${UUID}`)).toBe("auth:admin");
  });

  it("GIVEN tres lecturas WHEN terminan THEN hay una línea `[perf]` por lectura con su duración en ms", async () => {
    const base = vi.fn(async () => new Response("[]", { status: 200 }));
    const medido = crearFetchMedido("dataset", base as unknown as typeof fetch);
    await medido(`${BASE}/rest/v1/perfiles?id=eq.${UUID}`);
    await medido(`${BASE}/rest/v1/rpc/dataset_studio`, { method: "POST" });
    await medido(new Request(`${BASE}/rest/v1/pagos?limit=50`));

    const lineas = info.mock.calls.map((c) => String(c[0]));
    expect(lineas).toHaveLength(3);
    for (const l of lineas) expect(l).toMatch(/^\[perf\] studio:dataset (rest|rpc):\w+ \d+(\.\d)?ms status=200$/);
    expect(lineas.join("\n")).not.toContain(UUID);
    expect(base).toHaveBeenCalledTimes(3);
  });

  it("si la lectura falla, igual queda la línea y el error se propaga sin cambios", async () => {
    const error = new TypeError("fetch failed");
    const medido = crearFetchMedido("cobros", (async () => {
      throw error;
    }) as unknown as typeof fetch);
    await expect(medido(`${BASE}/rest/v1/pagos`)).rejects.toBe(error);
    expect(String(info.mock.calls[0]![0])).toMatch(/^\[perf\] studio:cobros rest:pagos \d+(\.\d)?ms status=error$/);
  });

  it("createClient({ medir }) le pasa a Supabase el fetch medido; sin `medir` no", async () => {
    vi.mocked(createServerClient).mockReturnValue({} as never);
    await createClient({ medir: "auditoria" });
    const opciones = vi.mocked(createServerClient).mock.calls.at(-1)![2] as { global?: { fetch?: unknown } };
    expect(typeof opciones.global?.fetch).toBe("function");

    await createClient();
    const sinMedir = vi.mocked(createServerClient).mock.calls.at(-1)![2] as { global?: { fetch?: unknown } };
    expect(sinMedir.global).toBeUndefined();
  });
});

describe("GOZS-1436 · Server-Timing en el proxy de Studio", () => {
  beforeEach(() => vi.mocked(createServerClient).mockReset());

  function montar(appMetadata: Record<string, unknown>) {
    const maybeSingle = vi.fn(async () => ({ data: { rol: "ENTRENADOR" }, error: null }));
    vi.mocked(createServerClient).mockReturnValue({
      auth: { getUser: vi.fn(async () => ({ data: { user: { id: UUID, app_metadata: appMetadata } } })) },
      from: vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }) })),
    } as never);
  }

  it("GIVEN /studio con sesión THEN el response trae la duración de Auth y, si se leyó, de perfiles", async () => {
    montar({});
    const res = await proxy(new NextRequest("http://localhost:3000/studio/agenda"));
    const st = res.headers.get("server-timing") ?? "";
    expect(st).toMatch(/sb-auth;dur=\d+(\.\d)?/);
    expect(st).toMatch(/sb-perfiles;dur=\d+(\.\d)?/);
    expect(st).not.toContain(UUID);
  });

  it("con el rol en el claim no hay lectura a perfiles ni entrada para ella", async () => {
    montar({ rol: "ENTRENADOR" });
    const res = await proxy(new NextRequest("http://localhost:3000/studio"));
    const st = res.headers.get("server-timing") ?? "";
    expect(st).toMatch(/sb-auth;dur=/);
    expect(st).not.toContain("sb-perfiles");
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(),
}));

import { createServerClient } from "@supabase/ssr";
import { proxy } from "@/proxy";

// GOZS-1374 · Escenario «sin acceso a la app»: un alumno en BAJA_ADMINISTRATIVA no entra a la
// Athlete App. El claim lo pone el trigger de perfiles.estado_cuenta; el proxy no consulta perfiles.

const run = (pathname: string) => proxy(new NextRequest(`https://gozster.com${pathname}`));
const loc = (res: Response) => {
  const location = res.headers.get("location");
  return location ? new URL(location).pathname + new URL(location).search : null;
};

function sesion(appMetadata: Record<string, unknown>) {
  const getClaims = vi.fn(async () => ({
    data: { claims: { sub: "alumno-1374", app_metadata: appMetadata } },
    error: null,
  }));
  const from = vi.fn();
  vi.mocked(createServerClient).mockReturnValue({ auth: { getClaims, getUser: vi.fn() }, from } as never);
  return { from };
}

describe("GOZS-1374: proxy bloquea la Athlete App a un alumno de baja", () => {
  beforeEach(() => {
    vi.mocked(createServerClient).mockReset();
  });

  it.each(["/athlete", "/athlete/progreso", "/athlete/historial"])(
    "alumno en BAJA_ADMINISTRATIVA en %s → /login?baja=1 sin consultar perfiles",
    async (ruta) => {
      const { from } = sesion({ rol: "ALUMNO", estado_cuenta: "BAJA_ADMINISTRATIVA" });
      const res = await run(ruta);
      expect(res.status).toBe(307);
      expect(loc(res)).toBe("/login?baja=1");
      expect(from).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["reactivado (ACTIVO)", { rol: "ALUMNO", estado_cuenta: "ACTIVO" }],
    ["sin claim (cuenta activa de siempre)", { rol: "ALUMNO" }],
  ])("alumno %s entra a /athlete", async (_n, meta) => {
    const { from } = sesion(meta);
    const res = await run("/athlete");
    expect(res.status).toBe(200);
    expect(loc(res)).toBeNull();
    expect(from).not.toHaveBeenCalled();
  });
});

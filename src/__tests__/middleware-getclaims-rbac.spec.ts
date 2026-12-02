import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@supabase/ssr", () => ({
  createServerClient: vi.fn(),
}));

import { createServerClient } from "@supabase/ssr";
import { middleware } from "@/middleware";

const run = (pathname: string) => middleware(new NextRequest(`https://gozster.com${pathname}`));
const loc = (res: Response) => {
  const location = res.headers.get("location");
  return location ? new URL(location).pathname + new URL(location).search : null;
};

describe("GOZS-1056: middleware zero-downtime con getClaims() + app_metadata.rol", () => {
  beforeEach(() => {
    vi.mocked(createServerClient).mockReset();
  });

  it("usa getClaims() sin llamar getUser() ni perfiles cuando app_metadata.rol es ADMIN o ENTRENADOR (normalizado)", async () => {
    for (const rawRol of ["ADMIN", "ENTRENADOR", " entrenador ", "admin"]) {
      const getClaims = vi.fn(async () => ({
        data: { claims: { sub: "staff-1", app_metadata: { rol: rawRol } } },
        error: null,
      }));
      const getUser = vi.fn();
      const from = vi.fn();

      vi.mocked(createServerClient).mockReturnValue({
        auth: { getClaims, getUser },
        from,
      } as never);

      const res = await run("/studio/agenda");
      expect(res.status).toBe(200);
      expect(loc(res)).toBeNull();
      expect(getClaims).toHaveBeenCalledTimes(1);
      expect(getUser).not.toHaveBeenCalled();
      expect(from).not.toHaveBeenCalled();
    }
  });

  it("rechaza ALUMNO en /studio vía app_metadata.rol con 0 queries a perfiles", async () => {
    const getClaims = vi.fn(async () => ({
      data: { claims: { sub: "alumno-1", app_metadata: { rol: "ALUMNO" } } },
      error: null,
    }));
    const getUser = vi.fn();
    const from = vi.fn();

    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims, getUser },
      from,
    } as never);

    const res = await run("/studio/rutinas");
    expect(res.status).toBe(307);
    expect(loc(res)).toBe("/login?roleMismatch=1");
    expect(getUser).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("doble rol: ADMIN, ENTRENADOR y ALUMNO pasan en /athlete con 0 queries a perfiles", async () => {
    for (const rol of ["ADMIN", "ENTRENADOR", "ALUMNO"]) {
      const getClaims = vi.fn(async () => ({
        data: { claims: { sub: `user-${rol}`, app_metadata: { rol } } },
        error: null,
      }));
      const from = vi.fn();

      vi.mocked(createServerClient).mockReturnValue({
        auth: { getClaims, getUser: vi.fn() },
        from,
      } as never);

      const res = await run("/athlete/progreso");
      expect(res.status).toBe(200);
      expect(loc(res)).toBeNull();
      expect(from).not.toHaveBeenCalled();
    }
  });

  it("bloquea must_change_password=true desde claims.app_metadata en /studio y /athlete sin consultar perfiles", async () => {
    const getClaims = vi.fn(async () => ({
      data: { claims: { sub: "u-temp", app_metadata: { rol: "ADMIN", must_change_password: true } } },
      error: null,
    }));
    const from = vi.fn();

    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims, getUser: vi.fn() },
      from,
    } as never);

    expect(loc(await run("/studio"))).toBe("/login?forceChange=1");
    expect(loc(await run("/athlete"))).toBe("/login?forceChange=1");
    expect(from).not.toHaveBeenCalled();
  });

  it("ignora user_metadata.rol en claims y cae a perfiles.rol si app_metadata.rol está ausente", async () => {
    const getClaims = vi.fn(async () => ({
      data: { claims: { sub: "alumno-spoof", user_metadata: { rol: "ADMIN" }, app_metadata: {} } },
      error: null,
    }));
    const maybeSingle = vi.fn(async () => ({ data: { rol: "ALUMNO" }, error: null }));
    const from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }));

    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims, getUser: vi.fn() },
      from,
    } as never);

    expect(loc(await run("/studio"))).toBe("/login?roleMismatch=1");
    expect(from).toHaveBeenCalledWith("perfiles");
  });

  it("fallback zero-downtime: consulta perfiles.rol SOLO si app_metadata.rol está ausente o vacío", async () => {
    for (const emptyMeta of [undefined, {}, { rol: "" }, { rol: "   " }]) {
      const getClaims = vi.fn(async () => ({
        data: { claims: { sub: "legacy-coach", app_metadata: emptyMeta } },
        error: null,
      }));
      const maybeSingle = vi.fn(async () => ({ data: { rol: "ENTRENADOR" }, error: null }));
      const from = vi.fn(() => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }));

      vi.mocked(createServerClient).mockReturnValue({
        auth: { getClaims, getUser: vi.fn() },
        from,
      } as never);

      const res = await run("/studio");
      expect(res.status).toBe(200);
      expect(from).toHaveBeenCalledWith("perfiles");
    }
  });

  it("fail-closed: sin sesión en getClaims() redirige a /login sin llamar getUser() ni perfiles", async () => {
    const getClaims = vi.fn(async () => ({ data: null, error: null }));
    const getUser = vi.fn();
    const from = vi.fn();

    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims, getUser },
      from,
    } as never);

    expect(loc(await run("/studio"))).toBe("/login?redirectTo=%2Fstudio");
    expect(loc(await run("/athlete"))).toBe("/login?redirectTo=%2Fathlete");
    expect(getUser).not.toHaveBeenCalled();
    expect(from).not.toHaveBeenCalled();
  });

  it("fail-closed: si app_metadata.rol tiene un valor desconocido no consulta perfiles y redirige a /login", async () => {
    const getClaims = vi.fn(async () => ({
      data: { claims: { sub: "u-unknown", app_metadata: { rol: "SUPERADMIN" } } },
      error: null,
    }));
    const from = vi.fn();

    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims, getUser: vi.fn() },
      from,
    } as never);

    expect(loc(await run("/studio"))).toBe("/login?redirectTo=%2Fstudio");
    expect(from).not.toHaveBeenCalled();
  });

  it("fallback defensivo a getUser() cuando getClaims() devuelve error recuperable o lanza excepción", async () => {
    const getClaimsError = vi.fn(async () => ({ data: null, error: { message: "jwks compat" } }));
    const getUser = vi.fn(async () => ({
      data: { user: { id: "coach-fb", app_metadata: { rol: "ENTRENADOR" } } },
    }));
    const from = vi.fn();

    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims: getClaimsError, getUser },
      from,
    } as never);

    const res1 = await run("/studio");
    expect(res1.status).toBe(200);
    expect(getUser).toHaveBeenCalledTimes(1);
    expect(from).not.toHaveBeenCalled();

    const getClaimsThrow = vi.fn(async () => {
      throw new Error("not implemented");
    });
    const getUserNull = vi.fn(async () => ({ data: { user: null } }));
    vi.mocked(createServerClient).mockReturnValue({
      auth: { getClaims: getClaimsThrow, getUser: getUserNull },
      from,
    } as never);

    expect(loc(await run("/studio"))).toBe("/login?redirectTo=%2Fstudio");
    expect(getUserNull).toHaveBeenCalledTimes(1);
  });
});

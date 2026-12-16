/**
 * ADR-007 T10c (GOZS-1565, OPT-10): la versión del catálogo global que usa la caché remota de T07
 * (`'use cache: remote'`, tag `catalogo-ejercicios-global:<version>`) sale de la RPC
 * `version_catalogo_global` (fila de versión), sin `count: "exact"` sobre `ejercicios`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const red = vi.hoisted(() => {
  const estado = {
    rpc: [] as string[],
    conteos: 0,
    respuesta: { data: "g7" as unknown, error: null as unknown },
    tags: [] as string[][],
  };
  const consulta: any = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === "then") {
          return (res: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(res);
        }
        return (...args: unknown[]) => {
          if (prop === "select" && (args[1] as { count?: string } | undefined)?.count === "exact") estado.conteos += 1;
          return consulta;
        };
      },
    },
  );
  const cliente = {
    from: () => consulta,
    rpc: (nombre: string) => {
      estado.rpc.push(nombre);
      return Promise.resolve(estado.respuesta);
    },
  };
  return { estado, cliente };
});

vi.mock("@supabase/supabase-js", () => ({ createClient: () => red.cliente }));
vi.mock("next/cache", () => ({
  cacheLife: () => {},
  cacheTag: (...tags: string[]) => {
    red.estado.tags.push(tags);
  },
}));

import { leerCatalogoGlobal, TAG_CATALOGO_GLOBAL, versionCatalogoGlobal } from "@/lib/catalogo-global-servidor";

beforeEach(() => {
  red.estado.rpc = [];
  red.estado.conteos = 0;
  red.estado.tags = [];
  red.estado.respuesta = { data: "g7", error: null };
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "clave-servicio-test");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GOZS-1565 · versión del catálogo global para la caché remota", () => {
  it("GIVEN la clave de servicio WHEN se pide la versión THEN es la RPC version_catalogo_global y no cuenta la tabla", async () => {
    expect(await versionCatalogoGlobal()).toBe("g7");
    expect(red.estado.rpc).toEqual(["version_catalogo_global"]);
    expect(red.estado.conteos).toBe(0);
  });

  it("GIVEN la versión nueva WHEN se lee el catálogo global THEN el tag de la caché remota es por esa versión", async () => {
    const version = await versionCatalogoGlobal();
    await leerCatalogoGlobal(version!);
    expect(red.estado.tags).toEqual([[TAG_CATALOGO_GLOBAL, `${TAG_CATALOGO_GLOBAL}:g7`]]);
  });

  it("GIVEN la RPC falla o devuelve algo que no es texto THEN no se inventa una versión", async () => {
    red.estado.respuesta = { data: null, error: { message: "sin señal" } };
    await expect(versionCatalogoGlobal()).rejects.toThrow(/ilegible/);
    red.estado.respuesta = { data: 42, error: null };
    await expect(versionCatalogoGlobal()).rejects.toThrow(/ilegible/);
  });

  it("GIVEN sin clave de servicio THEN devuelve null sin llamar a la base", async () => {
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(await versionCatalogoGlobal()).toBeNull();
    expect(red.estado.rpc).toEqual([]);
  });
});

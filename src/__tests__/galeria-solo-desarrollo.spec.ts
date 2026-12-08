import { afterEach, describe, expect, it, vi } from "vitest";

async function cargarConfig(env: string) {
  vi.resetModules();
  vi.stubEnv("NODE_ENV", env);
  return (await import("../../next.config")).default;
}

describe("galería de componentes: ruta solo de desarrollo", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("en desarrollo se reconocen los archivos *.dev.tsx", async () => {
    expect((await cargarConfig("development")).pageExtensions).toContain("dev.tsx");
  });

  it("en producción la extensión dev.tsx no existe, así que la galería no entra al build", async () => {
    expect((await cargarConfig("production")).pageExtensions).not.toContain("dev.tsx");
  });
});

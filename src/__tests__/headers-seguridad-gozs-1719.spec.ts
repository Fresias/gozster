// GOZS-1719 (SEC-07) · headers de seguridad: HSTS con preload e img-src acotado a los orígenes
// que la app usa (Supabase Storage, miniaturas de YouTube y las fotos de la landing).
import { afterEach, describe, expect, it, vi } from "vitest";
import { getYouTubeThumbnailUrl } from "@/lib/youtube";

afterEach(() => {
  vi.unstubAllEnvs();
});

async function headers(env: Record<string, string>): Promise<Map<string, string>> {
  vi.resetModules();
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const cfg = (await import("../../next.config")).default;
  const reglas = (await cfg.headers?.()) ?? [];
  return new Map((reglas[0]?.headers ?? []).map((h) => [h.key, h.value]));
}

async function imgSrc(env: Record<string, string>): Promise<string[]> {
  const csp = (await headers(env)).get("Content-Security-Policy") ?? "";
  const directiva = csp
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith("img-src "));
  return (directiva ?? "").split(/\s+/).slice(1);
}

const PROD = { NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://abcdefghij.supabase.co" };

describe("SEC-07 · headers de seguridad", () => {
  it("GIVEN cualquier ruta WHEN responde THEN manda HSTS de dos años con subdominios y preload", async () => {
    expect((await headers(PROD)).get("Strict-Transport-Security")).toBe(
      "max-age=63072000; includeSubDomains; preload",
    );
  });

  it("GIVEN la CSP WHEN se lee img-src THEN no acepta cualquier https:", async () => {
    const fuentes = await imgSrc(PROD);
    expect(fuentes).not.toContain("https:");
    expect(fuentes).not.toContain("*");
  });

  it("GIVEN la CSP WHEN se lee img-src THEN permite Storage de Supabase, YouTube y las fotos de la landing", async () => {
    const fuentes = await imgSrc(PROD);
    for (const f of [
      "'self'",
      "data:",
      "blob:",
      "https://*.supabase.co",
      "https://abcdefghij.supabase.co",
      "https://img.youtube.com",
      "https://i.ytimg.com",
      "https://images.unsplash.com",
    ]) {
      expect(fuentes).toContain(f);
    }
    expect(fuentes.some((f) => f.startsWith("wss:"))).toBe(false);
  });

  it("GIVEN la miniatura que arma la app WHEN se compara con img-src THEN su origen está permitido", async () => {
    const thumb = getYouTubeThumbnailUrl("https://youtu.be/rT7DgCr-3pg");
    expect(thumb).not.toBeNull();
    expect(await imgSrc(PROD)).toContain(new URL(thumb!).origin);
  });

  it("GIVEN Supabase local por http WHEN se lee img-src THEN incluye ese origen (Storage local)", async () => {
    const fuentes = await imgSrc({ NODE_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" });
    expect(fuentes).toContain("http://localhost:54321");
  });
});

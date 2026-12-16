/**
 * ADR-007 T03 (GOZS-1540) — Escenario trampa para `scripts/check-bundle-budget.mjs`.
 *
 * Verifica la regla anti-silencio compatible con Next.js 16.5 + Turbopack:
 * mide los `<script src="/_next/...js">` únicos de `.next/server/app/studio.html`
 * y valida `.next/diagnostics/analyze/data/studio/analyze.data` con `--require-analyze`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ejecutarChequeoEnDirectorio } from "../../scripts/check-bundle-budget.mjs";

const dirsTemporales: string[] = [];

function crearNextFixture({
  incluirHtml = true,
  scripts = ["static/chunks/a.js"],
  tamanoPorChunkBytes = 100 * 1024,
  omitirChunkEnDisco = false,
  incluirAnalyzeData = true,
  analyzeDataContenido = "route_entry:/studio",
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gozs-bundle-test-"));
  dirsTemporales.push(dir);

  if (incluirHtml) {
    const htmlDir = path.join(dir, "server", "app");
    fs.mkdirSync(htmlDir, { recursive: true });
    const tags = scripts.map((s) => `<script src="/_next/${s}" async></script>`).join("");
    fs.writeFileSync(path.join(htmlDir, "studio.html"), `<!doctype html><html><body>${tags}</body></html>`);
  }

  if (!omitirChunkEnDisco) {
    for (const s of new Set(scripts)) {
      const abs = path.join(dir, s);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, "x".repeat(tamanoPorChunkBytes));
    }
  }

  if (incluirAnalyzeData) {
    const anDir = path.join(dir, "diagnostics", "analyze", "data", "studio");
    fs.mkdirSync(anDir, { recursive: true });
    fs.writeFileSync(path.join(anDir, "analyze.data"), analyzeDataContenido);
  }

  return dir;
}

afterEach(() => {
  while (dirsTemporales.length > 0) {
    const d = dirsTemporales.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe("ADR-007 T03 · check-bundle-budget (Turbopack-aware, anti-silencio)", () => {
  it("pasa cuando el shell HTML y analyze.data existen y están bajo el techo de 1300 KB", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js", "static/chunks/b.js", "static/chunks/a.js"],
      tamanoPorChunkBytes: 400 * 1024,
    });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(true);
    expect(res.resultados[0]?.actualKb).toBe(800);
    expect(res.detalle.studio?.chunks).toBe(2);
  });

  it("ESCENARIO TRAMPA 1: falla explícitamente si falta studio.html", () => {
    const dir = crearNextFixture({ incluirHtml: false });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/studio\.html/i);
  });

  it("ESCENARIO TRAMPA 2: falla si el HTML no contiene ningún <script>", () => {
    const dir = crearNextFixture({ scripts: [] });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/script/i);
  });

  it("ESCENARIO TRAMPA 3: falla si falta un chunk referenciado en disco", () => {
    const dir = crearNextFixture({ omitirChunkEnDisco: true });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/Chunks faltantes/i);
  });

  it("ESCENARIO TRAMPA 4: falla si falta analyze.data con --require-analyze", () => {
    const dir = crearNextFixture({ incluirAnalyzeData: false });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/analyze\.data/i);
  });

  it("ESCENARIO TRAMPA 4b: falla si analyze.data existe pero está vacío con --require-analyze", () => {
    const dir = crearNextFixture({ incluirAnalyzeData: true, analyzeDataContenido: "" });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/analyze\.data/i);
  });

  it("ESCENARIO TRAMPA 5: falla si la suma de chunks excede el techo de 1300 KB", () => {
    const dir = crearNextFixture({ scripts: ["static/chunks/gordo.js"], tamanoPorChunkBytes: 1500 * 1024 });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores[0]).toMatch(/excede presupuesto/i);
  });
});

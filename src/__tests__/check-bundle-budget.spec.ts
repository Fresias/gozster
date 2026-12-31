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

/** `analyze.data` con la cabecera de Turbopack (4 bytes BE + JSON) y los módulos de cada chunk. */
function analyzeDataTurbopack(modulosPorChunk: Record<string, string[]>): Buffer {
  const sources: Array<{ path: string; parent_source_index: number | null }> = [];
  const output_files: Array<{ filename: string }> = [];
  const chunk_parts: Array<{ source_index: number; output_file_index: number; size: number }> = [];
  for (const [chunk, modulos] of Object.entries(modulosPorChunk)) {
    const salida = output_files.push({ filename: `[client-fs]/_next/${chunk}` }) - 1;
    for (const modulo of modulos) {
      const fuente = sources.push({ path: modulo, parent_source_index: null }) - 1;
      chunk_parts.push({ source_index: fuente, output_file_index: salida, size: 10 });
    }
  }
  const json = Buffer.from(JSON.stringify({ schema_version: 1, sources, chunk_parts, output_files }));
  const largo = Buffer.alloc(4);
  largo.writeUInt32BE(json.length, 0);
  return Buffer.concat([largo, json]);
}

function crearNextFixture({
  incluirHtml = true,
  scripts = ["static/chunks/a.js"],
  tamanoPorChunkBytes = 100 * 1024,
  omitirChunkEnDisco = false,
  incluirAnalyzeData = true,
  analyzeDataContenido = undefined as string | Buffer | undefined,
  scriptsNoModule = [] as string[],
  modulosPorChunk = undefined as Record<string, string[]> | undefined,
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gozs-bundle-test-"));
  dirsTemporales.push(dir);

  if (incluirHtml) {
    const htmlDir = path.join(dir, "server", "app");
    fs.mkdirSync(htmlDir, { recursive: true });
    const tags =
      scripts.map((s) => `<script src="/_next/${s}" async></script>`).join("") +
      scriptsNoModule.map((s) => `<script src="/_next/${s}" noModule=""></script>`).join("");
    fs.writeFileSync(path.join(htmlDir, "studio.html"), `<!doctype html><html><body>${tags}</body></html>`);
  }

  if (!omitirChunkEnDisco) {
    for (const s of new Set([...scripts, ...scriptsNoModule])) {
      const abs = path.join(dir, s);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, "x".repeat(tamanoPorChunkBytes));
    }
  }

  if (incluirAnalyzeData) {
    const anDir = path.join(dir, "diagnostics", "analyze", "data", "studio");
    fs.mkdirSync(anDir, { recursive: true });
    const porDefecto = Object.fromEntries(scripts.map((s) => [s, ["[project]/src/app/page.tsx"]]));
    fs.writeFileSync(
      path.join(anDir, "analyze.data"),
      analyzeDataContenido ?? analyzeDataTurbopack(modulosPorChunk ?? porDefecto),
    );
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
  it("pasa cuando el shell HTML y analyze.data existen y están bajo el techo de 853 KB (T07, GOZS-1773)", () => {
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

  it("ESCENARIO TRAMPA 5: falla si la suma de chunks excede el techo de 853 KB", () => {
    const dir = crearNextFixture({ scripts: ["static/chunks/gordo.js"], tamanoPorChunkBytes: 1500 * 1024 });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores[0]).toMatch(/excede presupuesto/i);
  });

  it("GOZS-1545: 860 KB de JS inicial ya no entran (techo T07 de 853 KB desde GOZS-1773, antes 851 y 1300)", () => {
    const dir = crearNextFixture({ scripts: ["static/chunks/c.js"], tamanoPorChunkBytes: 860 * 1024 });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores[0]).toMatch(/860 KB excede presupuesto de 853 KB/);
  });

  it("GOZS-1545: los <script noModule> (polyfills legacy) no cuentan, pero se informan aparte", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      scriptsNoModule: ["static/chunks/polyfill.js"],
      tamanoPorChunkBytes: 500 * 1024,
    });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(true);
    expect(res.resultados[0]?.actualKb).toBe(500);
    expect(res.detalle.studio?.chunks).toBe(1);
    expect(res.detalle.studio?.noModuleKb).toBe(500);
  });

  it("GOZS-1545 TRAMPA: falla si un modal pesado o el SDK/Realtime aparece en un chunk inicial", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js", "static/chunks/b.js"],
      modulosPorChunk: {
        "static/chunks/a.js": ["[project]/src/components/coach/studio-shell.tsx"],
        "static/chunks/b.js": [
          "[project]/src/components/coach/routine-builder/routine-builder-modal.tsx",
          "[project]/node_modules/@supabase/realtime-js/dist/module/RealtimeChannel.js",
        ],
      },
    });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores.join("\n")).toMatch(/'routine-builder' está en el JS inicial/);
    expect(res.errores.join("\n")).toMatch(/'@supabase\/realtime-js' está en el JS inicial/);
  });

  it("GOZS-1770 TRAMPA: el Inicio móvil y el diagnóstico de zona segura no pueden volver al JS inicial", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": [
          "[project]/src/components/coach/studio-shell.tsx",
          "[project]/src/components/coach/inicio/inicio-movil-conectado.tsx",
          "[project]/src/components/coach/armazon/diagnostico-zona-segura.tsx",
        ],
      },
    });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores.join("\n")).toMatch(/'coach\/inicio\/inicio-movil' está en el JS inicial/);
    expect(res.errores.join("\n")).toMatch(/'diagnostico-zona-segura' está en el JS inicial/);
  });

  it("GOZS-1770: diferidos (fuera del shell), el Inicio móvil y el diagnóstico no cuentan", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": ["[project]/src/components/coach/studio-shell.tsx"],
        "static/chunks/movil.js": ["[project]/src/components/coach/inicio/inicio-movil.tsx"],
        "static/chunks/diag.js": ["[project]/src/components/coach/armazon/diagnostico-zona-segura.tsx"],
      },
    });
    expect(ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true }).ok).toBe(true);
  });

  it("GOZS-1773 TRAMPA: el selector de organización, su panel y el servicio multi-org no pueden volver al JS inicial", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": [
          "[project]/src/components/coach/studio-shell.tsx",
          "[project]/src/components/coach/organizacion/selector-organizacion-panel.tsx",
          "[project]/src/services/organizacion-service.ts",
        ],
      },
    });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores.join("\n")).toMatch(/'coach\/organizacion\/selector-organizacion' está en el JS inicial/);
    expect(res.errores.join("\n")).toMatch(/'services\/organizacion-service' está en el JS inicial/);
  });

  it("GOZS-1867 TRAMPA: los modales de Inicio y sus declaraciones diferidas no pueden volver al JS inicial", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": [
          "[project]/src/components/coach/coach-studio-view.tsx",
          "[project]/src/components/coach/inicio/modales-inicio.tsx",
          "[project]/src/components/coach/inicio/diferidos.tsx",
        ],
      },
    });
    const res = ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true });
    expect(res.ok).toBe(false);
    expect(res.errores.join("\n")).toMatch(/'coach\/inicio\/modales-inicio' está en el JS inicial/);
    expect(res.errores.join("\n")).toMatch(/'coach\/inicio\/diferidos' está en el JS inicial/);
  });

  it("GOZS-1867: «Clases de hoy» diferido sí puede estar en el shell (se ve en el primer render de Inicio)", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": [
          "[project]/src/components/coach/inicio/resumen-inicio.tsx",
          "[project]/src/components/coach/inicio/clases-hoy-diferido.tsx",
        ],
        "static/chunks/modales.js": [
          "[project]/src/components/coach/inicio/modales-inicio.tsx",
          "[project]/src/components/coach/inicio/diferidos.tsx",
        ],
      },
    });
    expect(ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true }).ok).toBe(true);
  });

  it("GOZS-1773: el store y los permisos de organización sí pueden estar en el shell (filtran la navegación)", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": [
          "[project]/src/components/coach/studio-shell.tsx",
          "[project]/src/store/use-organizacion.ts",
          "[project]/src/lib/permisos-org.ts",
          "[project]/src/components/coach/organizacion/use-secciones-visibles.ts",
          "[project]/src/components/coach/organizacion/use-cargar-contexto-org.ts",
        ],
        "static/chunks/org.js": ["[project]/src/components/coach/organizacion/selector-organizacion.tsx"],
      },
    });
    expect(ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true }).ok).toBe(true);
  });

  it("GOZS-1545: un modal pesado en un chunk diferido (no listado en el shell) no cuenta", () => {
    const dir = crearNextFixture({
      scripts: ["static/chunks/a.js"],
      modulosPorChunk: {
        "static/chunks/a.js": ["[project]/src/components/coach/studio-shell.tsx"],
        "static/chunks/diferido.js": ["[project]/src/components/coach/studio-sankey-modal.tsx"],
      },
    });
    expect(ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true }).ok).toBe(true);
  });

  it("GOZS-1545 anti-silencio: un analyze.data con formato desconocido falla en vez de aprobar", () => {
    const dir = crearNextFixture({ analyzeDataContenido: "route_entry:/studio" });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/no reconocido/);
  });

  it("GOZS-1545: un shell con solo scripts noModule falla (no hay JS inicial que medir)", () => {
    const dir = crearNextFixture({ scripts: [], scriptsNoModule: ["static/chunks/polyfill.js"] });
    expect(() => ejecutarChequeoEnDirectorio(dir, { requireAnalyze: true })).toThrow(/script/i);
  });
});

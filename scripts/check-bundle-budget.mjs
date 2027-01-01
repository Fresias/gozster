#!/usr/bin/env node
/**
 * ADR-007 T03 (GOZS-1540) — Presupuesto de JS inicial compatible con Next.js 16.5 + Turbopack.
 *
 * - Turbopack no genera `.next/app-build-manifest.json`; mide los chunks `<script src="/_next/...js">`
 *   únicos del shell prerenderizado (`.next/server/app/<ruta>.html`) directamente en disco.
 * - Con `--require-analyze`, exige `.next/diagnostics/analyze/data/<ruta>/analyze.data` no vacío
 *   (generado por `npx next build --analyze`).
 * - Anti-silencio: falla explícitamente si falta el HTML, si hay 0 scripts, si falta algún chunk
 *   en disco, si falta `analyze.data` (cuando se exige) o si se excede el presupuesto.
 * - ADR-007 T07 (GOZS-1545): no cuenta los `<script noModule>` (polyfills legacy de Next, ~110 KB):
 *   un navegador con soporte de módulos ES ni los descarga ni los ejecuta. Se informan aparte.
 * - Cero dependencias externas (Ponytail).
 *
 * Uso:
 *   node scripts/check-bundle-budget.mjs [.next] [--require-analyze]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Presupuesto en KB (sin comprimir, suma de <script> iniciales en el shell prerenderizado).
 *  Línea base medida en `develop @ 3ea6ec60` (2026-12-15): `studio.html` = 1.233 KB (24 chunks).
 *  Fase 2 (T03): 1.300 KB (guardia anti-regresión).
 *  Fase 5 (T07, GOZS-1545): 850 KB sin `noModule` (medido 829 KB; la base equivalente era 1.180 KB
 *  sin el polyfill `noModule` de 110 KB que la medición de T03 sumaba).
 */
export const PRESUPUESTOS_RUTAS_DEFAULT = {
  studio: {
    shellHtml: "studio.html",
    analyzeData: "studio/analyze.data",
    // GOZS-1699: 850 → 851 KB (decisión del PM). La cabecera de Studio no tenía margen en `develop`
    // (850,0 KB) y el ícono de novedades suma +0,4 KB con todo diferido (el `import()` y el hueco).
    // GOZS-1773: 851 → 853 KB. La UI multi-org (GOZS-1769) llevó /studio a 890,2 KB; con el selector, su
    // panel de superadmin y el servicio diferidos queda en 852,3 KB. Lo que sigue en el shell (store
    // `use-organizacion`, `permisos-org` y los hooks de secciones visibles, ~4 KB) filtra la navegación por
    // rol y no se puede diferir sin cambiar el contrato del store.
    limiteKb: 853,
    // GOZS-1545: módulos que no pueden aparecer en los chunks iniciales del shell (con --require-analyze).
    modulosProhibidos: [
      "@supabase/realtime-js",
      "@supabase/supabase-js",
      "routine-builder",
      "studio-sankey",
      "whatsapp-template",
      // GOZS-1770: solo celular / solo dev con ?debug=zona-segura; se cargan con next/dynamic.
      "coach/inicio/inicio-movil",
      "diagnostico-zona-segura",
      // GOZS-1773: multi-org que no se usa en el primer render (selector, panel del superadmin, servicio, Equipo).
      "coach/organizacion/selector-organizacion",
      "services/organizacion-service",
      "coach/organizacion/equipo-studio",
      // GOZS-1867: contenedor de los modales de Inicio (todos cerrados en el primer render); va con next/dynamic.
      // Sus declaraciones diferidas (`inicio/diferidos`) tampoco: «Clases de hoy» está en `clases-hoy-diferido`.
      "coach/inicio/modales-inicio",
      "coach/inicio/diferidos",
    ],
  },
};

const RE_SCRIPT_NEXT = /<script[^>]+src=["'](\/_next\/[^"']+\.js)(?:\?[^"']*)?["'][^>]*>/g;
const esNoModule = (tag) => /\snomodule(?:[\s=>]|$)/i.test(tag);

/** Scripts iniciales (módulos ES): sin los `noModule`, que los navegadores modernos no descargan. */
export function extraerScriptsDesdeHtml(html) {
  const matches = [...String(html).matchAll(RE_SCRIPT_NEXT)].filter((m) => !esNoModule(m[0]));
  return [...new Set(matches.map((m) => m[1]))];
}

/** Scripts `noModule` (solo navegadores sin módulos ES): se informan, no cuentan. */
export function extraerScriptsNoModule(html) {
  const matches = [...String(html).matchAll(RE_SCRIPT_NEXT)].filter((m) => esNoModule(m[0]));
  return [...new Set(matches.map((m) => m[1]))];
}

export function medirRutaDesdeShellHtml(nextDir, configRuta) {
  const shellPath = path.join(nextDir, "server", "app", configRuta.shellHtml);
  if (!fs.existsSync(shellPath)) {
    throw new Error(
      `No existe el shell prerenderizado '${shellPath}'. Ejecutar 'npx next build --analyze' antes del chequeo.`,
    );
  }

  const html = fs.readFileSync(shellPath, "utf8");
  const scripts = extraerScriptsDesdeHtml(html);
  if (scripts.length === 0) {
    throw new Error(`El shell '${configRuta.shellHtml}' no referencia ningún <script src="/_next/...js">.`);
  }

  let bytes = 0;
  const faltantes = [];
  for (const src of scripts) {
    const rel = src.replace(/^\/_next\//, "");
    const abs = path.join(nextDir, rel);
    if (!fs.existsSync(abs)) {
      faltantes.push(rel);
      continue;
    }
    bytes += fs.statSync(abs).size;
  }

  if (faltantes.length > 0) {
    throw new Error(`Chunks faltantes para '${configRuta.shellHtml}': ${faltantes.join(", ")}`);
  }
  if (bytes <= 0) {
    throw new Error(`Medición inválida (0 bytes) para '${configRuta.shellHtml}'.`);
  }

  let bytesNoModule = 0;
  for (const src of extraerScriptsNoModule(html)) {
    const abs = path.join(nextDir, src.replace(/^\/_next\//, ""));
    if (fs.existsSync(abs)) bytesNoModule += fs.statSync(abs).size;
  }

  return {
    chunks: scripts.length,
    bytes,
    actualKb: Math.round((bytes / 1024) * 10) / 10,
    noModuleKb: Math.round((bytesNoModule / 1024) * 10) / 10,
  };
}

export function verificarAnalyzeData(nextDir, configRuta) {
  const analyzePath = path.join(nextDir, "diagnostics", "analyze", "data", configRuta.analyzeData);
  if (!fs.existsSync(analyzePath) || fs.statSync(analyzePath).size <= 0) {
    throw new Error(
      `Falta el reporte de 'next build --analyze': '${analyzePath}' no existe o está vacío.`,
    );
  }
  return analyzePath;
}

/**
 * Lee la cabecera de `analyze.data` (Turbopack: 4 bytes big-endian con el largo + JSON) y devuelve
 * las rutas de los módulos fuente presentes en los chunks iniciales del shell. Falla si el formato no
 * se reconoce (anti-silencio: un cambio de Next no puede apagar el chequeo sin avisar).
 */
export function modulosEnChunksIniciales(nextDir, configRuta, scriptsIniciales) {
  const analyzePath = verificarAnalyzeData(nextDir, configRuta);
  const buf = fs.readFileSync(analyzePath);
  let cabecera;
  try {
    const largo = buf.readUInt32BE(0);
    cabecera = JSON.parse(buf.subarray(4, 4 + largo).toString("utf8"));
  } catch {
    throw new Error(`Formato de '${analyzePath}' no reconocido: no se pueden verificar módulos prohibidos.`);
  }
  const { sources, chunk_parts: partes, output_files: salidas } = cabecera ?? {};
  if (!Array.isArray(sources) || !Array.isArray(partes) || !Array.isArray(salidas)) {
    throw new Error(`Formato de '${analyzePath}' no reconocido: faltan sources/chunk_parts/output_files.`);
  }
  const iniciales = new Set(scriptsIniciales.map((src) => src.replace(/^\/_next\//, "")));
  const indices = new Set();
  salidas.forEach((o, i) => {
    const nombre = String(o?.filename ?? "").replace(/^\[[^\]]+\]\/(?:_next\/|\.next\/)?/, "");
    if (iniciales.has(nombre)) indices.add(i);
  });
  if (indices.size === 0) {
    throw new Error(`'${analyzePath}' no describe ningún chunk inicial de '${configRuta.shellHtml}'.`);
  }
  const rutaCompleta = (i) => {
    const partesRuta = [];
    for (let s = sources[i], guardia = 0; s && guardia < 100; guardia++) {
      partesRuta.unshift(s.path);
      s = s.parent_source_index == null ? null : sources[s.parent_source_index];
    }
    return partesRuta.join("/").replace(/\/+/g, "/");
  };
  const modulos = new Set();
  for (const parte of partes) {
    if (indices.has(parte.output_file_index)) modulos.add(rutaCompleta(parte.source_index));
  }
  return [...modulos];
}

export function evaluarPresupuestoBundle(medicionesKb, presupuestos = PRESUPUESTOS_RUTAS_DEFAULT) {
  const errores = [];
  const resultados = [];

  for (const [nombre, cfg] of Object.entries(presupuestos)) {
    const actualKb = medicionesKb?.[nombre];
    if (typeof actualKb !== "number" || !Number.isFinite(actualKb) || actualKb <= 0) {
      errores.push(`${nombre}: medición faltante o inválida (${String(actualKb)})`);
      continue;
    }
    const ok = actualKb <= cfg.limiteKb;
    resultados.push({ ruta: nombre, actualKb, limiteKb: cfg.limiteKb, ok });
    if (!ok) {
      errores.push(
        `${nombre}: ${actualKb} KB excede presupuesto de ${cfg.limiteKb} KB (+${(actualKb - cfg.limiteKb).toFixed(1)} KB)`,
      );
    }
  }

  return { ok: errores.length === 0, resultados, errores };
}

export function ejecutarChequeoEnDirectorio(
  nextDir,
  { presupuestos = PRESUPUESTOS_RUTAS_DEFAULT, requireAnalyze = false } = {},
) {
  const mediciones = {};
  const detalle = {};

  const prohibidos = [];
  for (const [nombre, cfg] of Object.entries(presupuestos)) {
    if (requireAnalyze) {
      verificarAnalyzeData(nextDir, cfg);
    }
    const m = medirRutaDesdeShellHtml(nextDir, cfg);
    mediciones[nombre] = m.actualKb;
    detalle[nombre] = m;
    if (requireAnalyze && Array.isArray(cfg.modulosProhibidos) && cfg.modulosProhibidos.length > 0) {
      const html = fs.readFileSync(path.join(nextDir, "server", "app", cfg.shellHtml), "utf8");
      const modulos = modulosEnChunksIniciales(nextDir, cfg, extraerScriptsDesdeHtml(html));
      for (const patron of cfg.modulosProhibidos) {
        const hallado = modulos.find((ruta) => ruta.includes(patron));
        if (hallado) prohibidos.push(`${nombre}: '${patron}' está en el JS inicial (${hallado})`);
      }
    }
  }

  const evalRes = evaluarPresupuestoBundle(mediciones, presupuestos);
  const errores = [...evalRes.errores, ...prohibidos];
  return { ...evalRes, ok: errores.length === 0, errores, detalle };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const requireAnalyze = args.includes("--require-analyze");
  const posArg = args.find((a) => !a.startsWith("--"));
  const nextDir = path.resolve(posArg ?? ".next");

  try {
    const res = ejecutarChequeoEnDirectorio(nextDir, { requireAnalyze });
    for (const r of res.resultados) {
      const marca = r.ok ? "OK" : "EXCEDIDO";
      const chunks = res.detalle[r.ruta]?.chunks ?? 0;
      console.log(
        `bundle-budget [${marca}] /${r.ruta}: ${r.actualKb} KB / ${r.limiteKb} KB (${chunks} chunks; noModule excluido: ${res.detalle[r.ruta]?.noModuleKb ?? 0} KB)`,
      );
    }
    if (!res.ok) {
      for (const e of res.errores) console.error(`bundle-budget ERROR: ${e}`);
      process.exit(1);
    }
  } catch (err) {
    console.error(`bundle-budget FATAL: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

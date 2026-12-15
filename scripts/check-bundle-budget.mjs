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
 *  Fase 5 (T07): bajar a 850 KB (< 750 KB ideal).
 */
export const PRESUPUESTOS_RUTAS_DEFAULT = {
  studio: {
    shellHtml: "studio.html",
    analyzeData: "studio/analyze.data",
    limiteKb: 1300,
  },
};

export function extraerScriptsDesdeHtml(html) {
  const matches = [...String(html).matchAll(/<script[^>]+src=["'](\/_next\/[^"']+\.js)(?:\?[^"']*)?["']/g)];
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

  return {
    chunks: scripts.length,
    bytes,
    actualKb: Math.round((bytes / 1024) * 10) / 10,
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

  for (const [nombre, cfg] of Object.entries(presupuestos)) {
    if (requireAnalyze) {
      verificarAnalyzeData(nextDir, cfg);
    }
    const m = medirRutaDesdeShellHtml(nextDir, cfg);
    mediciones[nombre] = m.actualKb;
    detalle[nombre] = m;
  }

  const evalRes = evaluarPresupuestoBundle(mediciones, presupuestos);
  return { ...evalRes, detalle };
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
        `bundle-budget [${marca}] /${r.ruta}: ${r.actualKb} KB / ${r.limiteKb} KB (${chunks} chunks)`,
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

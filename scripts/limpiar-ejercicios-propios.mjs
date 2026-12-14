#!/usr/bin/env node
// ============================================================================
// GOZS-1522 · Limpiar los ejercicios creados por usuarios
//
//   node scripts/limpiar-ejercicios-propios.mjs --destino-ref <ref> [--aplicar]
//
// Requiere SUPABASE_DB_URL (base destino) y psql en el PATH. Herramienta descartable: la corre
// .github/workflows/limpiar-ejercicios-propios.yml. Dry-run por defecto (ROLLBACK); --aplicar
// (COMMIT) solo con el OK escrito de Gabriel en GOZS-1522. La lógica está en
// scripts/limpiar-ejercicios-propios.sql; el reporte enmascara los emails (logs públicos).
// ============================================================================

import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { entornoPg, refDeUrl } from "./restaurar-rutinas-respaldo.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
export const RUTA_SQL_LIMPIAR = path.join(DIR, "limpiar-ejercicios-propios.sql");

/** SQL completo de una corrida: una transacción que termina en ROLLBACK salvo `aplicar`. */
export function armarCorrida(sqlLimpiar, aplicar) {
  return [
    "BEGIN;",
    sqlLimpiar,
    "SELECT seccion, detalle FROM le_reporte ORDER BY orden, clave, detalle;",
    aplicar ? "COMMIT;" : "ROLLBACK;",
    "",
  ].join("\n");
}

/**
 * `--reemplazos` sigue aceptado (el workflow todavía lo pasa) pero solo vacío: desde la decisión de
 * Gabriel del 2026-12-14 no hay reemplazos por el catálogo.
 * @param {string} texto
 */
export function validarReemplazos(texto) {
  if ((texto ?? "").trim() !== "") {
    throw new Error("--reemplazos ya no se usa (GOZS-1522: los ejercicios propios se borran sin reemplazo); dejalo vacío.");
  }
}

function leerArgs(argv) {
  const args = { destinoRef: null, aplicar: false, reemplazos: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--aplicar") args.aplicar = true;
    else if (a === "--destino-ref") args.destinoRef = argv[++i];
    else if (a === "--reemplazos") args.reemplazos = argv[++i] ?? "";
    else throw new Error(`Argumento desconocido: ${a}`);
  }
  return args;
}

async function main() {
  const args = leerArgs(process.argv.slice(2));
  const url = process.env.SUPABASE_DB_URL;
  if (!args.destinoRef || !url) {
    console.error("Uso: SUPABASE_DB_URL=... node scripts/limpiar-ejercicios-propios.mjs --destino-ref <ref> [--aplicar]");
    process.exit(2);
  }
  const ref = refDeUrl(url);
  if (ref !== args.destinoRef) {
    console.error(`ERROR: SUPABASE_DB_URL apunta a ${ref ?? "un proyecto desconocido"}, no a ${args.destinoRef}. No se toca nada.`);
    process.exit(1);
  }
  validarReemplazos(args.reemplazos);
  console.log(`Destino: ${ref} · modo: ${args.aplicar ? "EJECUCIÓN REAL (COMMIT)" : "dry-run (ROLLBACK)"}`);

  const dir = await mkdtemp(path.join(tmpdir(), "gozs-1522-"));
  try {
    const archivo = path.join(dir, "corrida.sql");
    await writeFile(archivo, armarCorrida(await readFile(RUTA_SQL_LIMPIAR, "utf8"), args.aplicar), { mode: 0o600 });
    const r = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-P", "pager=off", "-f", archivo], {
      env: { ...process.env, ...entornoPg(url), SUPABASE_DB_URL: "" },
      stdio: "inherit",
    });
    if (r.status !== 0) {
      console.error(`ERROR: psql terminó con código ${r.status}; la transacción no se confirmó.`);
      process.exit(r.status ?? 1);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

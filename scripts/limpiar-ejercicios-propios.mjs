#!/usr/bin/env node
// ============================================================================
// GOZS-1522 · Limpiar los ejercicios creados por usuarios
//
//   node scripts/limpiar-ejercicios-propios.mjs --destino-ref <ref> [--aplicar]
//        [--reemplazos <propio_id>=<catalogo_id>,...]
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

const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Parsea `propio=catalogo,propio=catalogo`. Solo acepta UUID, así que se pueden escribir en el SQL.
 * @param {string} texto
 * @returns {{ propio: string, catalogo: string }[]}
 */
export function parsearReemplazos(texto) {
  return (texto ?? "")
    .split(",")
    .map((par) => par.trim().toLowerCase())
    .filter(Boolean)
    .map((par) => {
      const [propio, catalogo, ...resto] = par.split("=").map((s) => s.trim());
      if (resto.length || !RE_UUID.test(propio ?? "") || !RE_UUID.test(catalogo ?? "")) {
        throw new Error(`Reemplazo inválido: "${par}" (formato <propio_id>=<catalogo_id>)`);
      }
      return { propio, catalogo };
    });
}

/** SQL completo de una corrida: una transacción que termina en ROLLBACK salvo `aplicar`. */
export function armarCorrida(reemplazos, sqlLimpiar, aplicar) {
  const valores = reemplazos.map((r) => `('${r.propio}'::uuid, '${r.catalogo}'::uuid)`).join(", ");
  return [
    "BEGIN;",
    "CREATE TEMP TABLE le_reemplazos (propio_id uuid PRIMARY KEY, catalogo_id uuid NOT NULL) ON COMMIT DROP;",
    valores ? `INSERT INTO le_reemplazos VALUES ${valores};` : "",
    sqlLimpiar,
    "SELECT seccion, detalle FROM le_reporte ORDER BY orden, clave, detalle;",
    aplicar ? "COMMIT;" : "ROLLBACK;",
    "",
  ].join("\n");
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
    console.error("Uso: SUPABASE_DB_URL=... node scripts/limpiar-ejercicios-propios.mjs --destino-ref <ref> [--aplicar] [--reemplazos a=b,c=d]");
    process.exit(2);
  }
  const ref = refDeUrl(url);
  if (ref !== args.destinoRef) {
    console.error(`ERROR: SUPABASE_DB_URL apunta a ${ref ?? "un proyecto desconocido"}, no a ${args.destinoRef}. No se toca nada.`);
    process.exit(1);
  }
  const reemplazos = parsearReemplazos(args.reemplazos);
  console.log(`Destino: ${ref} · modo: ${args.aplicar ? "EJECUCIÓN REAL (COMMIT)" : "dry-run (ROLLBACK)"} · reemplazos indicados: ${reemplazos.length}`);

  const dir = await mkdtemp(path.join(tmpdir(), "gozs-1522-"));
  try {
    const archivo = path.join(dir, "corrida.sql");
    await writeFile(archivo, armarCorrida(reemplazos, await readFile(RUTA_SQL_LIMPIAR, "utf8"), args.aplicar), { mode: 0o600 });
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

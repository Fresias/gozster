#!/usr/bin/env node
// Backup of the repo telemetry store (`<git-common-dir>/harness/telemetry`), which lives only on this machine.
// Copies the records the measurements read (the top-level *.jsonl: events, gate-runs, ship-runs) gzipped into a
// timestamped snapshot with a manifest (bytes, lines and sha256 of each original), and keeps the last N snapshots.
// Per-session state files (flags, breakers, usage snapshots) and gate logs are not records and do not travel.
//
//   node harness-kit/core/scripts/harness-telemetry-backup.mjs [--dest <dir>] [--if-older <hours>] [--keep <n>] [--json]
//
// Destination: --dest, else HARNESS_TELEMETRY_BACKUP_DIR, else ~/.harness/backups/<repo>/ (same machine: it only
// protects against losing the clone; point HARNESS_TELEMETRY_BACKUP_DIR at a synced folder to protect the data).
// harness-ship runs it with --if-older 24 at the end of every invocation (HARNESS_TELEMETRY_BACKUP=0 turns it off).

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { createGzip } from "node:zlib";
import { resolveTelemetryDir } from "../guard/telemetry.mjs";

export const SNAPSHOT_RE = /^telemetry-(\d{8}T\d{6}Z)$/;
export const DEFAULT_KEEP = 14;

function stamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

function stampToMs(s) {
  const m = s.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : NaN;
}

/** Default destination: outside the clone, one folder per repo store. */
export function defaultDest(sourceDir, env = process.env) {
  if (env.HARNESS_TELEMETRY_BACKUP_DIR) return path.resolve(env.HARNESS_TELEMETRY_BACKUP_DIR);
  // <...>/<repo>.git/harness/telemetry or <repo>/.git/harness/telemetry → <repo>
  const store = path.resolve(sourceDir, "..", "..");
  const name = path.basename(store) === ".git" ? path.basename(path.dirname(store)) : path.basename(store).replace(/\.git$/, "");
  return path.join(os.homedir(), ".harness", "backups", name || "repo");
}

/** Complete snapshots in `dest` (with manifest), oldest first. */
export function listSnapshots(dest) {
  if (!existsSync(dest)) return [];
  return readdirSync(dest)
    .filter((n) => SNAPSHOT_RE.test(n) && existsSync(path.join(dest, n, "manifest.json")))
    .sort()
    .map((n) => ({ name: n, dir: path.join(dest, n), ms: stampToMs(n.match(SNAPSHOT_RE)[1]) }));
}

async function gzipWithDigest(src, dest) {
  const hash = createHash("sha256");
  let bytes = 0;
  let lines = 0;
  const tap = new Transform({
    transform(chunk, _enc, cb) {
      hash.update(chunk);
      bytes += chunk.length;
      for (const b of chunk) if (b === 10) lines++;
      cb(null, chunk);
    },
  });
  await pipeline(createReadStream(src), tap, createGzip(), createWriteStream(dest));
  return { bytes, lines, sha256: hash.digest("hex") };
}

/**
 * Takes one snapshot. Written to a hidden temp folder and renamed at the end, so an interrupted run never leaves a
 * snapshot that looks complete.
 * @param {{ source?: string, dest?: string, ifOlderHours?: number, keep?: number, now?: Date, env?: object }} opts
 */
export async function backupTelemetry(opts = {}) {
  const env = opts.env || process.env;
  const source = path.resolve(opts.source || resolveTelemetryDir(process.cwd()));
  const dest = path.resolve(opts.dest || defaultDest(source, env));
  const now = opts.now || new Date();
  const keep = Number.isInteger(opts.keep) && opts.keep > 0 ? opts.keep : DEFAULT_KEEP;
  const base = { source, dest };
  if (!existsSync(source)) return { ...base, status: "no-source" };
  const files = readdirSync(source).filter((n) => n.endsWith(".jsonl") && statSync(path.join(source, n)).isFile()).sort();
  if (!files.length) return { ...base, status: "empty" };

  const previous = listSnapshots(dest);
  const last = previous.at(-1);
  if (last && Number.isFinite(opts.ifOlderHours) && now.getTime() - last.ms < opts.ifOlderHours * 3600e3) {
    return { ...base, status: "fresh", last: last.name };
  }

  const name = `telemetry-${stamp(now)}`;
  const finalDir = path.join(dest, name);
  if (existsSync(finalDir)) return { ...base, status: "fresh", last: name };
  const tmpDir = path.join(dest, `.${name}.tmp`);
  rmSync(tmpDir, { recursive: true, force: true });
  mkdirSync(tmpDir, { recursive: true });
  const manifest = { v: 1, created: now.toISOString(), source, host: os.hostname(), files: [] };
  try {
    for (const f of files) {
      const digest = await gzipWithDigest(path.join(source, f), path.join(tmpDir, `${f}.gz`));
      manifest.files.push({ name: f, gz: `${f}.gz`, ...digest });
    }
    writeFileSync(path.join(tmpDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
    renameSync(tmpDir, finalDir);
  } catch (err) {
    rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  const pruned = [];
  const all = listSnapshots(dest);
  for (const s of all.slice(0, Math.max(0, all.length - keep))) {
    rmSync(s.dir, { recursive: true, force: true });
    pruned.push(s.name);
  }
  return { ...base, status: "written", snapshot: finalDir, files: manifest.files, pruned };
}

function parseArgs(argv) {
  const out = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") out.json = true;
    else if (a === "--dest") out.dest = argv[++i];
    else if (a === "--source") out.source = argv[++i];
    else if (a === "--if-older") out.ifOlderHours = Number(argv[++i]);
    else if (a === "--keep") out.keep = Number(argv[++i]);
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`argumento desconocido: ${a}`);
  }
  if (out.ifOlderHours !== undefined && !(out.ifOlderHours >= 0)) throw new Error("--if-older espera horas (número ≥ 0)");
  if (out.keep !== undefined && !(Number.isInteger(out.keep) && out.keep > 0)) throw new Error("--keep espera un entero ≥ 1");
  return out;
}

const USAGE = `harness-telemetry-backup — respaldo del almacén de telemetría del repo
  --dest <dir>        Destino (o HARNESS_TELEMETRY_BACKUP_DIR; por defecto ~/.harness/backups/<repo>/)
  --if-older <horas>  No hace nada si la última instantánea es más nueva
  --keep <n>          Instantáneas que se conservan (${DEFAULT_KEEP} por defecto)
  --source <dir>      Almacén (por defecto <git-common-dir>/harness/telemetry)
  --json              Resultado en JSON`;

async function cli(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\n${USAGE}\n`);
    return 2;
  }
  if (args.help) {
    process.stdout.write(`${USAGE}\n`);
    return 0;
  }
  const r = await backupTelemetry(args);
  if (args.json) process.stdout.write(JSON.stringify(r) + "\n");
  else if (r.status === "written") {
    const bytes = r.files.reduce((n, f) => n + f.bytes, 0);
    process.stdout.write(`Respaldo: ${r.snapshot} (${r.files.length} archivos, ${bytes} bytes sin comprimir${r.pruned.length ? `, ${r.pruned.length} viejas borradas` : ""})\n`);
    if (!process.env.HARNESS_TELEMETRY_BACKUP_DIR && !args.dest) {
      process.stdout.write("Aviso: el destino está en esta misma máquina; HARNESS_TELEMETRY_BACKUP_DIR puede apuntar a una carpeta sincronizada.\n");
    }
  } else process.stdout.write(`Sin respaldo nuevo: ${r.status}${r.last ? ` (última ${r.last})` : ""}\n`);
  return 0;
}

/** Manifest of a snapshot (files, bytes, lines and sha256 of each original). */
export function readManifest(snapshotDir) {
  return JSON.parse(readFileSync(path.join(snapshotDir, "manifest.json"), "utf8"));
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  cli(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`harness-telemetry-backup: ${err?.message || err}\n`);
      process.exit(1);
    },
  );
}

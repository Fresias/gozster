#!/usr/bin/env node
// Schedule ONE Multica wakeup that retries a command later (harness-ship calls it after a gate without verdict: exit 75 or 124).
//
// Usage:
//   node harness-kit/adapters/multica/scripts/multica-retry.mjs --issue <ISSUE> --branch <rama>
//       [--after 10m] [--reason no-slot|deadline] [--command "<comando>"] [--fallback "<comando con argumentos>"] [--json]
//
// It runs: "$MULTICA_CLI_PATH" issue wakeup create <ISSUE> --kind at --after <after> --instruction "<texto>" --output table
// Always exits 0 (2 only for wrong usage): without the CLI or the issue it says so and the caller goes on.
// With --json the last line is { "scheduled": true, "id": "..." } or { "scheduled": false, "reason": "..." }.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_AFTER = "10m";
export const DEFAULT_COMMAND = "node harness-kit/core/scripts/harness-ship.mjs";
const CLI_TIMEOUT_MS = 30_000;

const REASONS = {
  "no-slot": "el intento anterior no tuvo turno (código 75): el gate no llegó a correr",
  deadline: "el intento anterior se cortó por plazo (código 124): no hubo veredicto",
};

export function printHelp() {
  return [
    "multica-retry — programa UN wakeup de Multica que reintenta un comando más tarde",
    "",
    "Uso:",
    "  node harness-kit/adapters/multica/scripts/multica-retry.mjs --issue <ISSUE> --branch <rama>",
    "      [--after 10m] [--reason no-slot|deadline] [--command \"<comando>\"] [--fallback \"<comando>\"] [--json]",
    "",
    "  --issue     Issue de Multica que se despierta (ej. GOZS-123)",
    "  --branch    Rama donde se reintenta",
    "  --after     Demora del wakeup (por defecto 10m)",
    "  --reason    Por qué se reintenta: no-slot (75) o deadline (124)",
    "  --command   Comando a reintentar sin argumentos (por defecto harness-ship)",
    "  --fallback  Línea completa por si el comando pide argumentos al despertar",
    "  --json      Última línea en JSON: { scheduled, id } o { scheduled: false, reason }",
  ].join("\n");
}

export function parseArgs(argv) {
  const opts = { issue: "", branch: "", after: DEFAULT_AFTER, reason: "", command: DEFAULT_COMMAND, fallback: "", json: false, help: false, error: "" };
  const valued = { "--issue": "issue", "--branch": "branch", "--after": "after", "--reason": "reason", "--command": "command", "--fallback": "fallback" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--json") opts.json = true;
    else if (valued[a]) {
      const value = argv[++i];
      if (value === undefined) {
        opts.error = `Falta el valor de ${a}.`;
        return opts;
      }
      opts[valued[a]] = value;
    } else {
      opts.error = `Argumento desconocido: ${a}`;
      return opts;
    }
  }
  if (!/^\d+[smh]$/.test(opts.after)) opts.error = `--after "${opts.after}" no es una demora válida (ej. 10m, 90s, 1h).`;
  return opts;
}

/** What the woken agent has to do, in one paragraph. */
export function retryInstruction({ branch, command = DEFAULT_COMMAND, reason = "", fallback = "" }) {
  const why = REASONS[reason] || "el intento anterior no dio veredicto";
  return [
    `Reintento programado por el arnés: ${why}.`,
    // Plain text on purpose (no backticks or double quotes): it travels as one CLI argument on every shell.
    `En la rama ${branch} corré: ${command} (SIN argumentos: los toma de .harness/ship.json).`,
    "No cambies código, no hagas commits y no crees otro wakeup: si hace falta otro reintento, ese comando lo programa solo.",
    fallback ? `Solo si pide argumentos (no está .harness/ship.json en este checkout), usá: ${fallback}` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Wakeup id from the table the CLI prints: a UUID, else an `id` column or field, else null. */
export function wakeupId(output) {
  const text = String(output || "");
  const uuid = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.exec(text);
  if (uuid) return uuid[0];
  const field = /\bid\b["']?\s*[:=]\s*["']?([\w-]{4,})/i.exec(text);
  if (field) return field[1];
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/^[-+|=\s]+$/.test(l));
  const header = rows.findIndex((l) => /^\|?\s*id\b/i.test(l));
  if (header >= 0 && rows[header + 1]) {
    const cell = rows[header + 1].replace(/^\|/, "").trim().split(/\s*\|\s*|\s{2,}|\t/)[0];
    if (/^[\w-]{4,}$/.test(cell)) return cell;
  }
  return null;
}

/**
 * @param {ReturnType<typeof parseArgs>} opts
 * @param {{ env?: NodeJS.ProcessEnv, spawn?: typeof spawnSync }} [deps]
 * @returns {{ scheduled: boolean, id?: string | null, after?: string, reason?: string }}
 */
export function scheduleWakeup(opts, deps = {}) {
  const env = deps.env || process.env;
  const spawn = deps.spawn || spawnSync;
  if (!/^[A-Z][A-Z0-9]*-\d+$/.test(opts.issue)) {
    return { scheduled: false, reason: `sin issue de Multica válida (recibí "${opts.issue}"): no hay a quién despertar` };
  }
  if (!opts.branch) return { scheduled: false, reason: "sin rama: no se puede decir dónde reintentar" };
  const cli = typeof env.MULTICA_CLI_PATH === "string" ? env.MULTICA_CLI_PATH.trim() : "";
  if (!cli) return { scheduled: false, reason: "no hay CLI de Multica en esta sesión (MULTICA_CLI_PATH sin definir)" };
  const args = ["issue", "wakeup", "create", opts.issue, "--kind", "at", "--after", opts.after, "--instruction", retryInstruction(opts), "--output", "table"];
  const options = { encoding: "utf8", timeout: CLI_TIMEOUT_MS, windowsHide: true, env };
  let res;
  try {
    // Same convention as the other wrappers of this adapter: a .mjs/.js path runs with node, a .cmd shim through the shell.
    if (/\.(mjs|cjs|js)$/i.test(cli)) res = spawn(process.execPath, [cli, ...args], options);
    else if (process.platform === "win32" && /\.(cmd|bat)$/i.test(cli)) {
      res = spawn(`"${cli}" ${args.map((a) => `"${String(a).replace(/"/g, "'")}"`).join(" ")}`, [], { ...options, shell: true });
    } else res = spawn(cli, args, options);
  } catch (e) {
    return { scheduled: false, reason: `la CLI de Multica no se pudo ejecutar (${e?.message || e})` };
  }
  if (res.error) return { scheduled: false, reason: `la CLI de Multica no se pudo ejecutar (${res.error.code || res.error.message})` };
  if (res.status !== 0) {
    const detail = String(res.stderr || res.stdout || "").trim().split(/\r?\n/).slice(-2).join(" ").slice(0, 300);
    return { scheduled: false, reason: `la CLI de Multica rechazó el wakeup (código ${res.status}): ${detail || "sin salida"}` };
  }
  return { scheduled: true, id: wakeupId(res.stdout), after: opts.after };
}

export function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const opts = parseArgs(argv);
  if (opts.help) {
    log(printHelp());
    return 0;
  }
  if (opts.error) {
    err(`ERROR: ${opts.error}\nReintentá con: node harness-kit/adapters/multica/scripts/multica-retry.mjs --issue <ISSUE> --branch <rama> [--after 10m] [--json]`);
    return 2;
  }
  const result = scheduleWakeup(opts, deps);
  if (opts.json) log(JSON.stringify(result));
  else if (result.scheduled) log(`[multica-retry] Wakeup ${result.id || "(sin id legible)"} programado en ${result.after} para ${opts.issue} (rama ${opts.branch}).`);
  else log(`[multica-retry] No se programó el reintento: ${result.reason}.`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}

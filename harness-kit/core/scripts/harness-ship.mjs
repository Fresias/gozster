#!/usr/bin/env node
// Opens or updates the PR in one call: lesson -> commit -> gate (seal) -> --pr-block in body -> push -> gh pr create/edit.
//
// Usage:
//   node harness-kit/core/scripts/harness-ship.mjs --lesson "<texto>" --title "<título>" --body-file <ruta>
//       [--base <rama>] [--draft] [--issue GOZS-n] [--allow-second-pr] [--all]
//   node harness-kit/core/scripts/harness-ship.mjs          (retry: reuses the arguments saved in .harness/ship.json)
//
// L-005:
//   - The first run saves --title, --lesson, --body-file, --base and --issue in .harness/ship.json (per branch); a
//     later run without them reuses them. --title is optional when the branch already has an open PR.
//   - Pre-flight before the lesson commit and before a gate turn is taken: branch behind the base, dirty tree,
//     harness drift, claim-check and the quick checks of `gate_preflight`. A failed pre-flight is not an attempt.
//   - Exit 75 (no turn) or 124 (deadline): the retry is scheduled through the orchestrator adapter of the project
//     (`adapters/<name>/scripts/<name>-retry.mjs`), at most one per run and `gate_retry.max` per commit.
// Env: HARNESS_SHIP_STATE=0 (no ship.json), HARNESS_SHIP_PREFLIGHT=0 (no pre-flight), HARNESS_SHIP_RETRY=0 (no retry).
//
// Never force-pushes, never uses --no-verify, never merges. Idempotent: a second run does not duplicate
// the lesson or the seal block, and skips the gate when the seal is already valid for HEAD.
// Refuses to open a second PR for an issue that already has an open PR on another branch (--allow-second-pr
// only when the issue really ships in two PRs). When the gate fails it prints where the full log is.

import { spawnSync } from "node:child_process";
import { ghShellCommand, ghSpawnOptions, resolveGhInvocation } from "../lib/gh-exec.mjs";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBash } from "../guard/guard-core.mjs";
import { resolveTelemetryDir } from "../guard/telemetry.mjs";
import { EXIT_DEADLINE, EXIT_QUEUE_FULL, MSG_DEADLINE, MSG_QUEUE_FULL } from "../lib/gate-lock.mjs";
import { UNKNOWN, runContext } from "./harness-gate-runner.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const TAIL_LINES = 40;
const BRANCH_RE = /^[a-z]+\/(\d+)-[\w.-]+$/;
const HARNESS_PATH_RE = /^(harness|harness-kit|\.github)\//;

/**
 * `<tipo>/<n>-<slug>` for a Multica `agent/*` checkout shipped with `--issue PREFIX-n`: `<tipo>` and `<slug>`
 * come from the conventional title (`fix(guard): falsos positivos` -> `fix/1129-falsos-positivos`);
 * `harness-` is prefixed to the slug when the branch changes harness paths (merge-check requires it).
 */
export function shipBranchName(issue, title, touchesHarness = false) {
  const n = String(issue || "").match(/-(\d+)$/)?.[1];
  if (!n) return "";
  const m = String(title || "").match(/^([a-z]+)(?:\([^)]*\))?!?:\s*(.+)$/);
  const type = m ? m[1] : "chore";
  let slug = (m ? m[2] : String(title || ""))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  if (!slug) slug = "cambio";
  if (touchesHarness && !slug.startsWith("harness-")) slug = `harness-${slug}`.slice(0, 48).replace(/-+$/g, "");
  return `${type}/${n}-${slug}`;
}

const SHIP_CMD = "node harness-kit/core/scripts/harness-ship.mjs";
const USAGE = `harness-ship — lección → gate → sello → PR en una sola llamada

Uso:
  ${SHIP_CMD} --lesson "<texto>" --title "<título>" --body-file <ruta>
      [--base <rama>] [--draft] [--issue GOZS-n] [--all]
  ${SHIP_CMD}
      (reintento: reutiliza los argumentos de la corrida anterior en esta rama, guardados en .harness/ship.json)

  --lesson     Lección para harness/experience/<ISSUE>.jsonl (opcional si ya está registrada)
  --title      Título de la PR (se usa solo al crearla; opcional si la rama ya tiene una PR abierta)
  --body-file  Cuerpo de la PR; el bloque del sello se agrega o reemplaza solo. Ponelo fuera del repo.
  --base       Rama base (por defecto: default_base_branch de project.json o main)
  --draft      Crea la PR como borrador
  --issue      Id del issue (por defecto: se deriva de la rama <tipo>/<n>-slug + issue_prefix). Desde un
               checkout agent/* crea <tipo>/<n>-<slug> con git checkout -b (tipo y slug del --title)
  --allow-second-pr  el issue ya tiene una PR abierta en otra rama y esta es otra entrega distinta (no un duplicado)
  --all        El gate corre todos los proyectos de test aunque el diff permita omitir alguno
`;

/**
 * Parse CLI arguments. `lenient`: --title and --body-file may be missing (the ship flow fills them from
 * .harness/ship.json or does without the title when the branch already has a PR).
 */
export function parseArgs(argv, { lenient = false } = {}) {
  const opts = { lesson: "", title: "", bodyFile: "", base: "", draft: false, issue: "", allowSecondPr: false, all: false, help: false, error: "" };
  const valued = { "--lesson": "lesson", "--title": "title", "--body-file": "bodyFile", "--base": "base", "--issue": "issue" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf("=");
    const flag = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--draft") opts.draft = true;
    else if (a === "--allow-second-pr") opts.allowSecondPr = true;
    else if (a === "--all") opts.all = true;
    else if (valued[flag]) {
      const value = eq > 0 && flag !== a ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "") {
        opts.error = `Falta el valor de ${flag}.`;
        return opts;
      }
      opts[valued[flag]] = value;
    } else {
      opts.error = `Argumento desconocido: ${a}`;
      return opts;
    }
  }
  if (lenient) return opts;
  if (!opts.help && !opts.title) opts.error = "Falta --title.";
  else if (!opts.help && !opts.bodyFile) opts.error = "Falta --body-file.";
  return opts;
}

/** Arguments kept in .harness/ship.json between runs of the same branch (ship.json key -> option). */
const STATE_KEYS = { title: "title", lesson: "lesson", body_file: "bodyFile", base: "base", issue: "issue" };

function shellQuote(value) {
  const text = String(value);
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `"${text.replace(/(["\\$`])/g, "\\$1")}"`;
}

/**
 * The exact line to run again, with what is already known filled in and `<...>` where a value is missing.
 * @param {{ lesson?: string, title?: string, bodyFile?: string, base?: string, issue?: string }} opts
 */
export function retryLine(opts = {}) {
  const parts = [SHIP_CMD];
  if (opts.lesson) parts.push("--lesson", shellQuote(opts.lesson));
  parts.push("--title", opts.title ? shellQuote(opts.title) : '"<tipo(ámbito): título de la PR>"');
  parts.push("--body-file", opts.bodyFile ? shellQuote(opts.bodyFile) : "<ruta del cuerpo de la PR, fuera del repo>");
  if (opts.base) parts.push("--base", shellQuote(opts.base));
  if (opts.issue) parts.push("--issue", shellQuote(opts.issue));
  return parts.join(" ");
}

/** Wrong usage: what is missing and the exact line to retry, in a handful of lines (never the whole help). */
export function usageError(message, opts = {}) {
  return [
    `ERROR: ${message}`,
    "Reintentá con esta línea (completá lo que quedó entre < >):",
    `  ${retryLine(opts)}`,
    `Si harness-ship ya corrió en esta rama alcanza con \`${SHIP_CMD}\`: reutiliza .harness/ship.json.`,
    "Opcionales: --lesson \"<texto>\" --base <rama> --issue <PREFIJO-N> --draft --all (detalle: --help).",
  ].join("\n");
}

/** Arguments saved for `branch` in .harness/ship.json, or null (no file, another branch, unreadable). */
export function loadShipState(repoRoot, branch, readFile = (f) => readFileSync(f, "utf8")) {
  try {
    const state = JSON.parse(readFile(path.join(repoRoot, ".harness", "ship.json")));
    return state && typeof state === "object" && branch && state.branch === branch ? state : null;
  } catch {
    return null;
  }
}

function saveShipState(repoRoot, state, writeFile) {
  try {
    const file = path.join(repoRoot, ".harness", "ship.json");
    const text = JSON.stringify(state, null, 2) + "\n";
    if (writeFile) writeFile(file, text);
    else {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text, "utf8");
    }
    return true;
  } catch {
    return false; // a convenience for the next run: never a reason to stop this one
  }
}

/**
 * Extension point (L-005): ask the orchestrator of the project to run this ship again later. Core knows no
 * orchestrator: the first adapter of project.json that ships `adapters/<name>/scripts/<name>-retry.mjs` gets
 *   --issue <id> --branch <branch> --after <delay> --reason <no-slot|deadline> --command "<cmd>" [--fallback "<cmd>"] --json
 * and answers with one JSON line `{ "scheduled": true, "id": "..." }` or `{ "scheduled": false, "reason": "..." }`.
 * It never throws and never fails the ship: without an adapter, a CLI or an issue it says so and the caller goes on.
 * @returns {{ scheduled: boolean, id?: string, reason?: string, adapter?: string, off?: boolean }}
 */
export function scheduleRetry({ repoRoot, project = {}, adaptersDir, run, exists = existsSync, env = process.env, issue, branch, reason, fallback = "" }) {
  try {
    const config = project.gate_retry;
    if (env.HARNESS_SHIP_RETRY === "0" || config === false || config?.enabled === false) {
      return { scheduled: false, off: true, reason: "el reintento programado está apagado (HARNESS_SHIP_RETRY=0 o gate_retry en project.json)" };
    }
    const after = /^\d+[smh]$/.test(String(config?.after || "")) ? String(config.after) : "10m";
    const names = (Array.isArray(project.adapters) ? project.adapters : []).map(String).filter((n) => /^[\w.-]+$/.test(n));
    for (const name of names) {
      const script = path.join(adaptersDir, name, "scripts", `${name}-retry.mjs`);
      if (!exists(script)) continue;
      const args = [script, "--issue", issue, "--branch", branch, "--after", after, "--reason", reason, "--command", SHIP_CMD];
      if (fallback) args.push("--fallback", fallback);
      args.push("--json");
      const res = run(process.execPath, args, { cwd: repoRoot, env, timeout: 45_000 });
      let answer = null;
      for (const line of String(res.stdout || "").split(/\r?\n/).reverse()) {
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed === "object" && typeof parsed.scheduled === "boolean") {
            answer = parsed;
            break;
          }
        } catch {
          // not the JSON line
        }
      }
      if (!answer) return { scheduled: false, adapter: name, after, reason: `el adaptador ${name} no respondió (código ${res.status}): ${tail(res.stderr || res.stdout, 2) || "sin salida"}` };
      return { scheduled: answer.scheduled === true, id: answer.id ? String(answer.id) : "", reason: answer.reason ? String(answer.reason) : "", adapter: name, after };
    }
    return { scheduled: false, reason: "ningún adaptador de project.json (`adapters`) sabe programar reintentos" };
  } catch (e) {
    return { scheduled: false, reason: `no se pudo llamar al adaptador: ${e?.message || e}` };
  }
}

/** Remove any previous seal block and append the new one (idempotent). */
export function upsertSealBlock(body, block) {
  const kept = String(body || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !/^<!-- harness-seal: .* -->$/.test(l) && !/^Harness seal: `[^`]+` on `/.test(l));
  while (kept.length && kept[kept.length - 1].trim() === "") kept.pop();
  const head = kept.join("\n");
  return `${head}${head ? "\n\n" : ""}${block.trim()}\n`;
}

/** Last n lines of a command's combined output. */
export function tail(text, n = TAIL_LINES) {
  return String(text || "").replace(/\s+$/, "").split(/\r?\n/).slice(-n).join("\n");
}

/**
 * Open PRs that ship the same issue from another branch: the issue id is in the title as a whole word, or the
 * branch carries the same issue number (`<tipo>/<n>-...`, or an `agent/...` branch that names the issue).
 * @param {Array<{ number: number, headRefName?: string, url?: string, title?: string }>} prs
 */
export function duplicatePrs(prs, issue, branch) {
  const n = String(issue).split("-").pop();
  const idRe = new RegExp(`(^|[^A-Za-z0-9])${String(issue).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9A-Za-z])`, "i");
  const branchRe = new RegExp(`^[a-z]+/${n}-`);
  return (Array.isArray(prs) ? prs : []).filter((pr) => {
    const head = String(pr?.headRefName || "");
    if (!head || head === branch) return false;
    return idRe.test(String(pr?.title || "")) || branchRe.test(head) || idRe.test(head);
  });
}

/** Where the last gate left its full log (written by harness-gate-runner.mjs), or "". */
function lastGateLog(repoRoot, readFile) {
  try {
    const last = JSON.parse(readFile(path.join(repoRoot, ".harness", "last-gate.json")));
    return { log: typeof last.log_path === "string" ? last.log_path : "", stage: String(last.failed_stage || "") };
  } catch {
    return { log: "", stage: "" };
  }
}

export { ghShellCommand };

function defaultRun(cmd, args, opts = {}) {
  const base = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts };
  let res;
  if (cmd === "gh") {
    const inv = resolveGhInvocation(args);
    res = spawnSync(inv.command, inv.args, ghSpawnOptions(inv, base));
  } else {
    res = spawnSync(cmd, args, base);
  }
  return { status: res.status ?? 1, stdout: res.stdout || "", stderr: res.stderr || (res.error ? String(res.error.message) : "") };
}

function loadProject(repoRoot) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
  } catch {
    return {};
  }
}

export const SHIP_RUNS_SCHEMA = 1;
/** `outcome` of a ship-runs.jsonl row that is not a real attempt to ship (not counted in `attempt`). */
// L-005: a cut by a pre-flight (quick check, branch behind its base, dirty tree) spent no gate either.
const NOT_AN_ATTEMPT = new Set(["help", "usage", "preflight", "behind-base", "dirty-tree"]);
const NOT_AN_ATTEMPT_NOTE = "Esto fue un pre-flight: NO cuenta como intento de gate (no se commiteó la lección ni se pidió turno).";

/** Last `bytes` of a file as text ("" when it cannot be read). */
function readTail(file, bytes = 256 * 1024) {
  let fd = null;
  try {
    fd = openSync(file, "r");
    const size = fstatSync(fd).size;
    const length = Math.min(size, bytes);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    return buffer.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

function jsonLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .flatMap((line) => {
      try {
        return line.trim() ? [JSON.parse(line)] : [];
      } catch {
        return []; // first line of a tail, or a torn write
      }
    });
}

/**
 * Telemetría v5: one ship-runs.jsonl row per invocation (also --help and wrong usage), next to gate-runs.jsonl.
 * `attempt` counts the real invocations for the branch (help/usage excluded); `gate_run_id` is the gate row this
 * invocation produced (joined by `ship_id`). Only written by the CLI (deps.recordRun) or where a test says
 * (deps.telemetryDir). Best-effort: whatever fails here is swallowed and the exit code stays as it was.
 * @returns {object | null} the row written
 */
export function recordShipRun({ deps = {}, tele, started, exitCode }) {
  try {
    if (!deps.telemetryDir && deps.recordRun !== true) return null;
    const env = deps.env || process.env;
    if (env.HARNESS_TELEMETRY === "0") return null;
    let repoRoot = tele.repoRoot || deps.repoRoot || "";
    if (!repoRoot) {
      const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      repoRoot = top.status === 0 ? top.stdout.trim() : process.cwd();
    }
    const dir = deps.telemetryDir || resolveTelemetryDir(repoRoot);
    const file = path.join(dir, "ship-runs.jsonl");
    const context = runContext({ repoRoot, telemetryDir: dir, env });
    const branch = tele.branch || context.branch;
    const outcome = tele.outcome || "error";
    let attempt = null;
    if (!NOT_AN_ATTEMPT.has(outcome)) {
      let previous = [];
      try {
        previous = jsonLines(readFileSync(file, "utf8"));
      } catch {
        // first row
      }
      attempt = 1 + previous.filter((r) => r?.branch === branch && r.outcome && !NOT_AN_ATTEMPT.has(r.outcome)).length;
    }
    let gateRunId = null;
    if (tele.gate === "ran") {
      const mine = jsonLines(readTail(path.join(dir, "gate-runs.jsonl"))).filter((r) => r?.ship_id === tele.shipId);
      gateRunId = mine.at(-1)?.run_id || null;
    }
    const row = {
      v: SHIP_RUNS_SCHEMA,
      ts: new Date(started).toISOString(),
      ship_id: tele.shipId,
      session: context.session,
      model: context.model,
      runtime: context.runtime,
      branch,
      issue: tele.issue || context.issue || UNKNOWN,
      outcome,
      exit_code: exitCode,
      step: tele.step || null,
      gate: tele.gate,
      gate_run_id: gateRunId,
      total_ms: Math.max(0, Date.now() - started),
      attempt,
      // L-005: the pre-flight that stopped the run, whether it reused .harness/ship.json and the retry it scheduled.
      preflight: tele.preflight || null,
      reused_args: tele.reused === true,
      retry_scheduled: tele.retry || null,
    };
    mkdirSync(dir, { recursive: true });
    appendFileSync(file, JSON.stringify(row) + "\n");
    return row;
  } catch {
    return null;
  }
}

/**
 * Run the ship flow and record the invocation (see recordShipRun). deps (for tests): run(cmd, args, {cwd}) ->
 * {status, stdout, stderr}, repoRoot, project, bash, readFile, writeFile, exists, log, err, telemetryDir, env.
 * Returns { exitCode, url, fingerprint }.
 */
export async function main(argv, deps = {}) {
  const started = Date.now();
  // What the flow leaves for the ship-runs.jsonl row. It is never read to decide anything.
  const tele = {
    shipId: `${new Date(started).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
    outcome: "",
    step: "",
    gate: "none",
    branch: "",
    issue: "",
    repoRoot: "",
    preflight: "",
    reused: false,
    retry: "",
  };
  let result;
  try {
    result = await shipFlow(argv, deps, tele);
  } catch (e) {
    tele.outcome = "error";
    recordShipRun({ deps, tele, started, exitCode: 1 });
    throw e;
  }
  recordShipRun({ deps, tele, started, exitCode: result?.exitCode ?? 1 });
  return result;
}

async function shipFlow(argv, deps, tele) {
  const started = Date.now();
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const opts = parseArgs(argv, { lenient: true });
  if (opts.help) {
    tele.outcome = "help";
    log(USAGE);
    return { exitCode: 0 };
  }
  const usage = (message) => {
    tele.outcome = "usage";
    err(usageError(message, opts));
    return { exitCode: 2 };
  };
  if (opts.error) return usage(opts.error);
  const env = deps.env || process.env;

  const run = deps.run || defaultRun;
  const readFile = deps.readFile || ((f) => readFileSync(f, "utf8"));
  const writeFile = deps.writeFile || ((f, s) => writeFileSync(f, s, "utf8"));
  const exists = deps.exists || existsSync;
  const fail = (msg, code = 1) => {
    err(`ERROR: ${msg}`);
    return { exitCode: code };
  };

  let repoRoot = deps.repoRoot;
  if (!repoRoot) {
    const top = run("git", ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0) return fail("no es un repositorio git.");
    repoRoot = top.stdout.trim();
  }
  tele.repoRoot = repoRoot;
  tele.step = "branch";
  const git = (...args) => run("git", args, { cwd: repoRoot });
  const project = deps.project || loadProject(repoRoot);
  const bash = deps.bash || resolveBash();
  const scripts = (deps.scriptsDir || here).replace(/\\/g, "/");
  // The gate records who asked for it (gate-runs.jsonl `trigger`): this is the ship flow.
  // HARNESS_SHIP_ID goes to the gate-runs.jsonl row (`ship_id`), so a ship run finds the gate row it produced.
  const shEnv = { ...process.env, HARNESS_GATE_TRIGGER: "ship", HARNESS_SHIP_ID: tele.shipId };
  // Only this run's own pre-flight can vouch for the quick checks: an inherited value (a ship or gate
  // further up, e.g. this spec running inside the gate) would make the gate skip them.
  delete shEnv.HARNESS_GATE_PREFLIGHT_DONE;
  const sh = (script, ...args) => run(bash, [`${scripts}/${script}`, ...args], { cwd: repoRoot, env: shEnv });
  // gate-runs.jsonl row `preflight:<name>` for a cut of this script before the gate. Best-effort.
  // GOZS-1897: `layers_ms.ship_preflight` = what this ship spent before the cut (the row had `{}`).
  const recordPreflight = (name) => {
    try {
      const layers = `ship_preflight=${Math.max(0, Date.now() - started)}`;
      run(process.execPath, [`${scripts}/harness-gate-runner.mjs`, "--repo", repoRoot, "--record-preflight", name, "--started-ms", String(Date.now()), "--layers", layers], {
        cwd: repoRoot,
        env: shEnv,
      });
    } catch {
      // telemetry only
    }
  };

  // 1. Branch <type>/<n>-slug and clean tree (only the lesson file may be pending)
  let branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim();

  // 0. Arguments: what was passed, then what the previous run of this branch saved (.harness/ship.json).
  const stateOn = env.HARNESS_SHIP_STATE !== "0";
  const given = Object.values(STATE_KEYS).filter((key) => opts[key]);
  let state = stateOn ? loadShipState(repoRoot, branch, readFile) : null;
  const reused = [];
  if (state) {
    for (const [stored, key] of Object.entries(STATE_KEYS)) {
      if (!opts[key] && typeof state[stored] === "string" && state[stored]) {
        opts[key] = state[stored];
        reused.push(`--${stored.replace("_", "-")}`);
      }
    }
    if (!given.length && state.draft === true) opts.draft = true;
  }
  if (!opts.bodyFile) {
    return usage("falta --body-file y esta rama no tiene argumentos guardados en .harness/ship.json (es la primera corrida acá, o cambió la rama).");
  }
  if (reused.includes("--body-file") && !exists(path.resolve(opts.bodyFile))) {
    const gone = opts.bodyFile;
    opts.bodyFile = "";
    return usage(`el --body-file guardado (${gone}) ya no existe. Volvé a escribir el cuerpo de la PR y pasá --body-file; el resto de los argumentos se conserva.`);
  }
  if (!opts.title) {
    // No title: fine when the branch already has an open PR (the title is only used to create it).
    let open = false;
    let why = "la rama no cumple <tipo>/<n>-<slug>, así que no puede tener una PR abierta";
    if (BRANCH_RE.test(branch)) {
      const prs = run("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"], { cwd: repoRoot });
      why = prs.status === 0 ? `la rama ${branch} no tiene una PR abierta` : "no pude consultar si la rama ya tiene una PR abierta (gh no respondió)";
      try {
        open = prs.status === 0 && JSON.parse(prs.stdout || "[]").length > 0;
      } catch {
        open = false;
      }
    }
    if (!open) return usage(`falta --title: ${why} y no hay un título guardado en .harness/ship.json.`);
  }
  // After the merge with ship.json: a saved --base counts like one passed now.
  const baseBranch =
    opts.base ||
    (typeof project.default_base_branch === "string" ? project.default_base_branch.trim() : "") ||
    "main";
  if (reused.length) {
    tele.reused = true;
    log(`[harness-ship] Reutilizo de .harness/ship.json: ${reused.join(", ")}.`);
  }

  let m = branch.match(BRANCH_RE);
  if (!m && /^agent\//.test(branch) && opts.issue) {
    // Multica checkout (agent/*) + --issue: create the right branch from HEAD (git checkout -b, never a rename).
    const changed = git("diff", "--name-only", `origin/${baseBranch}...HEAD`).stdout.split("\n").map((l) => l.trim());
    const target = shipBranchName(opts.issue, opts.title, changed.some((f) => HARNESS_PATH_RE.test(f)));
    const co = target ? git("checkout", "-b", target) : { status: 1, stdout: "", stderr: "" };
    if (co.status !== 0) return fail(`no se pudo crear la rama "${target}" desde "${branch}":\n${tail(co.stdout + co.stderr, 10)}`);
    log(`[harness-ship] Rama ${branch} -> ${target} (git checkout -b; la rama agent/* queda intacta).`);
    branch = target;
    m = branch.match(BRANCH_RE);
  }
  tele.branch = branch;
  if (!m) {
    return fail(
      `la rama "${branch}" no cumple <tipo>/<n>-<slug> (ej. chore/781-harness-ship). ` +
        `Creá la rama correcta con \`git checkout -b <tipo>/<n>-<slug>\` (nunca \`git branch -m\`: git.repo-rewire) ` +
        `o, desde un checkout agent/*, pasá --issue <PREFIJO-N> y harness-ship la crea.`,
    );
  }
  const branchIssue = project.issue_prefix ? `${project.issue_prefix}-${m[1]}` : "";
  if (opts.issue && branchIssue && opts.issue !== branchIssue) {
    return fail(
      `--issue "${opts.issue}" no coincide con la rama "${branch}" (harness-merge-check exigirá "${branchIssue}" en harness/experience/${branchIssue}.jsonl). ` +
        `Usá el número de Multica en la rama: \`git checkout -b <tipo>/<n>-<slug>\` (nunca \`git branch -m\`: git.repo-rewire; nunca el # de GitHub).`,
    );
  }
  const issue = opts.issue || branchIssue;
  if (!/^[A-Z][A-Z0-9]*-\d+$/.test(issue)) return fail(`no se pudo resolver el issue (obtuve "${issue}"). Usá --issue <PREFIJO-N>.`);
  // gate-runs.jsonl `issue` when the branch does not carry it (GOZS-1628).
  shEnv.HARNESS_ISSUE = issue;
  tele.issue = issue;
  // Save the arguments for the retry (a run that passed none keeps what was saved).
  const persist = (extra = {}) => {
    if (!stateOn) return;
    state = {
      v: 1,
      branch,
      issue,
      title: opts.title,
      lesson: opts.lesson,
      body_file: path.resolve(opts.bodyFile),
      base: opts.base,
      draft: opts.draft,
      ...(state?.branch === branch && state.retry ? { retry: state.retry } : {}),
      ...extra,
      saved_at: new Date().toISOString(),
    };
    if (state.retry === null) delete state.retry;
    saveShipState(repoRoot, state, deps.writeFile);
  };
  if (given.length || opts.issue || !state) persist();
  tele.step = "tree";
  const lessonRel = `harness/experience/${issue}.jsonl`;
  const dirty = git("status", "--porcelain").stdout.split("\n").filter((l) => l.trim());
  const dirtyPaths = dirty.map((l) => l.slice(3).trim().replace(/^"|"$/g, ""));
  const otherLessons = dirtyPaths.filter((p) => /^harness\/experience\/[^/]+\.jsonl$/.test(p) && p !== lessonRel);
  if (!opts.lesson && otherLessons.length && !dirtyPaths.includes(lessonRel) && !exists(path.join(repoRoot, lessonRel))) {
    return fail(
      `hay lección modificada/untracked de otro issue (${otherLessons.join(", ")}) pero falta ${lessonRel}, que exigirá harness-merge-check para la rama "${branch}". ` +
        `Usá el número de Multica en la rama (<tipo>/<n>-<slug>, nunca el # de GitHub) o registrá la lección en ${lessonRel}.`,
    );
  }
  const foreign = dirty.filter((l) => l.slice(3).trim().replace(/^"|"$/g, "") !== lessonRel);
  if (foreign.length) {
    tele.outcome = "dirty-tree";
    tele.preflight = "dirty-tree";
    recordPreflight("dirty-tree");
    return fail(
      `hay cambios sin commitear fuera de la lección:\n${foreign.slice(0, 10).join("\n")}\nCommitealos (o mové el --body-file fuera del repo) y volvé a correr: ${SHIP_CMD}\n${NOT_AN_ATTEMPT_NOTE}`,
    );
  }

  // 2. Behind origin/<base>? Stop before committing the lesson.
  tele.step = "base";
  const fetch = git("fetch", "--quiet", "origin", baseBranch);
  if (fetch.status !== 0) return fail(`git fetch origin ${baseBranch} falló:\n${tail(fetch.stderr, 10)}`);
  const behind = Number(git("rev-list", "--count", `HEAD..origin/${baseBranch}`).stdout.trim() || "0");
  if (behind > 0) {
    tele.outcome = "behind-base";
    tele.preflight = "behind-base";
    recordPreflight("behind-base");
    return fail(
      `la rama está ${behind} commit(s) atrás de origin/${baseBranch}. Actualizala antes de sellar:\n` +
        `  git merge origin/${baseBranch}   (resolvé conflictos y commiteá)\n` +
        `y volvé a correr: ${SHIP_CMD}\n${NOT_AN_ATTEMPT_NOTE}`,
    );
  }

  // 2b. Another open PR for the same issue on another branch? Stop before spending a gate on a duplicate.
  // Auditoría L-004: when NEITHER lookup answers, stop. Going on "because the push needs gh anyway" opened a
  // duplicate whenever gh failed here and answered a moment later; with one answer, that one decides.
  tele.step = "duplicate-pr";
  if (!opts.allowSecondPr) {
    const search = run("gh", ["pr", "list", "--state", "open", "--search", `${issue} in:title`, "--json", "number,headRefName,url,title", "--limit", "20"], {
      cwd: repoRoot,
    });
    const byHead = run("gh", ["pr", "list", "--state", "open", "--json", "number,headRefName,url,title", "--limit", "100"], { cwd: repoRoot });
    const found = new Map();
    let answered = 0;
    for (const res of [search, byHead]) {
      if (res.status !== 0) continue;
      try {
        for (const pr of duplicatePrs(JSON.parse(res.stdout || "[]"), issue, branch)) found.set(pr.number, pr);
        answered += 1;
      } catch {}
    }
    if (answered === 0) {
      return fail(
        `no pude consultar las PRs abiertas para saber si ${issue} ya tiene una (gh: ${tail(search.stderr || byHead.stderr || "sin respuesta", 2)}). ` +
          "No se commiteó la lección ni se corrió el gate. Revisá `gh auth status` y la red y volvé a correr; sin gh tampoco se puede abrir la PR. " +
          "Si ya comprobaste a mano que no hay otra PR abierta para el issue, repetí con --allow-second-pr.",
      );
    }
    if (found.size) {
      const list = [...found.values()].map((pr) => `  #${pr.number} (${pr.headRefName}) ${pr.url || ""}`).join("\n");
      tele.outcome = "duplicate-pr";
      return fail(
        `ya hay una PR abierta para ${issue} en otra rama:\n${list}\n` +
          `No abro un duplicado. Si es el mismo trabajo, seguí en esa rama (\`git switch <rama>\`, traé tus commits con \`git cherry-pick\` si hace falta) y corré harness-ship ahí. ` +
          `Solo si ${issue} de verdad se entrega en dos PRs distintas, repetí con --allow-second-pr. No se commiteó la lección ni se corrió el gate.`,
        3,
      );
    }
  }

  // 2c. Pre-flight (L-005): the quick checks that used to fail AFTER the lesson commit and the wait for a turn
  // (harness drift, claim-check, the checks of `gate_preflight`). Skipped when the seal is already valid.
  tele.step = "preflight";
  if (env.HARNESS_SHIP_PREFLIGHT !== "0" && sh("harness-gate.sh", "--verify").status !== 0) {
    const pre = sh("harness-gate.sh", "--preflight", "--base", `origin/${baseBranch}`);
    if (pre.status !== 0) {
      const output = pre.stdout + pre.stderr;
      const name = /PRE-FLIGHT ([a-z0-9_-]+) FALLÓ/.exec(output)?.[1] || "";
      tele.outcome = "preflight";
      tele.preflight = name || "unknown";
      err(
        `[harness-ship] Pre-flight${name ? ` «${name}»` : ""} falló (código ${pre.status}). Últimas líneas:\n${tail(output, 25)}\n` +
          `[harness-ship] ${NOT_AN_ATTEMPT_NOTE} Tampoco hubo push ni PR. Arreglá lo que marca, commiteá y reintentá: ${SHIP_CMD}`,
      );
      return { exitCode: pre.status || 1 };
    }
    // The gate below runs on the same tree plus the lesson commit: its declared quick checks already passed.
    shEnv.HARNESS_GATE_PREFLIGHT_DONE = "1";
  }

  // 3-4. Lesson, then its own commit (never --no-verify)
  tele.step = "lesson";
  if (opts.lesson) {
    const learn = sh("harness-learn.sh", "--lesson", opts.lesson, "--issue", issue);
    if (learn.status !== 0) return fail(`harness-learn.sh falló:\n${tail(learn.stdout + learn.stderr)}`);
  }
  if (git("status", "--porcelain", "--", lessonRel).stdout.trim()) {
    const add = git("add", "--", lessonRel);
    const commit = add.status === 0 ? git("commit", "-m", `docs(learn): lección ${issue}`) : add;
    if (commit.status !== 0) return fail(`no se pudo commitear la lección:\n${tail(commit.stdout + commit.stderr)}`);
    log(`[harness-ship] Lección commiteada (${lessonRel}).`);
  }

  // 5. Gate (skipped when the seal is already valid for HEAD + clean tree)
  tele.step = "gate";
  if (sh("harness-gate.sh", "--verify").status === 0) {
    tele.gate = "seal-valid";
    log("[harness-ship] Sello vigente para HEAD: no se vuelve a correr el gate.");
  } else {
    log("[harness-ship] Corriendo harness-gate.sh…");
    tele.gate = "ran";
    const gate = sh("harness-gate.sh", "--base", `origin/${baseBranch}`, ...(opts.all ? ["--all"] : []));
    if (gate.status !== 0) {
      tele.outcome = gate.status === EXIT_QUEUE_FULL ? "no-slot" : gate.status === EXIT_DEADLINE ? "deadline" : "gate-failed";
      // L-005: no verdict (75 or 124) -> this script schedules its own retry, at most one per run.
      const retryNote = (reason) => {
        const max = Number.isInteger(project.gate_retry?.max) && project.gate_retry.max >= 0 ? project.gate_retry.max : 2;
        const head = git("rev-parse", "HEAD").stdout.trim();
        const done = stateOn && state?.retry?.head === head ? Number(state.retry.count) || 0 : 0;
        if (done >= max) {
          return (
            `[harness-ship] Ya se programaron ${done} reintento(s) para este commit (máximo ${max}): no programo otro. ` +
            "Dejá el issue en `blocked` con este mensaje como evidencia y avisá al PM. No hubo push ni PR."
          );
        }
        const retry = scheduleRetry({
          repoRoot,
          project,
          adaptersDir: deps.adaptersDir || path.resolve(here, "..", "..", "adapters"),
          run,
          exists,
          env: deps.env ? { ...shEnv, ...deps.env } : shEnv,
          issue,
          branch,
          reason,
          fallback: retryLine(opts),
        });
        if (retry.scheduled) {
          tele.retry = retry.id || "sin-id";
          persist({ retry: { head, count: done + 1, id: retry.id || "" } });
          return (
            `[harness-ship] Reintento programado: wakeup ${retry.id || "(sin id legible)"} en ${retry.after} (${done + 1} de ${max}), que va a correr \`${SHIP_CMD}\` sin argumentos en ${branch}. ` +
            "No reintentes ahora ni crees otro wakeup: dejá el estado en .harness/progress.md y cerrá la sesión. No hubo push ni PR."
          );
        }
        return (
          `[harness-ship] Reintento NO programado: ${retry.reason || "sin motivo"}. Reintentá más tarde, sin cambiar código, con: ${SHIP_CMD}\n` +
          "Si vuelve a pasar, dejá el estado en .harness/progress.md, avisá en el issue y cerrá la sesión. No hubo push ni PR."
        );
      };
      if (gate.status === EXIT_QUEUE_FULL) {
        // The gate did not run: the queue was full. Nothing to fix in the code.
        err(`[harness-ship] Código 75, el gate no corrió: ${MSG_QUEUE_FULL}.\n${tail(gate.stdout + gate.stderr, 6)}\n${retryNote("no-slot")}`);
        return { exitCode: EXIT_QUEUE_FULL };
      }
      if (gate.status === EXIT_DEADLINE) {
        // The gate was cut by its deadline: no verdict either way, so it is not a code failure.
        err(`[harness-ship] Código 124: ${MSG_DEADLINE}.\n${tail(gate.stdout + gate.stderr, 6)}\n${retryNote("deadline")}`);
        return { exitCode: EXIT_DEADLINE };
      }
      err(`[harness-ship] El gate falló (código ${gate.status}). Últimas ${TAIL_LINES} líneas:\n${tail(gate.stdout + gate.stderr)}`);
      const last = lastGateLog(repoRoot, readFile);
      if (last.log) {
        err(
          `[harness-ship] Log completo del gate${last.stage ? ` (falló en ${last.stage})` : ""}: ${last.log}\n` +
            "Leelo por rangos (Read con offset y limit, o rg sobre el archivo); no hace falta volver a correr el gate para ver el error.",
        );
      }
      return { exitCode: gate.status || 1 };
    }
  }

  // 6. Seal block into --body-file
  tele.step = "seal";
  const block = sh("harness-gate.sh", "--pr-block");
  if (block.status !== 0) return fail(`harness-gate.sh --pr-block falló:\n${tail(block.stdout + block.stderr)}`);
  const bodyPath = path.resolve(opts.bodyFile);
  writeFile(bodyPath, upsertSealBlock(exists(bodyPath) ? readFile(bodyPath) : "", block.stdout));

  // 7. Push (never forced)
  tele.step = "push";
  const push = git("push", "-u", "origin", branch);
  if (push.status !== 0) return fail(`git push falló:\n${tail(push.stdout + push.stderr, 15)}`);

  // 8. Re-verify (the pre-hook does not see this script's gh call), then edit or create
  tele.step = "pr";
  if (sh("harness-gate.sh", "--verify").status !== 0) {
    return fail("el sello dejó de ser válido después del push (¿cambió el árbol?). Volvé a correr harness-ship.mjs.");
  }
  const list = run("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"], { cwd: repoRoot });
  if (list.status !== 0) return fail(`gh pr list falló:\n${tail(list.stderr, 10)}`);
  let existing = null;
  try {
    existing = JSON.parse(list.stdout || "[]")[0] || null;
  } catch {}
  let url = "";
  if (existing) {
    // REST instead of `gh pr edit`: the latter also queries org/project fields and fails without read:org.
    const patch = ["api", "-X", "PATCH", `repos/{owner}/{repo}/pulls/${existing.number}`, "-F", `body=@${bodyPath}`, "--silent"];
    const edit = run("gh", patch, { cwd: repoRoot });
    if (edit.status !== 0) return fail(`gh api PATCH pulls/${existing.number} falló:\n${tail(edit.stderr, 10)}`);
    url = existing.url;
    tele.outcome = "pr-updated";
    log(`[harness-ship] PR #${existing.number} actualizada (cuerpo con el sello nuevo).`);
  } else {
    if (!opts.title) {
      // The PR that made --title optional was closed or merged while the gate ran.
      return usage(`la rama ${branch} ya no tiene una PR abierta y para crearla falta --title. El sello sigue vigente: el gate no se repite.`);
    }
    const args = ["pr", "create", "--title", opts.title, "--body-file", bodyPath, "--base", baseBranch];
    if (opts.draft) args.push("--draft");
    const create = run("gh", args, { cwd: repoRoot });
    if (create.status !== 0) return fail(`gh pr create falló:\n${tail(create.stderr, 10)}`);
    url = create.stdout.trim().split(/\s+/).pop() || "";
    tele.outcome = "pr-created";
    log("[harness-ship] PR creada.");
  }

  // 9. URL + fingerprint
  let fingerprint = "";
  try {
    fingerprint = JSON.parse(readFile(path.join(repoRoot, ".harness", "complete.json"))).fingerprint || "";
  } catch {}
  if (state?.retry) persist({ retry: null });
  log(`PR: ${url}`);
  log(`Sello: ${fingerprint}`);
  return { exitCode: 0, url, fingerprint };
}

/**
 * Periodic backup of the repo telemetry store (local to this machine): at most one snapshot a day, piggybacking on
 * ship, which runs several times a day. Best-effort and after the flow, so it never changes ship's exit code.
 * HARNESS_TELEMETRY_BACKUP=0 (or HARNESS_TELEMETRY=0) turns it off.
 */
export function runTelemetryBackup(env = process.env, spawn = spawnSync) {
  if (env.HARNESS_TELEMETRY === "0" || env.HARNESS_TELEMETRY_BACKUP === "0") return null;
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "harness-telemetry-backup.mjs");
  try {
    return spawn(process.execPath, [script, "--if-older", "24"], { stdio: "ignore", timeout: 120_000, env });
  } catch {
    return null;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2), { recordRun: true }).then(({ exitCode }) => {
    runTelemetryBackup();
    process.exit(exitCode);
  });
}

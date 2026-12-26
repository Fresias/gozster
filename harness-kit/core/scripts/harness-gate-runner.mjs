#!/usr/bin/env node
// Runs the project gate by stages (timed, logged to a file) behind a K-slot semaphore; `--summary` reads gate-runs.jsonl.
//
// Usage (called by harness-gate.sh; rarely by hand):
//   harness-gate-runner.mjs [--repo <dir>] [--project <harness/project.json>] [--trigger <name>]
//   harness-gate-runner.mjs --summary [--since <ISO>] [--until <ISO>] [--json] [--repo <dir>]
//   harness-gate-runner.mjs --record-preflight <name> [--started-ms <epoch ms>] [--exit-code <n>] [--layers k=ms,...]
//       (harness-gate.sh: one gate-runs.jsonl row for a cut BEFORE the stages; always exits 0)
//
// The stages are the gate of project.json split on its top-level `&&`: the very same commands, in the same
// order, cut on the first failure. The seal keeps `gate === project.gate`; nothing else is run or skipped.
//
// Env:
//   HARNESS_GATE_SLOTS        gates at once across the worktrees of this clone (default 2; 0 = no queue)
//   HARNESS_GATE_WAIT_S       max seconds waiting for a slot (default 90); then exit 75 without running
//   HARNESS_GATE_DEADLINE_S   max seconds for wait + stages (default 560; 0 = none); then exit 124, slot released
//   HARNESS_GATE_LOCK_DIR     lock directory (default <git-common-dir>/harness/locks)
//   HARNESS_GATE_VERBOSE=1    also stream the stage output to the terminal (default: only to the log file)
//   HARNESS_SESSION_ID / HARNESS_MODEL / HARNESS_RUNTIME / HARNESS_ISSUE
//                             override the run context of the gate-runs.jsonl row (see runContext)
//   HARNESS_SHIP_ID           set by harness-ship: copied to the row as `ship_id` (joins ship-runs.jsonl)
import { spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBash } from "../guard/guard-core.mjs";
import { readTranscriptModel, redactSecrets, resolveTelemetryDir, stripAnsi } from "../guard/telemetry.mjs";
import { branchInfo, issueFromTaskDir } from "../lib/branch-info.mjs";
import {
  DEFAULT_SLOTS,
  DEFAULT_WAIT_MS,
  EXIT_DEADLINE,
  EXIT_QUEUE_FULL,
  HEARTBEAT_MS,
  MSG_DEADLINE,
  MSG_QUEUE_FULL,
  acquireGateSlot,
} from "../lib/gate-lock.mjs";
import { MAX_FAILED_FILES, RPC_TIMEOUT_RE } from "../lib/vitest-stage-reporter.mjs";

export const GATE_RUNS_SCHEMA = 1;
export { EXIT_DEADLINE };
export const DEFAULT_DEADLINE_S = 560;
export const LOG_KEEP_FILES = 200;
export const LOG_KEEP_DAYS = 14;
/** Value of a gate-runs.jsonl context field that could not be determined (never a silent null). */
export const UNKNOWN = "unknown";
/** Lines of a failed stage shown in the terminal: it must fit in the 40-line tail harness-ship prints. */
export const EXCERPT_MATCHES = 14;
export const EXCERPT_TAIL = 12;

/** `failed_stage` prefix of a row written for a cut before the stages (drift, claim-check, ...). */
export const PREFLIGHT_PREFIX = "preflight:";
/** `infra` values of a gate-runs.jsonl row: a non-green run that says nothing about the code. */
export const INFRA_KINDS = ["lock", "deadline", "rpc-timeout"];

const USAGE = `Usage:
  harness-gate-runner.mjs [--repo <dir>] [--project <project.json>] [--trigger <name>]
  harness-gate-runner.mjs --summary [--since <ISO>] [--until <ISO>] [--json] [--repo <dir>]
  harness-gate-runner.mjs --record-preflight <name> [--started-ms <ms>] [--exit-code <n>] [--layers k=ms,...]`;

/**
 * Failed tests of a stage read from its (ANSI-free) output, for when the stage reporter left no report:
 * vitest's summary line (`Tests  3 failed | 120 passed`) and its `FAIL <spec>` lines. `count` is null when
 * the output has no summary line. Only paths and counts leave this function, never the output.
 * @param {string} text
 * @returns {{ count: number | null, files: string[] }}
 */
export function failedTestsFromLog(text) {
  const src = String(text || "");
  const files = [];
  const fileRe = /^\s*FAIL\s+(?:\|[^|\n]*\|\s+)?([^\s>]+\.(?:spec|test)\.[cm]?[jt]sx?)\b/gm;
  for (let m = fileRe.exec(src); m && files.length < MAX_FAILED_FILES; m = fileRe.exec(src)) {
    const file = m[1].replace(/\\/g, "/");
    if (!files.includes(file)) files.push(file);
  }
  let count = null;
  for (const m of src.matchAll(/^\s*Tests\s{2,}(.+)$/gm)) count = Number(/(\d+) failed/.exec(m[1])?.[1] || 0);
  return { count, files };
}

/**
 * `infra` of a run (telemetría v5). "lock": no slot, nothing ran (exit 75). "deadline": cut by the deadline,
 * no verdict (exit 124). "rpc-timeout": a stage failed with vitest's `Timeout calling "onTaskUpdate"` and no
 * failed test. null: green, or a failure of the code. It only labels the row: the exit code is not touched.
 * A file that fails as a whole (an import error) reports 0 failed tests but is a failure of the code, so a
 * failed file also rules "rpc-timeout" out.
 * @param {{ lock?: boolean, deadline?: boolean, failed?: boolean, rpcTimeout?: boolean, failedTests?: number, failedFiles?: number }} run
 * @returns {"lock" | "deadline" | "rpc-timeout" | null}
 */
export function classifyInfra({ lock = false, deadline = false, failed = false, rpcTimeout = false, failedTests = 0, failedFiles = 0 }) {
  if (lock) return "lock";
  if (deadline) return "deadline";
  if (failed && rpcTimeout && failedTests === 0 && failedFiles === 0) return "rpc-timeout";
  return null;
}

/**
 * `infra` of a stored row. Rows older than telemetría v5 have no `infra`: exit 75 and 124 still tell lock and
 * deadline, but a red one cannot be told from an rpc-timeout without its log, so it is "unknown".
 * @returns {"lock" | "deadline" | "rpc-timeout" | "none" | "unknown"}
 */
export function infraOfRow(row) {
  if (row && "infra" in row) return INFRA_KINDS.includes(row.infra) ? row.infra : "none";
  if (row?.failed_stage === "lock" || row?.exit_code === EXIT_QUEUE_FULL) return "lock";
  if (row?.exit_code === EXIT_DEADLINE) return "deadline";
  return row?.ok === true ? "none" : "unknown";
}

/**
 * Split a gate command on its top-level `&&` (outside quotes, `$(...)`, backticks and parentheses).
 * Returns the whole command as one stage when it uses `;`, `||`, `|`, `&` or a newline at the top level,
 * or when a stage only makes sense in the same shell as the next one (cd, export, assignments, source).
 * @param {string} cmd
 * @returns {string[]}
 */
export function splitGate(cmd) {
  const src = String(cmd || "").trim();
  if (!src) return [];
  const parts = [];
  let cur = "";
  let quote = "";
  let depth = 0;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (quote) {
      cur += ch;
      if (ch === "\\" && quote === '"' && next !== undefined) {
        cur += next;
        i++;
      } else if (ch === quote) quote = "";
      continue;
    }
    if (ch === "\\" && next !== undefined) {
      cur += ch + next;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(" || ch === "{") depth++;
    if (ch === ")" || ch === "}") depth = Math.max(0, depth - 1);
    if (depth === 0) {
      if (ch === "&" && next === "&") {
        parts.push(cur.trim());
        cur = "";
        i++;
        continue;
      }
      if (ch === ";" || ch === "\n" || ch === "|" || ch === "&") return [src];
    }
    cur += ch;
  }
  if (quote || depth !== 0) return [src];
  parts.push(cur.trim());
  if (parts.some((p) => !p)) return [src];
  const stateful = /^(cd|pushd|popd|export|unset|set|source|\.|alias|trap|[A-Za-z_][A-Za-z0-9_]*=\S*)(\s|$)/;
  // `VAR=x cmd` (an assignment prefix of a command) is self-contained; a bare `VAR=x` is not.
  const bareAssignment = /^[A-Za-z_][A-Za-z0-9_]*=\S*$/;
  if (parts.some((p) => (stateful.test(p) && !/^[A-Za-z_][A-Za-z0-9_]*=\S*\s+\S/.test(p)) || bareAssignment.test(p))) {
    return [src];
  }
  return parts;
}

/**
 * Short, stable name for a stage: `npm run typecheck` -> typecheck, `npm test` -> test, else stage<N>.
 * @param {string} cmd
 * @param {number} index
 * @param {Set<string>} used
 */
export function stageName(cmd, index, used = new Set()) {
  const m =
    /^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?([A-Za-z][\w:.-]*)\s*$/.exec(cmd.trim()) ||
    /^(?:npx\s+)?([A-Za-z][\w.-]*)(?:\s|$)/.exec(cmd.trim());
  let name = (m ? m[1] : "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 24);
  if (!name || name === "run" || name === "node" || name === "bash" || name === "sh") name = `stage${index + 1}`;
  let unique = name;
  for (let n = 2; used.has(unique); n++) unique = `${name}_${n}`;
  used.add(unique);
  return unique;
}

/**
 * Bounded excerpt of a failed stage: the first lines that look like failures plus the tail.
 * @param {string} text ANSI-free stage output
 * @returns {string[]}
 */
export function failureExcerpt(text, maxMatches = EXCERPT_MATCHES, tailLines = EXCERPT_TAIL) {
  const lines = String(text || "").replace(/\s+$/, "").split(/\r?\n/);
  const cut = (s) => (s.length > 220 ? `${s.slice(0, 217)}...` : s);
  if (lines.length <= maxMatches + tailLines) return lines.map(cut);
  const head = lines.slice(0, lines.length - tailLines);
  const hit = /(\bFAIL\b|✗|×|\berror TS\d+|\bError:|AssertionError|Type error|Failed to compile|ELIFECYCLE|npm ERR!|\bnot ok\b)/;
  const matches = [];
  for (const line of head) {
    if (hit.test(line)) matches.push(cut(line));
    if (matches.length >= maxMatches) break;
  }
  const out = [...matches];
  if (matches.length) out.push("[...]");
  return out.concat(lines.slice(-tailLines).map(cut));
}

/**
 * Keep at most maxFiles logs no older than maxAgeDays.
 * @returns {number} files removed
 */
export function pruneLogs(dir, { maxFiles = LOG_KEEP_FILES, maxAgeDays = LOG_KEEP_DAYS, now = Date.now() } = {}) {
  let removed = 0;
  try {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith(".log"))
      .map((f) => ({ f, mtime: statSync(path.join(dir, f)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    files.forEach((entry, i) => {
      if (i >= maxFiles || now - entry.mtime > maxAgeDays * 86_400_000) {
        rmSync(path.join(dir, entry.f), { force: true });
        removed++;
      }
    });
  } catch {
    // best-effort
  }
  return removed;
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function stats(values) {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  return { n: sorted.length, p50: percentile(sorted, 50), p90: percentile(sorted, 90), max: sorted.at(-1) ?? null };
}

function claudeTranscript(session, env, home) {
  const projects = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, ".claude"), "projects");
  try {
    for (const dir of readdirSync(projects)) {
      const file = path.join(projects, dir, `${session}.jsonl`);
      if (existsSync(file)) return file;
    }
  } catch {
    // No Claude Code config dir.
  }
  return "";
}

function detectRuntime(env) {
  if (env.HARNESS_RUNTIME) return String(env.HARNESS_RUNTIME);
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_SESSION_ID) return "claude-code";
  if (env.GEMINI_CLI === "1") return "gemini-cli";
  // AI_AGENT is `<runtime>_<version>_<role>` (e.g. claude-code_2-1-346_agent).
  const agent = /^([a-z][a-z0-9-]*)_/i.exec(String(env.AI_AGENT || ""))?.[1];
  return agent ? agent.toLowerCase() : UNKNOWN;
}

/**
 * Who ran the gate, for the gate-runs.jsonl row (GOZS-1628): session, model, runtime, branch and issue, read from
 * the environment of the run. A field that cannot be determined is UNKNOWN, never null or "".
 * Model: HARNESS_MODEL/ANTHROPIC_MODEL, else the per-session cache the guard writes (`model-<session>.txt`), else
 * for Claude Code the session transcript (`<config>/projects/<dir>/<session>.jsonl`, bounded read).
 * Issue: from the branch name, else HARNESS_ISSUE (harness-ship passes the one it resolved), else the Multica
 * task folder (`<prefix>-<n>-<hex>/workdir/<repo>`: a direct gate run on an agent/* checkout, GOZS-1632).
 * @param {{ repoRoot: string, telemetryDir: string, env?: NodeJS.ProcessEnv, home?: string }} ctx
 */
export function runContext({ repoRoot, telemetryDir, env = process.env, home = os.homedir() }) {
  const session = String(env.HARNESS_SESSION_ID || env.CLAUDE_SESSION_ID || env.CLAUDE_CODE_SESSION_ID || "").trim();
  const runtime = detectRuntime(env);
  let model = String(env.HARNESS_MODEL || env.ANTHROPIC_MODEL || "").trim();
  if (!model && session) {
    try {
      model = readFileSync(path.join(telemetryDir, `model-${session.replace(/[^\w.-]/g, "_").slice(0, 120)}.txt`), "utf8").trim();
    } catch {
      // Not cached by the guard.
    }
  }
  if (!model && session && runtime === "claude-code") model = readTranscriptModel(claudeTranscript(session, env, home));
  const { branch, issue } = branchInfo(repoRoot);
  const envIssue = String(env.HARNESS_ISSUE || "").trim();
  return {
    session: session || UNKNOWN,
    model: model || UNKNOWN,
    runtime,
    branch: branch || UNKNOWN,
    issue: issue || envIssue || issueFromTaskDir(repoRoot) || UNKNOWN,
  };
}

/**
 * Aggregate gate-runs.jsonl rows: the input to calibrate per-stage targets with real data.
 * @param {object[]} rows
 * @param {{ since?: string, until?: string }} [range]
 */
export function summarizeRuns(rows, range = {}) {
  const since = range.since ? Date.parse(range.since) : -Infinity;
  const until = range.until ? Date.parse(range.until) : Infinity;
  const inRange = rows.filter((r) => {
    const t = Date.parse(r?.ts);
    return Number.isFinite(t) && t >= since && t < until;
  });
  const isPreflight = (r) => String(r.failed_stage || "").startsWith(PREFLIGHT_PREFIX);
  // `ran`: the stages started. A run without a slot and a cut before the stages (preflight) ran none.
  const ran = inRange.filter((r) => r.failed_stage !== "lock" && !isPreflight(r));
  const green = ran.filter((r) => r.ok === true);
  const preflight = inRange.filter(isPreflight);
  const notGreen = inRange.filter((r) => r.ok !== true);
  const byInfra = { lock: 0, deadline: 0, "rpc-timeout": 0, none: 0, unknown: 0 };
  for (const r of notGreen) byInfra[infraOfRow(r)] += 1;
  const infraCount = INFRA_KINDS.reduce((n, k) => n + byInfra[k], 0);
  const byExitCode = {};
  for (const r of inRange) {
    const code = String(Number.isFinite(r.exit_code) ? r.exit_code : r.ok === true ? 0 : "?");
    byExitCode[code] = (byExitCode[code] || 0) + 1;
  }
  const preflightBy = {};
  for (const r of preflight) preflightBy[r.failed_stage] = (preflightBy[r.failed_stage] || 0) + 1;
  const load = (r) => (!Number.isFinite(r.holders_at_start) ? "unknown" : r.holders_at_start > 0 ? "shared" : "alone");
  const stageNames = [...new Set(green.flatMap((r) => Object.keys(r.stages_ms || {})))];
  const projectNames = [...new Set(green.flatMap((r) => Object.keys(r.vitest?.projects || {})))];
  const failedBy = {};
  for (const r of ran) if (!r.ok) failedBy[r.failed_stage || "?"] = (failedBy[r.failed_stage || "?"] || 0) + 1;
  return {
    runs: inRange.length,
    ran: ran.length,
    green: green.length,
    red: ran.length - green.length,
    queueFull: inRange.length - ran.length - preflight.length,
    preflightFailed: preflight.length,
    preflightByStage: preflightBy,
    failedByStage: failedBy,
    byExitCode,
    // Non-green runs by cause. `unknown`: red rows older than telemetría v5 (rpc-timeout cannot be told).
    byInfra,
    notGreen: notGreen.length,
    infraNotGreen: infraCount,
    infraPct: notGreen.length ? Math.round((1000 * infraCount) / notGreen.length) / 10 : null,
    rpcTimeoutSeen: inRange.filter((r) => r.rpc_timeout === true).length,
    // Green total by load: alone (no other gate held a slot at start), shared, unknown (old rows, no queue).
    greenTotalMsByLoad: Object.fromEntries(
      ["alone", "shared", "unknown"].map((k) => [k, stats(green.filter((r) => load(r) === k).map((r) => r.total_ms))]),
    ),
    // Durations only from green runs: a red run stops early and would make every later stage look faster.
    totalMs: stats(green.map((r) => r.total_ms)),
    lockWaitMs: stats(inRange.map((r) => r.lock_wait_ms)),
    waitedOver1s: inRange.filter((r) => r.lock_wait_ms > 1000).length,
    stagesMs: Object.fromEntries(stageNames.map((s) => [s, stats(green.map((r) => r.stages_ms?.[s]))])),
    vitestProjectsSpanMs: Object.fromEntries(
      projectNames.map((p) => [p, stats(green.map((r) => r.vitest?.projects?.[p]?.span_ms))]),
    ),
    vitestProjectsSumMs: Object.fromEntries(
      projectNames.map((p) => [p, stats(green.map((r) => r.vitest?.projects?.[p]?.sum_ms))]),
    ),
  };
}

function parseArgs(argv) {
  const opts = { summary: false, json: false, trigger: process.env.HARNESS_GATE_TRIGGER || "gate" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => argv[++i];
    if (a === "--repo") opts.repo = value();
    else if (a === "--project") opts.project = value();
    else if (a === "--gate") opts.gate = value();
    else if (a === "--trigger") opts.trigger = value();
    else if (a === "--summary") opts.summary = true;
    else if (a === "--since") opts.since = value();
    else if (a === "--until") opts.until = value();
    else if (a === "--json") opts.json = true;
    else if (a === "--record-preflight") opts.preflight = value();
    else if (a === "--started-ms") opts.startedMs = value();
    else if (a === "--exit-code") opts.exitCode = value();
    else if (a === "--layers") opts.layers = value();
    else if (a === "--help" || a === "-h") opts.help = true;
    else opts.error = `unknown argument: ${a}`;
  }
  return opts;
}

function envNumber(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function git(repoRoot, args) {
  const res = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  return res.status === 0 ? res.stdout.trim() : "";
}

function killTree(child) {
  if (!child?.pid) return;
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // already gone
    }
  }
}

function fmtSeconds(ms) {
  return `${(ms / 1000).toFixed(1)} s`;
}

/**
 * Run one stage through bash, writing its ANSI-free, secret-redacted output to the log.
 * @returns {Promise<{ code: number, ms: number, output: string, timedOut: boolean, rpcTimeout: boolean }>}
 */
function runStage(cmd, { cwd, env, logFd, verbose, deadlineAt, onChild }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(resolveBash(), ["-c", cmd], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    onChild(child);
    // Keep only the last part in memory for the excerpt; the log has everything.
    let kept = "";
    let timedOut = false;
    // Seen anywhere in the stage output, not only in the part kept (the marker may be cut between two chunks).
    let rpcTimeout = false;
    let carry = "";
    const onData = (chunk) => {
      const clean = redactSecrets(stripAnsi(chunk.toString("utf8")));
      if (!rpcTimeout) {
        rpcTimeout = RPC_TIMEOUT_RE.test(carry + clean);
        carry = (carry + clean).slice(-64);
      }
      try {
        writeSync(logFd, clean);
      } catch {
        // disk full or log gone: the stage result still stands
      }
      if (verbose) process.stdout.write(chunk);
      kept = (kept + clean).slice(-400_000);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    let timer = null;
    if (deadlineAt) {
      timer = setTimeout(() => {
        timedOut = true;
        killTree(child);
      }, Math.max(0, deadlineAt - started));
    }
    const done = (code) => {
      if (timer) clearTimeout(timer);
      onChild(null);
      resolve({ code, ms: Date.now() - started, output: kept, timedOut, rpcTimeout });
    };
    child.on("error", (err) => {
      onData(Buffer.from(`\n[harness-gate] no se pudo lanzar la etapa: ${err.message}\n`));
      done(127);
    });
    child.on("close", (code, signal) => done(code ?? (signal ? 137 : 1)));
  });
}

/**
 * gate-runs.jsonl row of a cut before the stages (harness drift, claim-check, ...): today's `exit 1` of
 * harness-gate.sh that left no trace. `failed_stage` is `preflight:<name>`; nothing ran, so no log and no stages.
 */
function preflightRow({ repoRoot, telemetryDir, opts }) {
  const now = Date.now();
  const startedMs = Number(opts.startedMs);
  const started = Number.isFinite(startedMs) && startedMs > 0 && startedMs <= now ? startedMs : now;
  const exitCode = Number.isInteger(Number(opts.exitCode)) && opts.exitCode !== undefined ? Number(opts.exitCode) : 1;
  const name = /^[a-z0-9][a-z0-9_-]{0,23}$/.test(String(opts.preflight || "")) ? String(opts.preflight) : UNKNOWN;
  const head = git(repoRoot, ["rev-parse", "HEAD"]);
  const context = runContext({ repoRoot, telemetryDir });
  const stamp = new Date(started).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const layers = {};
  for (const pair of String(opts.layers || "").split(",")) {
    const m = /^([a-z][a-z0-9_]{0,23})=(\d{1,9})$/.exec(pair.trim());
    if (m) layers[m[1]] = Number(m[2]);
  }
  const row = {
    v: GATE_RUNS_SCHEMA,
    run_id: `${stamp}-${head.slice(0, 8) || "nohead"}-${process.pid}-pre`,
    ts: new Date(started).toISOString(),
    session: context.session,
    model: context.model,
    runtime: context.runtime,
    branch: context.branch,
    issue: context.issue,
    head,
    trigger: String(opts.trigger || "gate").slice(0, 24),
    ok: false,
    failed_stage: `${PREFLIGHT_PREFIX}${name}`,
    exit_code: exitCode,
    slots: Math.trunc(envNumber("HARNESS_GATE_SLOTS", DEFAULT_SLOTS)),
    lock_wait_ms: 0,
    queue_depth: 0,
    cores: os.availableParallelism(),
    total_ms: Math.max(0, now - started),
    stages_ms: {},
    layers_ms: layers,
    infra: null,
    rpc_timeout: false,
    holders_at_start: null,
    holders_peak: null,
    failed_tests: 0,
    failed_files: [],
    projects_run: [],
  };
  if (process.env.HARNESS_SHIP_ID) row.ship_id = String(process.env.HARNESS_SHIP_ID).slice(0, 64);
  return row;
}

function readStageReport(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/**
 * @param {string[]} argv
 * @param {{ log?: (s: string) => void, err?: (s: string) => void, sleep?: (ms: number) => Promise<void> }} [deps]
 * @returns {Promise<number>} exit code
 */
export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const opts = parseArgs(argv);
  if (opts.help) {
    log(USAGE);
    return 0;
  }
  if (opts.error) {
    err(`ERROR: ${opts.error}\n\n${USAGE}`);
    return 2;
  }

  const repoRoot = path.resolve(opts.repo || git(process.cwd(), ["rev-parse", "--show-toplevel"]) || process.cwd());
  const telemetryDir = resolveTelemetryDir(repoRoot);
  const runsFile = path.join(telemetryDir, "gate-runs.jsonl");

  if (opts.summary) {
    let rows = [];
    try {
      rows = readFileSync(runsFile, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .flatMap((line) => {
          try {
            return [JSON.parse(line)];
          } catch {
            return [];
          }
        });
    } catch {
      // no runs yet
    }
    const summary = { file: runsFile, since: opts.since || null, until: opts.until || null, ...summarizeRuns(rows, opts) };
    if (opts.json) log(JSON.stringify(summary, null, 2));
    else {
      log(`[gate-runs] ${summary.runs} corridas (${summary.green} verdes, ${summary.red} rojas, ${summary.queueFull} sin turno) en ${runsFile}`);
      const row = (label, s) => log(`  ${label.padEnd(22)} n=${s.n} p50=${s.p50 ?? "-"} ms p90=${s.p90 ?? "-"} ms max=${s.max ?? "-"} ms`);
      const inf = summary.byInfra;
      log(
        `  no verdes por causa: sin turno ${inf.lock}, plazo ${inf.deadline}, rpc-timeout ${inf["rpc-timeout"]}, ` +
          `fallo real ${inf.none}, sin clasificar ${inf.unknown} (filas viejas); cortes previos (preflight) ${summary.preflightFailed}`,
      );
      log(`  infraestructura: ${summary.infraNotGreen} de ${summary.notGreen} no verdes (${summary.infraPct ?? "-"} %)`);
      log(`  por código de salida: ${Object.entries(summary.byExitCode).map(([c, n]) => `${c}=${n}`).join(", ") || "-"}`);
      row("total (verdes)", summary.totalMs);
      row("  verde sola", summary.greenTotalMsByLoad.alone);
      row("  verde con otro gate", summary.greenTotalMsByLoad.shared);
      if (summary.greenTotalMsByLoad.unknown.n) row("  verde sin dato", summary.greenTotalMsByLoad.unknown);
      row("espera de turno", summary.lockWaitMs);
      for (const [name, s] of Object.entries(summary.stagesMs)) row(`etapa ${name}`, s);
      for (const [name, s] of Object.entries(summary.vitestProjectsSpanMs)) row(`vitest ${name} (tramo)`, s);
    }
    return 0;
  }

  if (opts.preflight !== undefined) {
    // Never fails and never prints: harness-gate.sh already said why it stops and keeps its own exit code.
    try {
      if (process.env.HARNESS_TELEMETRY !== "0") {
        mkdirSync(telemetryDir, { recursive: true });
        appendFileSync(runsFile, JSON.stringify(preflightRow({ repoRoot, telemetryDir, opts })) + "\n");
      }
    } catch {
      // telemetry is best-effort
    }
    return 0;
  }

  const projectFile = opts.project || path.join(repoRoot, "harness", "project.json");
  let gateCmd = opts.gate || "";
  if (!gateCmd) {
    try {
      gateCmd = String(JSON.parse(readFileSync(projectFile, "utf8")).gate || "");
    } catch {
      gateCmd = "";
    }
  }
  if (!gateCmd.trim()) {
    err(`ERROR: Missing gate command in ${projectFile}`);
    return 1;
  }

  const started = Date.now();
  const head = git(repoRoot, ["rev-parse", "HEAD"]);
  const context = runContext({ repoRoot, telemetryDir });
  const branch = context.branch === UNKNOWN ? "" : context.branch;
  const stamp = new Date(started).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const runId = `${stamp}-${head.slice(0, 8) || "nohead"}-${process.pid}`;
  const logDir = path.join(telemetryDir, "gate-logs");
  const logPath = path.join(logDir, `${runId}.log`);
  const stageReport = path.join(os.tmpdir(), `harness-gate-${runId}.json`);
  const verbose = process.env.HARNESS_GATE_VERBOSE === "1";
  const slots = Math.trunc(envNumber("HARNESS_GATE_SLOTS", DEFAULT_SLOTS));
  const waitMs = envNumber("HARNESS_GATE_WAIT_S", DEFAULT_WAIT_MS / 1000) * 1000;
  const deadlineS = envNumber("HARNESS_GATE_DEADLINE_S", DEFAULT_DEADLINE_S);
  const deadlineAt = deadlineS > 0 ? started + deadlineS * 1000 : 0;
  const lockDir = process.env.HARNESS_GATE_LOCK_DIR || path.join(path.dirname(telemetryDir), "locks");

  const used = new Set();
  const stages = splitGate(gateCmd).map((cmd, i) => ({ cmd, name: stageName(cmd, i, used) }));
  const record = {
    v: GATE_RUNS_SCHEMA,
    run_id: runId,
    ts: new Date(started).toISOString(),
    session: context.session,
    model: context.model,
    runtime: context.runtime,
    branch: context.branch,
    issue: context.issue,
    head,
    trigger: String(opts.trigger || "gate").slice(0, 24),
    ok: false,
    failed_stage: null,
    exit_code: 0,
    slots,
    lock_wait_ms: 0,
    queue_depth: 0,
    cores: os.availableParallelism(),
    total_ms: 0,
    stages_ms: {},
    // Telemetría v5 (all optional for readers; rows written before it do not have them).
    infra: null,
    rpc_timeout: false,
    holders_at_start: null,
    holders_peak: null,
    failed_tests: 0,
    failed_files: [],
    projects_run: [],
  };
  if (process.env.HARNESS_SHIP_ID) record.ship_id = String(process.env.HARNESS_SHIP_ID).slice(0, 64);
  // What the run observed, turned into the fields above by finish(). Never read to decide the exit code.
  const seen = { lock: false, deadline: false, failed: false, stageRpc: false, tests: null };
  const sampleHolders = () => {
    try {
      const n = slot?.others?.();
      if (Number.isFinite(n)) record.holders_peak = Math.max(record.holders_peak ?? 0, n);
    } catch {
      // telemetry only
    }
  };

  let slot = null;
  let beat = null;
  let current = null;
  let logFd = null;
  const cleanup = () => {
    if (beat) clearInterval(beat);
    beat = null;
    if (current) killTree(current);
    if (slot) slot.release();
    slot = null;
    if (logFd !== null) {
      try {
        closeSync(logFd);
      } catch {
        // already closed
      }
      logFd = null;
    }
    rmSync(stageReport, { force: true });
  };
  const onSignal = (signal) => {
    cleanup();
    process.exit(signal === "SIGINT" ? 130 : 143);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const finish = (exitCode) => {
    record.exit_code = exitCode;
    record.total_ms = Date.now() - started;
    try {
      sampleHolders();
      if (seen.tests) {
        record.failed_tests = seen.tests.count;
        record.failed_files = seen.tests.files.slice(0, MAX_FAILED_FILES);
        record.failed_tests_source = seen.tests.source;
      }
      record.infra = classifyInfra({
        lock: seen.lock,
        deadline: seen.deadline,
        failed: seen.failed,
        rpcTimeout: seen.stageRpc,
        failedTests: record.failed_tests,
        failedFiles: (record.failed_files || []).length,
      });
    } catch {
      // telemetry only: the exit code below is already decided
    }
    let logBytes = 0;
    try {
      logBytes = statSync(logPath).size;
    } catch {
      // the queue-full path writes no log
    }
    if (logBytes) {
      record.log_path = path.relative(telemetryDir, logPath).replace(/\\/g, "/");
      record.log_bytes = logBytes;
    }
    cleanup();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
    try {
      mkdirSync(path.join(repoRoot, ".harness"), { recursive: true });
      writeFileSync(
        path.join(repoRoot, ".harness", "last-gate.json"),
        JSON.stringify({ ...record, log_path: logBytes ? logPath.replace(/\\/g, "/") : null, error_excerpt: record.error_excerpt }, null, 2) + "\n",
        "utf8",
      );
    } catch {
      // best-effort: the trace is a convenience for the next session
    }
    const { error_excerpt: _excerpt, ...row } = record;
    if (process.env.HARNESS_TELEMETRY !== "0") {
      try {
        mkdirSync(telemetryDir, { recursive: true });
        appendFileSync(runsFile, JSON.stringify(row) + "\n");
      } catch {
        // telemetry is best-effort
      }
    }
    pruneLogs(logDir);
    return exitCode;
  };

  if (slots > 0) {
    slot = await acquireGateSlot({
      dir: lockDir,
      slots,
      waitMs,
      sleep: deps.sleep,
      now: deps.now,
      owner: { branch, run_id: runId, worktree: repoRoot.replace(/\\/g, "/") },
      onWait: ({ holders }) =>
        log(
          `[harness-gate] ${slots} gate(s) en curso (${holders.map((h) => h.branch || `pid ${h.pid}`).join(", ") || "sin datos"}); espero turno hasta ${Math.round(waitMs / 1000)} s.`,
        ),
    });
    record.lock_wait_ms = slot.waitedMs;
    record.queue_depth = slot.queueDepth;
    if (!slot.acquired) {
      const holders = slot.holders.map((h) => h.branch || `pid ${h.pid}`).join(", ") || "sin datos";
      // No stages here: the gates that kept the slots.
      record.holders_at_start = slot.holders.length;
      record.holders_peak = slot.holders.length;
      seen.lock = true;
      slot = null;
      record.failed_stage = "lock";
      err(
        `[harness-gate] Sin turno (código 75): ${MSG_QUEUE_FULL}. Ya hay ${slots} gate(s) corriendo (${holders}) y esperé ${Math.round(record.lock_wait_ms / 1000)} s. ` +
          "El gate NO corrió y no hay fallo que arreglar. Si pasa dos veces seguidas, dejá la tarea en espera y avisá al PM.",
      );
      return finish(EXIT_QUEUE_FULL);
    }
    if (Number.isFinite(slot.holdersAtStart)) {
      record.holders_at_start = slot.holdersAtStart;
      record.holders_peak = slot.holdersAtStart;
    }
    beat = setInterval(() => {
      slot?.heartbeat();
      sampleHolders();
    }, HEARTBEAT_MS);
    beat.unref?.();
  }

  mkdirSync(logDir, { recursive: true });
  logFd = openSync(logPath, "a");
  writeSync(logFd, `# gate ${runId}\n# branch ${branch || "-"} head ${head || "-"}\n# gate: ${gateCmd}\n`);
  log(`[harness-gate] Executing project gate: ${gateCmd}`);
  if (stages.length > 1) log(`[harness-gate] ${stages.length} etapas: ${stages.map((s) => s.name).join(" → ")}. Salida completa: ${logPath.replace(/\\/g, "/")}`);

  const stageEnv = { ...process.env, HARNESS_GATE_RUN_ID: runId, HARNESS_GATE_STAGE_REPORT: stageReport };
  for (const stage of stages) {
    if (deadlineAt && Date.now() >= deadlineAt) {
      record.failed_stage = stage.name;
      seen.deadline = true;
      err(`[harness-gate] Código 124: ${MSG_DEADLINE}. Se agotó el plazo de ${deadlineS} s antes de la etapa ${stage.name}; no hay sello.`);
      return finish(EXIT_DEADLINE);
    }
    writeSync(logFd, `\n===== etapa ${stage.name}: ${stage.cmd} =====\n`);
    const res = await runStage(stage.cmd, {
      cwd: repoRoot,
      env: { ...stageEnv, HARNESS_GATE_STAGE: stage.name },
      logFd,
      verbose,
      deadlineAt,
      onChild: (child) => {
        current = child;
      },
    });
    record.stages_ms[stage.name] = res.ms;
    const report = readStageReport(stageReport);
    let stageRpc = res.rpcTimeout === true;
    let stageTests = null;
    if (report?.projects && !record.vitest) {
      // failed_tests / failed_files / rpc_timeout go to the top of the row; the rest stays under `vitest`.
      const { failed_tests: reported, failed_files: reportedFiles, rpc_timeout: reportedRpc, ...timings } = report;
      record.vitest = timings;
      rmSync(stageReport, { force: true });
      try {
        const projects = Object.entries(report.projects);
        record.projects_run = projects.map(([name]) => name);
        const count = Number.isFinite(reported) ? reported : projects.reduce((n, [, p]) => n + (Number(p?.failed) || 0), 0);
        stageTests = { count, files: Array.isArray(reportedFiles) ? reportedFiles.map(String) : [], source: "reporter" };
        if (reportedRpc === true) stageRpc = true;
      } catch {
        // telemetry only
      }
    }
    try {
      if (stageRpc) record.rpc_timeout = true;
      if (!stageTests && (res.timedOut || res.code !== 0)) {
        // No report (the reporter is not wired, or the run died before writing it): read the stage output.
        const fromLog = failedTestsFromLog(res.output);
        if (fromLog.count !== null || fromLog.files.length) {
          stageTests = { count: Math.max(fromLog.count ?? 0, fromLog.files.length), files: fromLog.files, source: "log" };
        }
      }
      if (stageTests) seen.tests = stageTests;
      if (res.timedOut) seen.deadline = true;
      else if (res.code !== 0) {
        seen.failed = true;
        seen.stageRpc = stageRpc;
      }
    } catch {
      // telemetry only
    }
    if (res.timedOut) {
      record.failed_stage = stage.name;
      err(
        `[harness-gate] Código 124: ${MSG_DEADLINE}. Plazo de ${deadlineS} s agotado en la etapa ${stage.name} (${fmtSeconds(res.ms)}): la corté y liberé el turno. ` +
          `No hay sello. Log: ${logPath.replace(/\\/g, "/")}`,
      );
      return finish(EXIT_DEADLINE);
    }
    if (res.code !== 0) {
      record.failed_stage = stage.name;
      const lines = failureExcerpt(res.output);
      record.error_excerpt = lines.join("\n").slice(0, 6000);
      err(`[harness-gate] Etapa ${stage.name} FALLÓ (exit ${res.code}, ${fmtSeconds(res.ms)}): ${stage.cmd}`);
      if (!verbose) err(lines.join("\n"));
      err(`[harness-gate] Salida completa de la etapa: ${logPath.replace(/\\/g, "/")}`);
      return finish(res.code || 1);
    }
    log(`[harness-gate] etapa ${stage.name}: ok en ${fmtSeconds(res.ms)}`);
  }

  record.ok = true;
  const projects = record.vitest?.projects
    ? ` (vitest: ${Object.entries(record.vitest.projects).map(([n, p]) => `${n} ${fmtSeconds(p.span_ms)}`).join(", ")})`
    : "";
  log(`[harness-gate] gate ok en ${fmtSeconds(Date.now() - started)}, espera de turno ${fmtSeconds(record.lock_wait_ms)}${projects}`);
  return finish(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      process.stderr.write(`[harness-gate] runner error: ${e?.stack || e}\n`);
      process.exit(1);
    },
  );
}

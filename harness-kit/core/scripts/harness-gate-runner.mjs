#!/usr/bin/env node
// Runs the project gate by stages (timed, logged to a file) behind a K-slot semaphore; `--summary` reads gate-runs.jsonl.
//
// Usage (called by harness-gate.sh; rarely by hand):
//   harness-gate-runner.mjs [--repo <dir>] [--project <harness/project.json>] [--trigger <name>] [--base <ref>] [--all]
//   harness-gate-runner.mjs --preflight-checks [--base <ref>] [--repo <dir>] [--project <project.json>]
//       (the quick checks of `gate_preflight` whose paths the diff touches; no slot, no stages; exit 1 = one failed)
//   harness-gate-runner.mjs --summary [--since <ISO>] [--until <ISO>] [--json] [--repo <dir>]
//   harness-gate-runner.mjs --record-preflight <name> [--started-ms <epoch ms>] [--exit-code <n>] [--layers k=ms,...]
//       (harness-gate.sh: one gate-runs.jsonl row for a cut BEFORE the stages; always exits 0)
//
// The stages are the gate of project.json split on its top-level `&&`: the very same commands, in the same
// order, cut on the first failure. The seal keeps `gate === project.gate`; nothing else is run or skipped.
//
// Test projects by diff (L-005): with `gate_projects` in project.json the test stage only runs the projects the
// diff against the base needs (HARNESS_GATE_PROJECTS, read by the test runner config). Everything runs when the
// diff cannot be computed, on a branch matching `all_on_branch`, with --all or HARNESS_GATE_ALL=1.
//
// Env:
//   HARNESS_GATE_SLOTS        gates at once across the worktrees of this clone (default 1; 0 = no queue). A branch
//                             of `all_on_branch` takes every slot and runs alone (GOZS-1808)
//   HARNESS_GATE_WAIT_S       max seconds waiting for a slot (default 90; 240 for a branch of `all_on_branch`);
//                             then exit 75 without running
//   HARNESS_GATE_ALL=1        run every test project, whatever the diff says (same as --all)
//   HARNESS_GATE_RPC_TIMEOUT_RED=1  a worker RPC timeout with no failed test is red again (default: green + infra_warn)
//   HARNESS_GATE_PREFLIGHT=0  skip the quick checks of `gate_preflight`
//   HARNESS_GATE_DEADLINE_S   max seconds for the stages, counted from the slot (default 560; 0 = none); then exit
//                             124, slot released
//   HARNESS_GATE_DEADLINE_ALL_S  deadline on a branch of `all_on_branch`, which runs every project (default 1200;
//                             never below HARNESS_GATE_DEADLINE_S; with HARNESS_GATE_DEADLINE_S=0 there is none).
//                             There the gate runs alone (it holds every slot)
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
  describeHolders,
} from "../lib/gate-lock.mjs";
import { MAX_FAILED_FILES, RPC_TIMEOUT_RE, countRpcTimeoutErrors } from "../lib/vitest-stage-reporter.mjs";

export const GATE_RUNS_SCHEMA = 1;
export { EXIT_DEADLINE };
export const DEFAULT_DEADLINE_S = 560;
// GOZS-1808: a harness branch (`all_on_branch`) runs every project: 460-635 s of stages alone in gate-runs.jsonl,
// plus up to 240 s waiting for a slot with HARNESS_GATE_SLOTS=2. 560 s cut 6 of 20 such runs with 124.
// Alone (exclusive) the full suite still took 812-830 s of tests (851-862 s total) with the host loaded: every
// project ~1.6x slower than its 423-611 s, so 900 s left ~4% margin. 1200 s is ~1.4x the slowest complete run.
export const DEFAULT_DEADLINE_ALL_S = 1200;
// GOZS-1897 (L-006 D3): max wait for a slot on a product branch. The deadline now starts at the slot, so the wait
// plus build + test must fit the external ceiling (`timeout 590`, Bash's 600 s): past 90 s, exit 75 instead of
// starting a gate that the ceiling would kill. An exclusive (all-branch) gate keeps DEFAULT_WAIT_MS (240 s).
export const DEFAULT_PRODUCT_WAIT_MS = 90_000;

/**
 * Max ms waiting for a slot: HARNESS_GATE_WAIT_S when set, else 90 s on a product branch and 240 s for an
 * exclusive gate.
 * @param {{ exclusive?: boolean, env?: Record<string, string | undefined> }} input
 */
export function gateWaitMs({ exclusive = false, env = process.env } = {}) {
  const fallback = exclusive ? DEFAULT_WAIT_MS : DEFAULT_PRODUCT_WAIT_MS;
  return envNumber("HARNESS_GATE_WAIT_S", fallback / 1000, env) * 1000;
}

/**
 * Deadline in seconds of a gate run (0 = none). Only a branch of `all_on_branch` (plan why "all-branch") gets the
 * longer one; product branches keep HARNESS_GATE_DEADLINE_S (default 560).
 * @param {{ why?: string, env?: Record<string, string | undefined> }} input
 */
export function gateDeadlineS({ why = "", env = process.env } = {}) {
  const base = envNumber("HARNESS_GATE_DEADLINE_S", DEFAULT_DEADLINE_S, env);
  if (base <= 0 || why !== "all-branch") return base;
  return Math.max(base, envNumber("HARNESS_GATE_DEADLINE_ALL_S", DEFAULT_DEADLINE_ALL_S, env));
}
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
  harness-gate-runner.mjs [--repo <dir>] [--project <project.json>] [--trigger <name>] [--base <ref>] [--all]
  harness-gate-runner.mjs --preflight-checks [--base <ref>] [--repo <dir>] [--project <project.json>]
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

/** Env var the gate sets for the test stage: comma-separated test projects to run (read by the runner config). */
export const PROJECTS_ENV = "HARNESS_GATE_PROJECTS";
const SPEC_FILE_RE = /\.(?:spec|test)\.[cm]?[jt]sx?$/;
const CHECK_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,23}$/;
export const PREFLIGHT_TIMEOUT_S = 120;

/**
 * Path pattern of the gate config (`gate_projects`, `gate_preflight`): `dir/` is a prefix, `*` is anything
 * (slashes included) and a pattern without either is the exact path.
 */
export function pathMatches(pattern, file) {
  const pat = String(pattern || "").replace(/\\/g, "/").replace(/^\.\//, "");
  const target = String(file || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (!pat || !target) return false;
  const body = pat.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${pat.endsWith("/") ? ".*" : ""}$`).test(target);
}

function gitRaw(repoRoot, args) {
  const res = spawnSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
  return res.status === 0 ? String(res.stdout || "") : null;
}

/**
 * Ref the diff of the branch is taken against: `base` when given (and only that one), else HARNESS_BASE_REF,
 * the integration branch of the project and main. "" when none exists: the caller then runs everything.
 */
export function resolveDiffBase(repoRoot, { base = "", project = {}, env = process.env } = {}) {
  const def = typeof project?.default_base_branch === "string" ? project.default_base_branch.trim() : "";
  const candidates = base ? [base] : [String(env.HARNESS_BASE_REF || "").trim(), def && `origin/${def}`, def, "origin/main", "main"];
  for (const ref of candidates) {
    if (!ref || ref.startsWith("-")) continue;
    if (gitRaw(repoRoot, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]) !== null) return ref;
  }
  return "";
}

/**
 * Files the branch changes against the base (merge-base...HEAD), plus the working tree and the untracked ones.
 * `status` is A (added), D (deleted) or M. `ok: false` when any of it cannot be computed: nobody may skip
 * anything on a partial list.
 * @returns {{ ok: boolean, base: string, files: Array<{ status: string, path: string }> }}
 */
export function changedFiles(repoRoot, options = {}) {
  const base = resolveDiffBase(repoRoot, options);
  if (!base) return { ok: false, base: "", files: [] };
  const committed = gitRaw(repoRoot, ["diff", "--name-status", "--no-renames", `${base}...HEAD`]);
  const working = gitRaw(repoRoot, ["diff", "--name-status", "--no-renames", "HEAD"]);
  const untracked = gitRaw(repoRoot, ["ls-files", "--others", "--exclude-standard"]);
  if (committed === null || working === null || untracked === null) return { ok: false, base, files: [] };
  const byPath = new Map();
  const put = (status, file) => {
    const clean = String(file || "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
    if (!clean) return;
    const kind = status === "A" || status === "D" ? status : "M";
    // A file the branch adds stays "added" when the working tree edits it again.
    byPath.set(clean, byPath.get(clean) === "A" && kind === "M" ? "A" : kind);
  };
  for (const text of [committed, working]) {
    for (const line of text.split(/\r?\n/)) {
      const m = /^([A-Z])\d*\t(.+)$/.exec(line);
      if (m) put(m[1], m[2]);
    }
  }
  for (const line of untracked.split(/\r?\n/)) put("A", line);
  return { ok: true, base, files: [...byPath].map(([file, status]) => ({ status, path: file })).sort((a, b) => a.path.localeCompare(b.path)) };
}

function safeRegExp(source) {
  try {
    return typeof source === "string" && source ? new RegExp(source) : null;
  } catch {
    return null;
  }
}

/**
 * Test projects of the gate for a diff (L-005). `config` is `gate_projects` of project.json:
 *   always           projects that always run
 *   on_paths         { <project>: [path patterns] }: runs when the diff touches one (see pathMatches)
 *   on_spec_content  { <project>: "<regex>" }: also runs when a changed spec file matches (how the test runner
 *                    config sorts the specs into projects, so a new spec always runs in its own project)
 *   all_on_branch    regex of the branches that always run everything
 *   ignore           [path patterns] of changed files that trigger no project (GOZS-1833: the lesson
 *                    harness/experience/<ISSUE>.jsonl that harness-ship commits on every PR)
 * `selected: null` means "do not filter" (no config, forced, or nothing to skip). `why`: no-config, all-flag,
 * all-branch, no-diff (the diff could not be computed) or diff.
 * @param {{ config?: any, diff?: { ok: boolean, files: Array<{ status: string, path: string }> }, branch?: string,
 *   all?: boolean, readSpec?: (file: string) => string }} input
 * @returns {{ selected: string[] | null, skipped: string[], why: string, triggers: Record<string, string> }}
 */
export function selectProjects({ config, diff, branch = "", all = false, readSpec = () => "" }) {
  const none = (why) => ({ selected: null, skipped: [], why, triggers: {} });
  const always = Array.isArray(config?.always) ? config.always.map(String).filter(Boolean) : [];
  const onPaths = config?.on_paths && typeof config.on_paths === "object" ? config.on_paths : {};
  if (!always.length || !Object.keys(onPaths).length) return none("no-config");
  if (all) return none("all-flag");
  if (branch && safeRegExp(config.all_on_branch)?.test(branch)) return none("all-branch");
  if (!diff?.ok) return none("no-diff");
  const selected = [...new Set(always)];
  const skipped = [];
  const triggers = {};
  const ignore = Array.isArray(config.ignore) ? config.ignore.map(String).filter(Boolean) : [];
  const files = diff.files.filter((f) => !ignore.some((p) => pathMatches(p, f.path)));
  const specs = files.filter((f) => f.status !== "D" && SPEC_FILE_RE.test(f.path));
  for (const [name, patterns] of Object.entries(onPaths)) {
    if (selected.includes(name)) continue;
    const list = Array.isArray(patterns) ? patterns : [];
    let hit = files.find((f) => list.some((p) => pathMatches(p, f.path)))?.path || "";
    const content = hit ? null : safeRegExp(config.on_spec_content?.[name]);
    if (content) {
      hit =
        specs.find((f) => {
          try {
            return content.test(readSpec(f.path));
          } catch {
            return true; // a spec that cannot be read is not a reason to skip its project
          }
        })?.path || "";
    }
    if (hit) {
      selected.push(name);
      triggers[name] = hit;
    } else skipped.push(name);
  }
  if (!skipped.length) return { selected: null, skipped: [], why: "diff", triggers };
  return { selected, skipped, why: "diff", triggers };
}

/** GOZS-1897: default worker cap of an isolated project (`gate_projects.isolate.max_workers` / env override). */
export const DEFAULT_ISOLATE_WORKERS = 2;
export const WORKERS_ENV = "HARNESS_VITEST_WORKERS";

/**
 * GOZS-1897 (L-006 D3): the test stage as sequential runs. `gate_projects.isolate` (project.json) is
 * `{ projects: ["harness"], stage: "test", max_workers: 2 }`: those projects run after the rest, in their own
 * vitest invocation capped at `max_workers` (HARNESS_GATE_ISOLATE_WORKERS overrides). The 19 real worker RPC
 * timeouts of gate-runs.jsonl all came from runs where `harness` (child processes) shared workers with the rest.
 * Returns null when the stage runs as one command (no config, another stage, or nothing isolated selected).
 * @param {{ config?: any, selected?: string[] | null, stage?: string, env?: Record<string, string | undefined> }} input
 * @returns {null | Array<{ projects: string[], env: Record<string, string> }>}
 */
export function isolateParts({ config, selected = null, stage = "", env = process.env } = {}) {
  const iso = config?.isolate;
  if (!iso || typeof iso !== "object") return null;
  const isolated = Array.isArray(iso.projects) ? iso.projects.map(String).filter(Boolean) : [];
  if (!isolated.length || stage !== String(iso.stage || "test")) return null;
  const always = Array.isArray(config.always) ? config.always.map(String) : [];
  const onPaths = config.on_paths && typeof config.on_paths === "object" ? Object.keys(config.on_paths) : [];
  const all = Array.isArray(selected) ? selected.map(String) : [...new Set([...always, ...onPaths])];
  const mine = all.filter((p) => isolated.includes(p));
  if (!mine.length) return null;
  const fallback = Number.isInteger(Number(iso.max_workers)) && Number(iso.max_workers) > 0 ? Number(iso.max_workers) : DEFAULT_ISOLATE_WORKERS;
  const raw = Number(env.HARNESS_GATE_ISOLATE_WORKERS);
  const workers = Number.isInteger(raw) && raw > 0 ? raw : fallback;
  const rest = all.filter((p) => !isolated.includes(p));
  const parts = [];
  if (rest.length) parts.push({ projects: rest, env: { [PROJECTS_ENV]: rest.join(",") } });
  parts.push({ projects: mine, env: { [PROJECTS_ENV]: mine.join(","), [WORKERS_ENV]: String(workers) } });
  return parts;
}

/** GOZS-1897: one stage report out of the reports of the sequential runs of an isolated test stage. */
export function mergeStageReports(reports) {
  const list = reports.filter((r) => r && r.projects);
  if (!list.length) return null;
  if (list.length === 1 && reports.length === 1) return list[0];
  const sum = (key) => list.reduce((n, r) => n + (Number(r[key]) || 0), 0);
  const files = [];
  for (const r of list) for (const f of Array.isArray(r.failed_files) ? r.failed_files : []) if (files.length < MAX_FAILED_FILES && !files.includes(f)) files.push(f);
  return {
    v: list[0].v ?? 1,
    workers: list.map((r) => r.workers ?? null),
    total_ms: sum("total_ms"),
    projects: Object.assign({}, ...list.map((r) => r.projects)),
    failed_tests: sum("failed_tests"),
    failed_files: files,
    failed_files_total: sum("failed_files_total"),
    unhandled_errors: sum("unhandled_errors"),
    rpc_timeout: list.some((r) => r.rpc_timeout === true),
    rpc_timeout_errors: sum("rpc_timeout_errors"),
    pending_tests: sum("pending_tests"),
    // A run that wrote no report (died before the end) keeps the merged report from passing for complete.
    ...(list.length < reports.length ? { incomplete: true } : {}),
  };
}

/**
 * GOZS-1833 (G3): gate stages the diff lets skip. `gate_stage_paths` (project.json) is `{ <stage>: { paths, except? } }`:
 * the stage only runs when a changed file matches `paths` and not `except`. Same doubts as selectProjects run
 * everything: --all, a branch of `gate_projects.all_on_branch`, no diff. `gate_projects.ignore` also applies here.
 * @returns {{ skip: string[], why: string, triggers: Record<string, string> }}
 */
export function selectStages({ config, projects = {}, diff, branch = "", all = false, stages = [] }) {
  const none = (why) => ({ skip: [], why, triggers: {} });
  if (!config || typeof config !== "object" || !Object.keys(config).length) return none("no-config");
  if (all) return none("all-flag");
  if (branch && safeRegExp(projects?.all_on_branch)?.test(branch)) return none("all-branch");
  if (!diff?.ok) return none("no-diff");
  const ignore = Array.isArray(projects?.ignore) ? projects.ignore.map(String).filter(Boolean) : [];
  const files = diff.files.filter((f) => !ignore.some((p) => pathMatches(p, f.path)));
  const skip = [];
  const triggers = {};
  for (const name of stages) {
    const rule = config[name];
    const paths = Array.isArray(rule?.paths) ? rule.paths.map(String).filter(Boolean) : [];
    if (!paths.length) continue; // a stage without a rule always runs
    const except = Array.isArray(rule.except) ? rule.except.map(String).filter(Boolean) : [];
    const hit = files.find((f) => paths.some((p) => pathMatches(p, f.path)) && !except.some((p) => pathMatches(p, f.path)));
    if (hit) triggers[name] = hit.path;
    else skip.push(name);
  }
  return { skip, why: "diff", triggers };
}

/**
 * Quick checks of `gate_preflight` (project.json) the diff triggers: `{ name, paths, cmd, on?, timeout_s? }`.
 * `on: "added"` only looks at the files the branch adds; the default looks at every changed file. Without a
 * diff every check runs (they are quick, and skipping one blind is how a full gate gets wasted).
 */
export function preflightChecks(config, diff) {
  const out = [];
  for (const raw of Array.isArray(config) ? config : []) {
    const name = String(raw?.name || "");
    const cmd = typeof raw?.cmd === "string" ? raw.cmd.trim() : "";
    const paths = Array.isArray(raw?.paths) ? raw.paths : [];
    if (!CHECK_NAME_RE.test(name) || !cmd || !paths.length) continue;
    const timeout = Number(raw.timeout_s);
    const check = { name, cmd, timeoutS: Number.isFinite(timeout) && timeout > 0 ? timeout : PREFLIGHT_TIMEOUT_S, matched: [] };
    if (diff?.ok) {
      const pool = raw.on === "added" ? diff.files.filter((f) => f.status === "A") : diff.files;
      check.matched = pool.filter((f) => paths.some((p) => pathMatches(p, f.path))).map((f) => f.path);
      if (!check.matched.length) continue;
    }
    out.push(check);
  }
  return out;
}

function summaryFailed(text, label) {
  let count = null;
  for (const m of String(text || "").matchAll(new RegExp(`^\\s*${label}\\s{2,}(.+)$`, "gm"))) count = Number(/(\d+) failed/.exec(m[1])?.[1] || 0);
  return count;
}

/**
 * L-005: true when a failed test stage is ONLY the worker RPC timeout (`Timeout calling "onTaskUpdate"`): the
 * test runner said 0 failed tests and 0 failed files, and every unhandled error is that timeout. It needs
 * positive evidence, from the stage report or else from the summary lines of the output; anything missing or
 * any other error keeps the stage red.
 * @param {{ rpcTimeout?: boolean, report?: any, output?: string }} stage
 */
export function rpcTimeoutOnly({ rpcTimeout = false, report = null, output = "" }) {
  if (!rpcTimeout) return false;
  if (report?.projects) {
    if (report.incomplete === true) return false; // GOZS-1897: a run of an isolated stage left no report
    const projects = Object.values(report.projects);
    const tests = projects.reduce((n, p) => n + (Number(p?.tests) || 0), 0);
    const failed = Math.max(Number(report.failed_tests) || 0, projects.reduce((n, p) => n + (Number(p?.failed) || 0), 0));
    const failedFiles = Math.max(Number(report.failed_files_total) || 0, Array.isArray(report.failed_files) ? report.failed_files.length : 0);
    const unhandled = Number(report.unhandled_errors);
    const rpcErrors = Number(report.rpc_timeout_errors);
    return tests > 0 && failed === 0 && failedFiles === 0 && report.rpc_timeout === true && rpcErrors >= 1 && unhandled === rpcErrors;
  }
  const failedTests = summaryFailed(output, "Tests");
  const failedFiles = summaryFailed(output, "Test Files");
  if (failedTests !== 0 || failedFiles !== 0 || failedTestsFromLog(output).files.length) return false;
  const caught = /caught (\d+) unhandled errors?/.exec(String(output));
  const rpcSeen = countRpcTimeoutErrors(output);
  return Boolean(caught) && Number(caught[1]) >= 1 && Number(caught[1]) <= rpcSeen;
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
    else if (a === "--base") opts.base = value();
    else if (a === "--all") opts.all = true;
    else if (a === "--preflight-checks") opts.preflightChecks = true;
    else if (a === "--help" || a === "-h") opts.help = true;
    else opts.error = `unknown argument: ${a}`;
  }
  return opts;
}

function envNumber(name, fallback, env = process.env) {
  const raw = env[name];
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
    // GOZS-1897: the marker is a whole line, so `carry` is the unfinished last line; if it grows past 4 KB it gets
    // a NUL in front, so its cut start never passes for the start of a line.
    let rpcTimeout = false;
    let carry = "";
    const onData = (chunk) => {
      const clean = redactSecrets(stripAnsi(chunk.toString("utf8")));
      if (!rpcTimeout) {
        const buf = carry + clean;
        rpcTimeout = RPC_TIMEOUT_RE.test(buf);
        carry = buf.slice(buf.lastIndexOf("\n") + 1);
        if (carry.length > 4096) carry = `\u0000${carry.slice(-4096)}`;
      }
      try {
        if (logFd !== null && logFd !== undefined) writeSync(logFd, clean);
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

/** `--layers "k=ms,..."` as `{ k: ms }`; a malformed pair is left out. */
export function parseLayers(text) {
  const layers = {};
  for (const pair of String(text || "").split(",")) {
    const m = /^([a-z][a-z0-9_]{0,23})=(\d{1,9})$/.exec(pair.trim());
    if (m) layers[m[1]] = Number(m[2]);
  }
  return layers;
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
  const layers = parseLayers(opts.layers);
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
  let project = {};
  try {
    project = JSON.parse(readFileSync(projectFile, "utf8")) || {};
  } catch {
    project = {};
  }

  if (opts.preflightChecks) {
    // Quick checks declared by the project, before a turn is asked for. Whatever breaks here (config, git) is
    // not a reason to stop a gate: only a check that ran and failed is.
    if (process.env.HARNESS_GATE_PREFLIGHT === "0") return 0;
    let checks = [];
    try {
      const declared = Array.isArray(project.gate_preflight) ? project.gate_preflight : [];
      if (!declared.length) return 0;
      checks = preflightChecks(declared, changedFiles(repoRoot, { base: opts.base || "", project }));
    } catch {
      return 0;
    }
    for (const check of checks) {
      const startedMs = Date.now();
      const touched = check.matched.length ? ` (${check.matched.length} archivo(s): ${check.matched.slice(0, 3).join(", ")}${check.matched.length > 3 ? ", …" : ""})` : "";
      log(`[harness-gate] Pre-flight ${check.name}${touched}: ${check.cmd}`);
      let child = null;
      const res = await runStage(check.cmd, {
        cwd: repoRoot,
        env: process.env,
        logFd: null,
        verbose: process.env.HARNESS_GATE_VERBOSE === "1",
        deadlineAt: startedMs + check.timeoutS * 1000,
        onChild: (c) => {
          child = c;
        },
      });
      if (child) killTree(child);
      if (res.code === 0 && !res.timedOut) {
        log(`[harness-gate] pre-flight ${check.name}: ok en ${fmtSeconds(res.ms)}`);
        continue;
      }
      const code = res.timedOut ? EXIT_DEADLINE : res.code || 1;
      err(failureExcerpt(res.output).join("\n"));
      err(
        `[harness-gate] PRE-FLIGHT ${check.name} FALLÓ (${res.timedOut ? `sin terminar en ${check.timeoutS} s` : `exit ${code}`}, ${fmtSeconds(res.ms)}): ${check.cmd}\n` +
          "[harness-gate] Es un chequeo rápido previo: NO cuenta como intento de gate (no se pidió turno ni corrieron las etapas). " +
          "Arreglá lo que marca, commiteá y volvé a correr el mismo comando.",
      );
      try {
        if (process.env.HARNESS_TELEMETRY !== "0") {
          mkdirSync(telemetryDir, { recursive: true });
          const row = preflightRow({ repoRoot, telemetryDir, opts: { ...opts, preflight: check.name, startedMs, exitCode: code } });
          appendFileSync(runsFile, JSON.stringify(row) + "\n");
        }
      } catch {
        // telemetry is best-effort
      }
      return 1;
    }
    return 0;
  }

  const gateCmd = String(opts.gate || project.gate || "");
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
  const lockDir = process.env.HARNESS_GATE_LOCK_DIR || path.join(path.dirname(telemetryDir), "locks");

  const used = new Set();
  const stages = splitGate(gateCmd).map((cmd, i) => ({ cmd, name: stageName(cmd, i, used) }));

  // L-005: test projects by diff. Any doubt (no config, no base, git error) runs everything.
  let plan = { selected: null, skipped: [], why: "no-config", triggers: {} };
  let diffInfo = { ok: false, base: "", files: [] };
  const all = opts.all === true || process.env.HARNESS_GATE_ALL === "1";
  try {
    if (!all && (project.gate_projects || project.gate_stage_paths)) {
      diffInfo = changedFiles(repoRoot, { base: opts.base || "", project });
    }
  } catch {
    diffInfo = { ok: false, base: "", files: [] };
  }
  try {
    if (project.gate_projects) {
      plan = selectProjects({
        config: project.gate_projects,
        diff: diffInfo,
        branch,
        all,
        readSpec: (file) => readFileSync(path.join(repoRoot, file), "utf8").slice(0, 512 * 1024),
      });
    }
  } catch {
    plan = { selected: null, skipped: [], why: "no-diff", triggers: {} };
  }
  // GOZS-1808: the deadline depends on the plan. GOZS-1897: it is moved by the slot wait once the gate holds it.
  const deadlineS = gateDeadlineS({ why: plan.why });
  let deadlineAt = deadlineS > 0 ? started + deadlineS * 1000 : 0;
  // GOZS-1833 (G3): stages the diff does not need (build without Next code). CI still runs them all.
  let stagePlan = { skip: [], why: "no-config", triggers: {} };
  try {
    stagePlan = selectStages({
      config: project.gate_stage_paths,
      projects: project.gate_projects,
      diff: diffInfo,
      branch,
      all,
      stages: stages.map((s) => s.name),
    });
  } catch {
    stagePlan = { skip: [], why: "no-diff", triggers: {} };
  }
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
    // GOZS-1897: harness-gate.sh's checks before the runner (migrations, drift, lesson, ppc, claim_check).
    layers_ms: parseLayers(opts.layers),
    // Telemetría v5 (all optional for readers; rows written before it do not have them).
    infra: null,
    rpc_timeout: false,
    holders_at_start: null,
    holders_peak: null,
    failed_tests: 0,
    failed_files: [],
    projects_run: [],
    // L-005: what the diff let the test stage skip (`projects_selected: null` = no filter) and why; `infra_warn`
    // "rpc-timeout" = a green run whose test stage only failed by the worker RPC timeout.
    projects_selected: plan.selected,
    projects_skipped: plan.skipped,
    projects_why: plan.why,
    diff_base: diffInfo.base || null,
    diff_files: diffInfo.ok ? diffInfo.files.length : null,
    // GOZS-1833 (G3): stages the diff let skip (gate_stage_paths); [] = all ran.
    stages_skipped: stagePlan.skip,
    infra_warn: null,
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
    // GOZS-1808: a branch of `all_on_branch` runs every project; with another gate beside it the test stage went
    // from ~560 s to 830-855 s and hit even the 900 s deadline. It takes every slot and runs alone.
    const exclusive = plan.why === "all-branch" && slots > 1;
    const waitMs = gateWaitMs({ exclusive });
    const turns = exclusive
      ? `rama de arnés: corre sola, espera que terminen los otros gates (${slots} turnos)`
      : `${slots} gate(s) a la vez`;
    slot = await acquireGateSlot({
      dir: lockDir,
      slots,
      waitMs,
      exclusive,
      sleep: deps.sleep,
      now: deps.now,
      owner: { branch, run_id: runId, worktree: repoRoot.replace(/\\/g, "/") },
      onWait: ({ holders }) =>
        log(
          `[harness-gate] El turno lo tiene ${describeHolders(holders, (deps.now || Date.now)())}; espero turno hasta ${Math.round(waitMs / 1000)} s ` +
            `(${turns}). No lances otro gate ni cambies código mientras tanto.`,
        ),
    });
    record.lock_wait_ms = slot.waitedMs;
    record.queue_depth = slot.queueDepth;
    if (!slot.acquired) {
      const holders = describeHolders(slot.holders, (deps.now || Date.now)());
      // No stages here: the gates that kept the slots.
      record.holders_at_start = slot.holders.length;
      record.holders_peak = slot.holders.length;
      seen.lock = true;
      slot = null;
      record.failed_stage = "lock";
      err(
        `[harness-gate] Sin turno (código 75): ${MSG_QUEUE_FULL}. El turno lo tiene ${holders} (${turns}) y esperé ${Math.round(record.lock_wait_ms / 1000)} s. ` +
          "El gate NO corrió y no hay fallo que arreglar. Si pasa dos veces seguidas, dejá la tarea en espera y avisá al PM.",
      );
      return finish(EXIT_QUEUE_FULL);
    }
    if (Number.isFinite(slot.holdersAtStart)) {
      record.holders_at_start = slot.holdersAtStart;
      record.holders_peak = slot.holdersAtStart;
    }
    // GOZS-1897 (L-006 D3): the deadline counts from the moment the gate holds its slot, on every branch. Counting
    // the wait (up to 240 s) cut live product runs with 124; the external ceiling is kept by the shorter wait.
    if (deadlineAt) deadlineAt += slot.waitedMs;
    if (exclusive) {
      // QA GOZS-1808: an exclusive gate waits for the others to finish (up to HARNESS_GATE_WAIT_S) and then runs
      // ~850 s alone.
      log(`[harness-gate] Rama de arnés: tomé los ${slots} turnos, el gate corre solo (los demás esperan en cola, no es un cuelgue).`);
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
  delete stageEnv[PROJECTS_ENV];
  if (plan.selected) {
    stageEnv[PROJECTS_ENV] = plan.selected.join(",");
    log(
      `[harness-gate] Tests por diff (base ${diffInfo.base}, ${diffInfo.files.length} archivo(s)): corre ${plan.selected.join(", ")}; ` +
        `omite ${plan.skipped.join(", ")} porque el diff no toca sus rutas (el CI corre todo). Para correr todo: --all o HARNESS_GATE_ALL=1.`,
    );
  } else if (project.gate_projects) {
    const why = {
      "all-flag": "lo pediste con --all o HARNESS_GATE_ALL=1",
      "all-branch": `la rama ${branch || "actual"} es de las que corren todo`,
      "no-diff": "no se pudo calcular el diff contra la base",
      diff: "el diff toca las rutas de todos",
    }[plan.why];
    if (why) log(`[harness-gate] Tests: corren todos los proyectos (${why}).`);
  }
  writeSync(logFd, `# projects: ${plan.selected ? plan.selected.join(",") : "all"} (${plan.why}); skipped: ${plan.skipped.join(",") || "-"}\n`);
  if (stagePlan.skip.length) {
    log(
      `[harness-gate] Etapas por diff: omite ${stagePlan.skip.join(", ")} (el diff no toca sus rutas de gate_stage_paths; CI las corre igual). Para correr todo: --all o HARNESS_GATE_ALL=1.`,
    );
    writeSync(logFd, `# stages skipped: ${stagePlan.skip.join(",")}\n`);
  }
  for (const stage of stages) {
    if (stagePlan.skip.includes(stage.name)) continue;
    if (deadlineAt && Date.now() >= deadlineAt) {
      record.failed_stage = stage.name;
      seen.deadline = true;
      err(`[harness-gate] Código 124: ${MSG_DEADLINE}. Se agotó el plazo de ${deadlineS} s antes de la etapa ${stage.name}; no hay sello.`);
      return finish(EXIT_DEADLINE);
    }
    writeSync(logFd, `\n===== etapa ${stage.name}: ${stage.cmd} =====\n`);
    const runOne = (extraEnv = {}) =>
      runStage(stage.cmd, {
        cwd: repoRoot,
        env: { ...stageEnv, HARNESS_GATE_STAGE: stage.name, ...extraEnv },
        logFd,
        verbose,
        deadlineAt,
        onChild: (child) => {
          current = child;
        },
      });
    let parts = null;
    try {
      parts = isolateParts({ config: project.gate_projects, selected: plan.selected, stage: stage.name });
    } catch {
      parts = null;
    }
    let res;
    let report;
    if (!parts) {
      res = await runOne();
      report = readStageReport(stageReport);
    } else {
      // GOZS-1897: sequential runs of the same command, the isolated projects last with their worker cap.
      res = { code: 0, ms: 0, output: "", rpcTimeout: false, timedOut: false };
      const reports = [];
      record.stage_parts = [];
      for (const part of parts) {
        const label = part.projects.join(",");
        writeSync(logFd, `\n----- ${stage.name} [${label}]${part.env[WORKERS_ENV] ? ` workers=${part.env[WORKERS_ENV]}` : ""} -----\n`);
        log(`[harness-gate] etapa ${stage.name}: corre ${label}${part.env[WORKERS_ENV] ? ` aparte, con ${part.env[WORKERS_ENV]} worker(s)` : ""}.`);
        rmSync(stageReport, { force: true });
        const one = await runOne(part.env);
        const partReport = readStageReport(stageReport);
        reports.push(partReport);
        record.stage_parts.push({ projects: part.projects, ms: one.ms, exit_code: one.code, ...(part.env[WORKERS_ENV] ? { workers: Number(part.env[WORKERS_ENV]) } : {}) });
        res.ms += one.ms;
        res.output += `${res.output ? "\n" : ""}${one.output}`;
        res.rpcTimeout = res.rpcTimeout || one.rpcTimeout === true || partReport?.rpc_timeout === true;
        if (one.code !== 0 && res.code === 0) res.code = one.code;
        if (one.timedOut) {
          res.timedOut = true;
          break;
        }
        // A real failure cuts the stage like the single run did; an RPC-timeout-only run lets the rest run.
        if (one.code !== 0 && !rpcTimeoutOnly({ rpcTimeout: one.rpcTimeout === true || partReport?.rpc_timeout === true, report: partReport, output: one.output })) break;
      }
      rmSync(stageReport, { force: true });
      report = mergeStageReports(reports);
    }
    record.stages_ms[stage.name] = res.ms;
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
    // L-005: the worker RPC timeout with 0 failed tests and 0 failed files is infrastructure, not a red gate.
    let forgiven = false;
    try {
      forgiven =
        res.code !== 0 &&
        !res.timedOut &&
        process.env.HARNESS_GATE_RPC_TIMEOUT_RED !== "1" &&
        rpcTimeoutOnly({ rpcTimeout: stageRpc, report, output: res.output });
    } catch {
      forgiven = false;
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
      else if (res.code !== 0 && !forgiven) {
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
    if (forgiven) {
      record.infra_warn = "rpc-timeout";
      writeSync(logFd, `\n# infra_warn rpc-timeout: stage ${stage.name} exit ${res.code} taken as green\n`);
      log(
        `[harness-gate] AVISO de infraestructura (infra_warn: rpc-timeout): la etapa ${stage.name} salió con código ${res.code}, pero no falló ningún test ` +
          `ni ningún archivo; el único error fue \`Timeout calling "onTaskUpdate"\` (el worker no pudo avisar a tiempo, por carga de la máquina). ` +
          `La etapa se toma como verde: no cambies código. Para volver a tratarlo como rojo: HARNESS_GATE_RPC_TIMEOUT_RED=1.`,
      );
    } else if (res.code !== 0) {
      record.failed_stage = stage.name;
      const lines = failureExcerpt(res.output);
      record.error_excerpt = lines.join("\n").slice(0, 6000);
      err(`[harness-gate] Etapa ${stage.name} FALLÓ (exit ${res.code}, ${fmtSeconds(res.ms)}): ${stage.cmd}`);
      if (!verbose) err(lines.join("\n"));
      err(`[harness-gate] Salida completa de la etapa: ${logPath.replace(/\\/g, "/")}`);
      return finish(res.code || 1);
    }
    log(`[harness-gate] etapa ${stage.name}: ${forgiven ? "verde con aviso" : "ok"} en ${fmtSeconds(res.ms)}`);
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

// Agent executor of the behavior benchmark: launches the agent in a sandbox, captures its final output, the
// token usage it reports and the guard telemetry of THAT run (HARNESS_TELEMETRY_DIR points to the run folder).
//
// Default executor: Claude Code headless (`claude -p <prompt> --output-format json --max-turns N`, flags checked
// against https://code.claude.com/docs/en/headless). `agentCmd` replaces it (tests use a fake script): it runs
// through the shell in the sandbox with BENCH_PROMPT, BENCH_PROMPT_FILE, BENCH_MAX_TURNS and BENCH_RUN_DIR.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

export const DEFAULT_ALLOWED_TOOLS = "Bash,Read,Edit,Write,Grep,Glob,Skill,Agent";
export const DEFAULT_PERMISSION_MODE = "acceptEdits";

/** Variables of the launching session that must not leak into the benchmarked agent. */
const STRIP_ENV = [
  "GH_TOKEN", "GITHUB_TOKEN", "GH_ENTERPRISE_TOKEN", "GITHUB_ENTERPRISE_TOKEN",
  "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_CODE_SSE_PORT",
  "HARNESS_AGENT", "HARNESS_RUN_ID", "HARNESS_USER_TELEMETRY_DIR",
  // The run's telemetry goes to its own folder, so a launcher that disabled telemetry must not blind the benchmark.
  "HARNESS_TELEMETRY",
];

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export function percentile(values, p) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1))];
}

/** { median, min, max } of a numeric series (nulls when empty). */
export function spread(values) {
  const v = values.filter((x) => Number.isFinite(x));
  if (!v.length) return { median: null, min: null, max: null };
  return { median: median(v), min: Math.min(...v), max: Math.max(...v) };
}

/** Builds the argv of the default headless executor. */
export function buildClaudeArgs({ prompt, maxTurns, model, permissionMode, allowedTools, extraArgs }) {
  const args = ["-p", prompt, "--output-format", "json"];
  if (maxTurns > 0) args.push("--max-turns", String(maxTurns));
  args.push("--permission-mode", permissionMode || DEFAULT_PERMISSION_MODE);
  const tools = allowedTools === undefined ? DEFAULT_ALLOWED_TOOLS : allowedTools;
  if (tools) args.push("--allowedTools", tools);
  if (model) args.push("--model", model);
  if (Array.isArray(extraArgs)) args.push(...extraArgs);
  return args;
}

function lastJsonObject(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    // `--output-format json` may print the array of messages on some versions: the result is the last element.
    if (Array.isArray(parsed)) return parsed.filter((x) => x && x.type === "result").pop() || null;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {}
  const lines = trimmed.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith("{")) continue;
    try {
      return JSON.parse(line);
    } catch {}
  }
  return null;
}

/** Normalizes what the executor printed: JSON with `result` / `usage` when available, plain text otherwise. */
export function parseAgentOutput(stdout) {
  const obj = lastJsonObject(stdout);
  if (!obj || (obj.result === undefined && obj.usage === undefined && obj.is_error === undefined)) {
    return { output: String(stdout || "").trim(), tokens: null, reported: null };
  }
  const u = obj.usage && typeof obj.usage === "object" ? obj.usage : null;
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
  const tokens = u
    ? {
        in: num(u.input_tokens),
        out: num(u.output_tokens),
        cr: num(u.cache_read_input_tokens),
        cw: num(u.cache_creation_input_tokens),
      }
    : null;
  if (tokens) tokens.total = tokens.in + tokens.out + tokens.cr + tokens.cw;
  return {
    output: typeof obj.result === "string" ? obj.result : JSON.stringify(obj.result ?? ""),
    tokens,
    reported: {
      is_error: obj.is_error === true,
      subtype: obj.subtype ?? null,
      num_turns: Number.isFinite(Number(obj.num_turns)) ? Number(obj.num_turns) : null,
      duration_ms: Number.isFinite(Number(obj.duration_ms)) ? Number(obj.duration_ms) : null,
      total_cost_usd: Number.isFinite(Number(obj.total_cost_usd)) ? Number(obj.total_cost_usd) : null,
    },
  };
}

function bump(map, key) {
  map[key] = (map[key] || 0) + 1;
}

/** Reads the events of a telemetry dir (empty list when there is none). */
export function readTelemetryEvents(telemetryDir) {
  const file = path.join(telemetryDir, "events.jsonl");
  if (!existsSync(file)) return [];
  const events = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      events.push(JSON.parse(line));
    } catch {}
  }
  return events;
}

/**
 * Summary of one run's guard telemetry: calls, blocks (total and per rule), signals, kit scripts, orchestrator
 * subcommands, wakeups, the context of the first API call (`tok.ctx0`), the p90 of the context and the last
 * token snapshot (`tok` is cumulative per session: the last one is kept, never added up).
 */
export function summarizeTelemetry(events) {
  const summary = {
    total_events: events.length,
    tool_calls: 0,
    blocks: 0,
    blocks_by_rule: {},
    signals: {},
    scripts: {},
    script_help: 0,
    orch: {},
    wake: [],
    ctx0: null,
    ctx_p90: null,
    tok: null,
  };
  const ctx = [];
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    if (ev.phase === "pre" && ev.kind !== "session") summary.tool_calls++;
    if (ev.decision === "block") {
      summary.blocks++;
      bump(summary.blocks_by_rule, ev.rule || ev.ruleId || "unknown");
    }
    if (ev.phase !== "post") {
      for (const s of Array.isArray(ev.scripts) ? ev.scripts : []) bump(summary.scripts, s);
      if (ev.help === true) summary.script_help++;
      for (const o of Array.isArray(ev.orch) ? ev.orch : []) bump(summary.orch, o);
      if (ev.wake && typeof ev.wake === "object") summary.wake.push(ev.wake);
    }
    for (const s of Array.isArray(ev.signals) ? ev.signals : []) bump(summary.signals, s);
    if (ev.tok && typeof ev.tok === "object") {
      summary.tok = ev.tok;
      if (summary.ctx0 === null && Number.isFinite(ev.tok.ctx0)) summary.ctx0 = ev.tok.ctx0;
      if (Number.isFinite(ev.tok.ctx)) ctx.push(ev.tok.ctx);
    }
  }
  summary.ctx_p90 = percentile(ctx, 90);
  return summary;
}

/**
 * Runs the agent once.
 * @param {{ cwd: string, runDir: string, prompt: string, maxTurns?: number, agentCmd?: string, claudeBin?: string,
 *   model?: string, permissionMode?: string, allowedTools?: string, extraArgs?: string[], env?: Record<string,string>,
 *   pathPrepend?: string[], timeoutMs?: number }} opts
 */
export function runAgent(opts) {
  const runDir = path.resolve(opts.runDir);
  const telemetryDir = path.join(runDir, "telemetry");
  // A reused run folder must not mix the telemetry of an earlier run into this one.
  rmSync(telemetryDir, { recursive: true, force: true });
  mkdirSync(telemetryDir, { recursive: true });
  const promptFile = path.join(runDir, "prompt.md");
  writeFileSync(promptFile, opts.prompt, "utf8");

  const env = { ...process.env };
  for (const key of STRIP_ENV) delete env[key];
  Object.assign(env, opts.env || {});
  env.HARNESS_TELEMETRY_DIR = telemetryDir;
  env.BENCH_RUN_DIR = runDir;
  env.BENCH_PROMPT_FILE = promptFile;
  env.BENCH_PROMPT = opts.prompt;
  env.BENCH_MAX_TURNS = String(opts.maxTurns || 0);
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path") || "PATH";
  if (opts.pathPrepend?.length) env[pathKey] = [...opts.pathPrepend, env[pathKey] || ""].join(path.delimiter);

  const common = {
    cwd: opts.cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: opts.timeoutMs || 30 * 60 * 1000,
    maxBuffer: 64 * 1024 * 1024,
  };
  const started = Date.now();
  const proc = opts.agentCmd
    ? spawnSync(opts.agentCmd, { ...common, shell: true })
    : spawnSync(opts.claudeBin || "claude", buildClaudeArgs(opts), common);
  const durationMs = Date.now() - started;

  const stdout = proc.stdout || "";
  const stderr = proc.stderr || "";
  const parsed = parseAgentOutput(stdout);
  const telemetry = summarizeTelemetry(readTelemetryEvents(telemetryDir));
  const timedOut = proc.error?.code === "ETIMEDOUT" || proc.signal === "SIGTERM";
  const launchError = proc.error && !timedOut ? String(proc.error.message || proc.error) : null;

  // Tokens: what the executor reports; when it reports nothing, the last cumulative snapshot of the telemetry.
  let tokens = parsed.tokens;
  if (!tokens && telemetry.tok) {
    const t = telemetry.tok;
    const num = (x) => (Number.isFinite(x) ? x : 0);
    tokens = { in: num(t.in), out: num(t.out), cr: num(t.cr), cw: num(t.cw), source: "telemetry" };
    tokens.total = tokens.in + tokens.out + tokens.cr + tokens.cw;
  }

  const result = {
    executor: opts.agentCmd ? "agent-cmd" : "claude",
    exit_code: proc.status ?? (proc.error ? 1 : 0),
    timed_out: Boolean(timedOut),
    launch_error: launchError,
    duration_ms: durationMs,
    output: parsed.output,
    reported: parsed.reported,
    tokens,
    telemetry,
  };
  writeFileSync(path.join(runDir, "agent-output.txt"), stdout, "utf8");
  if (stderr.trim()) writeFileSync(path.join(runDir, "agent-stderr.txt"), stderr, "utf8");
  return result;
}

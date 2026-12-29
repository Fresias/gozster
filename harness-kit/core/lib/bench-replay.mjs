// Guard replay for harness-bench (level 0: deterministic, no tokens): every call of a corpus goes through the
// guard of the current tree, in one process, and the decisions are compared with a previous result (baseline) or
// with what really happened (the decision recorded in the corpus).
//
// Read-only on the real state: while it runs, HARNESS_TELEMETRY=0 and HARNESS_TELEMETRY_DIR points at a temporary
// directory (session markers and circuit-breaker files go there and are deleted at the end). Unless `liveState`
// is set, PATH is emptied too, so the rules that shell out (git, bash, gh) get the same answer on every machine:
// "no branch, no seal, merge-check fails". Those rules are in STATEFUL_RULES and never count as a regression.
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { evaluateRules, loadRules, mergeRulesById } from "../guard/guard-core.mjs";
import { normalize } from "../guard/normalize.mjs";

/**
 * Rules whose decision depends on something a corpus does not carry, with the reason. A difference that involves
 * one of them is reported under `excluded.stateful`, not as a change.
 *   session-marker  once-per-session markers in the telemetry dir (reproduced only when the corpus has the whole
 *                   session, in order)
 *   gate-seal       the gate seal of the checkout at that moment
 *   remote-state    the state of the PR and its checks
 *   branch          the branch that was checked out
 *   git-state       what the integration branch already contained
 *   filesystem      the files (and their size) or directories that existed
 */
export const STATEFUL_RULES = Object.freeze({
  "shell.native-read": "session-marker",
  "shell.premature-full-test": "session-marker",
  "guard.circuit-breaker": "session-marker",
  "pr.requires-seal": "gate-seal",
  "pr.merge-check": "remote-state",
  "harness.authorized-only": "branch",
  "db.append-only": "git-state",
  "read.oversize": "filesystem",
  "shell.oversize-cat": "filesystem",
  "shell.redundant-cd": "filesystem",
});

export const isStatefulRule = (rule) => Object.prototype.hasOwnProperty.call(STATEFUL_RULES, String(rule || ""));

export const CHANGE_TYPES = Object.freeze(["new_blocks", "lost_blocks", "rule_changes", "new_rewrites", "lost_rewrites"]);
const UNKNOWN_AGENT = "(desconocido)";
const EXAMPLE_CMD_MAX = 200;

const posix = (p) => String(p || "").replace(/\\/g, "/");

function expandPlaceholders(text, repoRoot) {
  const root = posix(repoRoot);
  return String(text || "")
    .split("<repo>").join(root)
    .split("<workdir>").join(posix(path.dirname(repoRoot)));
}

/** PreToolUse payload of the call, in the shape its runtime delivers to the hook. */
export function buildPayload(call, repoRoot) {
  const runtime = call.runtime || "claude-code";
  const cwd = call.cwd ? expandPlaceholders(call.cwd, repoRoot) : repoRoot;
  const session = call.session || "unknown";
  const cmd = call.kind === "shell" ? expandPlaceholders(call.cmd, repoRoot) : "";
  const file = call.kind === "shell" ? "" : expandPlaceholders(call.path, repoRoot);
  const limit = typeof call.limit === "number" ? call.limit : call.bounded === true ? 200 : undefined;
  if (runtime === "antigravity") {
    const args =
      call.kind === "shell"
        ? { CommandLine: cmd, Cwd: cwd }
        : call.kind === "read"
          ? { AbsolutePath: file, StartLine: call.start, EndLine: limit === undefined ? undefined : (call.start ?? 1) + limit - 1 }
          : { TargetFile: file };
    const name = call.tool || { shell: "run_command", read: "view_file", write: "write_to_file" }[call.kind];
    return { toolCall: { name, args }, conversationId: session, workspacePaths: [cwd] };
  }
  if (runtime === "opencode") {
    const args = call.kind === "shell" ? { command: cmd } : call.kind === "read" ? { filePath: file, offset: call.start, limit } : { filePath: file };
    return { input: { tool: call.tool || { shell: "bash", read: "read", write: "write" }[call.kind], args, sessionID: session }, cwd };
  }
  const gemini = runtime === "gemini-cli";
  const defaults = gemini ? { shell: "run_shell_command", read: "read_file", write: "write_file" } : { shell: "Bash", read: "Read", write: "Write" };
  const tool_input =
    call.kind === "shell"
      ? { command: cmd }
      : call.kind === "read"
        ? gemini
          ? { file_path: file, start_line: call.start, limit }
          : { file_path: file, offset: call.start, limit }
        : { file_path: file, content: "" };
  return { hook_event_name: gemini ? "BeforeTool" : "PreToolUse", tool_name: call.tool || defaults[call.kind], tool_input, session_id: session, cwd };
}

function withIsolatedState(liveState, fn) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), "harness-bench-"));
  const saved = new Map();
  const set = (key, value) => {
    if (!saved.has(key)) saved.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  try {
    set("HARNESS_TELEMETRY", "0");
    set("HARNESS_TELEMETRY_DIR", tmp);
    set("HARNESS_SESSION_ID", undefined);
    if (!liveState) for (const key of Object.keys(process.env)) if (/^path$/i.test(key)) set(key, tmp);
    return fn(tmp);
  } finally {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(tmp, { recursive: true, force: true });
  }
}

/**
 * Evaluates every call with the guard of this tree.
 * @param {object[]} calls corpus calls (bench-corpus.mjs)
 * @param {{ repoRoot: string, rulesOverlay?: object[], liveState?: boolean }} options
 *   rulesOverlay  rule entries merged by `id` over the loaded rules (e.g. `[{ id, mode: "observe" }]`)
 *   liveState     keep PATH: the stateful rules then see this checkout's real branch, seal and PRs (may use the network)
 * @returns {{ results: { id: string, allowed: boolean, rule: string | null, observed: string[], rewrite: boolean, error?: string }[], errors: number }}
 */
export function replayCorpus(calls, options) {
  const repoRoot = path.resolve(options.repoRoot);
  const rules = options.rulesOverlay?.length ? mergeRulesById(loadRules({ repoRoot }), options.rulesOverlay) : undefined;
  return withIsolatedState(options.liveState === true, (telemetryDir) => {
    const results = [];
    let errors = 0;
    for (const call of calls) {
      const runtime = call.runtime || "claude-code";
      const ts = Date.parse(call.ts);
      try {
        const normalized = normalize(buildPayload(call, repoRoot), { runtime, phase: "pre" });
        const res = evaluateRules(normalized, { repoRoot, runtime, rules, telemetryDir, now: Number.isFinite(ts) ? ts : undefined });
        const observed = Array.isArray(res?.observed) ? res.observed.map(String) : res?.observe === true && res.ruleId ? [res.ruleId] : [];
        results.push({ id: call.id, allowed: res?.allowed !== false, rule: res?.ruleId || null, observed, rewrite: res?.allowed !== false && Boolean(res?.rewrite) });
      } catch (err) {
        errors++;
        results.push({ id: call.id, allowed: true, rule: null, observed: [], rewrite: false, error: String(err?.message || err).slice(0, 200) });
      }
    }
    return { results, errors };
  });
}

/** The real decision of a corpus call in the shape of a replay result, or null when the corpus does not know it. */
export function realOutcome(call) {
  if (!call.decision) return null;
  return {
    allowed: call.decision !== "block",
    rule: call.rule || null,
    observed: Array.isArray(call.observed) ? call.observed : [],
    rewrite: call.rewrite === true,
  };
}

function classify(before, after) {
  if (before.allowed && !after.allowed) return { type: "new_blocks", rules: [after.rule] };
  if (!before.allowed && after.allowed) return { type: "lost_blocks", rules: [before.rule] };
  if (!before.allowed && !after.allowed) {
    return before.rule && after.rule && before.rule !== after.rule ? { type: "rule_changes", rules: [before.rule, after.rule] } : null;
  }
  if (!before.rewrite && after.rewrite) return { type: "new_rewrites", rules: [after.rule] };
  if (before.rewrite && !after.rewrite) return { type: "lost_rewrites", rules: [before.rule] };
  return null;
}

const bump = (obj, key) => {
  obj[key] = (obj[key] || 0) + 1;
};

/**
 * Compares `before` and `after` outcomes call by call.
 * @param {object[]} calls corpus calls, for agent / command / `cut` of each id
 * @param {Map<string, object>} before outcome by call id (baseline results, or the real decisions)
 * @param {Map<string, object>} after outcome by call id (this replay)
 * @param {{ examples?: number }} [options]
 */
export function diffOutcomes(calls, before, after, options = {}) {
  const maxExamples = options.examples ?? 5;
  const changes = {};
  for (const type of CHANGE_TYPES) changes[type] = { count: 0, by_rule: {}, by_agent: {}, examples: [] };
  const excluded = { stateful: { count: 0, by_rule: {} }, cut: { count: 0 } };
  let compared = 0;
  let different = 0;
  for (const call of calls) {
    const a = before.get(call.id);
    const b = after.get(call.id);
    if (!a || !b) continue;
    compared++;
    const change = classify(a, b);
    if (!change) continue;
    different++;
    const stateful = change.rules.find(isStatefulRule);
    if (stateful) {
      excluded.stateful.count++;
      bump(excluded.stateful.by_rule, stateful);
      continue;
    }
    if (call.cut) {
      excluded.cut.count++;
      continue;
    }
    const bucket = changes[change.type];
    const label = change.type === "rule_changes" ? `${change.rules[0]} -> ${change.rules[1]}` : change.rules[0] || "(sin regla)";
    bucket.count++;
    bump(bucket.by_rule, label);
    bump(bucket.by_agent, call.agent || UNKNOWN_AGENT);
    if (bucket.examples.length < maxExamples) {
      bucket.examples.push({
        id: call.id,
        agent: call.agent || null,
        session: call.session || null,
        ts: call.ts || null,
        tool: call.tool || call.kind,
        cmd: String(call.kind === "shell" ? call.cmd : call.path).slice(0, EXAMPLE_CMD_MAX),
        before: { allowed: a.allowed, rule: a.rule || null },
        after: { allowed: b.allowed, rule: b.rule || null },
      });
    }
  }
  const counted = CHANGE_TYPES.reduce((n, type) => n + changes[type].count, 0);
  return {
    compared,
    agreement: compared ? Number(((compared - counted) / compared).toFixed(4)) : null,
    agreement_raw: compared ? Number(((compared - different) / compared).toFixed(4)) : null,
    changes,
    excluded,
  };
}

/** Totals of a replay: blocks, observe hits and rewrites, per rule and per agent. */
export function replayTotals(calls, results) {
  const byId = new Map(calls.map((c) => [c.id, c]));
  const totals = { blocks: 0, observed: 0, rewrites: 0, by_rule: {}, by_agent: {} };
  const rule = (id) => (totals.by_rule[id] ||= { blocks: 0, observed: 0, rewrites: 0 });
  for (const r of results) {
    const agent = (totals.by_agent[byId.get(r.id)?.agent || UNKNOWN_AGENT] ||= { calls: 0, blocks: 0 });
    agent.calls++;
    if (!r.allowed) {
      totals.blocks++;
      agent.blocks++;
      rule(r.rule || "(sin regla)").blocks++;
    } else if (r.rewrite) {
      totals.rewrites++;
      rule(r.rule || "(sin regla)").rewrites++;
    }
    for (const id of r.observed) rule(id).observed++;
    if (r.observed.length) totals.observed++;
  }
  return totals;
}

function sumFiltered(byRule, check) {
  const only = Array.isArray(check.only_rules) ? check.only_rules : null;
  const except = Array.isArray(check.except_rules) ? check.except_rules : [];
  let n = 0;
  for (const [label, count] of Object.entries(byRule)) {
    const ids = label.split(" -> ");
    if (except.some((x) => ids.includes(x))) continue;
    if (only && !only.some((x) => ids.includes(x))) continue;
    n += count;
  }
  return n;
}

/**
 * Declarative expectations over a replay. File: `{ "expect": [ <check>, … ] }` (or the bare array). A check is
 * `{ "metric": <name>, "min"?: n, "max"?: n, … }` and holds when min <= actual <= max:
 *   rule_blocks | rule_observed | rule_rewrites   needs "rule": hits of that rule in this replay
 *   blocks | observed | rewrites | errors         totals of this replay
 *   new_blocks | lost_blocks | rule_changes | new_rewrites | lost_rewrites
 *                                                 changes against the baseline (or the real decisions); optional
 *                                                 "except_rules": [ids] / "only_rules": [ids]. Stateful rules and
 *                                                 cut commands are already out of these counts
 *   excluded_stateful | excluded_cut              differences left out for those two reasons
 *   agreement                                     fraction 0..1 of compared calls without a counted change
 * @returns {{ passed: boolean, checks: object[] }}
 */
export function evaluateExpectations(spec, totals, diff) {
  const list = Array.isArray(spec) ? spec : Array.isArray(spec?.expect) ? spec.expect : null;
  if (!list) throw new Error('--expect: se esperaba { "expect": [ … ] }');
  const checks = list.map((check) => {
    const metric = String(check?.metric || "");
    let actual = null;
    let error = "";
    if (/^rule_(blocks|observed|rewrites)$/.test(metric)) {
      if (!check.rule) error = `${metric} necesita "rule"`;
      else actual = totals.by_rule[check.rule]?.[metric.slice(5)] ?? 0;
    } else if (["blocks", "observed", "rewrites", "errors"].includes(metric)) {
      actual = totals[metric] ?? 0;
    } else if (CHANGE_TYPES.includes(metric)) {
      if (!diff) error = `${metric} necesita --baseline o un corpus con decisiones reales`;
      else actual = sumFiltered(diff.changes[metric].by_rule, check);
    } else if (metric === "excluded_stateful" || metric === "excluded_cut") {
      if (!diff) error = `${metric} necesita --baseline o un corpus con decisiones reales`;
      else actual = diff.excluded[metric.slice(9)].count;
    } else if (metric === "agreement") {
      if (!diff || diff.agreement === null) error = "agreement necesita llamadas comparables";
      else actual = diff.agreement;
    } else {
      error = `métrica desconocida: ${metric || "(vacía)"}`;
    }
    if (!error && typeof check.min !== "number" && typeof check.max !== "number") error = 'falta "min" o "max"';
    const ok = !error && (typeof check.min !== "number" || actual >= check.min) && (typeof check.max !== "number" || actual <= check.max);
    return { ...check, actual, ok, ...(error ? { error } : {}) };
  });
  return { passed: checks.every((c) => c.ok), checks };
}

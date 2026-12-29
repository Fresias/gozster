#!/usr/bin/env node
/**
 * harness-bench.mjs — level-0 benchmarks of the harness: deterministic, offline, no tokens.
 * Predicts what a harness change does before it is deployed, from recorded data.
 *
 * Usage:
 *   node harness-kit/core/scripts/harness-bench.mjs corpus [--from-events [events.jsonl]] [--from-transcripts <dir>]
 *        [--since <ISO>] [--until <ISO>] [--out <corpus.jsonl>]
 *   node harness-kit/core/scripts/harness-bench.mjs replay [<corpus.jsonl>] [--baseline <result.json>]
 *        [--expect <expect.json>] [--rules-overlay <rules.json>] [--examples <N>] [--out <result.json> | --no-write]
 *        [--live-state]
 *   node harness-kit/core/scripts/harness-bench.mjs sim-context [events.jsonl] --cap <tokens> [--floor <tokens>]
 *        [--since <ISO>] [--until <ISO>]
 *   node harness-kit/core/scripts/harness-bench.mjs sim-gate [gate-runs.jsonl] [--slots <N>] [--wait <S>]
 *        [--deadline <S>] [--scale <F>] [--contention <F>] [--since <ISO>] [--until <ISO>]
 *   Every subcommand: [--json] [--repo <dir>] [--help]
 *
 * Defaults: corpus and results live in <repo>/.harness/bench/ (ignored by git: real corpora carry host paths and
 * must never be committed); events.jsonl and gate-runs.jsonl default to the guard's telemetry dir, read only.
 *
 * corpus       JSONL of tool calls to replay (format: core/lib/bench-corpus.mjs), from guard telemetry
 *              (`phase: "pre"` events) and/or the `agentes-transcripciones-parteNN.md` of a harness-export package.
 * replay       every call through the guard of THIS tree, in one process. With --baseline: which calls change
 *              decision against a previous result. Without it: agreement with the real decisions of the corpus.
 *              Differences that involve a stateful rule (STATEFUL_RULES in core/lib/bench-replay.mjs) or a cut
 *              command are listed under `excluded`, never as a change. --expect: declarative checks
 *              (evaluateExpectations in core/lib/bench-replay.mjs). --rules-overlay: rule entries merged by id over
 *              the tree's rules (`[{ "id": "shell.polling", "mode": "observe" }]`), to try a change without editing.
 *              It never writes telemetry or session markers of the real checkout; PATH is emptied while it runs
 *              (stateful rules answer "no branch, no seal") unless --live-state.
 * sim-context  cache read under a compaction cap (method and assumptions: simContext in core/lib/bench-sim.mjs).
 * sim-gate     gate queue with other slots / wait / deadline / duration (simGate in core/lib/bench-sim.mjs).
 *
 * Exit code: 0 when `passed`, 1 when not (failed --expect, replay errors, nothing to measure), 2 on a usage or
 * input error.
 *
 * --json prints ONE object on stdout (this is what harness-probe consumes):
 *   { "bench": "corpus" | "replay" | "sim-context" | "sim-gate", "passed": boolean, "duration_ms": number,
 *     "summary": { … } }            on a usage or input error: { bench, passed: false, duration_ms, error }
 *
 *   corpus.summary       { out, calls, sessions, by_kind: {shell,read,write}, by_source, by_decision:
 *                          {block,observe,allow,unknown}, by_agent, cut, skipped: {malformed,not_pre,kind,empty,window} }
 *                        passed: calls > 0
 *   replay.summary       { corpus, out, calls, errors, blocks, observed, rewrites,
 *                          by_rule: { <rule>: {blocks,observed,rewrites} }, by_agent: { <agent>: {calls,blocks} },
 *                          stateful_rules: { <rule>: <reason> }, live_state,
 *                          against: "baseline" | "real" | null, compared, agreement, agreement_raw,
 *                          changes: { new_blocks | lost_blocks | rule_changes | new_rewrites | lost_rewrites:
 *                            { count, by_rule, by_agent, examples: [{id,agent,session,ts,tool,cmd,before,after}] } },
 *                          excluded: { stateful: {count, by_rule}, cut: {count} },
 *                          unmatched: { only_baseline, only_current },          (with --baseline)
 *                          expect: { file, passed, checks: [{ metric, …, actual, ok, error? }] } }   (with --expect)
 *                        passed: errors === 0 and every --expect check holds
 *   sim-context.summary  { events, cap, floor, sessions, intervals, skipped_intervals, api_calls, api_calls_over_cap,
 *                          over_cap_pct, baseline_tokens, baseline_cr, simulated_tokens, saving_tokens, saving_pct,
 *                          by_agent: { <agent>: {sessions,api_calls,api_calls_over_cap,over_cap_pct,baseline_tokens,
 *                          saving_tokens,saving_pct} } }
 *                        passed: intervals > 0
 *   sim-gate.summary     { runs_file, params: {slots,wait_s,deadline_s,scale,contention}, runs, excluded_preflight,
 *                          imputed_durations, median_duration_ms,
 *                          simulated: {no_slot,deadline,completed,contended,wait_p50_ms,wait_p90_ms,wait_ms,run_ms,total_ms},
 *                          real: {no_slot,deadline,wait_p50_ms,wait_p90_ms,wait_ms,run_ms,total_ms} }
 *                        passed: runs > 0
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findRepoRoot } from "../guard/guard-core.mjs";
import { resolveTelemetryDir } from "../guard/telemetry.mjs";
import { corpusFromEvents, corpusFromTranscripts, corpusSummary, finalizeCorpus, parseCorpus, serializeCorpus } from "../lib/bench-corpus.mjs";
import { diffOutcomes, evaluateExpectations, realOutcome, replayCorpus, replayTotals, STATEFUL_RULES } from "../lib/bench-replay.mjs";
import { simContext, simGate } from "../lib/bench-sim.mjs";

export const SUBCOMMANDS = ["corpus", "replay", "sim-context", "sim-gate"];
const TRANSCRIPT_FILE_RE = /^agentes-transcripciones-parte\d+\.md$/;

const VALUE_FLAGS = new Set([
  "--from-transcripts", "--since", "--until", "--out", "--baseline", "--expect", "--rules-overlay", "--examples",
  "--cap", "--floor", "--slots", "--wait", "--deadline", "--scale", "--contention", "--repo", "--corpus",
]);
const BOOL_FLAGS = new Set(["--json", "--help", "-h", "--no-write", "--live-state"]);
/** Flags whose value is optional (default: the guard's telemetry dir). */
const OPTIONAL_VALUE_FLAGS = new Set(["--from-events"]);

class UsageError extends Error {}

function usage() {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const m = /\/\*\*\n([\s\S]*?)\n \*\n \* Defaults:/.exec(text);
  return (m ? m[1] : "").replace(/^ \* ?/gm, "") + "\n";
}

export function parseArgs(argv) {
  const opts = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    const eq = raw.startsWith("--") ? raw.indexOf("=") : -1;
    const flag = eq > 0 ? raw.slice(0, eq) : raw;
    const key = flag.replace(/^--?/, "").replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
    if (BOOL_FLAGS.has(flag)) opts[key === "h" ? "help" : key] = true;
    else if (VALUE_FLAGS.has(flag)) {
      const value = eq > 0 ? raw.slice(eq + 1) : argv[++i];
      if (value === undefined) throw new UsageError(`${flag} necesita un valor`);
      opts[key] = value;
    } else if (OPTIONAL_VALUE_FLAGS.has(flag)) {
      if (eq > 0) opts[key] = raw.slice(eq + 1);
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith("--")) opts[key] = argv[++i];
      else opts[key] = true;
    } else if (raw.startsWith("-")) throw new UsageError(`opción desconocida: ${raw}`);
    else opts._.push(raw);
  }
  return opts;
}

function numberOpt(opts, key) {
  if (opts[key] === undefined) return undefined;
  const n = Number(String(opts[key]).replace(",", "."));
  if (!Number.isFinite(n)) throw new UsageError(`--${key} no es un número: ${opts[key]}`);
  return n;
}

function readInput(file, what) {
  if (!existsSync(file)) throw new UsageError(`no existe ${what}: ${file}`);
  return readFileSync(file, "utf8");
}

function readJson(file, what) {
  try {
    return JSON.parse(readInput(file, what));
  } catch (err) {
    if (err instanceof UsageError) throw err;
    throw new UsageError(`${what} no es JSON válido: ${file}`);
  }
}

function writeOutput(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
}

const benchDir = (repoRoot) => path.join(repoRoot, ".harness", "bench");
const telemetryFile = (repoRoot, name) => path.join(resolveTelemetryDir(repoRoot), name);

function runCorpus(opts, repoRoot) {
  if (!opts.fromEvents && !opts.fromTranscripts) throw new UsageError("corpus necesita --from-events y/o --from-transcripts <dir>");
  const window = { since: opts.since, until: opts.until };
  const calls = [];
  const skipped = { malformed: 0, not_pre: 0, kind: 0, empty: 0, window: 0 };
  const add = (part) => {
    calls.push(...part.calls);
    for (const [k, n] of Object.entries(part.skipped)) skipped[k] = (skipped[k] || 0) + n;
  };
  if (opts.fromEvents) {
    const file = opts.fromEvents === true ? telemetryFile(repoRoot, "events.jsonl") : path.resolve(opts.fromEvents);
    add(corpusFromEvents(readInput(file, "el archivo de eventos"), window));
  }
  if (opts.fromTranscripts) {
    const dir = path.resolve(opts.fromTranscripts);
    if (!existsSync(dir)) throw new UsageError(`no existe el paquete de exportación: ${dir}`);
    const files = readdirSync(dir).filter((f) => TRANSCRIPT_FILE_RE.test(f)).sort();
    if (!files.length) throw new UsageError(`${dir} no tiene agentes-transcripciones-parteNN.md`);
    add(corpusFromTranscripts(files.map((f) => readFileSync(path.join(dir, f), "utf8")), window));
  }
  const sorted = finalizeCorpus(calls);
  const out = path.resolve(opts.out || path.join(benchDir(repoRoot), "corpus.jsonl"));
  writeOutput(out, serializeCorpus(sorted));
  return { passed: sorted.length > 0, summary: { out, ...corpusSummary(sorted), skipped } };
}

function runReplay(opts, repoRoot) {
  const corpusFile = path.resolve(opts.corpus || opts._[0] || path.join(benchDir(repoRoot), "corpus.jsonl"));
  const { calls } = parseCorpus(readInput(corpusFile, "el corpus"));
  const baseline = opts.baseline ? readJson(path.resolve(opts.baseline), "el resultado base") : null;
  if (baseline && !Array.isArray(baseline.results)) throw new UsageError("--baseline: se esperaba un resultado de `harness-bench replay` (con `results`)");
  const expectSpec = opts.expect ? readJson(path.resolve(opts.expect), "el archivo de expectativas") : null;
  const overlay = opts.rulesOverlay ? readJson(path.resolve(opts.rulesOverlay), "el overlay de reglas") : null;
  if (overlay && !Array.isArray(overlay)) throw new UsageError("--rules-overlay: se esperaba un arreglo de reglas");
  const examples = numberOpt(opts, "examples");

  const { results, errors } = replayCorpus(calls, { repoRoot, rulesOverlay: overlay || undefined, liveState: opts.liveState === true });
  const totals = { ...replayTotals(calls, results), errors };
  const after = new Map(results.map((r) => [r.id, r]));

  let diff = null;
  let against = null;
  let unmatched;
  if (baseline) {
    against = "baseline";
    const before = new Map(baseline.results.map((r) => [r.id, r]));
    diff = diffOutcomes(calls, before, after, { examples });
    unmatched = { only_baseline: [...before.keys()].filter((id) => !after.has(id)).length, only_current: results.filter((r) => !before.has(r.id)).length };
  } else {
    const before = new Map();
    for (const call of calls) {
      const real = realOutcome(call);
      if (real) before.set(call.id, real);
    }
    if (before.size) {
      against = "real";
      diff = diffOutcomes(calls, before, after, { examples });
    }
  }

  let out = null;
  if (!opts.noWrite) {
    out = path.resolve(opts.out || path.join(benchDir(repoRoot), "replay-result.json"));
    writeOutput(out, JSON.stringify({ v: 1, kind: "bench-replay", created: new Date().toISOString(), corpus: corpusFile, calls: calls.length, results }) + "\n");
  }

  const summary = {
    corpus: corpusFile,
    out,
    calls: calls.length,
    errors,
    blocks: totals.blocks,
    observed: totals.observed,
    rewrites: totals.rewrites,
    by_rule: totals.by_rule,
    by_agent: totals.by_agent,
    stateful_rules: STATEFUL_RULES,
    live_state: opts.liveState === true,
    against,
    ...(diff || {}),
    ...(unmatched ? { unmatched } : {}),
  };
  let passed = errors === 0;
  if (expectSpec) {
    const verdict = evaluateExpectations(expectSpec, totals, diff);
    summary.expect = { file: path.resolve(opts.expect), ...verdict };
    passed = passed && verdict.passed;
  }
  return { passed, summary };
}

function runSimContext(opts, repoRoot) {
  const file = path.resolve(opts._[0] || telemetryFile(repoRoot, "events.jsonl"));
  const cap = numberOpt(opts, "cap");
  if (cap === undefined) throw new UsageError("sim-context necesita --cap <tokens>");
  const result = simContext(readInput(file, "el archivo de eventos"), { cap, floor: numberOpt(opts, "floor"), since: opts.since, until: opts.until });
  return { passed: result.intervals > 0, summary: { events: file, ...result } };
}

function runSimGate(opts, repoRoot) {
  const file = path.resolve(opts._[0] || telemetryFile(repoRoot, "gate-runs.jsonl"));
  const result = simGate(readInput(file, "el registro de corridas del gate"), {
    slots: numberOpt(opts, "slots"),
    wait: numberOpt(opts, "wait"),
    deadline: numberOpt(opts, "deadline"),
    scale: numberOpt(opts, "scale"),
    contention: numberOpt(opts, "contention"),
    since: opts.since,
    until: opts.until,
  });
  return { passed: result.runs > 0, summary: { runs_file: file, ...result } };
}

const RUNNERS = { corpus: runCorpus, replay: runReplay, "sim-context": runSimContext, "sim-gate": runSimGate };

function topEntries(obj, n = 5, valueOf = (v) => v) {
  return Object.entries(obj || {})
    .sort((a, b) => valueOf(b[1]) - valueOf(a[1]))
    .slice(0, n)
    .map(([k, v]) => `${k} ${valueOf(v)}`)
    .join(", ");
}

function renderText(bench, { passed, summary: s }) {
  const lines = [];
  if (bench === "corpus") {
    lines.push(`[bench corpus] ${s.calls} llamadas de ${s.sessions} sesión(es) → ${s.out}`);
    lines.push(`  por tipo: ${topEntries(s.by_kind)} · decisión real: ${topEntries(s.by_decision)} · cortadas: ${s.cut}`);
  } else if (bench === "replay") {
    lines.push(`[bench replay] ${s.calls} llamadas: ${s.blocks} bloqueos, ${s.observed} con observe, ${s.rewrites} reescrituras, ${s.errors} errores`);
    if (s.blocks) lines.push(`  bloqueos por regla: ${topEntries(s.by_rule, 8, (v) => v.blocks)}`);
    if (s.against) {
      lines.push(`  contra ${s.against === "baseline" ? "el resultado base" : "la decisión real"}: ${s.compared} comparables, acuerdo ${(s.agreement * 100).toFixed(2)} %`);
      for (const [type, c] of Object.entries(s.changes)) {
        if (!c.count) continue;
        lines.push(`  ${type}: ${c.count} (${topEntries(c.by_rule)})`);
        for (const ex of c.examples) lines.push(`    - [${ex.agent || "?"}] ${ex.cmd}`);
      }
      lines.push(`  fuera de la cuenta: ${s.excluded.stateful.count} por reglas con estado (${topEntries(s.excluded.stateful.by_rule) || "ninguna"}), ${s.excluded.cut.count} por comando cortado`);
    }
    for (const c of s.expect?.checks || []) lines.push(`  ${c.ok ? "ok  " : "FALLA"} ${c.metric}${c.rule ? ` ${c.rule}` : ""}: ${c.error || `${c.actual} (min ${c.min ?? "-"}, max ${c.max ?? "-"})`}`);
    if (s.out) lines.push(`  resultado: ${s.out}`);
  } else if (bench === "sim-context") {
    lines.push(`[bench sim-context] tope ${s.cap}, piso ${s.floor}: ahorro ${s.saving_tokens} tokens (${s.saving_pct} %) sobre ${s.baseline_tokens}`);
    lines.push(`  ${s.over_cap_pct} % de las llamadas a la API por encima del tope · ${s.sessions} sesión(es), ${s.intervals} intervalo(s)`);
    for (const [agent, a] of Object.entries(s.by_agent).slice(0, 8)) lines.push(`  ${agent}: ${a.saving_tokens} (${a.saving_pct} %), ${a.over_cap_pct} % sobre el tope`);
  } else {
    const p = s.params;
    lines.push(`[bench sim-gate] ${s.runs} corridas · turnos ${p.slots}, espera ${p.wait_s} s, plazo ${p.deadline_s} s, escala ${p.scale}, contención ${p.contention}`);
    for (const [name, x] of [["simulado", s.simulated], ["real", s.real]]) {
      lines.push(`  ${name}: sin turno ${x.no_slot}, plazo ${x.deadline}, espera p50 ${x.wait_p50_ms} ms / p90 ${x.wait_p90_ms} ms, total ${Math.round(x.total_ms / 1000)} s`);
    }
  }
  lines.push(passed ? "  PASA" : "  NO PASA");
  return lines.join("\n") + "\n";
}

/** Runs a subcommand: `{ code, report }` (report is what --json prints). */
export function runBench(argv, { cwd = process.cwd() } = {}) {
  const started = Date.now();
  const bench = SUBCOMMANDS.includes(argv[0]) ? argv[0] : null;
  try {
    const opts = parseArgs(bench ? argv.slice(1) : argv);
    if (opts.help) return { code: 0, text: usage() };
    if (!bench) throw new UsageError(`subcomando desconocido o ausente (${SUBCOMMANDS.join(" | ")})`);
    const repoRoot = path.resolve(opts.repo || findRepoRoot(cwd));
    const { passed, summary } = RUNNERS[bench](opts, repoRoot);
    const report = { bench, passed, duration_ms: Date.now() - started, summary };
    return { code: passed ? 0 : 1, report, json: opts.json === true };
  } catch (err) {
    const report = { bench, passed: false, duration_ms: Date.now() - started, error: String(err?.message || err) };
    return { code: 2, report, json: argv.includes("--json"), usage: err instanceof UsageError };
  }
}

function main() {
  const res = runBench(process.argv.slice(2));
  if (res.text) process.stdout.write(res.text);
  else if (res.json) process.stdout.write(JSON.stringify(res.report) + "\n");
  else if (res.report.error) process.stderr.write(`[harness-bench] ${res.report.error}\n${res.usage ? "Usá --help para ver las opciones.\n" : ""}`);
  else process.stdout.write(renderText(res.report.bench, res.report));
  process.exitCode = res.code;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

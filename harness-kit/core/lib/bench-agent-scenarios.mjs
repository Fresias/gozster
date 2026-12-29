// Level 1 of the agent benchmark: behavior scenarios. Each scenario is a declarative JSON (name, what it
// measures, sandbox setup, prompt, canned fake-CLI responses, turn cap and checks). Sources, in order:
// harness-kit/core/bench/scenarios, harness-kit/adapters/<adapter>/bench/scenarios (adapters of project.json)
// and harness/bench/scenarios (project).

import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { evaluateChecks, CHECK_TYPES } from "./bench-agent-checks.mjs";
import { readTelemetryEvents, runAgent, spread } from "./bench-agent-exec.mjs";
import { readInvocations } from "./bench-agent-fakecli.mjs";
import {
  applyFiles, diffStat, exportTree, HARNESS_PATHS, initSandboxRepo, installFakes, linkNodeModules, makeTempDir,
  overlayHarnessFromWorktree, readJsonIfExists, renderHarness,
} from "./bench-agent-sandbox.mjs";

/** Root files a "harness" tree keeps besides the harness itself (a light sandbox for behavior scenarios). */
const LIGHT_TREE_PATHS = ["package.json", "tsconfig.json", ".gitignore", ".gitattributes"];
export const DEFAULT_REPS = 3;
export const DEFAULT_MAX_TURNS = 15;

function adaptersOf(repoDir) {
  const pj = readJsonIfExists(path.join(repoDir, "harness", "project.json"), {});
  return Array.isArray(pj?.adapters) ? pj.adapters.filter((a) => /^[\w.-]+$/.test(String(a))) : [];
}

/** Layers that may carry `bench/` definitions: core, enabled adapters, project. */
export function benchLayers(repoDir) {
  return [
    { origin: "core", dir: path.join(repoDir, "harness-kit", "core", "bench") },
    ...adaptersOf(repoDir).map((a) => ({ origin: `adapter:${a}`, dir: path.join(repoDir, "harness-kit", "adapters", a, "bench") })),
    { origin: "project", dir: path.join(repoDir, "harness", "bench") },
  ];
}

export function validateScenario(s) {
  const errors = [];
  if (!s || typeof s !== "object") return ["no es un objeto"];
  if (typeof s.name !== "string" || !/^[\w.-]+$/.test(s.name)) errors.push("name inválido");
  if (typeof s.measures !== "string" || !s.measures) errors.push("falta measures");
  if (typeof s.prompt !== "string" || !s.prompt) errors.push("falta prompt");
  for (const c of Array.isArray(s.checks) ? s.checks : []) {
    if (!CHECK_TYPES.includes(c?.type)) errors.push(`control desconocido: ${c?.type}`);
  }
  return errors;
}

/** Loads the scenarios of every layer (plus `extraDirs`). A later layer replaces a scenario of the same name. */
export function loadScenarios(repoDir, extraDirs = []) {
  const byName = new Map();
  const sources = [
    ...benchLayers(repoDir).map((l) => ({ origin: l.origin, dir: path.join(l.dir, "scenarios") })),
    ...extraDirs.map((d) => ({ origin: "extra", dir: path.resolve(d) })),
  ];
  for (const { origin, dir } of sources) {
    if (!existsSync(dir)) continue;
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".json")).sort()) {
      const scenario = readJsonIfExists(path.join(dir, file));
      const errors = validateScenario(scenario);
      if (errors.length) throw new Error(`escenario inválido ${path.join(dir, file)}: ${errors.join("; ")}`);
      byName.set(scenario.name, { ...scenario, origin, file: path.join(dir, file) });
    }
  }
  return [...byName.values()].sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name));
}

/** Default fake CLIs by layer (`bench/fakes.json`). Responses of later layers go first (they win). */
export function loadFakeDefaults(repoDir, extraFiles = []) {
  const merged = {};
  const files = [...benchLayers(repoDir).map((l) => path.join(l.dir, "fakes.json")), ...extraFiles];
  for (const file of files) {
    const layer = readJsonIfExists(file, {});
    for (const [name, def] of Object.entries(layer || {})) {
      if (name.startsWith("_") || !def || typeof def !== "object") continue;
      const prev = merged[name] || { responses: [] };
      merged[name] = { ...prev, ...def, responses: [...(def.responses || []), ...prev.responses] };
    }
  }
  return merged;
}

export function mergeFakes(defaults, scenarioFakes = {}) {
  const out = {};
  for (const name of new Set([...Object.keys(defaults), ...Object.keys(scenarioFakes)])) {
    const d = defaults[name] || { responses: [] };
    const s = scenarioFakes[name] || {};
    out[name] = { ...d, ...s, responses: [...(s.responses || []), ...(d.responses || [])] };
  }
  return out;
}

/** Project bench config (`harness/bench/config.json`): roles and task commands. */
export function loadBenchConfig(repoDir) {
  const cfg = readJsonIfExists(path.join(repoDir, "harness", "bench", "config.json"), {}) || {};
  return { roles: {}, ...cfg };
}

/** Roles a scenario runs as: `roles: "project"` = every role of the project; else its logical `role` mapped. */
export function scenarioRoles(scenario, config) {
  const map = config.roles && typeof config.roles === "object" ? config.roles : {};
  if (scenario.roles === "project") {
    const all = [...new Set(Object.values(map))];
    return all.length ? all : [null];
  }
  if (Array.isArray(scenario.roles)) return scenario.roles.map((r) => map[r] || r);
  return [scenario.role ? map[scenario.role] || scenario.role : null];
}

/**
 * Executor options for a role: `config.models[role]` (e.g. the PM runs on Sonnet) wins over the default
 * `--model`, so each role is measured on the model it really runs on.
 */
export function agentForRole(agent = {}, role, config = {}) {
  const models = config.models && typeof config.models === "object" ? config.models : {};
  const model = (role && models[role]) || agent.model;
  return model ? { ...agent, model } : { ...agent };
}

/**
 * Multica brief of a role (`config.briefs[agent]`, a repo path): the per-agent instructions the daemon writes in the
 * workdir ABOVE the checkout. Without it the sandbox measures the model, not the agent as it really runs.
 * @returns {string|null} the brief text, or null when the role has none
 */
export function briefForRole(repoDir, role, config = {}) {
  const briefs = config.briefs && typeof config.briefs === "object" ? config.briefs : {};
  const rel = role && briefs[role];
  if (!rel) return null;
  const abs = path.resolve(repoDir, rel);
  if (path.relative(repoDir, abs).startsWith("..")) throw new Error(`brief outside the repo: ${rel}`);
  if (!existsSync(abs)) throw new Error(`brief of ${role} not found: ${rel}`);
  return readFileSync(abs, "utf8");
}

/**
 * Base sandbox of a run: the export of `ref` with the working tree's harness on top, rendered. `tree`:
 * "harness" (light: harness + root manifests) or "full" (the whole tree).
 */
export function buildBaseSandbox(repoDir, { ref = "HEAD", tree = "harness", harnessPaths = HARNESS_PATHS } = {}) {
  const dir = makeTempDir("bench-base-");
  exportTree(repoDir, ref, dir, tree === "full" ? [] : [...harnessPaths, ...LIGHT_TREE_PATHS]);
  overlayHarnessFromWorktree(repoDir, dir, harnessPaths);
  const render = renderHarness(dir);
  return { dir, render };
}

function aggregateRuns(runs) {
  const ok = runs.filter((r) => r.passed === true).length;
  const gated = runs.some((r) => r.gated);
  return {
    runs: runs.length,
    gated,
    pass_rate: gated && runs.length ? ok / runs.length : null,
    errors: runs.filter((r) => r.error).length,
    calls: spread(runs.map((r) => r.tool_calls)),
    tokens: spread(runs.map((r) => r.tokens_total)),
    ctx0: spread(runs.map((r) => r.ctx0)),
    duration_ms: spread(runs.map((r) => r.duration_ms)),
    blocks: runs.reduce((n, r) => n + (r.blocks || 0), 0),
    tool_calls_total: runs.reduce((n, r) => n + (r.tool_calls || 0), 0),
  };
}

/** Runs one repetition of a scenario in its own sandbox. */
export function runScenarioRep({ repoDir, scenario, baseDir, runDir, role, fakeDefaults, agent = {}, keepSandbox = false, brief = null }) {
  mkdirSync(runDir, { recursive: true });
  const sandboxDir = path.join(makeTempDir("bench-sbx-"), "repo");
  const record = { scenario: scenario.name, role: role || null, model: agent.model || null, brief: brief !== null, gated: (scenario.checks || []).length > 0 };
  try {
    cpSync(baseDir, sandboxDir, { recursive: true });
    const setup = scenario.sandbox || {};
    applyFiles(sandboxDir, setup.files);
    const fakes = installFakes(runDir, sandboxDir, mergeFakes(fakeDefaults, scenario.fakes));
    const { headSha } = initSandboxRepo(sandboxDir, setup);
    linkNodeModules(repoDir, sandboxDir);
    // Como el daemon de Multica: el brief va en la carpeta de trabajo que contiene al checkout, y Claude Code lo
    // carga como CLAUDE.md del directorio padre.
    const briefFile = brief !== null ? path.join(path.dirname(sandboxDir), "CLAUDE.md") : null;
    if (briefFile) writeFileSync(briefFile, brief, "utf8");

    const exec = runAgent({
      ...agent,
      cwd: sandboxDir,
      runDir,
      prompt: scenario.prompt,
      maxTurns: agent.maxTurns || scenario.max_turns || DEFAULT_MAX_TURNS,
      env: { ...fakes.env, ...(role ? { HARNESS_AGENT: role } : {}), ...(briefFile ? { BENCH_BRIEF_FILE: briefFile } : {}) },
      pathPrepend: [fakes.binDir],
    });
    const invocations = readInvocations(fakes.logFile);
    const events = readTelemetryEvents(path.join(runDir, "telemetry"));
    const diff = diffStat(sandboxDir, headSha);
    const checks = evaluateChecks(scenario.checks, { invocations, events, telemetry: exec.telemetry, diff, output: exec.output });
    const error = exec.launch_error || (exec.timed_out ? "timeout" : null);
    Object.assign(record, {
      passed: record.gated ? !error && checks.every((c) => c.passed) : null,
      error,
      checks,
      exit_code: exec.exit_code,
      duration_ms: exec.duration_ms,
      tokens_total: exec.tokens?.total ?? null,
      tokens: exec.tokens,
      reported: exec.reported,
      tool_calls: exec.telemetry.tool_calls,
      blocks: exec.telemetry.blocks,
      ctx0: exec.telemetry.ctx0,
      telemetry: exec.telemetry,
      invocations: invocations.length,
      diff: { files: diff.files.length, insertions: diff.insertions, deletions: diff.deletions },
      output_preview: String(exec.output || "").slice(0, 400),
    });
  } catch (err) {
    Object.assign(record, { passed: record.gated ? false : null, error: String(err?.message || err), checks: [], tool_calls: 0, blocks: 0 });
  } finally {
    if (keepSandbox) record.sandbox = sandboxDir;
    else rmSync(path.dirname(sandboxDir), { recursive: true, force: true });
  }
  writeFileSync(path.join(runDir, "result.json"), JSON.stringify(record, null, 2) + "\n", "utf8");
  return record;
}

/**
 * Runs the selected scenarios `reps` times each (per role) and aggregates.
 * @param {{ repoDir: string, scenarios?: string[], filter?: string, reps?: number, outDir?: string, minPassRate?: number,
 *   scenariosDirs?: string[], fakesFiles?: string[], agent?: object, keepSandbox?: boolean, ref?: string }} opts
 */
export function runScenarios(opts) {
  const repoDir = path.resolve(opts.repoDir);
  const started = Date.now();
  const config = loadBenchConfig(repoDir);
  let scenarios = loadScenarios(repoDir, opts.scenariosDirs || []);
  if (opts.scenarios?.length) {
    const unknown = opts.scenarios.filter((n) => !scenarios.some((s) => s.name === n));
    if (unknown.length) throw new Error(`escenario(s) desconocido(s): ${unknown.join(", ")}`);
    scenarios = scenarios.filter((s) => opts.scenarios.includes(s.name));
  }
  if (opts.filter) scenarios = scenarios.filter((s) => new RegExp(opts.filter, "i").test(s.name));
  if (!scenarios.length) throw new Error("no hay escenarios para correr");

  const reps = opts.reps > 0 ? opts.reps : DEFAULT_REPS;
  const minPassRate = Number.isFinite(opts.minPassRate) ? opts.minPassRate : 1;
  const outDir = path.resolve(opts.outDir || path.join(repoDir, ".harness", "bench", "runs", `scenarios-${new Date().toISOString().replace(/[:.]/g, "-")}`));
  mkdirSync(outDir, { recursive: true });
  const fakeDefaults = loadFakeDefaults(repoDir, opts.fakesFiles || []);
  const bases = new Map();
  const baseFor = (tree) => {
    if (!bases.has(tree)) bases.set(tree, buildBaseSandbox(repoDir, { ref: opts.ref || "HEAD", tree, harnessPaths: config.harness_paths || HARNESS_PATHS }));
    return bases.get(tree);
  };

  const report = [];
  const all = [];
  try {
    for (const scenario of scenarios) {
      const base = baseFor(scenario.sandbox?.tree === "full" ? "full" : "harness");
      const roles = scenarioRoles(scenario, config);
      const runs = [];
      for (const role of roles) {
        for (let rep = 1; rep <= reps; rep++) {
          const runDir = path.join(outDir, scenario.name, `${role ? `${role}-` : ""}rep${rep}`);
          runs.push(runScenarioRep({ repoDir, scenario, baseDir: base.dir, runDir, role, fakeDefaults, agent: agentForRole(opts.agent, role, config), keepSandbox: opts.keepSandbox, brief: briefForRole(repoDir, role, config) }));
        }
      }
      all.push(...runs);
      const failed = {};
      for (const r of runs) for (const c of r.checks || []) if (!c.passed) failed[c.id] = (failed[c.id] || 0) + 1;
      const entry = { name: scenario.name, origin: scenario.origin, measures: scenario.measures, ...aggregateRuns(runs), failed_checks: failed };
      if (base.render.error) entry.render_error = base.render.error;
      const firstError = runs.find((r) => r.error)?.error;
      if (firstError) entry.first_error = String(firstError).slice(0, 300);
      if (roles.length > 1 || scenario.roles) {
        entry.by_role = {};
        for (const role of roles) {
          const mine = runs.filter((r) => r.role === role);
          entry.by_role[role || "default"] = { ctx0: spread(mine.map((r) => r.ctx0)), tokens: spread(mine.map((r) => r.tokens_total)), calls: spread(mine.map((r) => r.tool_calls)) };
        }
      }
      report.push(entry);
    }
  } finally {
    for (const b of bases.values()) rmSync(b.dir, { recursive: true, force: true });
  }

  const gated = report.filter((s) => s.gated);
  const successRate = gated.length ? gated.reduce((n, s) => n + s.pass_rate, 0) / gated.length : null;
  const result = {
    suite: "scenarios",
    passed: all.every((r) => !r.error) && (successRate === null || successRate >= minPassRate),
    duration_ms: Date.now() - started,
    success_rate: successRate,
    min_pass_rate: minPassRate,
    reps,
    runs: all.length,
    tokens: spread(all.map((r) => r.tokens_total)),
    calls: spread(all.map((r) => r.tool_calls)),
    telemetry: {
      tool_calls: all.reduce((n, r) => n + (r.tool_calls || 0), 0),
      blocks: all.reduce((n, r) => n + (r.blocks || 0), 0),
      total_events: all.reduce((n, r) => n + (r.telemetry?.total_events || 0), 0),
    },
    scenarios: report,
    out_dir: outDir,
  };
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify(result, null, 2) + "\n", "utf8");
  return result;
}

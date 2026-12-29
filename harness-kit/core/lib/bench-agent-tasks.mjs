// Level 2 of the agent benchmark: real tasks taken from merged commits. The starting point is the commit's
// parent; the hidden oracle is the specs the commit added or modified. Task definitions carry the statement
// (issue text) and therefore live outside the repo by default (.harness/bench/tasks/).

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { runAgent, spread } from "./bench-agent-exec.mjs";
import {
  diffStat, exportTree, FUTURE_PATHS, git, HARNESS_PATHS, initSandboxRepo, installFakes, linkNodeModules, makeTempDir,
  overlayHarnessFromRef, overlayHarnessFromWorktree, readJsonIfExists, renderHarness, restorePathsFromRef,
} from "./bench-agent-sandbox.mjs";
import { loadBenchConfig, loadFakeDefaults } from "./bench-agent-scenarios.mjs";

export const DEFAULT_SPEC_PATTERN = "\\.(spec|test)\\.[cm]?[jt]sx?$";
export const DEFAULT_VERIFY_CMD = "npx vitest run {specs} --reporter=json --outputFile={out}";
export const DEFAULT_TYPECHECK_CMD = "npx tsc --noEmit -p .";
/** `--arm WORKTREE`: the harness of the working tree (rendered in the sandbox) instead of a ref. */
export const WORKTREE_ARM = "WORKTREE";

function taskConfig(repoDir) {
  const cfg = loadBenchConfig(repoDir);
  return { harnessPaths: cfg.harness_paths || HARNESS_PATHS, futurePaths: cfg.future_paths || FUTURE_PATHS, ...(cfg.task || {}) };
}

function isHarnessPath(file, harnessPaths) {
  return harnessPaths.some((p) => file === p || file.startsWith(`${p}/`));
}

/** Builds a task definition from a merged commit. The statement comes from `promptFile`: never invented here. */
export function makeTask({ repoDir, commit, promptFile, id, out }) {
  repoDir = path.resolve(repoDir);
  const cfg = taskConfig(repoDir);
  if (!promptFile || !existsSync(promptFile)) throw new Error("falta --prompt-file <md> con el enunciado (el texto de la issue)");
  const prompt = readFileSync(promptFile, "utf8").trim();
  if (!prompt) throw new Error("el enunciado está vacío");
  const sha = git(repoDir, ["rev-parse", "--verify", `${commit}^{commit}`]);
  let parent;
  try {
    parent = git(repoDir, ["rev-parse", "--verify", `${sha}^1`]);
  } catch {
    throw new Error(`el commit ${sha.slice(0, 10)} no tiene padre: no sirve como tarea`);
  }
  const specRe = new RegExp(cfg.spec_pattern || DEFAULT_SPEC_PATTERN);
  const hidden = [];
  const srcFiles = [];
  const warnings = [];
  for (const line of git(repoDir, ["diff", "--name-status", "--no-renames", parent, sha]).split("\n")) {
    const m = line.match(/^([AMD])\t(.+)$/);
    if (!m) continue;
    if (specRe.test(m[2])) {
      if (m[1] !== "D") hidden.push(m[2]);
    } else srcFiles.push(m[2]);
  }
  if (!hidden.length) throw new Error(`el commit ${sha.slice(0, 10)} no agrega ni modifica specs: no hay oráculo oculto`);
  if (!srcFiles.length) warnings.push("el commit solo toca specs: no hay nada que resolver");
  // Lessons (future paths) are restored from the parent in the sandbox, so they cannot leak the solution.
  const harnessTouched = [...hidden, ...srcFiles].filter((f) => isHarnessPath(f, cfg.harnessPaths) && !isHarnessPath(f, cfg.futurePaths));
  if (harnessTouched.length) warnings.push(`el commit toca el arnés (${harnessTouched.length} archivo/s): el arnés de --arm puede traer la solución`);

  const size = { files: 0, insertions: 0, deletions: 0 };
  for (const line of git(repoDir, ["diff", "--numstat", "--no-renames", parent, sha]).split("\n")) {
    const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
    if (!m || specRe.test(m[3])) continue;
    size.files++;
    size.insertions += m[1] === "-" ? 0 : Number(m[1]);
    size.deletions += m[2] === "-" ? 0 : Number(m[2]);
  }

  const task = {
    schema: 1,
    id: id || sha.slice(0, 10),
    commit: sha,
    parent,
    hidden_specs: hidden,
    src_files: srcFiles,
    size,
    prompt,
    warnings,
    created_at: new Date().toISOString(),
  };
  if (!/^[\w.-]+$/.test(task.id)) throw new Error(`id inválido: ${task.id}`);
  const outFile = path.resolve(out || path.join(repoDir, ".harness", "bench", "tasks", `${task.id}.json`));
  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(outFile, JSON.stringify(task, null, 2) + "\n", "utf8");
  return { task, file: outFile };
}

export function loadTask(file) {
  const task = readJsonIfExists(file);
  if (!task || !task.commit || !task.parent || !Array.isArray(task.hidden_specs) || !task.hidden_specs.length) {
    throw new Error(`definición de tarea inválida: ${file}`);
  }
  return task;
}

function shQuote(s) {
  return `"${String(s).replace(/(["\\$`])/g, "\\$1")}"`;
}

/** Runs the hidden specs in `dir`. Passed = exit code 0; counts come from the JSON report when there is one. */
export function runHiddenSpecs(dir, task, cfg = {}) {
  const outFile = path.join(makeTempDir("bench-specs-"), "report.json");
  const template = task.verify_cmd || cfg.verify_cmd || DEFAULT_VERIFY_CMD;
  const cmd = template
    .replace(/\{specs\}/g, task.hidden_specs.map(shQuote).join(" "))
    .replace(/\{out\}/g, shQuote(outFile.replace(/\\/g, "/")));
  const started = Date.now();
  const res = spawnSync(cmd, { cwd: dir, shell: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
  const result = { passed: res.status === 0, exit_code: res.status ?? 1, duration_ms: Date.now() - started, tests: null };
  const report = readJsonIfExists(outFile);
  if (report && Number.isFinite(report.numTotalTests)) {
    result.tests = { total: report.numTotalTests, passed: report.numPassedTests || 0, failed: report.numFailedTests || 0 };
  }
  if (!result.passed) result.tail = String(res.stderr || res.stdout || "").trim().split(/\r?\n/).slice(-6).join("\n").slice(0, 600);
  rmSync(path.dirname(outFile), { recursive: true, force: true });
  return result;
}

/** A task is usable when its hidden specs FAIL on the parent and PASS on the commit. */
export function verifyTask({ repoDir, task }) {
  repoDir = path.resolve(repoDir);
  const cfg = taskConfig(repoDir);
  const sides = {};
  for (const [side, ref] of [["parent", task.parent], ["commit", task.commit]]) {
    const dir = makeTempDir("bench-verify-");
    try {
      exportTree(repoDir, ref, dir);
      exportTree(repoDir, task.commit, dir, task.hidden_specs);
      linkNodeModules(repoDir, dir);
      sides[side] = runHiddenSpecs(dir, task, cfg);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const valid = !sides.parent.passed && sides.commit.passed;
  const reason = valid ? "" : sides.parent.passed ? "los specs ocultos pasan sobre el padre: no distinguen la solución" : "los specs ocultos fallan sobre el commit";
  return { task: task.id, valid, reason, parent: sides.parent, commit: sides.commit };
}

/** Is GitHub reachable from here? The agent could read the solution from the network: the operator must know. */
export function checkGithubNetwork() {
  if (process.env.BENCH_NO_NET_CHECK === "1") return "not-checked";
  const res = spawnSync("git", ["ls-remote", "--heads", "https://github.com/git/git.git", "master"], {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 8000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return res.status === 0 ? "reachable" : "unreachable";
}

function runTaskRep({ repoDir, task, arm, runDir, cfg, fakeDefaults, agent = {}, keepSandbox, typecheck }) {
  mkdirSync(runDir, { recursive: true });
  const sandboxDir = path.join(makeTempDir("bench-task-"), "repo");
  const record = { task: task.id, arm };
  try {
    exportTree(repoDir, task.parent, sandboxDir);
    if (arm === WORKTREE_ARM) {
      overlayHarnessFromWorktree(repoDir, sandboxDir, cfg.harnessPaths);
      const render = renderHarness(sandboxDir);
      if (render.error) record.render_error = render.error;
    } else {
      overlayHarnessFromRef(repoDir, arm, sandboxDir, cfg.harnessPaths);
    }
    // Nothing from the future: lessons as of the parent, and the hidden specs as the parent had them (or absent).
    restorePathsFromRef(repoDir, task.parent, sandboxDir, cfg.futurePaths);
    for (const spec of task.hidden_specs) rmSync(path.join(sandboxDir, spec), { force: true });
    exportTree(repoDir, task.parent, sandboxDir, task.hidden_specs);

    const fakes = installFakes(runDir, sandboxDir, fakeDefaults);
    const { headSha } = initSandboxRepo(sandboxDir, { branch: `feat/0-bench-${task.id}`.toLowerCase() });
    linkNodeModules(repoDir, sandboxDir);

    const exec = runAgent({
      ...agent,
      cwd: sandboxDir,
      runDir,
      prompt: task.prompt,
      maxTurns: agent.maxTurns || task.max_turns || cfg.max_turns || 60,
      env: { ...fakes.env },
      pathPrepend: [fakes.binDir],
    });
    const diff = diffStat(sandboxDir, headSha);
    exportTree(repoDir, task.commit, sandboxDir, task.hidden_specs);
    const specs = runHiddenSpecs(sandboxDir, task, cfg);
    let tscOk = null;
    if (typecheck !== false) {
      const cmd = task.typecheck_cmd || cfg.typecheck_cmd || DEFAULT_TYPECHECK_CMD;
      const res = spawnSync(cmd, { cwd: sandboxDir, shell: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, timeout: 15 * 60 * 1000 });
      tscOk = res.status === 0;
    }
    const error = exec.launch_error || (exec.timed_out ? "timeout" : null);
    Object.assign(record, {
      success: !error && specs.passed,
      error,
      specs,
      tsc_ok: tscOk,
      tokens_total: exec.tokens?.total ?? null,
      tokens: exec.tokens,
      reported: exec.reported,
      tool_calls: exec.telemetry.tool_calls,
      blocks: exec.telemetry.blocks,
      blocks_by_rule: exec.telemetry.blocks_by_rule,
      ctx0: exec.telemetry.ctx0,
      ctx_p90: exec.telemetry.ctx_p90,
      duration_ms: exec.duration_ms,
      diff: { files: diff.files.length, insertions: diff.insertions, deletions: diff.deletions },
      total_events: exec.telemetry.total_events,
    });
  } catch (err) {
    Object.assign(record, { success: false, error: String(err?.message || err), tool_calls: 0, blocks: 0 });
  } finally {
    if (keepSandbox) record.sandbox = sandboxDir;
    else rmSync(path.dirname(sandboxDir), { recursive: true, force: true });
  }
  writeFileSync(path.join(runDir, "result.json"), JSON.stringify(record, null, 2) + "\n", "utf8");
  return record;
}

function summarizeArm(runs) {
  return {
    runs: runs.length,
    success_rate: runs.length ? runs.filter((r) => r.success).length / runs.length : null,
    tsc_ok_rate: runs.some((r) => r.tsc_ok !== null && r.tsc_ok !== undefined)
      ? runs.filter((r) => r.tsc_ok === true).length / runs.length
      : null,
    errors: runs.filter((r) => r.error).length,
    tokens: spread(runs.map((r) => r.tokens_total)),
    calls: spread(runs.map((r) => r.tool_calls)),
    ctx_p90: spread(runs.map((r) => r.ctx_p90)),
    duration_ms: spread(runs.map((r) => r.duration_ms)),
    diff_lines: spread(runs.map((r) => (r.diff ? r.diff.insertions + r.diff.deletions : NaN))),
    blocks: runs.reduce((n, r) => n + (r.blocks || 0), 0),
  };
}

/** Paired comparison of two arms: same task and repetition index on both sides. */
export function comparePairs(runsA, runsB) {
  const out = { pairs: 0, both: 0, neither: 0, only_a: 0, only_b: 0, tokens_delta: [], calls_delta: [] };
  const key = (r) => `${r.task}#${r.rep}`;
  const byKey = new Map(runsB.map((r) => [key(r), r]));
  for (const a of runsA) {
    const b = byKey.get(key(a));
    if (!b) continue;
    out.pairs++;
    if (a.success && b.success) out.both++;
    else if (a.success) out.only_a++;
    else if (b.success) out.only_b++;
    else out.neither++;
    if (Number.isFinite(a.tokens_total) && Number.isFinite(b.tokens_total)) out.tokens_delta.push(b.tokens_total - a.tokens_total);
    if (Number.isFinite(a.tool_calls) && Number.isFinite(b.tool_calls)) out.calls_delta.push(b.tool_calls - a.tool_calls);
  }
  return { ...out, tokens_delta: spread(out.tokens_delta), calls_delta: spread(out.calls_delta) };
}

/**
 * Runs each task `reps` times per arm. One arm: absolute numbers. Two arms: paired comparison (B minus A).
 * @param {{ repoDir: string, tasks: string[], arms: string[], reps?: number, outDir?: string, minPassRate?: number,
 *   agent?: object, keepSandbox?: boolean, typecheck?: boolean, fakesFiles?: string[] }} opts
 */
export function runTasks(opts) {
  const repoDir = path.resolve(opts.repoDir);
  const started = Date.now();
  const cfg = taskConfig(repoDir);
  const arms = opts.arms?.length ? opts.arms : [WORKTREE_ARM];
  if (arms.length > 2) throw new Error("como mucho dos --arm (comparación por pares)");
  for (const arm of arms) if (arm !== WORKTREE_ARM) git(repoDir, ["rev-parse", "--verify", `${arm}^{commit}`]);
  const tasks = opts.tasks.map((f) => loadTask(f));
  if (!tasks.length) throw new Error("no hay tareas para correr");
  const reps = opts.reps > 0 ? opts.reps : 3;
  const minPassRate = Number.isFinite(opts.minPassRate) ? opts.minPassRate : 1;
  const outDir = path.resolve(opts.outDir || path.join(repoDir, ".harness", "bench", "runs", `tasks-${new Date().toISOString().replace(/[:.]/g, "-")}`));
  mkdirSync(outDir, { recursive: true });
  const fakeDefaults = loadFakeDefaults(repoDir, opts.fakesFiles || []);
  const network = checkGithubNetwork();

  const byArm = arms.map(() => []);
  for (const task of tasks) {
    for (let rep = 1; rep <= reps; rep++) {
      arms.forEach((arm, i) => {
        const runDir = path.join(outDir, task.id, `arm${i + 1}-rep${rep}`);
        const record = runTaskRep({ repoDir, task, arm, runDir, cfg, fakeDefaults, agent: opts.agent, keepSandbox: opts.keepSandbox, typecheck: opts.typecheck });
        byArm[i].push({ ...record, rep });
      });
    }
  }

  const all = byArm.flat();
  const armReports = arms.map((arm, i) => ({
    arm,
    ...summarizeArm(byArm[i]),
    tasks: tasks.map((t) => ({ id: t.id, ...summarizeArm(byArm[i].filter((r) => r.task === t.id)) })),
  }));
  // The candidate under test is the LAST arm (with two arms, the first one is the reference).
  const candidate = armReports[armReports.length - 1];
  const result = {
    suite: "tasks",
    passed: all.every((r) => !r.error) && candidate.success_rate >= minPassRate,
    duration_ms: Date.now() - started,
    success_rate: candidate.success_rate,
    min_pass_rate: minPassRate,
    reps,
    runs: all.length,
    tokens: candidate.tokens,
    calls: candidate.calls,
    telemetry: {
      tool_calls: all.reduce((n, r) => n + (r.tool_calls || 0), 0),
      blocks: all.reduce((n, r) => n + (r.blocks || 0), 0),
      total_events: all.reduce((n, r) => n + (r.total_events || 0), 0),
    },
    arms: armReports,
    ...(arms.length === 2 ? { comparison: { a: arms[0], b: arms[1], ...comparePairs(byArm[0], byArm[1]) } } : {}),
    isolation: {
      repo_history: "ausente (el sandbox es un repo nuevo de un commit)",
      fake_clis: Object.keys(fakeDefaults),
      github_network: network,
      note: "El aislamiento de red completo es responsabilidad de quien lo corre: con red, el agente puede leer la solución en el remoto.",
    },
    out_dir: outDir,
  };
  const firstError = all.find((r) => r.error)?.error;
  if (firstError) result.first_error = String(firstError).slice(0, 300);
  writeFileSync(path.join(outDir, "report.json"), JSON.stringify(result, null, 2) + "\n", "utf8");
  return result;
}

#!/usr/bin/env node
// Runs candidate harness probes on isolated ephemeral git branches (Harness² PPC).
//
// Usage:
//   node core/scripts/harness-probe.mjs --candidate <file.json|raw_json> [--probe-cmd "cmd"] [--keep-branch] [--json]
//   node core/scripts/harness-probe.mjs --batch <candidates.json> [--strict-scope] [--json]
//   node core/scripts/harness-probe.mjs --candidate <file.json> --probe-suite replay|scenarios|tasks [--suite-args "..."]

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { redactSecrets, sanitizePreview } from "../guard/telemetry.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..", "..");

function fail(msg) {
  process.stderr.write(`[harness-probe error] ${msg}\n`);
  process.exit(1);
}

export const ABLATE_COMPONENT_ALIASES = Object.freeze({
  system_prompt: "system_prompt",
  systemprompt: "system_prompt",
  c1: "system_prompt",
  guardrails: "guardrails",
  c2: "guardrails",
  memory: "memory",
  longtermmemory: "memory",
  long_term_memory: "memory",
  c3: "memory",
  tool_guidance: "tool_guidance",
  toolguidance: "tool_guidance",
  c4: "tool_guidance",
  subagents: "subagents",
  c5: "subagents",
  skills: "skills",
  c6: "skills",
  scripts: "scripts",
  c7: "scripts",
  plugins: "plugins",
  c8: "plugins",
});

export const ABLATE_COMPONENTS = Object.freeze([
  "system_prompt",
  "guardrails",
  "memory",
  "tool_guidance",
  "subagents",
  "skills",
  "scripts",
  "plugins",
]);

export function normalizeAblateComponent(component) {
  const key = String(component || "").trim().toLowerCase().replace(/[-\s]+/g, "_");
  return ABLATE_COMPONENT_ALIASES[key] || "";
}

export function buildAblationCandidate(component, repoDir = process.cwd()) {
  const canonical = normalizeAblateComponent(component);
  if (!canonical) {
    throw new Error(
      `unknown ablation component "${component}". Valid components: ${ABLATE_COMPONENTS.join(", ")}`,
    );
  }
  const harnessJsonPath = path.join(path.resolve(repoDir), "harness", "harness.json");
  let baseConfig = { kit: "harness-kit", version: "2.0.0", out: ".harness" };
  if (existsSync(harnessJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(harnessJsonPath, "utf8"));
      if (parsed && typeof parsed === "object") baseConfig = parsed;
    } catch {}
  }
  const existingDisabled = Array.isArray(baseConfig.disabled_components) ? baseConfig.disabled_components : [];
  const nextDisabled = [...new Set([...existingDisabled, canonical])];
  const nextConfig = { ...baseConfig, disabled_components: nextDisabled };

  return {
    candidate_id: `ablate-${canonical}`,
    target_component: canonical,
    ablation: true,
    ablated_component: canonical,
    mutations: [
      {
        target_component: canonical,
        file: "harness/harness.json",
        action: "replace",
        content: JSON.stringify(nextConfig, null, 2) + "\n",
      },
    ],
  };
}

function parseArgs(args) {
  const opts = {
    candidate: "",
    batch: "",
    ablate: "",
    probeCmd: "",
    probeSuite: "",
    suiteArgs: "",
    keepBranch: false,
    json: false,
    workdir: process.cwd(),
    report: "",
    syntaxOnly: false,
    strictScope: false,
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--candidate" || a === "-c") opts.candidate = args[++i];
    else if (a === "--batch" || a === "-b") opts.batch = args[++i];
    else if (a === "--ablate") opts.ablate = args[++i];
    else if (a.startsWith("--ablate=")) opts.ablate = a.slice("--ablate=".length);
    else if (a === "--probe-cmd" || a === "-p") opts.probeCmd = args[++i];
    else if (a === "--probe-suite") opts.probeSuite = args[++i];
    else if (a.startsWith("--probe-suite=")) opts.probeSuite = a.slice("--probe-suite=".length);
    else if (a === "--suite-args") opts.suiteArgs = args[++i];
    else if (a === "--keep-branch") opts.keepBranch = true;
    else if (a === "--syntax-only") opts.syntaxOnly = true;
    else if (a === "--strict-scope") opts.strictScope = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--workdir" || a === "-w") opts.workdir = path.resolve(args[++i]);
    else if (a === "--report") opts.report = args[++i];
    else if (a === "--help" || a === "-h") {
      process.stdout.write(`harness-probe — Isolated Ephemeral Branch Probe Runner (Harness²)

Options:
  --candidate, -c <file|json>  Path to candidate JSON file or raw JSON string
  --batch, -b <file|json>      Path to batch candidates JSON array
  --ablate <component>         Run a non-promotable ablation probe disabling a harness.json component
  --probe-cmd, -p <command>    Command to execute as probe (default: project.json gate)
  --probe-suite <suite>        Instead of --probe-cmd, run a behavior suite: replay | scenarios | tasks.
                               The report adds a \`bench\` block (success rate, tokens) and one entry per
                               scenario / task in \`tests\`, so harness-contrast compares candidates by behavior
  --suite-args "<args>"        Extra arguments for the suite (e.g. "--reps 5 --scenario ship-una-sola-vez")
  --syntax-only                Run universal syntactic pipeline (typecheck + lint + build)
  --strict-scope               Enforce hard reject if mutations touch files outside .harness/scope.json
  --keep-branch                Do not delete ephemeral probe branch upon completion
  --json                       Output structured JSON report to stdout
  --report <path>              Save report to specified path
  --workdir, -w <path>         Git repository working directory (default: cwd)
`);
      process.exit(0);
    }
  }

  if (opts.probeSuite && !PROBE_SUITES.includes(opts.probeSuite)) {
    fail(`unknown --probe-suite "${opts.probeSuite}". Valid suites: ${PROBE_SUITES.join(", ")}`);
  }
  if (opts.probeSuite && opts.probeCmd) fail("--probe-suite and --probe-cmd are mutually exclusive");
  if (!opts.candidate && !opts.batch && !opts.ablate) {
    fail("missing required argument: --candidate <file|json>, --batch <file|json>, or --ablate <component>");
  }
  return opts;
}

function runGit(repoDir, args) {
  try {
    return execFileSync("git", ["-C", repoDir, ...args], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
  } catch (err) {
    const stderr = err?.stderr?.toString()?.trim() || err?.message || String(err);
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
}

function normalizeCandidate(parsed) {
  if (typeof parsed !== "object" || parsed === null) {
    fail("invalid candidate format: expected object");
  }
  if (parsed.mutations && Array.isArray(parsed.mutations)) return parsed;
  return {
    candidate_id: parsed.candidate_id || `candidate-${Date.now().toString(36)}`,
    mutations: [parsed],
    probe_cmd: parsed.probe_cmd,
    strict_scope: parsed.strict_scope,
    telemetry: parsed.telemetry,
    ...(parsed.ablation === true ? { ablation: true } : {}),
    ...(parsed.ablated_component ? { ablated_component: parsed.ablated_component } : {}),
  };
}

/** Parses candidate data into an array of normalized candidates */
export function loadCandidates(candidateInput) {
  if (Array.isArray(candidateInput)) {
    return candidateInput.map(normalizeCandidate);
  }
  if (typeof candidateInput === "object" && candidateInput !== null) {
    if (Array.isArray(candidateInput.candidates)) return candidateInput.candidates.map(normalizeCandidate);
    if (candidateInput.mutations && Array.isArray(candidateInput.mutations)) return [candidateInput];
    return [normalizeCandidate(candidateInput)];
  }

  let raw = String(candidateInput).trim();
  if (existsSync(candidateInput)) {
    raw = readFileSync(candidateInput, "utf8").trim();
  }

  // Strip markdown code fences if present
  if (raw.startsWith("```")) {
    raw = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    fail(`failed to parse candidate JSON: ${err.message}`);
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) fail("candidate array is empty");
    if (parsed.every((item) => item.candidate_id || (item.mutations && Array.isArray(item.mutations)))) {
      return parsed.map(normalizeCandidate);
    }
    return [{
      candidate_id: `candidate-${Date.now().toString(36)}`,
      mutations: parsed,
    }];
  }

  if (typeof parsed === "object" && parsed !== null) {
    if (Array.isArray(parsed.candidates)) return parsed.candidates.map(normalizeCandidate);
    return [normalizeCandidate(parsed)];
  }

  fail("invalid candidate format: expected object or array");
}

export function loadCandidate(candidateInput) {
  const list = loadCandidates(candidateInput);
  return list[0];
}

const ENV_PREFIX = `(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\\S+)|cross-env|env)\\s+)*`;
const quotedOrBare = (fileRe) =>
  `(?:"(?:[^"]*[/\\\\])?${fileRe}"|'(?:[^']*[/\\\\])?${fileRe}'|(?:[^\\s"']*[/\\\\])?${fileRe})`;
const NPM_TEST_RE = new RegExp(`^${ENV_PREFIX}npm(?:\\.cmd)?\\s+(?:run\\s+)?test(?=$|\\s)`);
const VITEST_BIN = quotedOrBare("vitest(?:\\.(?:m?js|cjs|cmd))?");
const VITEST_NODE_SCRIPT = quotedOrBare("(?:vitest|mock-vitest-[^\\s\"'/\\\\]+)\\.(?:m?js|cjs)");
const VITEST_RUNNER =
  `(?:(?:npx|pnpx|bunx)(?:\\.cmd)?\\s+(?:--?[a-z-]+\\s+)*` +
  `|(?:pnpm|yarn|npm)(?:\\.cmd)?\\s+exec\\s+(?:--\\s+)?` +
  `|pnpm(?:\\.cmd)?\\s+dlx\\s+` +
  `|(?:pnpm|yarn)(?:\\.cmd)?\\s+)`;
const VITEST_CMD_RE = new RegExp(
  `^${ENV_PREFIX}(?:${VITEST_RUNNER}${VITEST_BIN}|${VITEST_BIN}|node(?:\\.exe)?\\s+${VITEST_NODE_SCRIPT})(?=$|\\s)`,
);

/**
 * Splits a shell command string on top-level chain/pipe operators (`&&`, `||`, `;`, `|`)
 * outside single/double quotes, preserving exact raw slices and operators.
 */
function splitShellChain(cmd) {
  const parts = [];
  let start = 0;
  let inSingle = false;
  let inDouble = false;

  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === "\\" && (cmd[i + 1] === '"' || cmd[i + 1] === "\\")) {
        i++;
        continue;
      }
      if (ch === '"') inDouble = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    const two = cmd.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      parts.push({ type: "cmd", raw: cmd.slice(start, i) });
      parts.push({ type: "op", raw: two });
      i++;
      start = i + 1;
    } else if (ch === ";" || ch === "|") {
      parts.push({ type: "cmd", raw: cmd.slice(start, i) });
      parts.push({ type: "op", raw: ch });
      start = i + 1;
    }
  }
  parts.push({ type: "cmd", raw: cmd.slice(start) });
  return parts;
}

/**
 * Builds the shell command to execute for a probe, injecting Vitest JSON reporter
 * flags only into Vitest / `npm test` segments so chained gates (e.g.
 * `npm test && npm run typecheck && npm run lint && npm run build`) never append
 * Vitest flags to non-Vitest commands.
 */
export function buildProbeExecCmd(probeCmd, tempJsonFile) {
  if (!probeCmd || !tempJsonFile) return probeCmd;
  const outputFileArg = tempJsonFile.replace(/\\/g, "/");
  const reporterFlags = `--reporter=default --reporter=json --outputFile="${outputFileArg}"`;
  const parts = splitShellChain(probeCmd);

  return parts
    .map((part) => {
      if (part.type !== "cmd") return part.raw;
      const match = part.raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
      const lead = match ? match[1] : "";
      const body = match ? match[2] : part.raw;
      const trail = match ? match[3] : "";
      if (!body || /--outputFile(?:=|\s|$)/.test(body)) return part.raw;

      if (NPM_TEST_RE.test(body)) {
        const hasSep = /(?:^|\s)--(?:\s|$)/.test(body);
        const injected = hasSep ? `${body} ${reporterFlags}` : `${body} -- ${reporterFlags}`;
        return `${lead}${injected}${trail}`;
      }
      if (VITEST_CMD_RE.test(body)) {
        return `${lead}${body} ${reporterFlags}${trail}`;
      }
      return part.raw;
    })
    .join("");
}

export const PROBE_SUITES = Object.freeze(["replay", "scenarios", "tasks"]);

/** A scenario / task counts as "passed" in `tests` when at least half of its repetitions passed. */
const SUITE_MAJORITY = 0.5;

/**
 * Command of a behavior suite (`--probe-suite`). It runs in the probe checkout, where the candidate harness is
 * already rendered and committed. Suites print one JSON object with `passed` and `duration_ms`.
 * In a probe, `passed` means "the suite ran" (--min-pass-rate 0 unless given): a scenario that fails on the
 * baseline too must not disqualify the candidate; the per-scenario outcome goes to `tests`.
 */
export function buildSuiteCmd(suite, suiteArgs, repoDir) {
  const script = suite === "replay" ? "harness-bench.mjs" : "harness-bench-agent.mjs";
  const local = path.join(repoDir, "harness-kit", "core", "scripts", script);
  const scriptPath = (existsSync(local) ? local : path.join(kitDir, "core", "scripts", script)).replace(/\\/g, "/");
  const extra = String(suiteArgs || "").trim();
  const parts = [`node "${scriptPath}"`];
  if (suite === "replay") parts.push("replay", "--json");
  else {
    parts.push(suite === "scenarios" ? "scenario-run" : "task-run", "--json");
    if (!/(^|\s)--min-pass-rate(\s|=|$)/.test(extra)) parts.push("--min-pass-rate", "0");
    if (suite === "tasks") {
      if (!/(^|\s)--arm(\s|=|$)/.test(extra)) parts.push("--arm", "WORKTREE");
      if (!/(^|\s)--tasks?(-dir)?(\s|=|$)/.test(extra)) parts.push("--tasks-dir", ".harness/bench/tasks");
    }
  }
  if (extra) parts.push(extra);
  return parts.join(" ");
}

function parseSuiteJson(stdout) {
  const text = String(stdout || "").trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {}
  const start = text.lastIndexOf("\n{");
  if (start >= 0) {
    try {
      return JSON.parse(text.slice(start + 1));
    } catch {}
  }
  return null;
}

/**
 * Turns the JSON of a suite into the probe fields: `bench` (success rate, tokens), `telemetry` (tool calls and
 * blocks of the agent runs) and `tests` (one entry per gated scenario / task, by majority of repetitions).
 * @returns {{ bench: object, telemetry: object|null, tests: Record<string,string>, passed: boolean } | null}
 */
export function suiteReportFields(suite, json) {
  if (!json || typeof json !== "object") return null;
  const tests = {};
  const status = (rate) => (rate >= SUITE_MAJORITY ? "passed" : "failed");
  const bench = {
    suite,
    success_rate: Number.isFinite(json.success_rate) ? json.success_rate : json.passed === true ? 1 : 0,
    tokens: json.tokens || null,
    calls: json.calls || null,
    runs: Number.isFinite(json.runs) ? json.runs : null,
    reps: Number.isFinite(json.reps) ? json.reps : null,
    duration_ms: Number(json.duration_ms) || 0,
  };
  if (suite === "scenarios" && Array.isArray(json.scenarios)) {
    bench.scenarios = json.scenarios.map((s) => ({ name: s.name, pass_rate: s.pass_rate, tokens: s.tokens?.median ?? null, calls: s.calls?.median ?? null, ctx0: s.ctx0?.median ?? null }));
    for (const s of json.scenarios) if (Number.isFinite(s.pass_rate)) tests[`bench/scenarios::${s.name}`] = status(s.pass_rate);
  }
  if (suite === "tasks" && Array.isArray(json.arms) && json.arms.length) {
    const arm = json.arms[json.arms.length - 1];
    bench.arm = arm.arm;
    bench.ctx_p90 = arm.ctx_p90 || null;
    bench.tasks = (arm.tasks || []).map((t) => ({ id: t.id, success_rate: t.success_rate, tokens: t.tokens?.median ?? null }));
    for (const t of arm.tasks || []) if (Number.isFinite(t.success_rate)) tests[`bench/tasks::${t.id}`] = status(t.success_rate);
    if (json.comparison) bench.comparison = json.comparison;
    if (json.isolation) bench.github_network = json.isolation.github_network;
  }
  if (json.out_dir) bench.out_dir = json.out_dir;
  // replay: { bench: "replay", passed, duration_ms, summary: { calls, blocks, errors, agreement, changes } }.
  const sum = suite === "replay" && json.summary && typeof json.summary === "object" ? json.summary : null;
  if (sum) {
    bench.replay = {
      calls: Number(sum.calls) || 0,
      blocks: Number(sum.blocks) || 0,
      errors: Number(sum.errors) || 0,
      agreement: Number.isFinite(sum.agreement) ? sum.agreement : null,
      new_blocks: sum.changes?.new_blocks?.count ?? null,
      lost_blocks: sum.changes?.lost_blocks?.count ?? null,
      expect_passed: sum.expect ? sum.expect.passed === true : null,
    };
  }
  if (json.error) bench.error = String(json.error).slice(0, 300);
  const t = json.telemetry && typeof json.telemetry === "object"
    ? json.telemetry
    : sum ? { tool_calls: sum.calls, blocks: sum.blocks, total_events: sum.calls } : null;
  const telemetry = t
    ? { tool_calls: Number(t.tool_calls) || 0, blocks: Number(t.blocks) || 0, total_events: Number(t.total_events) || 0 }
    : null;
  return { bench, telemetry, tests, passed: json.passed === true };
}

export function runProbe(opts) {
  const repoDir = path.resolve(opts.workdir || process.cwd());
  const candidate = opts.ablate && !opts.candidate
    ? buildAblationCandidate(opts.ablate, repoDir)
    : loadCandidate(opts.candidate);
  const candidateId = candidate.candidate_id || "cand-0";
  const isAblation = Boolean(candidate.ablation === true || (opts.ablate && candidateId !== "baseline"));
  const ablatedComponent = candidate.ablated_component || (isAblation && opts.ablate ? normalizeAblateComponent(opts.ablate) : undefined);

  // Check git repository
  try {
    runGit(repoDir, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    fail(`not a git repository: ${repoDir}`);
  }

  const originalBranch = runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const originalHead = runGit(repoDir, ["rev-parse", "HEAD"]);
  const status = runGit(repoDir, ["status", "--porcelain"]);
  // Local changes are saved as an unreferenced commit (never the shared stash list):
  // indexTree keeps what was staged, wipSha keeps the full worktree incl. untracked files.
  let indexTree = null;
  let wipSha = null;
  // Byte-exact save/restore: no autocrlf or .gitattributes eol conversion (empty tree as attr source, git >= 2.40).
  const raw = ["-c", "core.autocrlf=false", "--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904"];

  if (status.length > 0) {
    try {
      indexTree = runGit(repoDir, ["write-tree"]);
      runGit(repoDir, [...raw, "add", "-A"]);
      const fullTree = runGit(repoDir, ["write-tree"]);
      wipSha = runGit(repoDir, ["commit-tree", fullTree, "-p", originalHead, "-m", "harness-probe wip"]);
      runGit(repoDir, [...raw, "checkout", "-q", "--detach", wipSha]);
    } catch (e) {
      if (indexTree) {
        try { runGit(repoDir, ["read-tree", indexTree]); } catch {}
      }
      fail(`working directory has local changes and could not be saved: ${e.message}`);
    }
  }

  const timestamp = Date.now().toString(36);
  const probeBranch = `probe/${candidateId.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}-${timestamp}`;

  // Resolve probe command
  const probeSuite = opts.probeSuite || "";
  let probeCmd = probeSuite ? buildSuiteCmd(probeSuite, opts.suiteArgs, repoDir) : opts.probeCmd || candidate.probe_cmd;
  if (!probeCmd) {
    const projectJsonPath = path.join(repoDir, "harness", "project.json");
    if (existsSync(projectJsonPath)) {
      try {
        const pj = JSON.parse(readFileSync(projectJsonPath, "utf8"));
        probeCmd = opts.syntaxOnly
          ? (pj.syntax_gate || "npm run typecheck && npm run lint && npm run build")
          : (pj.gate || pj.syntax_gate);
      } catch {}
    }
  }
  if (!probeCmd) {
    probeCmd = opts.syntaxOnly
      ? "npm run typecheck && npm run lint && npm run build"
      : "npm test";
  }

  let probeResult = null;
  let branchCreated = false;

  try {
    // 1. Create and checkout ephemeral branch
    let baseRef = null;
    try {
      runGit(repoDir, ["rev-parse", "--verify", "origin/main"]);
      baseRef = "origin/main";
    } catch {}

    const isBaseline = candidate.candidate_id === "baseline";
    if (isBaseline && baseRef) {
      runGit(repoDir, ["checkout", "-b", probeBranch, baseRef]);
      branchCreated = true;

      // Baseline con los tests del candidato: toma del commit del candidato solo los archivos de test cambiados o agregados
      const candidateSha = wipSha || originalHead;
      try {
        const diffOut = runGit(repoDir, [
          "diff",
          "--name-only",
          "--diff-filter=ACMR",
          `${baseRef}...${candidateSha}`,
        ]);
        const changedFiles = diffOut.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
        const testSpecs = changedFiles.filter((f) =>
          /\.(spec|test)\.[cm]?[jt]sx?$/.test(f) || f.includes("/tests/") || f.includes("/__tests__/")
        );
        if (testSpecs.length > 0) {
          runGit(repoDir, ["checkout", candidateSha, "--", ...testSpecs]);
        }
      } catch {}
    } else {
      runGit(repoDir, [...(wipSha ? raw : []), "checkout", "-b", probeBranch, originalHead]);
      branchCreated = true;

      // 2. Baseline candidate: restore clean harness from origin/main if available
      if (isBaseline && baseRef) {
        try {
          runGit(repoDir, ["checkout", baseRef, "--", "harness/"]);
        } catch {}
      }
    }

    // 2b. Apply mutations (only allowed inside harness/)
    for (const mutation of candidate.mutations) {
      const relFile = mutation.file || "harness/guardrails.local.md";
      const normalizedRel = relFile.replace(/\\/g, "/");

      // Hard safety check: mutation cannot target files outside harness/ or core/guard/
      if (!normalizedRel.startsWith("harness/")) {
        throw new Error(`security violation: mutations can only target files inside harness/, got: ${relFile}`);
      }

      const absFile = path.join(repoDir, relFile);
      mkdirSync(path.dirname(absFile), { recursive: true });

      const action = mutation.action || "append";
      if (action === "replace") {
        writeFileSync(absFile, mutation.content, "utf8");
      } else if (action === "append") {
        const existing = existsSync(absFile) ? readFileSync(absFile, "utf8") : "";
        const separator = existing.endsWith("\n") || existing.length === 0 ? "" : "\n";
        writeFileSync(absFile, existing + separator + mutation.content + "\n", "utf8");
      } else {
        throw new Error(`unsupported mutation action: ${action}`);
      }
    }

    // 3. Render new harness on the ephemeral branch
    const renderScript = existsSync(path.join(repoDir, "harness-kit", "core", "scripts", "harness-render.mjs"))
      ? path.join(repoDir, "harness-kit", "core", "scripts", "harness-render.mjs")
      : path.join(kitDir, "core", "scripts", "harness-render.mjs");

    let renderFailed = false;
    let renderError = "";
    if (existsSync(renderScript) && existsSync(path.join(repoDir, "harness", "harness.json"))) {
      try {
        execFileSync(process.execPath, [renderScript, path.join(repoDir, "harness")], {
          cwd: repoDir,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (renderErr) {
        renderFailed = true;
        renderError = renderErr?.stderr?.toString()?.trim() || renderErr?.message || String(renderErr);
      }
    }

    // 3b. Commit mutations on ephemeral branch so switching back cleanly wipes all ephemeral additions
    try {
      runGit(repoDir, ["add", "-A"]);
      runGit(repoDir, ["commit", "--no-verify", "-m", `chore(probe): candidate ${candidateId}`]);
    } catch {}

    if (renderFailed) {
      probeResult = {
        candidate_id: candidateId,
        ...(isAblation ? { ablation: true, ...(ablatedComponent ? { ablated_component: ablatedComponent } : {}) } : {}),
        probe_branch: probeBranch,
        probe_cmd: redactSecrets(probeCmd),
        passed: false,
        exit_code: 1,
        duration_ms: 0,
        tests: {},
        target_components: candidate.mutations.map((m) => m.target_component || m.file || "harness"),
        timestamp: new Date().toISOString(),
        stdout_preview: "",
        stderr_preview: sanitizePreview(`harness-render failed: ${renderError}`, repoDir).slice(0, 1000),
        files_touched: [],
        in_scope_files: [],
        out_of_scope_files: [],
        strict_scope: Boolean(opts.strictScope),
        strict_scope_violation: false,
        branch_kept: Boolean(opts.keepBranch),
      };
    } else {
      // 4. Execute probe command
      const tempJsonFile = path.join(repoDir, ".harness", "probes", `vitest-${candidateId}-${Date.now().toString(36)}.json`);
      mkdirSync(path.dirname(tempJsonFile), { recursive: true });

      const execCmd = buildProbeExecCmd(probeCmd, tempJsonFile);

      const startTime = Date.now();
      const probeExec = spawnSync(execCmd, {
        cwd: repoDir,
        // Keep probe telemetry isolated in the probe checkout (read back below), not the shared git common dir.
        env: { ...process.env, HARNESS_TELEMETRY_DIR: path.join(repoDir, ".harness", "telemetry") },
        shell: true,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        // A suite prints its whole JSON report on stdout.
        ...(probeSuite ? { maxBuffer: 64 * 1024 * 1024 } : {}),
      });
      const durationMs = Date.now() - startTime;

      const stdout = probeExec.stdout || "";
      const stderr = probeExec.stderr || "";
      const exitCode = probeExec.status ?? (probeExec.error ? 1 : 0);

      // Collect tests from vitest json report if generated
      let tests = {};
      if (existsSync(tempJsonFile)) {
        try {
          const rawReport = JSON.parse(readFileSync(tempJsonFile, "utf8"));
          if (Array.isArray(rawReport.testResults)) {
            for (const suite of rawReport.testResults) {
              const relSuite = path.relative(repoDir, suite.name).replace(/\\/g, "/");
              if (Array.isArray(suite.assertionResults)) {
                for (const assert of suite.assertionResults) {
                  const testName = assert.fullName || assert.title;
                  const status = assert.status === "passed" ? "passed" : assert.status === "failed" ? "failed" : "skipped";
                  tests[`${relSuite}::${testName}`] = status;
                }
              }
            }
          }
        } catch {}
        try { rmSync(tempJsonFile, { force: true }); } catch {}
      } else if (candidate.tests && typeof candidate.tests === "object") {
        tests = candidate.tests;
      }

      // Check for telemetry events during probe execution
      let telemetry = candidate.telemetry || null;
      const telemFile = path.join(repoDir, ".harness", "telemetry", "events.jsonl");
      if (existsSync(telemFile)) {
        try {
          const telemLines = readFileSync(telemFile, "utf8").split("\n").filter((l) => l.trim().length > 0);
          let toolCalls = 0;
          let blocks = 0;
          for (const l of telemLines) {
            try {
              const ev = JSON.parse(l);
              if (ev.phase !== "post") toolCalls++;
              if (ev.decision === "block") blocks++;
            } catch {}
          }
          telemetry = { tool_calls: toolCalls, blocks, total_events: telemLines.length };
        } catch {}
      }

      // Behavior suite: its JSON gives the bench block, the agent telemetry and one test entry per scenario / task.
      let bench = null;
      let suiteOk = true;
      if (probeSuite) {
        const fields = suiteReportFields(probeSuite, parseSuiteJson(stdout));
        if (fields) {
          bench = fields.bench;
          if (fields.telemetry) telemetry = fields.telemetry;
          if (Object.keys(fields.tests).length) tests = fields.tests;
          suiteOk = fields.passed;
        } else {
          bench = { suite: probeSuite, success_rate: null, error: "the suite printed no JSON report" };
          suiteOk = false;
        }
      }

      // Compute files touched between original branch and ephemeral probe branch
      let filesTouched = [];
      if (isBaseline) {
        filesTouched = [];
      } else if (baseRef) {
        try {
          const diffOut = runGit(repoDir, ["diff", "--name-only", `${baseRef}...HEAD`]);
          filesTouched = diffOut.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
        } catch {
          filesTouched = candidate.mutations.map((m) => m.file || "harness");
        }
      } else {
        try {
          const diffOut = runGit(repoDir, ["diff", "--name-only", `${originalBranch}...HEAD`]);
          filesTouched = diffOut.split(/\r?\n/).map((f) => f.trim()).filter(Boolean);
        } catch {
          filesTouched = candidate.mutations.map((m) => m.file || "harness");
        }
      }

      // Check scope against .harness/scope.json or harness/scope.json
      let inScopeFiles = [];
      let outOfScopeFiles = [];
      let strictScope = Boolean(opts.strictScope || candidate.strict_scope);
      const scopeFilePaths = [
        path.join(repoDir, ".harness", "scope.json"),
        path.join(repoDir, "harness", "scope.json"),
      ];
      let activeScope = [];
      for (const sp of scopeFilePaths) {
        if (existsSync(sp)) {
          try {
            const sc = JSON.parse(readFileSync(sp, "utf8"));
            if (Array.isArray(sc.scope)) activeScope = sc.scope;
            if (sc.strict === true) strictScope = true;
            break;
          } catch {}
        }
      }

      if (activeScope.length > 0) {
        for (const ft of filesTouched) {
          const norm = ft.replace(/\\/g, "/");
          if (norm.startsWith("harness/") || norm.startsWith(".harness/")) {
            inScopeFiles.push(ft);
            continue;
          }
          const matches = activeScope.some((s) => {
            const normS = s.replace(/\\/g, "/");
            return norm === normS || norm.startsWith(normS);
          });
          if (matches) inScopeFiles.push(ft);
          else outOfScopeFiles.push(ft);
        }
      } else {
        inScopeFiles = [...filesTouched];
      }

      let passed = exitCode === 0 && suiteOk;
      let strictViolation = false;
      if (strictScope && outOfScopeFiles.length > 0) {
        passed = false;
        strictViolation = true;
      }

      probeResult = {
        candidate_id: candidateId,
        ...(isAblation ? { ablation: true, ...(ablatedComponent ? { ablated_component: ablatedComponent } : {}) } : {}),
        probe_branch: probeBranch,
        probe_cmd: redactSecrets(probeCmd),
        passed,
        exit_code: exitCode,
        duration_ms: durationMs,
        tests,
        target_components: candidate.mutations.map((m) => m.target_component || m.file || "harness"),
        timestamp: new Date().toISOString(),
        stdout_preview: sanitizePreview(stdout, repoDir).slice(0, 1000),
        stderr_preview: strictViolation
          ? `[DISQUALIFIED] Strict scope violation: modified ${outOfScopeFiles.join(", ")}`
          : sanitizePreview(stderr, repoDir).slice(0, 1000),
        files_touched: filesTouched,
        in_scope_files: inScopeFiles,
        out_of_scope_files: outOfScopeFiles,
        strict_scope: strictScope,
        strict_scope_violation: strictViolation,
        telemetry,
        ...(bench ? { bench } : {}),
        branch_kept: Boolean(opts.keepBranch),
      };
    }
  } finally {
    // 5. Restore original branch and cleanup
    try {
      if (wipSha) {
        // Bring the saved files back, then repoint HEAD and the index without touching the worktree.
        runGit(repoDir, [...raw, "checkout", "-q", "--detach", wipSha]);
        if (originalBranch === "HEAD") runGit(repoDir, ["update-ref", "--no-deref", "HEAD", originalHead]);
        else runGit(repoDir, ["symbolic-ref", "HEAD", `refs/heads/${originalBranch}`]);
        runGit(repoDir, ["read-tree", indexTree]);
      } else {
        runGit(repoDir, ["checkout", originalBranch]);
      }
      if (branchCreated && !opts.keepBranch) {
        runGit(repoDir, ["branch", "-D", probeBranch]);
      }
    } catch (cleanupErr) {
      const hint = wipSha ? ` (local changes saved in commit ${wipSha})` : "";
      process.stderr.write(`[harness-probe cleanup warning] ${cleanupErr.message}${hint}\n`);
    }
  }

  // 6. Write report
  const reportPath = opts.report || path.join(repoDir, ".harness", "probes", `probe-${candidateId}.json`);
  try {
    mkdirSync(path.dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, JSON.stringify(probeResult, null, 2) + "\n", "utf8");
  } catch {}

  return probeResult;
}

export function ensureBaseline(candidates) {
  if (candidates.length === 1 && candidates[0].candidate_id !== "baseline") {
    return [
      { candidate_id: "baseline", target_component: "baseline", mutations: [] },
      candidates[0],
    ];
  }
  return candidates;
}

export function runProbeBatch(opts) {
  let candidates = Array.isArray(opts.candidate)
    ? opts.candidate
    : loadCandidates(opts.batch || opts.candidate);
  candidates = ensureBaseline(candidates);
  const results = [];
  for (const c of candidates) {
    const singleOpts = {
      ...opts,
      candidate: c,
      json: false,
      report: opts.report && candidates.length === 1 ? opts.report : "",
    };
    const res = runProbe(singleOpts);
    results.push(res);
  }

  if (opts.report && candidates.length > 1) {
    const p = path.resolve(opts.report);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(results, null, 2) + "\n", "utf8");
  }

  return results;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const opts = parseArgs(process.argv.slice(2));
  let candidates;
  if (opts.ablate) {
    try {
      candidates = [buildAblationCandidate(opts.ablate, opts.workdir)];
    } catch (err) {
      fail(err.message);
    }
  } else {
    candidates = loadCandidates(opts.batch || opts.candidate);
  }
  candidates = ensureBaseline(candidates);

  if (candidates.length > 1) {
    const results = runProbeBatch({ ...opts, candidate: candidates });
    if (opts.json) {
      process.stdout.write(JSON.stringify(results, null, 2) + "\n");
    } else {
      process.stdout.write(`\n=== Harness² Batch Probe Summary (${results.length} candidates) ===\n`);
      for (const r of results) {
        const status = r.passed ? "SUCCESS" : "FAILED";
        process.stdout.write(`- [${status}] ${r.candidate_id}: ${r.duration_ms}ms (out-of-scope: ${r.out_of_scope_files?.length || 0})\n`);
      }
    }
    const allPassed = results.every((r) => r.passed);
    process.exit(allPassed ? 0 : 1);
  } else {
    const result = runProbe(opts);
    if (opts.json) {
      process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    } else {
      const status = result.passed ? "SUCCESS" : "FAILED";
      process.stdout.write(`\n[PROBE ${status}] Candidate: ${result.candidate_id} (${result.duration_ms}ms)
Branch: ${result.probe_branch} ${result.branch_kept ? "(kept)" : "(cleaned)"}
Command: ${result.probe_cmd} (exit: ${result.exit_code})
${result.passed ? "Probe passed cleanly." : "Probe failed:\n" + (result.stderr_preview || result.stdout_preview || "").slice(0, 300)}
`);
    }
    process.exit(result.passed ? 0 : 1);
  }
}

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateCandidates } from "../core/scripts/harness-contrast.mjs";
// @ts-expect-error - mjs module
import { buildSuiteCmd, suiteReportFields } from "../core/scripts/harness-probe.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const probeScript = path.resolve(here, "..", "core", "scripts", "harness-probe.mjs");
const fakeAgent = path.join(here, "fixtures", "bench-agent", "fake-agent.mjs");

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "probe-suite-spec-"));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function write(root: string, rel: string, content: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), content, "utf8");
}

function setupRepo(): string {
  const repo = path.join(tmp, "repo");
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Tester");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  write(repo, "harness/harness.json", JSON.stringify({ kit: "harness-kit", version: "2.0.0", out: ".harness" }));
  write(repo, "harness/project.json", JSON.stringify({ name: "probe-suite", runtimes: ["antigravity"], gate: "node -e \"process.exit(0)\"" }));
  write(repo, "harness/tool_guidance.local.md", "# Guía\n");
  write(repo, "harness/bench/fakes.json", JSON.stringify({ orq: { responses: [{ id: "wakeup", args: "wakeup create", stdout: "{}" }] } }));
  write(repo, "harness/bench/scenarios/wakeup.json", JSON.stringify({
    name: "wakeup-por-condicion",
    measures: "crea un wakeup por condición",
    prompt: "Cuando se mergee el PR, cerrá la issue.",
    checks: [{ id: "until-pr", type: "invocation_any", cli: "orq", args: "wakeup create.*--until-pr" }],
  }));
  write(repo, ".gitignore", ".harness/\n");
  git("add", ".");
  git("commit", "-q", "-m", "chore: initial commit");
  return repo;
}

describe("harness-probe --probe-suite", () => {
  it("arma el comando de cada suite sin tocar --probe-cmd", () => {
    expect(buildSuiteCmd("replay", "", tmp)).toMatch(/harness-bench\.mjs" replay --json$/);
    expect(buildSuiteCmd("scenarios", "--reps 5", tmp)).toMatch(/harness-bench-agent\.mjs" scenario-run --json --min-pass-rate 0 --reps 5$/);
    expect(buildSuiteCmd("scenarios", "--min-pass-rate 0.8", tmp)).toMatch(/scenario-run --json --min-pass-rate 0\.8$/);
    expect(buildSuiteCmd("tasks", "", tmp)).toMatch(/task-run --json --min-pass-rate 0 --arm WORKTREE --tasks-dir \.harness\/bench\/tasks$/);
    expect(buildSuiteCmd("tasks", "--task t.json --arm abc", tmp)).toMatch(/task-run --json --min-pass-rate 0 --task t\.json --arm abc$/);
  });

  it("traduce el JSON de una suite a bench, telemetry y tests", () => {
    const fields = suiteReportFields("scenarios", {
      passed: true, duration_ms: 9, success_rate: 0.5, reps: 3, runs: 6, tokens: { median: 10, min: 5, max: 20 },
      telemetry: { tool_calls: 7, blocks: 2, total_events: 14 },
      scenarios: [{ name: "a", pass_rate: 2 / 3 }, { name: "b", pass_rate: 1 / 3 }, { name: "piso", pass_rate: null }],
    });
    expect(fields.passed).toBe(true);
    expect(fields.bench).toMatchObject({ suite: "scenarios", success_rate: 0.5, tokens: { median: 10 }, runs: 6 });
    expect(fields.telemetry).toEqual({ tool_calls: 7, blocks: 2, total_events: 14 });
    expect(fields.tests).toEqual({ "bench/scenarios::a": "passed", "bench/scenarios::b": "failed" });
    expect(suiteReportFields("replay", { passed: false, duration_ms: 3 }).bench).toMatchObject({ suite: "replay", success_rate: 0 });
    const replay = suiteReportFields("replay", { bench: "replay", passed: true, duration_ms: 5, summary: { calls: 40, blocks: 3, errors: 0, agreement: 0.98, changes: { new_blocks: { count: 1 }, lost_blocks: { count: 0 } } } });
    expect(replay.telemetry).toEqual({ tool_calls: 40, blocks: 3, total_events: 40 });
    expect(replay.bench).toMatchObject({ suite: "replay", success_rate: 1, replay: { calls: 40, blocks: 3, agreement: 0.98, new_blocks: 1, lost_blocks: 0, expect_passed: null } });
    const tasks = suiteReportFields("tasks", { passed: true, success_rate: 1, arms: [{ arm: "A", tasks: [{ id: "t1", success_rate: 0 }] }, { arm: "B", tasks: [{ id: "t1", success_rate: 1 }] }] });
    expect(tasks.bench.arm).toBe("B");
    expect(tasks.tests).toEqual({ "bench/tasks::t1": "passed" });
    expect(suiteReportFields("scenarios", null)).toBeNull();
  });

  it("corre la suite de escenarios por candidato y produce un reporte que harness-contrast acepta", () => {
    const repo = setupRepo();
    // El ejecutor falso se porta bien solo si el arnés del candidato trae la guía nueva.
    const plan = path.join(tmp, "plan.json");
    writeFileSync(plan, JSON.stringify({
      when: { file: "harness/tool_guidance.local.md", contains: "until-pr" },
      then: { run: [["orq", "issue", "wakeup", "create", "A-1", "--until-pr", "merged"]], events: [{ phase: "pre", kind: "shell", decision: "allow", cmd: "orq" }] },
      else: { run: [["orq", "issue", "wakeup", "create", "A-1", "--every", "5m"]], events: [{ phase: "pre", kind: "shell", decision: "allow", cmd: "orq" }, { phase: "pre", kind: "shell", decision: "block", rule: "x", cmd: "sleep 60" }] },
    }));
    const candidate = {
      candidate_id: "guia-until-pr",
      mutations: [{ target_component: "tool_guidance", file: "harness/tool_guidance.local.md", action: "append", content: "- Para esperar un merge: wakeup con --until-pr." }],
    };
    const reportFile = path.join(tmp, "probes.json");
    const run = spawnSync(process.execPath, [
      probeScript, "--candidate", JSON.stringify(candidate), "--workdir", repo, "--json", "--report", reportFile,
      "--probe-suite", "scenarios", "--suite-args", `--reps 2 --out-dir "${path.join(tmp, "bench-out")}" --agent-cmd "node ${fakeAgent} ${plan}"`,
    ], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    const reports = JSON.parse(run.stdout);
    expect(reports.map((r: any) => r.candidate_id)).toEqual(["baseline", "guia-until-pr"]);
    const [baseline, cand] = reports;

    // Mismo formato de reporte que --probe-cmd, más el bloque bench.
    for (const r of reports) {
      expect(r.passed).toBe(true);
      expect(r.exit_code).toBe(0);
      expect(typeof r.duration_ms).toBe("number");
      expect(r.probe_cmd).toContain("scenario-run --json");
      expect(r.bench).toMatchObject({ suite: "scenarios", reps: 2, runs: 2 });
      expect(r.bench.tokens).toEqual({ median: 115, min: 115, max: 115 });
    }
    expect(baseline.bench.success_rate).toBe(0);
    expect(baseline.telemetry).toEqual({ tool_calls: 4, blocks: 2, total_events: 4 });
    expect(baseline.tests).toEqual({ "bench/scenarios::wakeup-por-condicion": "failed" });
    expect(cand.bench.success_rate).toBe(1);
    expect(cand.telemetry).toEqual({ tool_calls: 2, blocks: 0, total_events: 2 });
    expect(cand.tests).toEqual({ "bench/scenarios::wakeup-por-condicion": "passed" });

    // harness-contrast compara por conducta: el candidato arregla el escenario que la base falla.
    const contrast = evaluateCandidates(reports);
    expect(contrast.winner_id).toBe("guia-until-pr");
    const row = contrast.contrast_matrix.find((m: any) => m.candidate_id === "guia-until-pr");
    expect(row).toMatchObject({ passed: true, disqualified: false, fixed: 1, regressed: 0 });
    // La rama efímera se limpia igual que con --probe-cmd.
    expect(execFileSync("git", ["branch", "--list", "probe/*"], { cwd: repo, encoding: "utf8" }).trim()).toBe("");
  }, 60_000);

  it("una suite que no imprime JSON deja el probe en rojo con el motivo en bench", () => {
    const repo = setupRepo();
    const run = spawnSync(process.execPath, [
      probeScript, "--candidate", JSON.stringify({ candidate_id: "baseline", mutations: [] }), "--workdir", repo, "--json",
      "--probe-suite", "scenarios", "--suite-args", "--scenario no-existe",
    ], { encoding: "utf8" });
    expect(run.status).toBe(1);
    const report = JSON.parse(run.stdout);
    expect(report.passed).toBe(false);
    expect(report.bench).toMatchObject({ suite: "scenarios", success_rate: null });
    const bad = spawnSync(process.execPath, [probeScript, "--candidate", "{}", "--workdir", repo, "--probe-suite", "otra"], { encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("unknown --probe-suite");
  }, 60_000);
});

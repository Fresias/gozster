import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { acquireGateSlot } from "../core/lib/gate-lock.mjs";
// @ts-expect-error - mjs module
import { analyzeV5, compareDeepReports } from "../core/lib/telemetry-deep.mjs";
// @ts-expect-error - mjs module
import { SIGNALS } from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import StageReporter, { RPC_TIMEOUT_RE, countRpcTimeoutErrors } from "../core/lib/vitest-stage-reporter.mjs";
import {
  DEFAULT_PRODUCT_WAIT_MS,
  gateWaitMs,
  isolateParts,
  mergeStageReports,
  parseLayers,
  rpcTimeoutOnly,
  // @ts-expect-error - mjs module
} from "../core/scripts/harness-gate-runner.mjs";

// GOZS-1897 (L-006 PR 2): `harness` aislado con tope de workers, plazo desde el turno con espera acotada,
// `rpc_timeout` solo por la línea de error de vitest, `layers_ms` en cada fila y gateTypes.greenMs / infraRedPct.

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.resolve(here, "..", "core", "scripts", "harness-gate-runner.mjs");
const RPC_LINE = 'Error: [vitest-worker]: Timeout calling "onTaskUpdate"';
// Lo que imprime vitest para un test cuyo título cita el error (gate-telemetry-v5.spec.ts): 104 falsos positivos.
const TITLE_LINE =
  ' ✓ |harness| harness-kit/tests/gate-telemetry-v5.spec.ts > telemetría v5 > etapa de test roja con 0 tests fallidos y `Timeout calling "onTaskUpdate"`: infra rpc-timeout 978ms';

const tempDirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("GOZS-1897: rpc_timeout solo por el error de vitest, nunca por el título de un test", () => {
  it("el título con `Timeout calling \"onTaskUpdate\"` no cuenta; la línea `Error: [vitest-worker]: …` sí", () => {
    expect(RPC_TIMEOUT_RE.test(TITLE_LINE)).toBe(false);
    expect(RPC_TIMEOUT_RE.test(RPC_LINE)).toBe(true);
    expect(RPC_TIMEOUT_RE.test(`⎯⎯ Unhandled Errors ⎯⎯\n\nVitest caught 1 unhandled error\n${RPC_LINE}\n ❯ x`)).toBe(true);
    expect(countRpcTimeoutErrors([TITLE_LINE, RPC_LINE, TITLE_LINE, `  ${RPC_LINE}`].join("\n"))).toBe(2);
    expect(countRpcTimeoutErrors(TITLE_LINE)).toBe(0);
  });

  it("la señal del guard usa la misma regla", () => {
    const signal = SIGNALS.find((s: { id: string }) => s.id === "vitest.rpc-timeout");
    expect(signal.re.test(TITLE_LINE)).toBe(false);
    expect(signal.re.test(`stdout\n${RPC_LINE}\n`)).toBe(true);
  });

  it("el reporter solo cuenta el error del worker, no otro error que cite el texto", () => {
    const dir = temp("l006-reporter-");
    const file = path.join(dir, "report.json");
    const reporter = new StageReporter({ file });
    reporter.onTestRunEnd([], [
      new Error('[vitest-worker]: Timeout calling "onTaskUpdate"'),
      new Error('expected "Timeout calling \\"onTaskUpdate\\"" to be falsy'),
    ]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ unhandled_errors: 2, rpc_timeout: true, rpc_timeout_errors: 1 });
  });

  it("sin reporte, un log con el título y sin el error no se perdona como rpc-timeout", () => {
    const summary = ["Vitest caught 1 unhandled error during the test run.", " Test Files  12 passed (12)", "      Tests  300 passed (300)"];
    expect(rpcTimeoutOnly({ rpcTimeout: true, output: [TITLE_LINE, ...summary].join("\n") })).toBe(false);
    expect(rpcTimeoutOnly({ rpcTimeout: true, output: [RPC_LINE, ...summary].join("\n") })).toBe(true);
  });
});

const GP = {
  always: ["unit"],
  on_paths: { harness: ["harness/"], db: ["supabase/"] },
  all_on_branch: "^[a-z]+/\\d+-harness-",
  isolate: { projects: ["harness"], stage: "test", max_workers: 2 },
};

describe("GOZS-1897: harness corre aparte y con tope de workers", () => {
  it("unit y db primero, harness después con 2 workers; HARNESS_GATE_ISOLATE_WORKERS lo cambia", () => {
    expect(isolateParts({ config: GP, selected: null, stage: "test", env: {} })).toEqual([
      { projects: ["unit", "db"], env: { HARNESS_GATE_PROJECTS: "unit,db" } },
      { projects: ["harness"], env: { HARNESS_GATE_PROJECTS: "harness", HARNESS_VITEST_WORKERS: "2" } },
    ]);
    expect(isolateParts({ config: GP, selected: ["unit", "harness"], stage: "test", env: { HARNESS_GATE_ISOLATE_WORKERS: "3" } })).toEqual([
      { projects: ["unit"], env: { HARNESS_GATE_PROJECTS: "unit" } },
      { projects: ["harness"], env: { HARNESS_GATE_PROJECTS: "harness", HARNESS_VITEST_WORKERS: "3" } },
    ]);
  });

  it("solo harness: una corrida con el mismo tope; sin harness, otra etapa o sin config: una sola corrida como antes", () => {
    expect(isolateParts({ config: { ...GP, always: [] , on_paths: { harness: [] } }, selected: ["harness"], stage: "test", env: {} })).toEqual([
      { projects: ["harness"], env: { HARNESS_GATE_PROJECTS: "harness", HARNESS_VITEST_WORKERS: "2" } },
    ]);
    expect(isolateParts({ config: GP, selected: ["unit", "db"], stage: "test", env: {} })).toBeNull();
    expect(isolateParts({ config: GP, selected: null, stage: "build", env: {} })).toBeNull();
    expect(isolateParts({ config: { ...GP, isolate: undefined }, selected: null, stage: "test", env: {} })).toBeNull();
  });

  it("mergeStageReports suma conteos y une proyectos; si una corrida no dejó reporte queda incompleto y no se perdona", () => {
    const a = { v: 1, workers: 4, total_ms: 100, projects: { unit: { tests: 10, failed: 0 } }, failed_tests: 0, failed_files: [], failed_files_total: 0, unhandled_errors: 0, rpc_timeout: false, rpc_timeout_errors: 0, pending_tests: 0 };
    const b = { ...a, workers: 2, total_ms: 50, projects: { harness: { tests: 5, failed: 0 } }, unhandled_errors: 1, rpc_timeout: true, rpc_timeout_errors: 1 };
    const merged = mergeStageReports([a, b]);
    expect(merged).toMatchObject({ workers: [4, 2], total_ms: 150, projects: { unit: { tests: 10 }, harness: { tests: 5 } }, unhandled_errors: 1, rpc_timeout: true, rpc_timeout_errors: 1 });
    expect(rpcTimeoutOnly({ rpcTimeout: true, report: merged })).toBe(true);
    const partial = mergeStageReports([b, null]);
    expect(partial.incomplete).toBe(true);
    expect(rpcTimeoutOnly({ rpcTimeout: true, report: partial })).toBe(false);
  });
});

function repo(gateProjects: object | null = null) {
  const dir = temp("l006-gate-");
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\nfixtures/\ncalls.log\n");
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ gate: "true", ...(gateProjects ? { gate_projects: gateProjects } : {}) }));
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  mkdirSync(path.join(dir, "fixtures"));
  return { dir, telemetryDir: path.join(dir, ".git", "harness", "telemetry"), lockDir: path.join(dir, ".git", "harness", "locks") };
}

/** Fake `vitest run`: records which projects and workers it got, leaves a report and waits `ms`. */
function fakeTest(dir: string, { ms = 0, exit = 0 } = {}) {
  writeFileSync(
    path.join(dir, "fixtures", "test.mjs"),
    [
      'import { appendFileSync, writeFileSync } from "node:fs";',
      'const projects = (process.env.HARNESS_GATE_PROJECTS || "unit,db,harness").split(",");',
      'appendFileSync("calls.log", `${projects.join(",")} workers=${process.env.HARNESS_VITEST_WORKERS || "-"}\\n`);',
      "const report = { v: 1, workers: Number(process.env.HARNESS_VITEST_WORKERS) || 4, total_ms: 1, projects: Object.fromEntries(projects.map((p) => [p, { files: 1, tests: 2, failed: 0, skipped: 0, sum_ms: 1, span_ms: 1 }])), failed_tests: 0, failed_files: [], failed_files_total: 0, unhandled_errors: 0, rpc_timeout: false, rpc_timeout_errors: 0, pending_tests: 0 };",
      "if (process.env.HARNESS_GATE_STAGE_REPORT) writeFileSync(process.env.HARNESS_GATE_STAGE_REPORT, JSON.stringify(report));",
      `setTimeout(() => process.exit(${exit}), ${ms});`,
    ].join("\n"),
  );
  return "node fixtures/test.mjs";
}

function runGate(r: ReturnType<typeof repo>, args: string[], env: Record<string, string | undefined> = {}) {
  return new Promise<{ code: number; out: string; row: any }>((resolve) => {
    const child = spawn(process.execPath, [runner, "--repo", r.dir, ...args], {
      cwd: r.dir,
      env: {
        ...process.env,
        HARNESS_GATE_PROJECTS: undefined,
        HARNESS_VITEST_WORKERS: undefined,
        HARNESS_GATE_ISOLATE_WORKERS: undefined,
        HARNESS_GATE_WAIT_S: undefined,
        HARNESS_GATE_DEADLINE_S: undefined,
        HARNESS_GATE_STAGE_REPORT: undefined,
        HARNESS_TELEMETRY: "1",
        HARNESS_TELEMETRY_DIR: r.telemetryDir,
        HARNESS_GATE_LOCK_DIR: r.lockDir,
        HARNESS_GATE_SLOTS: "0",
        HARNESS_GATE_PREFLIGHT: "0",
        ...env,
      },
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => {
      const rows = readFileSync(path.join(r.telemetryDir, "gate-runs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
      resolve({ code: code ?? -1, out, row: rows.at(-1) });
    });
  });
}

describe("GOZS-1897: la etapa de test del gate en dos corridas (runner real, vitest simulado)", () => {
  it("GIVEN gate_projects.isolate WHEN corre todo THEN unit,db primero y harness después con 2 workers, y la fila suma ambas", async () => {
    const r = repo({ ...GP, isolate: { ...GP.isolate, stage: "stage1" } });
    const res = await runGate(r, ["--all", "--gate", fakeTest(r.dir)]);
    expect(res.code, res.out).toBe(0);
    expect(readFileSync(path.join(r.dir, "calls.log"), "utf8").trim().split("\n")).toEqual(["unit,db workers=-", "harness workers=2"]);
    expect(res.row.projects_run).toEqual(["unit", "db", "harness"]);
    expect(res.row.stage_parts).toMatchObject([
      { projects: ["unit", "db"], exit_code: 0 },
      { projects: ["harness"], exit_code: 0, workers: 2 },
    ]);
  });

  it("GIVEN una falla real en unit,db THEN harness no corre y el gate sale con ese código", async () => {
    const r = repo({ ...GP, isolate: { ...GP.isolate, stage: "stage1" } });
    const res = await runGate(r, ["--all", "--gate", fakeTest(r.dir, { exit: 3 })]);
    expect(res.code).toBe(3);
    expect(readFileSync(path.join(r.dir, "calls.log"), "utf8").trim().split("\n")).toEqual(["unit,db workers=-"]);
  });
});

describe("GOZS-1897: el plazo cuenta desde el turno y la espera está acotada", () => {
  it("la espera por defecto es 90 s en ramas de producto y 240 s en la exclusiva; HARNESS_GATE_WAIT_S manda", () => {
    expect(DEFAULT_PRODUCT_WAIT_MS).toBe(90_000);
    expect(gateWaitMs({ exclusive: false, env: {} })).toBe(90_000);
    expect(gateWaitMs({ exclusive: true, env: {} })).toBe(240_000);
    expect(gateWaitMs({ exclusive: false, env: { HARNESS_GATE_WAIT_S: "30" } })).toBe(30_000);
  });

  it("GIVEN otro gate con el turno 3 s y un plazo de 4 s WHEN la etapa dura 2 s THEN no se corta: lock_wait_ms no consume el plazo", async () => {
    const r = repo();
    mkdirSync(r.lockDir, { recursive: true });
    const other = await acquireGateSlot({ dir: r.lockDir, slots: 1, owner: { branch: "feat/9-otro" } });
    expect(other.acquired).toBe(true);
    const release = setTimeout(() => other.release(), 3000);
    const res = await runGate(r, ["--gate", fakeTest(r.dir, { ms: 2000 })], { HARNESS_GATE_SLOTS: "1", HARNESS_GATE_DEADLINE_S: "4", HARNESS_GATE_WAIT_S: "20" });
    clearTimeout(release);
    expect(res.code, res.out).toBe(0);
    expect(res.row.lock_wait_ms).toBeGreaterThanOrEqual(2500);
    expect(res.row.lock_wait_ms + res.row.stages_ms.stage1).toBeGreaterThan(4000);
  }, 30_000);

  it("GIVEN el turno ocupado más que la espera THEN sale con 75 sin correr nada", async () => {
    const r = repo();
    mkdirSync(r.lockDir, { recursive: true });
    const other = await acquireGateSlot({ dir: r.lockDir, slots: 1, owner: { branch: "feat/9-otro" } });
    const res = await runGate(r, ["--gate", fakeTest(r.dir)], { HARNESS_GATE_SLOTS: "1", HARNESS_GATE_WAIT_S: "1" });
    other.release();
    expect(res.code).toBe(75);
    expect(res.row).toMatchObject({ ok: false, failed_stage: "lock", exit_code: 75, stages_ms: {} });
  }, 30_000);
});

describe("GOZS-1897: layers_ms en cada fila de gate-runs.jsonl", () => {
  it("parseLayers deja fuera los pares mal formados", () => {
    expect(parseLayers("migrations=12,drift=3,MAL=1,lesson=x,ppc=7")).toEqual({ migrations: 12, drift: 3, ppc: 7 });
    expect(parseLayers(undefined)).toEqual({});
  });

  it("la fila del gate completo trae los --layers que pasa harness-gate.sh", async () => {
    const r = repo();
    const res = await runGate(r, ["--gate", fakeTest(r.dir), "--layers", "migrations=10,drift=20,lesson=30,ppc=40,claim_check=50"]);
    expect(res.code).toBe(0);
    expect(res.row.layers_ms).toEqual({ migrations: 10, drift: 20, lesson: 30, ppc: 40, claim_check: 50 });
  });

  it("la fila preflight de ship trae ship_preflight", async () => {
    const r = repo();
    const res = await runGate(r, ["--record-preflight", "dirty-tree", "--layers", "ship_preflight=1234"]);
    expect(res.row).toMatchObject({ failed_stage: "preflight:dirty-tree", layers_ms: { ship_preflight: 1234 } });
    expect(Object.keys(res.row.layers_ms).length).toBeGreaterThan(0);
  });
});

describe("GOZS-1897: gateTypes.greenMs e infraRedPct para --compare", () => {
  const T0 = Date.parse("2026-12-18T00:00:00.000Z");
  const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
  const run = (sec: number, rest: object) => ({ v: 1, run_id: `g${sec}`, ts: at(sec), session: "s", total_ms: 1000, ...rest });
  const deep = (gateRuns: object[]) => analyzeV5([], { since: "2026-12-18T00:00:00.000Z", until: "2026-12-25T00:00:00.000Z", gateRuns }).json;

  it("greenMs junta las verdes solas y compartidas; infraRedPct es el % de infra entre las no verdes; --compare los lee como números", () => {
    const base = deep([
      run(0, { ok: true, exit_code: 0, holders_at_start: 0, total_ms: 300_000 }),
      run(1000, { ok: true, exit_code: 0, holders_at_start: 1, total_ms: 500_000 }),
      run(3000, { ok: false, exit_code: 124, infra: "deadline", failed_stage: "test" }),
      run(4000, { ok: false, exit_code: 1, infra: null, failed_stage: "test" }),
    ]);
    const cand = deep([
      run(0, { ok: true, exit_code: 0, holders_at_start: 0, total_ms: 200_000 }),
      run(1000, { ok: true, exit_code: 0, holders_at_start: 1, total_ms: 240_000 }),
      run(4000, { ok: false, exit_code: 1, infra: null, failed_stage: "test" }),
    ]);
    expect(base.gateTypes).toMatchObject({ greenMs: { n: 2, p50: 400_000 }, infraRedPct: 50 });
    expect(cand.gateTypes).toMatchObject({ greenMs: { n: 2, p50: 220_000 }, infraRedPct: 0 });
    const cmp = compareDeepReports(base, cand, {
      metrics: [
        { id: "gate_green_p50", label: "verde p50", unit: "ms", path: "gateTypes.greenMs.p50", target: { type: "observe" } },
        { id: "gate_infra_red_pct", label: "infra %", unit: "%", path: "gateTypes.infraRedPct", target: { type: "observe" } },
      ],
    });
    expect(cmp.rows.map((row: { baseline: unknown; candidate: unknown }) => [row.baseline, row.candidate])).toEqual([
      [400_000, 220_000],
      [50, 0],
    ]);
  });
});

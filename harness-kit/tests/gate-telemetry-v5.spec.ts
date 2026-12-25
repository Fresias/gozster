import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { resolveBash } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { acquireGateSlot } from "../core/lib/gate-lock.mjs";
// @ts-expect-error - mjs module
import { classifyInfra, failedTestsFromLog, infraOfRow, summarizeRuns } from "../core/scripts/harness-gate-runner.mjs";

// Telemetría v5 (parte 2): cada fila de gate-runs.jsonl dice si lo no verde fue infraestructura (sin turno, plazo,
// rpc-timeout de vitest), cuántos gates compartían la máquina y qué specs fallaron; los cortes previos a las
// etapas dejan fila; y nada de esto cambia el código de salida.

const here = path.dirname(fileURLToPath(import.meta.url));
const scripts = path.resolve(here, "..", "core", "scripts");
const runner = path.join(scripts, "harness-gate-runner.mjs");
const gateScript = path.join(scripts, "harness-gate.sh").replace(/\\/g, "/");
const RPC_LINE = 'Error: [vitest-worker]: Timeout calling "onTaskUpdate"';

const tempDirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

function repo(branch = "") {
  const dir = temp("tv5-");
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ name: "t", runtimes: [], issue_prefix: "PROJ", gate: "node -e 0" }));
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\nfixtures/\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  if (branch) git(["checkout", "-b", branch]);
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  mkdirSync(telemetryDir, { recursive: true });
  mkdirSync(path.join(dir, "fixtures"));
  return { dir, telemetryDir, lockDir: path.join(dir, ".git", "harness", "locks") };
}

/** A stage that prints a fixture log, optionally leaves the stage report vitest's reporter would, and exits. */
function stage(dir: string, name: string, spec: { log?: string[]; report?: object; exit?: number; hangMs?: number }) {
  const file = path.join(dir, "fixtures", `${name}.mjs`);
  writeFileSync(
    file,
    [
      'import { writeFileSync } from "node:fs";',
      `const spec = ${JSON.stringify(spec)};`,
      'for (const line of spec.log || []) console.log(line);',
      "if (spec.report && process.env.HARNESS_GATE_STAGE_REPORT) writeFileSync(process.env.HARNESS_GATE_STAGE_REPORT, JSON.stringify(spec.report));",
      "if (spec.hangMs) setTimeout(() => {}, spec.hangMs);",
      "else process.exit(spec.exit || 0);",
    ].join("\n"),
  );
  return `node fixtures/${name}.mjs`;
}

function rowsOf(telemetryDir: string) {
  const file = path.join(telemetryDir, "gate-runs.jsonl");
  if (!existsSync(file) || statSync(file).isDirectory()) return [];
  return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

function runGateCmd(r: ReturnType<typeof repo>, gate: string, env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, [runner, "--repo", r.dir, "--gate", gate], {
    cwd: r.dir,
    encoding: "utf8",
    env: { ...process.env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: r.telemetryDir, HARNESS_GATE_LOCK_DIR: r.lockDir, HARNESS_GATE_SLOTS: "0", ...env },
  });
  return { code: res.status ?? -1, out: (res.stdout || "") + (res.stderr || ""), row: rowsOf(r.telemetryDir).at(-1) };
}

/** A gate that holds slot `i` right now: this very test process, alive, with a fresh heartbeat. */
function holdSlot(lockDir: string, i: number) {
  const slotDir = path.join(lockDir, `gate-slot-${i}`);
  mkdirSync(slotDir, { recursive: true });
  const now = Date.now();
  writeFileSync(path.join(slotDir, "owner.json"), JSON.stringify({ pid: process.pid, host: hostname(), started: now, heartbeat: now, branch: "feat/1-otra", token: `otro-${i}` }));
}

const report = (failed: number, extra: object = {}) => ({
  v: 1,
  workers: 2,
  total_ms: 10,
  projects: { unit: { files: 3, tests: 30, failed, skipped: 0, sum_ms: 5, span_ms: 4 }, harness: { files: 1, tests: 2, failed: 0, skipped: 0, sum_ms: 1, span_ms: 1 } },
  failed_tests: failed,
  failed_files: [],
  rpc_timeout: false,
  ...extra,
});

describe("telemetría v5: clasificación de cada corrida del gate", () => {
  it("verde: infra null, sin rpc, sin fallos y con los proyectos de vitest ejecutados", () => {
    const r = repo();
    const res = runGateCmd(r, stage(r.dir, "green", { log: [" Tests  32 passed (32)"], report: report(0) }));
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ ok: true, exit_code: 0, infra: null, rpc_timeout: false, failed_tests: 0, failed_files: [], projects_run: ["unit", "harness"] });
    expect(res.row.vitest.projects.unit.tests).toBe(30);
    expect(res.row.vitest).not.toHaveProperty("failed_files");
  });

  it("etapa de test roja con 0 tests fallidos y `Timeout calling \"onTaskUpdate\"`: infra rpc-timeout, mismo código de salida", () => {
    const r = repo();
    const res = runGateCmd(r, stage(r.dir, "rpc", { log: [" Tests  32 passed (32)", "Unhandled Errors", RPC_LINE], report: report(0), exit: 1 }));
    expect(res.code, res.out).toBe(1);
    expect(res.row).toMatchObject({ ok: false, exit_code: 1, failed_stage: "stage1", infra: "rpc-timeout", rpc_timeout: true, failed_tests: 0, failed_tests_source: "reporter" });
  });

  it("el reporter vio el error de RPC aunque el log no lo traiga: también es rpc-timeout", () => {
    const r = repo();
    const res = runGateCmd(r, stage(r.dir, "rpc-rep", { log: ["sin marca"], report: report(0, { rpc_timeout: true }), exit: 1 }));
    expect(res.row).toMatchObject({ infra: "rpc-timeout", rpc_timeout: true });
  });

  it("fallos reales más el error de RPC: rpc_timeout true pero infra null, con conteo y rutas", () => {
    const r = repo();
    const files = ["src/a.spec.ts", "harness-kit/tests/b.spec.ts"];
    const res = runGateCmd(r, stage(r.dir, "both", { log: [RPC_LINE], report: report(3, { failed_files: files }), exit: 1 }));
    expect(res.code, res.out).toBe(1);
    expect(res.row).toMatchObject({ ok: false, infra: null, rpc_timeout: true, failed_tests: 3, failed_files: files });
  });

  it("sin reporte del reporter, lee el resumen y las líneas FAIL del log (solo rutas y conteos)", () => {
    const r = repo();
    const log = [" FAIL  |unit| src/x.spec.ts > suma > da 4", " FAIL  src/y.test.tsx > render", " Test Files  2 failed | 5 passed (7)", " Tests  2 failed | 40 passed (42)"];
    const res = runGateCmd(r, stage(r.dir, "real", { log, exit: 1 }));
    expect(res.row).toMatchObject({ infra: null, rpc_timeout: false, failed_tests: 2, failed_files: ["src/x.spec.ts", "src/y.test.tsx"], failed_tests_source: "log", projects_run: [] });
    expect(JSON.stringify(res.row)).not.toContain("da 4");
  });

  it("sin reporte y sin fallos en el log, con el error de RPC: rpc-timeout", () => {
    const r = repo();
    const res = runGateCmd(r, stage(r.dir, "rpc-log", { log: [" Tests  12 passed (12)", RPC_LINE], exit: 1 }));
    expect(res.row).toMatchObject({ infra: "rpc-timeout", rpc_timeout: true, failed_tests: 0 });
  });

  it("una etapa que falla sin tests (typecheck): infra null y 0 fallidos", () => {
    const r = repo();
    const res = runGateCmd(r, stage(r.dir, "tsc", { log: ["src/a.ts(1,1): error TS2322: no"], exit: 2 }));
    expect(res.code).toBe(2);
    expect(res.row).toMatchObject({ infra: null, rpc_timeout: false, failed_tests: 0, failed_files: [] });
  });

  it("corte por plazo: salida 124 e infra deadline", () => {
    const r = repo();
    const res = runGateCmd(r, stage(r.dir, "hang", { hangMs: 60_000 }), { HARNESS_GATE_DEADLINE_S: "1" });
    expect(res.code, res.out).toBe(124);
    expect(res.row).toMatchObject({ ok: false, exit_code: 124, infra: "deadline", rpc_timeout: false });
  });

  it("sin turno: salida 75, infra lock y los gates que ocupaban los turnos", () => {
    const r = repo();
    holdSlot(r.lockDir, 0);
    const res = runGateCmd(r, "node -e 0", { HARNESS_GATE_SLOTS: "1", HARNESS_GATE_WAIT_S: "0" });
    expect(res.code, res.out).toBe(75);
    expect(res.row).toMatchObject({ ok: false, exit_code: 75, failed_stage: "lock", infra: "lock", holders_at_start: 1 });
  });

  it("classifyInfra e infraOfRow: tabla de casos, incluidas las filas viejas", () => {
    expect(classifyInfra({})).toBeNull();
    expect(classifyInfra({ failed: true, rpcTimeout: true, failedTests: 0 })).toBe("rpc-timeout");
    expect(classifyInfra({ failed: true, rpcTimeout: true, failedTests: 2 })).toBeNull();
    // Un archivo que falla entero (error de import) trae 0 tests fallidos, pero es un fallo de código.
    expect(classifyInfra({ failed: true, rpcTimeout: true, failedTests: 0, failedFiles: 1 })).toBeNull();
    expect(classifyInfra({ failed: true, rpcTimeout: false, failedTests: 0 })).toBeNull();
    expect(classifyInfra({ deadline: true, rpcTimeout: true })).toBe("deadline");
    expect(classifyInfra({ lock: true })).toBe("lock");
    expect(infraOfRow({ ok: false, exit_code: 75, failed_stage: "lock" })).toBe("lock");
    expect(infraOfRow({ ok: false, exit_code: 124, failed_stage: "test" })).toBe("deadline");
    expect(infraOfRow({ ok: false, exit_code: 1, failed_stage: "test" })).toBe("unknown");
    expect(infraOfRow({ ok: true, exit_code: 0 })).toBe("none");
    expect(infraOfRow({ ok: false, exit_code: 1, infra: null })).toBe("none");
    expect(infraOfRow({ ok: false, exit_code: 1, infra: "rpc-timeout" })).toBe("rpc-timeout");
    expect(failedTestsFromLog("nada")).toEqual({ count: null, files: [] });
    expect(failedTestsFromLog(" Tests  7 passed (7)").count).toBe(0);
  });
});

describe("telemetría v5: holders_at_start (otros gates con turno al empezar)", () => {
  it("dos gates simulados en el semáforo: el primero empieza solo, el segundo ve al primero", async () => {
    const dir = path.join(temp("tv5-lock-"), "locks");
    const first = await acquireGateSlot({ dir, slots: 2, waitMs: 0 });
    const second = await acquireGateSlot({ dir, slots: 2, waitMs: 0 });
    try {
      expect(first.holdersAtStart).toBe(0);
      expect(second.holdersAtStart).toBe(1);
      expect(first.others()).toBe(1);
      const third = await acquireGateSlot({ dir, slots: 2, waitMs: 0 });
      expect(third).toMatchObject({ acquired: false, holdersAtStart: null });
      expect(third.others()).toBeNull();
    } finally {
      second.release();
      expect(first.others()).toBe(0);
      first.release();
    }
  });

  it("la fila trae 0 cuando corre sola y 1 cuando otro gate tiene turno", () => {
    const r = repo();
    const alone = runGateCmd(r, "node -e 0", { HARNESS_GATE_SLOTS: "2", HARNESS_GATE_WAIT_S: "0" });
    expect(alone.code, alone.out).toBe(0);
    expect(alone.row).toMatchObject({ ok: true, holders_at_start: 0, holders_peak: 0 });
    holdSlot(r.lockDir, 0);
    const shared = runGateCmd(r, "node -e 0", { HARNESS_GATE_SLOTS: "2", HARNESS_GATE_WAIT_S: "0" });
    expect(shared.code, shared.out).toBe(0);
    expect(shared.row).toMatchObject({ ok: true, holders_at_start: 1, holders_peak: 1 });
  });

  it("sin cola (HARNESS_GATE_SLOTS=0) el dato no existe: null, no un 0 inventado", () => {
    const r = repo();
    expect(runGateCmd(r, "node -e 0").row).toMatchObject({ holders_at_start: null, holders_peak: null });
  });
});

describe("telemetría v5: los cortes previos a las etapas dejan fila (preflight)", () => {
  const gateEnv = (telemetryDir: string) => ({ HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, HARNESS_GATE_SLOTS: "0", HARNESS_GATE_TRIGGER: "ship", HARNESS_SHIP_ID: "ship-abc" });

  it("GIVEN una rama sin su lección WHEN corre harness-gate.sh THEN sale 1 como siempre y queda la fila preflight:lesson", () => {
    const r = repo("feat/7-algo");
    const res = spawnSync(resolveBash(), [gateScript], { cwd: r.dir, encoding: "utf8", env: { ...process.env, ...gateEnv(r.telemetryDir) } });
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stderr).toContain("missing lesson for PROJ-7");
    const rows = rowsOf(r.telemetryDir);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ v: 1, ok: false, failed_stage: "preflight:lesson", exit_code: 1, infra: null, branch: "feat/7-algo", issue: "PROJ-7", trigger: "ship", ship_id: "ship-abc", stages_ms: {} });
    expect(rows[0].total_ms).toBeGreaterThanOrEqual(0);
    expect(typeof rows[0].layers_ms.migrations).toBe("number");
    expect(Date.parse(rows[0].ts)).toBeLessThanOrEqual(Date.now());
    expect(existsSync(path.join(r.dir, ".harness", "last-gate.json"))).toBe(false);
  });

  it("--record-preflight claim-check: fila con el nombre, sin salida y con código 0 del registrador", () => {
    const r = repo();
    const res = spawnSync(process.execPath, [runner, "--repo", r.dir, "--record-preflight", "claim-check", "--started-ms", String(Date.now() - 1500), "--exit-code", "1", "--layers", "migrations=12,claim_check=300,roto=x"], {
      encoding: "utf8",
      env: { ...process.env, ...gateEnv(r.telemetryDir) },
    });
    expect(res.status).toBe(0);
    expect(res.stdout + res.stderr).toBe("");
    const row = rowsOf(r.telemetryDir)[0];
    expect(row).toMatchObject({ ok: false, failed_stage: "preflight:claim-check", exit_code: 1, layers_ms: { migrations: 12, claim_check: 300 } });
    expect(row.total_ms).toBeGreaterThanOrEqual(1500);
  });

  it("un nombre raro no entra a la fila", () => {
    const r = repo();
    spawnSync(process.execPath, [runner, "--repo", r.dir, "--record-preflight", "../x y"], { encoding: "utf8", env: { ...process.env, ...gateEnv(r.telemetryDir) } });
    expect(rowsOf(r.telemetryDir)[0].failed_stage).toBe("preflight:unknown");
  });
});

describe("telemetría v5: un fallo al escribir la telemetría no cambia el código de salida", () => {
  /** gate-runs.jsonl is a directory: every append fails. */
  const broken = () => {
    const r = repo("feat/7-algo");
    mkdirSync(path.join(r.telemetryDir, "gate-runs.jsonl"));
    return r;
  };

  it("gate verde sigue en 0 y gate rojo sigue con el código de su etapa", () => {
    const r = broken();
    expect(runGateCmd(r, "node -e 0").code).toBe(0);
    expect(runGateCmd(r, stage(r.dir, "rojo", { log: [RPC_LINE], exit: 3 })).code).toBe(3);
  });

  it("el corte previo de harness-gate.sh sigue saliendo con 1 y su mensaje", () => {
    const r = broken();
    const res = spawnSync(resolveBash(), [gateScript], { cwd: r.dir, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: r.telemetryDir, HARNESS_GATE_SLOTS: "0" } });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("missing lesson for PROJ-7");
  });

  it("HARNESS_TELEMETRY=0: no se escribe ninguna fila, ni la de preflight", () => {
    const r = repo("feat/7-algo");
    const res = spawnSync(resolveBash(), [gateScript], { cwd: r.dir, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "0", HARNESS_TELEMETRY_DIR: r.telemetryDir, HARNESS_GATE_SLOTS: "0" } });
    expect(res.status).toBe(1);
    expect(rowsOf(r.telemetryDir)).toEqual([]);
  });
});

describe("telemetría v5: --summary con filas viejas y nuevas", () => {
  const ts = "2026-12-20T10:00:00.000Z";
  const old = (o: object) => ({ v: 1, ts, lock_wait_ms: 0, stages_ms: {}, ...o });
  const rows = [
    // Filas viejas (L-004): sin infra, rpc_timeout ni holders_at_start.
    old({ ok: true, exit_code: 0, failed_stage: null, total_ms: 100_000 }),
    old({ ok: false, exit_code: 75, failed_stage: "lock", total_ms: 90_000 }),
    old({ ok: false, exit_code: 124, failed_stage: "test", total_ms: 560_000 }),
    old({ ok: false, exit_code: 1, failed_stage: "test", total_ms: 200_000 }),
    // Filas nuevas.
    old({ ok: true, exit_code: 0, failed_stage: null, total_ms: 120_000, infra: null, rpc_timeout: false, holders_at_start: 0 }),
    old({ ok: true, exit_code: 0, failed_stage: null, total_ms: 140_000, infra: null, rpc_timeout: false, holders_at_start: 0 }),
    old({ ok: true, exit_code: 0, failed_stage: null, total_ms: 300_000, infra: null, rpc_timeout: false, holders_at_start: 1 }),
    old({ ok: false, exit_code: 1, failed_stage: "test", total_ms: 250_000, infra: "rpc-timeout", rpc_timeout: true, holders_at_start: 1, failed_tests: 0 }),
    old({ ok: false, exit_code: 1, failed_stage: "test", total_ms: 210_000, infra: null, rpc_timeout: true, holders_at_start: 1, failed_tests: 2 }),
    old({ ok: false, exit_code: 2, failed_stage: "typecheck", total_ms: 30_000, infra: null, rpc_timeout: false, holders_at_start: 0, failed_tests: 0 }),
    old({ ok: false, exit_code: 75, failed_stage: "lock", total_ms: 90_000, infra: "lock", rpc_timeout: false, holders_at_start: 2 }),
    old({ ok: false, exit_code: 124, failed_stage: "test", total_ms: 560_000, infra: "deadline", rpc_timeout: false, holders_at_start: 1 }),
    old({ ok: false, exit_code: 1, failed_stage: "preflight:claim-check", total_ms: 900, infra: null, rpc_timeout: false, holders_at_start: null }),
  ];

  it("summarizeRuns: desglose por infra y por código, porcentaje de infraestructura y verde sola / con otro gate", () => {
    const s = summarizeRuns(rows);
    expect(s).toMatchObject({ runs: 13, green: 4, queueFull: 2, preflightFailed: 1, notGreen: 9 });
    expect(s.ran).toBe(10);
    expect(s.red).toBe(6);
    expect(s.byInfra).toEqual({ lock: 2, deadline: 2, "rpc-timeout": 1, none: 3, unknown: 1 });
    expect(s.infraNotGreen).toBe(5);
    expect(s.infraPct).toBe(55.6);
    expect(s.rpcTimeoutSeen).toBe(2);
    expect(s.byExitCode).toEqual({ "0": 4, "1": 4, "2": 1, "75": 2, "124": 2 });
    expect(s.preflightByStage).toEqual({ "preflight:claim-check": 1 });
    expect(s.failedByStage).toEqual({ test: 5, typecheck: 1 });
    expect(s.greenTotalMsByLoad.alone).toMatchObject({ n: 2, p50: 120_000, p90: 140_000 });
    expect(s.greenTotalMsByLoad.shared).toMatchObject({ n: 1, p50: 300_000, p90: 300_000 });
    expect(s.greenTotalMsByLoad.unknown).toMatchObject({ n: 1, p50: 100_000 });
    expect(s.totalMs.n).toBe(4);
  });

  it("sin corridas no verdes el porcentaje es null, no una división por cero", () => {
    expect(summarizeRuns([rows[0]]).infraPct).toBeNull();
  });

  it("--summary --json y el texto traen el mismo desglose", () => {
    const r = repo();
    writeFileSync(path.join(r.telemetryDir, "gate-runs.jsonl"), rows.map((x) => JSON.stringify(x)).join("\n") + "\n");
    const env = { ...process.env, HARNESS_TELEMETRY_DIR: r.telemetryDir };
    const json = spawnSync(process.execPath, [runner, "--summary", "--json", "--repo", r.dir], { encoding: "utf8", env });
    expect(json.status, json.stderr).toBe(0);
    expect(JSON.parse(json.stdout)).toMatchObject({ runs: 13, byInfra: { lock: 2, deadline: 2, "rpc-timeout": 1, none: 3, unknown: 1 }, infraPct: 55.6, byExitCode: { "75": 2, "124": 2 } });
    const text = spawnSync(process.execPath, [runner, "--summary", "--repo", r.dir], { encoding: "utf8", env });
    expect(text.status, text.stderr).toBe(0);
    expect(text.stdout).toContain("sin turno 2, plazo 2, rpc-timeout 1, fallo real 3, sin clasificar 1");
    expect(text.stdout).toContain("infraestructura: 5 de 9 no verdes (55.6 %)");
    expect(text.stdout).toContain("75=2");
    expect(text.stdout).toMatch(/verde sola\s+n=2 p50=120000 ms p90=140000 ms/);
    expect(text.stdout).toMatch(/verde con otro gate\s+n=1 p50=300000 ms/);
  });
});

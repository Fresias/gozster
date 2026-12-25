import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { DEFAULT_SLOTS, DEFAULT_WAIT_MS, acquireGateSlot, describeHolders } from "../core/lib/gate-lock.mjs";
// @ts-expect-error - mjs module
import { DEFAULT_DEADLINE_S, rpcTimeoutOnly } from "../core/scripts/harness-gate-runner.mjs";
// @ts-expect-error - mjs module
import StageReporter from "../core/lib/vitest-stage-reporter.mjs";

// L-005 (2): un gate a la vez, con 240 s de espera y un mensaje que dice quién tiene el turno.
// L-005 (3): `Timeout calling "onTaskUpdate"` con 0 tests y 0 archivos fallidos no es un gate rojo.

const here = path.dirname(fileURLToPath(import.meta.url));
const runner = path.resolve(here, "..", "core", "scripts", "harness-gate-runner.mjs");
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

describe("L-005: un gate a la vez", () => {
  it("por defecto hay 1 turno y 240 s de espera; el plazo total sigue en 560 s", () => {
    expect(DEFAULT_SLOTS).toBe(1);
    expect(DEFAULT_WAIT_MS).toBe(240_000);
    expect(DEFAULT_DEADLINE_S).toBe(560);
  });

  it("GIVEN dos gates simulados sin configurar turnos WHEN el primero corre THEN el segundo espera, sabe quién tiene el turno y entra cuando el primero termina", async () => {
    const dir = temp("turno-");
    let t = 1_000_000;
    const now = () => t;
    const alive = () => true;
    const first = await acquireGateSlot({ dir, now, alive, owner: { branch: "feat/1-primero" } });
    expect(first).toMatchObject({ acquired: true, slot: 0, holdersAtStart: 0 });

    const waits: { waitedMs: number; holders: { branch: string; pid: number; started: number }[] }[] = [];
    let naps = 0;
    const second = await acquireGateSlot({
      dir,
      now,
      alive,
      pollMs: 1000,
      owner: { branch: "feat/2-segundo" },
      onWait: (info: (typeof waits)[number]) => waits.push(info),
      // El primero late mientras corre y termina a los 100 s: recién ahí libera el turno.
      sleep: async (ms: number) => {
        t += ms;
        naps += 1;
        if (naps < 100) first.heartbeat();
        else first.release();
      },
    });
    expect(waits).toHaveLength(1);
    expect(waits[0]?.holders).toMatchObject([{ slot: 0, branch: "feat/1-primero", pid: process.pid }]);
    expect(second).toMatchObject({ acquired: true, slot: 0, holdersAtStart: 0 });
    // Nunca corrieron los dos a la vez: el segundo entró después de la liberación y dentro de los 240 s.
    expect(second.waitedMs).toBeGreaterThanOrEqual(100_000);
    expect(second.waitedMs).toBeLessThan(DEFAULT_WAIT_MS);
    second.release();
  });

  it("GIVEN un gate que tarda más que la espera WHEN llega otro THEN sale sin turno a los 240 s con el dueño identificado", async () => {
    const dir = temp("turno-");
    let t = 5_000_000;
    const now = () => t;
    const alive = () => true;
    const first = await acquireGateSlot({ dir, now, alive, owner: { branch: "feat/1-largo" } });
    const second = await acquireGateSlot({
      dir,
      now,
      alive,
      pollMs: 1000,
      sleep: async (ms: number) => {
        t += ms;
        first.heartbeat();
      },
    });
    expect(second.acquired).toBe(false);
    expect(second.waitedMs).toBeGreaterThanOrEqual(240_000);
    expect(second.waitedMs).toBeLessThan(241_000);
    expect(describeHolders(second.holders, t)).toBe(`feat/1-largo (pid ${process.pid}, hace 240 s)`);
    first.release();
  });

  it("describeHolders: rama, pid y antigüedad; sin datos lo dice", () => {
    expect(describeHolders([{ branch: "fix/3-x", pid: 42, started: 1000 }], 31_000)).toBe("fix/3-x (pid 42, hace 30 s)");
    expect(describeHolders([{ pid: 7 }], 0)).toBe("rama desconocida (pid 7)");
    expect(describeHolders([])).toBe("sin datos del dueño");
    // Turno con owner.json ilegible (pid null): no se muestra «pid null».
    expect(describeHolders([{ slot: 0, pid: null, branch: "", started: 0 }], 0)).toBe("dueño desconocido (owner.json ilegible)");
  });

  it("HARNESS_GATE_SLOTS=2 vuelve a la conducta anterior: dos gates a la vez", async () => {
    const dir = temp("turno-");
    const alive = () => true;
    const a = await acquireGateSlot({ dir, slots: 2, alive });
    const b = await acquireGateSlot({ dir, slots: 2, alive, waitMs: 0 });
    expect([a.acquired, b.acquired, b.slot, b.holdersAtStart]).toEqual([true, true, 1, 1]);
    a.release();
    b.release();
  });
});

const report = (over: object = {}) => ({
  v: 1,
  projects: { unit: { files: 3, tests: 40, failed: 0, skipped: 1, sum_ms: 900, span_ms: 500 } },
  failed_tests: 0,
  failed_files: [],
  failed_files_total: 0,
  unhandled_errors: 1,
  rpc_timeout: true,
  rpc_timeout_errors: 1,
  ...over,
});

describe("L-005: rpcTimeoutOnly decide con evidencia positiva", () => {
  it("0 tests fallidos, 0 archivos fallidos y el único error es el timeout del RPC: es infraestructura", () => {
    expect(rpcTimeoutOnly({ rpcTimeout: true, report: report() })).toBe(true);
    expect(rpcTimeoutOnly({ rpcTimeout: true, report: report({ unhandled_errors: 2, rpc_timeout_errors: 2 }) })).toBe(true);
  });

  it.each([
    ["no se vio el timeout", { rpcTimeout: false, report: report() }],
    ["un test fallido", { rpcTimeout: true, report: report({ failed_tests: 1 }) }],
    ["un test fallido solo en el proyecto", { rpcTimeout: true, report: report({ projects: { unit: { files: 1, tests: 5, failed: 1 } } }) }],
    ["un archivo fallido (error de import)", { rpcTimeout: true, report: report({ failed_files: ["src/a.spec.ts"], failed_files_total: 1 }) }],
    ["un archivo fallido fuera del tope de la lista", { rpcTimeout: true, report: report({ failed_files_total: 1 }) }],
    ["otro error no manejado además del timeout", { rpcTimeout: true, report: report({ unhandled_errors: 2 }) }],
    ["el reporter no vio el timeout entre los errores", { rpcTimeout: true, report: report({ rpc_timeout: false, rpc_timeout_errors: 0, unhandled_errors: 0 }) }],
    ["no corrió ningún test", { rpcTimeout: true, report: report({ projects: {} }) }],
    ["sin reporte y sin resumen en la salida", { rpcTimeout: true, report: null, output: RPC_LINE }],
  ])("sigue rojo: %s", (_name, input) => {
    expect(rpcTimeoutOnly(input)).toBe(false);
  });

  it("sin reporte usa el resumen de la salida, y solo si cada error no manejado es el timeout", () => {
    const summary = [" Test Files  12 passed (12)", "      Tests  300 passed | 2 skipped (302)"];
    const ok = [RPC_LINE, "Vitest caught 1 unhandled error during the test run.", ...summary].join("\n");
    expect(rpcTimeoutOnly({ rpcTimeout: true, output: ok })).toBe(true);
    const otherError = [RPC_LINE, "Vitest caught 2 unhandled errors during the test run.", ...summary].join("\n");
    expect(rpcTimeoutOnly({ rpcTimeout: true, output: otherError })).toBe(false);
    const failedFile = [RPC_LINE, "Vitest caught 1 unhandled error during the test run.", " Test Files  1 failed | 11 passed (12)", summary[1]].join("\n");
    expect(rpcTimeoutOnly({ rpcTimeout: true, output: failedFile })).toBe(false);
    const failedTest = [RPC_LINE, "Vitest caught 1 unhandled error during the test run.", summary[0], "      Tests  1 failed | 299 passed (300)"].join("\n");
    expect(rpcTimeoutOnly({ rpcTimeout: true, output: failedTest })).toBe(false);
  });

  it("el reporter cuenta cuántos errores no manejados son el timeout del RPC", () => {
    const dir = temp("reporter-");
    const file = path.join(dir, "report.json");
    const reporter = new StageReporter({ file });
    reporter.onTestRunEnd([], [new Error(`[vitest-worker]: Timeout calling "onTaskUpdate"`), new Error("otra cosa")]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ unhandled_errors: 2, rpc_timeout: true, rpc_timeout_errors: 1, pending_tests: 0 });
  });
});

function repo() {
  const dir = temp("rpc-gate-");
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\nfixtures/\n.ran-despues\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  mkdirSync(path.join(dir, "fixtures"));
  return { dir, telemetryDir: path.join(dir, ".git", "harness", "telemetry") };
}

/** A fake test stage: prints a log, leaves the report the vitest reporter would and exits with `exit`. */
function stage(dir: string, name: string, spec: { log?: string[]; report?: object; exit?: number }) {
  writeFileSync(
    path.join(dir, "fixtures", `${name}.mjs`),
    [
      'import { writeFileSync } from "node:fs";',
      `const spec = ${JSON.stringify(spec)};`,
      "for (const line of spec.log || []) console.log(line);",
      "if (spec.report && process.env.HARNESS_GATE_STAGE_REPORT) writeFileSync(process.env.HARNESS_GATE_STAGE_REPORT, JSON.stringify(spec.report));",
      "process.exit(spec.exit || 0);",
    ].join("\n"),
  );
  return `node fixtures/${name}.mjs`;
}

function runGate(r: ReturnType<typeof repo>, gate: string, env: Record<string, string> = {}) {
  const res = spawnSync(process.execPath, [runner, "--repo", r.dir, "--gate", gate], {
    cwd: r.dir,
    encoding: "utf8",
    // `undefined` quita la variable del proceso hijo: el interruptor no se hereda del entorno de quien corre los tests.
    env: { ...process.env, HARNESS_GATE_RPC_TIMEOUT_RED: undefined, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: r.telemetryDir, HARNESS_GATE_SLOTS: "0", ...env },
  });
  const rows = readFileSync(path.join(r.telemetryDir, "gate-runs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { code: res.status ?? -1, out: (res.stdout || "") + (res.stderr || ""), row: rows.at(-1) };
}

describe("L-005: el gate con `Timeout calling onTaskUpdate` (etapa de test simulada)", () => {
  const after = `node -e "require('fs').writeFileSync('.ran-despues','x')"`;

  it("GIVEN la etapa falla con 0 tests y 0 archivos fallidos y solo el timeout THEN el gate queda verde con infra_warn y un aviso visible, y sigue con la etapa siguiente", () => {
    const r = repo();
    const res = runGate(r, `${stage(r.dir, "rpc", { log: [RPC_LINE], report: report(), exit: 1 })} && ${after}`);
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ ok: true, exit_code: 0, failed_stage: null, infra: null, infra_warn: "rpc-timeout", rpc_timeout: true, failed_tests: 0, failed_files: [], projects_run: ["unit"] });
    expect(res.out).toContain("AVISO de infraestructura (infra_warn: rpc-timeout)");
    expect(res.out).toContain("no cambies código");
    expect(res.out).toContain("HARNESS_GATE_RPC_TIMEOUT_RED=1");
    expect(res.out).toContain("verde con aviso");
    expect(existsSync(path.join(r.dir, ".ran-despues"))).toBe(true);
    expect(JSON.parse(readFileSync(path.join(r.dir, ".harness", "last-gate.json"), "utf8"))).toMatchObject({ ok: true, infra_warn: "rpc-timeout" });
  });

  it("GIVEN el mismo timeout con un test fallido THEN sigue rojo con el código de la etapa", () => {
    const r = repo();
    const red = report({ projects: { unit: { files: 3, tests: 40, failed: 1, skipped: 0, sum_ms: 1, span_ms: 1 } }, failed_tests: 1, failed_files: ["src/a.spec.ts"], failed_files_total: 1 });
    const res = runGate(r, `${stage(r.dir, "rojo", { log: [RPC_LINE, " FAIL  src/a.spec.ts > x"], report: red, exit: 1 })} && ${after}`);
    expect(res.code).toBe(1);
    expect(res.row).toMatchObject({ ok: false, exit_code: 1, infra: null, infra_warn: null, rpc_timeout: true, failed_tests: 1, failed_files: ["src/a.spec.ts"] });
    expect(res.out).not.toContain("AVISO de infraestructura");
    expect(existsSync(path.join(r.dir, ".ran-despues"))).toBe(false);
  });

  it("GIVEN el mismo timeout con un archivo fallido y 0 tests fallidos (error de import) THEN sigue rojo", () => {
    const r = repo();
    const red = report({ failed_files: ["src/roto.spec.ts"], failed_files_total: 1 });
    const res = runGate(r, stage(r.dir, "archivo", { log: [RPC_LINE], report: red, exit: 1 }));
    expect(res.code).toBe(1);
    expect(res.row).toMatchObject({ ok: false, infra: null, infra_warn: null, rpc_timeout: true, failed_tests: 0, failed_files: ["src/roto.spec.ts"] });
  });

  it("GIVEN HARNESS_GATE_RPC_TIMEOUT_RED=1 THEN vuelve la conducta anterior: rojo, clasificado como infra rpc-timeout", () => {
    const r = repo();
    const res = runGate(r, stage(r.dir, "rpc", { log: [RPC_LINE], report: report(), exit: 1 }), { HARNESS_GATE_RPC_TIMEOUT_RED: "1" });
    expect(res.code).toBe(1);
    expect(res.row).toMatchObject({ ok: false, exit_code: 1, infra: "rpc-timeout", infra_warn: null, rpc_timeout: true });
  });

  it("GIVEN una etapa roja sin el timeout THEN no hay aviso ni perdón", () => {
    const r = repo();
    const res = runGate(r, stage(r.dir, "otro", { log: ["Error: otra cosa"], report: report({ unhandled_errors: 1, rpc_timeout: false, rpc_timeout_errors: 0 }), exit: 1 }));
    expect(res.code).toBe(1);
    expect(res.row).toMatchObject({ ok: false, infra: null, infra_warn: null, rpc_timeout: false });
  });
});

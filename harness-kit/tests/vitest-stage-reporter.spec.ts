import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error - mjs module
import StageReporter, { MAX_FAILED_FILES } from "../core/lib/vitest-stage-reporter.mjs";

const dir = mkdtempSync(path.join(tmpdir(), "l004-reporter-"));
afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

const moduleOf = (project: string, tests: { state: string }[], duration: number) => ({
  project: { name: project },
  diagnostic: () => ({ duration }),
  children: { allTests: () => tests.map((t) => ({ result: () => ({ state: t.state }) })) },
});

describe("vitest-stage-reporter: tiempos por proyecto (unit/db/harness) de una sola corrida", () => {
  it("escribe el reporte solo cuando el runner del gate lo pide por env", () => {
    const file = path.join(dir, "report.json");
    vi.stubEnv("HARNESS_GATE_STAGE_REPORT", file);
    const reporter = new StageReporter();
    reporter.onInit({ config: { maxWorkers: 4 } });
    const a = moduleOf("unit", [{ state: "passed" }, { state: "passed" }], 30);
    const b = moduleOf("unit", [{ state: "failed" }], 20);
    const c = moduleOf("db", [{ state: "passed" }, { state: "skipped" }], 500);
    for (const m of [a, b, c]) reporter.onTestModuleStart?.(m);
    for (const m of [a, b, c]) reporter.onTestModuleEnd(m);
    reporter.onTestRunEnd();
    const report = JSON.parse(readFileSync(file, "utf8"));
    expect(report.v).toBe(1);
    expect(report.projects.unit).toMatchObject({ files: 2, tests: 3, failed: 1, sum_ms: 50 });
    expect(report.projects.db).toMatchObject({ files: 1, tests: 2, skipped: 1, sum_ms: 500 });
    expect(report.projects.unit.span_ms).toBeGreaterThanOrEqual(0);
    expect(typeof report.total_ms).toBe("number");
  });

  it("telemetría v5: total de tests fallidos, rutas de los specs con fallos (máx. 20) y el error de RPC", () => {
    const file = path.join(dir, "report-v5.json");
    vi.stubEnv("HARNESS_GATE_STAGE_REPORT", file);
    const reporter = new StageReporter();
    reporter.onInit({});
    const at = (m: object, relativeModuleId: string, state = "passed") => ({ ...m, relativeModuleId, state: () => state });
    reporter.onTestModuleEnd(at(moduleOf("unit", [{ state: "passed" }], 1), "src/ok.spec.ts"));
    reporter.onTestModuleEnd(at(moduleOf("unit", [{ state: "failed" }, { state: "failed" }], 1), "src\\a.spec.ts", "failed"));
    // Falla el archivo entero (error de import): sin tests fallidos, pero es un fallo real.
    reporter.onTestModuleEnd(at(moduleOf("db", [], 1), "supabase/tests/b.spec.ts", "failed"));
    for (let i = 0; i < 25; i++) reporter.onTestModuleEnd(at(moduleOf("unit", [{ state: "failed" }], 1), `src/many-${i}.spec.ts`, "failed"));
    reporter.onTestRunEnd([], [{ message: "[vitest-worker]: Timeout calling \"onTaskUpdate\"" }, { message: "otro" }], "failed");
    const report = JSON.parse(readFileSync(file, "utf8"));
    expect(report.failed_tests).toBe(27);
    expect(report.failed_files).toHaveLength(MAX_FAILED_FILES);
    expect(report.failed_files.slice(0, 2)).toEqual(["src/a.spec.ts", "supabase/tests/b.spec.ts"]);
    expect(report.failed_files_total).toBe(27);
    expect(report).toMatchObject({ unhandled_errors: 2, rpc_timeout: true });
  });

  it("telemetría v5: corrida limpia, o un módulo sin la API nueva: sin fallos, sin RPC y sin romper", () => {
    const file = path.join(dir, "report-clean.json");
    vi.stubEnv("HARNESS_GATE_STAGE_REPORT", file);
    const reporter = new StageReporter();
    reporter.onTestModuleEnd(moduleOf("unit", [{ state: "failed" }], 1));
    reporter.onTestRunEnd();
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ failed_tests: 1, failed_files: [], failed_files_total: 1, unhandled_errors: 0, rpc_timeout: false });
  });

  it("sin la variable no escribe nada y nunca rompe la corrida", () => {
    vi.stubEnv("HARNESS_GATE_STAGE_REPORT", "");
    const reporter = new StageReporter();
    reporter.onInit({});
    reporter.onTestModuleEnd(moduleOf("unit", [{ state: "passed" }], 1));
    expect(() => reporter.onTestRunEnd()).not.toThrow();
  });
});

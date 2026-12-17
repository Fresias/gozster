import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error - mjs module
import StageReporter from "../core/lib/vitest-stage-reporter.mjs";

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

  it("sin la variable no escribe nada y nunca rompe la corrida", () => {
    vi.stubEnv("HARNESS_GATE_STAGE_REPORT", "");
    const reporter = new StageReporter();
    reporter.onInit({});
    reporter.onTestModuleEnd(moduleOf("unit", [{ state: "passed" }], 1));
    expect(() => reporter.onTestRunEnd()).not.toThrow();
  });
});

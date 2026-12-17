// Vitest reporter: per-project timings of ONE test run, written as JSON for the gate runner.
//
// Wired in vitest.config.ts only when HARNESS_GATE_STAGE_REPORT is set (the gate runner sets it), so a plain
// `npm test` is unchanged. One vitest process keeps a single startup; the split by project comes from here.
//   sum_ms   test-file durations added up (worker time: grows with the number of files, not with the wall clock)
//   span_ms  wall clock between the first file of the project starting and its last file ending
import { writeFileSync } from "node:fs";

export default class StageReporter {
  constructor(options = {}) {
    this.file = options.file || process.env.HARNESS_GATE_STAGE_REPORT || "";
    this.projects = new Map();
    this.started = Date.now();
    this.workers = null;
  }

  entry(testModule) {
    const name = String(testModule?.project?.name || "default");
    if (!this.projects.has(name)) {
      this.projects.set(name, { files: 0, tests: 0, failed: 0, skipped: 0, sum_ms: 0, first: 0, last: 0 });
    }
    return this.projects.get(name);
  }

  onInit(vitest) {
    this.started = Date.now();
    const max = vitest?.config?.maxWorkers ?? vitest?.config?.poolOptions?.forks?.maxForks;
    if (Number.isFinite(Number(max))) this.workers = Number(max);
  }

  onTestModuleStart(testModule) {
    const e = this.entry(testModule);
    const now = Date.now();
    if (!e.first || now < e.first) e.first = now;
  }

  onTestModuleEnd(testModule) {
    const e = this.entry(testModule);
    const now = Date.now();
    if (!e.first) e.first = now;
    if (now > e.last) e.last = now;
    e.files += 1;
    let duration = 0;
    try {
      duration = Number(testModule.diagnostic?.().duration) || 0;
    } catch {
      duration = 0;
    }
    e.sum_ms += duration;
    try {
      for (const test of testModule.children.allTests()) {
        e.tests += 1;
        const state = test.result?.().state;
        if (state === "failed") e.failed += 1;
        else if (state === "skipped") e.skipped += 1;
      }
    } catch {
      // API drift between vitest versions: keep the timings, drop the counts.
    }
  }

  onTestRunEnd() {
    if (!this.file) return;
    const projects = {};
    for (const [name, e] of this.projects) {
      projects[name] = {
        files: e.files,
        tests: e.tests,
        failed: e.failed,
        skipped: e.skipped,
        sum_ms: Math.round(e.sum_ms),
        span_ms: e.last && e.first ? Math.max(0, e.last - e.first) : 0,
      };
    }
    try {
      writeFileSync(
        this.file,
        JSON.stringify({ v: 1, workers: this.workers, total_ms: Date.now() - this.started, projects }) + "\n",
        "utf8",
      );
    } catch {
      // The report is telemetry: never fail a test run over it.
    }
  }
}

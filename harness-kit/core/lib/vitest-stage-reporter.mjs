// Vitest reporter: per-project timings of ONE test run, written as JSON for the gate runner.
//
// Wired in vitest.config.ts only when HARNESS_GATE_STAGE_REPORT is set (the gate runner sets it), so a plain
// `npm test` is unchanged. One vitest process keeps a single startup; the split by project comes from here.
//   sum_ms   test-file durations added up (worker time: grows with the number of files, not with the wall clock)
//   span_ms  wall clock between the first file of the project starting and its last file ending
// Telemetría v5: also which spec files failed (paths only, capped), the total of failed tests and whether the
// run ended with the worker RPC error `Timeout calling "onTaskUpdate"` (a red run with no failed test).
import { writeFileSync } from "node:fs";
import path from "node:path";

/** Spec paths kept in the report (and in the gate-runs.jsonl row). */
export const MAX_FAILED_FILES = 20;
/**
 * Vitest's worker RPC timeout: the run goes red although no test failed. GOZS-1897 (L-006 D3): only vitest's own
 * error line (`Error: [vitest-worker]: Timeout calling "<method>"` at the start of a line) counts. A test title
 * that quotes it (`✓ … > … Timeout calling "onTaskUpdate"`) gave 104 false positives out of 123 rows.
 */
export const RPC_TIMEOUT_RE = /^[ \t]*Error: \[vitest-worker\]: Timeout calling "[^"\r\n]+"/m;

/** How many vitest RPC timeout error lines the (ANSI-free) text has. */
export function countRpcTimeoutErrors(text) {
  return (String(text || "").match(new RegExp(RPC_TIMEOUT_RE.source, "gm")) || []).length;
}

/** True when an unhandled error of the run is the worker RPC timeout (vitest throws it as a plain Error). */
export function isRpcTimeoutError(error) {
  const head = `${error?.name || "Error"}: ${error?.message || ""}`;
  return RPC_TIMEOUT_RE.test(head) || RPC_TIMEOUT_RE.test(String(error?.stack || ""));
}

function modulePath(testModule) {
  try {
    const rel = testModule?.relativeModuleId;
    if (typeof rel === "string" && rel) return rel.replace(/\\/g, "/");
    const id = testModule?.moduleId;
    if (typeof id !== "string" || !id) return "";
    const out = path.isAbsolute(id) ? path.relative(process.cwd(), id) : id;
    return out.replace(/\\/g, "/");
  } catch {
    return "";
  }
}

export default class StageReporter {
  constructor(options = {}) {
    this.file = options.file || process.env.HARNESS_GATE_STAGE_REPORT || "";
    this.projects = new Map();
    this.started = Date.now();
    this.workers = null;
    this.failedFiles = [];
    this.failedFilesTotal = 0;
  }

  entry(testModule) {
    const name = String(testModule?.project?.name || "default");
    if (!this.projects.has(name)) {
      this.projects.set(name, { files: 0, tests: 0, failed: 0, skipped: 0, pending: 0, sum_ms: 0, first: 0, last: 0 });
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
    let failedHere = 0;
    try {
      for (const test of testModule.children.allTests()) {
        e.tests += 1;
        const state = test.result?.().state;
        if (state === "failed") {
          e.failed += 1;
          failedHere += 1;
        } else if (state === "skipped") e.skipped += 1;
        else if (state !== "passed") e.pending += 1;
      }
    } catch {
      // API drift between vitest versions: keep the timings, drop the counts.
    }
    try {
      // A file fails with failed tests or on its own (import error, failed hook): both are real failures.
      if (failedHere > 0 || testModule.state?.() === "failed") {
        this.failedFilesTotal += 1;
        const file = modulePath(testModule);
        if (file && this.failedFiles.length < MAX_FAILED_FILES && !this.failedFiles.includes(file)) this.failedFiles.push(file);
      }
    } catch {
      // telemetry only
    }
  }

  onTestRunEnd(_testModules, unhandledErrors) {
    if (!this.file) return;
    let unhandled = 0;
    let rpcTimeout = false;
    // L-005: how many of the unhandled errors are the worker RPC timeout. The gate runner only forgives a red
    // run when ALL of them are (and no test or file failed): any other unhandled error keeps the run red.
    let rpcErrors = 0;
    try {
      const errors = Array.isArray(unhandledErrors) ? unhandledErrors : [];
      unhandled = errors.length;
      rpcErrors = errors.filter(isRpcTimeoutError).length;
      rpcTimeout = rpcErrors > 0;
    } catch {
      // telemetry only
    }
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
        JSON.stringify({
          v: 1,
          workers: this.workers,
          total_ms: Date.now() - this.started,
          projects,
          failed_tests: Object.values(projects).reduce((n, p) => n + p.failed, 0),
          failed_files: this.failedFiles,
          failed_files_total: this.failedFilesTotal,
          unhandled_errors: unhandled,
          rpc_timeout: rpcTimeout,
          rpc_timeout_errors: rpcErrors,
          // Tests without a final state (their result never reached the main process). Telemetry only.
          pending_tests: [...this.projects.values()].reduce((n, e) => n + e.pending, 0),
        }) + "\n",
        "utf8",
      );
    } catch {
      // The report is telemetry: never fail a test run over it.
    }
  }
}

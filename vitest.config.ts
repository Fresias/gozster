import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

const ALL_INCLUDE = [
  "src/**/*.{test,spec}.{ts,tsx}",
  "tests/**/*.{test,spec}.{ts,tsx}",
  "harness-kit/tests/**/*.spec.ts",
];

function classifySpecs(rootDir: string): { dbSpecs: string[]; harnessSpecs: string[] } {
  const roots = [
    { base: "src", pattern: /\.(test|spec)\.(ts|tsx)$/ },
    { base: "tests", pattern: /\.(test|spec)\.(ts|tsx)$/ },
    { base: "harness-kit/tests", pattern: /\.spec\.ts$/ },
  ];
  const dbSpecs: string[] = [];
  const harnessSpecs: string[] = [];

  function walk(absDir: string, relDir: string, pattern: RegExp): void {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      const rel = `${relDir}/${entry.name}`;
      const abs = path.join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (rel === "harness-kit/tests/fixtures") continue;
        walk(abs, rel, pattern);
      } else if (entry.isFile() && pattern.test(entry.name)) {
        const src = fs.readFileSync(abs, "utf8");
        if (/@electric-sql\/pglite|pglite-migrada/.test(src)) {
          dbSpecs.push(rel);
        } else if (/\bchild_process\b/.test(src)) {
          harnessSpecs.push(rel);
        }
      }
    }
  }

  for (const { base, pattern } of roots) {
    walk(path.join(rootDir, base), base, pattern);
  }
  return { dbSpecs: dbSpecs.sort(), harnessSpecs: harnessSpecs.sort() };
}

const { dbSpecs, harnessSpecs } = classifySpecs(__dirname);

// Default stays at 4 (see maxWorkers below). HARNESS_VITEST_WORKERS only overrides it for a measured run;
// it never exceeds the cores of the host and an invalid value falls back to the default.
function resolveMaxWorkers(): number {
  const cores = os.availableParallelism();
  const override = Number(process.env.HARNESS_VITEST_WORKERS);
  if (Number.isInteger(override) && override >= 1) return Math.min(override, cores);
  return Math.min(4, cores);
}

// The gate runner sets HARNESS_GATE_STAGE_REPORT to get per-project timings (unit/db/harness) out of the
// single vitest run of the gate. Without it the reporters are vitest's defaults.
const stageReporters = process.env.HARNESS_GATE_STAGE_REPORT
  ? { reporters: ["default", "./harness-kit/core/lib/vitest-stage-reporter.mjs"] }
  : {};

// L-005: the harness gate sets HARNESS_GATE_PROJECTS (comma-separated names) when the diff of the branch lets it
// skip projects (rules in harness/project.json, `gate_projects`). Without the variable (CI, `npm test` by hand)
// every project runs, as always. A value that names no known project is ignored: never an empty run.
function gateProjects<T extends { test: { name: string } }>(all: T[]): T[] {
  const wanted = (process.env.HARNESS_GATE_PROJECTS ?? "")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  if (wanted.length === 0) return all;
  const picked = all.filter((project) => wanted.includes(project.test.name));
  return picked.length > 0 ? picked : all;
}

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    // Child processes inherit process.env, so the guard never writes real telemetry from tests.
    // Non-routable Supabase URL guarantees tests never touch production by accident.
    env: {
      HARNESS_TELEMETRY: "0",
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "test-anon-key",
      // Overrides a host-global service-role key so no test builds a real admin client (GOZS-1134).
      SUPABASE_SERVICE_ROLE_KEY: "",
    },
    // GOZS-547/GOZS-1303: more than 4 workers trips "Timeout calling onTaskUpdate" on the 16-core
    // Windows desktop once several agent runs share it (GOZS-1131's 8 workers regressed at ~6,000
    // tests). 4 on every host: 4-core CI runners already ran with 4, so CI is unchanged.
    maxWorkers: resolveMaxWorkers(),
    ...stageReporters,
    testTimeout: 30000,
    hookTimeout: 120000,
    teardownTimeout: 60000,
    projects: gateProjects([
      {
        extends: true as const,
        test: {
          name: "unit",
          // GOZS-1897 (L-006 D1): threads instead of forks cuts `unit` ~8.6 %, mostly in collect. Only here: `db`
          // (PGlite WASM) and `harness` (child processes, chdir) stay on the default forks pool.
          pool: "threads",
          include: ALL_INCLUDE,
          exclude: [...configDefaults.exclude, ...dbSpecs, ...harnessSpecs],
        },
      },
      {
        extends: true as const,
        test: {
          name: "db",
          include: dbSpecs,
          globalSetup: ["./src/__tests__/helpers/pglite-global-setup.ts"],
        },
      },
      {
        extends: true as const,
        test: {
          name: "harness",
          include: harnessSpecs,
        },
      },
    ]),
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
});

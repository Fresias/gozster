#!/usr/bin/env node
// Stop/TaskCompleted hook (GOZS-1162): runs only the specs related to the changed code; exit 2 when they fail.
// "Run the tests before declaring done" becomes enforced instead of asked.
// - No changed code (vs the closest of origin/develop | origin/main, plus uncommitted and untracked): runs nothing.
// - Same changed code as the last run: runs nothing (green already checked; red already reported once, so a
//   task that cannot be fixed does not loop forever: harness-ship's gate still blocks the PR).
// - The full build stays in the harness-ship gate. Fail-open on its own errors (no git, no node_modules).
//
// - Each real run is recorded as its own telemetry event (phase "stop-tests") so the aggregators keep it out of
//   session duration, TTFE and C4 (L-003).
//
// Usage (hook): node harness-kit/core/scripts/harness-stop-tests.mjs   (stdin = hook payload: session_id, hook_event_name)
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordStopTests } from "../guard/telemetry.mjs";

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const BASES = ["origin/develop", "origin/main"];
const SUMMARY_LINES = 40;

const realGit = (cwd) => (args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** Merge-base with the base branch the work is closest to (fewest own commits); HEAD when none exists. */
function closestBase(git) {
  let best = "HEAD";
  let bestCount = Infinity;
  for (const ref of BASES) {
    try {
      const mb = git(["merge-base", "HEAD", ref]);
      const count = Number(git(["rev-list", "--count", `${mb}..HEAD`]));
      if (count < bestCount) [best, bestCount] = [mb, count];
    } catch {
      // Ref missing (no remote / shallow clone): try the next one.
    }
  }
  return best;
}

/** Existing code files changed vs base: committed, uncommitted and untracked. */
export function changedCode(git, root) {
  const lines = (s) => s.split("\n").map((l) => l.trim()).filter(Boolean);
  const files = new Set([
    ...lines(git(["diff", "--name-only", closestBase(git)])),
    ...lines(git(["ls-files", "--others", "--exclude-standard"])),
  ]);
  return [...files].filter((f) => CODE.test(f) && !f.includes("node_modules/") && existsSync(path.join(root, f))).sort();
}

function stateKey(root, files) {
  const h = createHash("sha256");
  for (const f of files) h.update(f).update("\0").update(readFileSync(path.join(root, f))).update("\0");
  return h.digest("hex");
}

function realRunTests(root, files) {
  const vitest = path.join(root, "node_modules", "vitest", "vitest.mjs");
  if (!existsSync(vitest)) return { status: 0, output: "" };
  const res = spawnSync(process.execPath, [vitest, "related", "--run", "--passWithNoTests", ...files], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, CI: "1", FORCE_COLOR: "0", NO_COLOR: "1" },
  });
  return { status: res.status ?? 1, output: `${res.stdout || ""}${res.stderr || ""}` };
}

/** Returns the hook exit code: 0 lets the task end, 2 sends the agent back with `stderr`. */
export function main({
  cwd = process.cwd(),
  git = realGit(cwd),
  runTests = realRunTests,
  stderr = (s) => process.stderr.write(s),
  payload = {},
  record = recordStopTests,
  now = Date.now,
} = {}) {
  let root, files, cacheFile;
  try {
    root = git(["rev-parse", "--show-toplevel"]);
    files = changedCode(git, root);
    if (files.length === 0) return 0;
    cacheFile = path.resolve(cwd, git(["rev-parse", "--git-path", "harness-stop-tests.json"]));
  } catch {
    return 0;
  }
  const key = stateKey(root, files);
  let last = {};
  try {
    last = JSON.parse(readFileSync(cacheFile, "utf8"));
  } catch {
    // First run in this checkout.
  }
  if (last.key === key) return 0;

  const started = now();
  const { status, output } = runTests(root, files);
  record(root, {
    runtime: "claude-code",
    session: payload.session_id,
    hook: payload.hook_event_name || "Stop",
    files: files.length,
    durationMs: now() - started,
    blocked: status !== 0,
  });
  try {
    writeFileSync(cacheFile, JSON.stringify({ key, ok: status === 0 }) + "\n");
  } catch {
    // Unwritable cache: the next stop runs the tests again.
  }
  if (status === 0) return 0;
  const tail = output.trimEnd().split("\n").slice(-SUMMARY_LINES).join("\n");
  stderr(
    `[harness stop-tests] Specs relacionados con tu cambio fallan (${files.length} archivo(s) de código cambiados). ` +
      `Corregí antes de terminar; reproducí con: npx vitest related --run ${files.join(" ")}\n${tail}\n`,
  );
  return 2;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let payload = {};
  try {
    payload = process.stdin.isTTY ? {} : JSON.parse(readFileSync(0, "utf8") || "{}");
  } catch {
    // No or invalid payload: run without session id.
  }
  process.exit(main({ payload }));
}

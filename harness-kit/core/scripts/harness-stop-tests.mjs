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
// - L-004: before anything else, if the session's transcript ends on a provider limit (usage, rate, quota), one
//   passive `phase: "quota-hit"` event is recorded (once per message). Nothing reads it to act; it only makes the
//   cut visible in the telemetry. Fail-open, and it never changes the exit code.
//
// - Telemetry v5: every Stop leaves one `phase: "turn"` event with the session's token snapshot, whether or not
//   tests run (a chat-only session used to leave no trace). Record only: it never changes the exit code.
//
// Usage (hook): node harness-kit/core/scripts/harness-stop-tests.mjs   (stdin = hook payload: session_id, hook_event_name, transcript_path)
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordQuotaHit, recordSessionHook, recordStopTests, resolveTelemetryDir } from "../guard/telemetry.mjs";

const CODE = /\.(?:[cm]?[jt]sx?)$/;
const BASES = ["origin/develop", "origin/main"];
const SUMMARY_LINES = 40;

const QUOTA_TAIL_BYTES = 64 * 1024;
const QUOTA_TAIL_LINES = 6;
const QUOTA_PATTERNS = [
  ["usage", /usage limit|hit your (?:usage |session |weekly )?limit|limit reached|out of (?:extra )?usage|límite de uso/i],
  ["rate", /rate[ _-]?limit|too many requests|\b429\b/i],
  ["quota", /quota|resource[ _]exhausted/i],
];

/**
 * Did the session just end on a provider limit? Looks only at the last lines of the transcript, and only at
 * lines the runtime itself marks as an API error: text the agent or a tool wrote never counts.
 * @returns {{ limit: "usage" | "rate" | "quota", key: string } | null}
 */
export function detectQuotaHit(transcriptPath, { maxBytes = QUOTA_TAIL_BYTES, lines = QUOTA_TAIL_LINES } = {}) {
  if (!transcriptPath || typeof transcriptPath !== "string") return null;
  let fd = null;
  try {
    fd = openSync(transcriptPath, "r");
    const size = fstatSync(fd).size;
    const len = Math.min(size, maxBytes);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, size - len);
    const tail = buf.toString("utf8").split("\n").filter((l) => l.trim()).slice(-lines);
    for (const line of tail.reverse()) {
      let rec = null;
      try {
        rec = JSON.parse(line);
      } catch {
        continue; // first line of the window may be cut
      }
      if (rec?.isApiErrorMessage !== true && rec?.type !== "api_error" && !rec?.error) continue;
      const content = rec?.message?.content;
      const text = [
        typeof content === "string" ? content : Array.isArray(content) ? content.map((c) => (typeof c?.text === "string" ? c.text : "")).join(" ") : "",
        typeof rec?.error === "string" ? rec.error : typeof rec?.error?.message === "string" ? rec.error.message : "",
        typeof rec?.error?.type === "string" ? rec.error.type : "",
      ].join(" ");
      for (const [limit, re] of QUOTA_PATTERNS) {
        if (re.test(text)) return { limit, key: String(rec.uuid || rec.timestamp || rec.message?.id || "").slice(0, 80) || `size-${size}` };
      }
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // already closed
      }
    }
  }
}

/** Record the hit once per message (a Stop hook can fire again on the same transcript tail). Never throws. */
export function noteQuotaHit(repoRoot, payload, { record = recordQuotaHit, telemetryDir = "" } = {}) {
  try {
    if (process.env.HARNESS_TELEMETRY === "0") return false;
    const hit = detectQuotaHit(payload?.transcript_path);
    if (!hit) return false;
    const dir = telemetryDir || resolveTelemetryDir(repoRoot || process.cwd());
    const session = String(payload?.session_id || "unknown").replace(/[^\w.-]/g, "_").slice(0, 120);
    const marker = path.join(dir, `quota-hit-${session}.json`);
    try {
      if (JSON.parse(readFileSync(marker, "utf8")).key === hit.key) return false;
    } catch {
      // first hit of this session
    }
    record(repoRoot, { runtime: "claude-code", session: payload?.session_id, limit: hit.limit, hook: payload?.hook_event_name || "Stop", dir });
    try {
      writeFileSync(marker, JSON.stringify({ key: hit.key }) + "\n");
    } catch {
      // unwritable marker: the same hit may be counted twice
    }
    return true;
  } catch {
    return false;
  }
}

const realGit = (cwd) => (args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** v5: one `turn` event per Stop (not TaskCompleted: that is not the end of an assistant turn). Never throws. */
export function noteTurn(payload, { cwd = process.cwd(), git = realGit(cwd), record = recordSessionHook, ...options } = {}) {
  try {
    if (payload?.hook_event_name !== "Stop") return false;
    let root = cwd;
    try {
      root = git(["rev-parse", "--show-toplevel"]) || cwd;
    } catch {
      // not a git checkout: the event goes to the cwd's telemetry
    }
    return record(root, payload, options) === true;
  } catch {
    return false;
  }
}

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
  quota = noteQuotaHit,
} = {}) {
  let root, files, cacheFile;
  try {
    root = git(["rev-parse", "--show-toplevel"]);
    quota(root, payload);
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
  noteTurn(payload);
  process.exit(main({ payload }));
}

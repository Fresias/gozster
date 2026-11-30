#!/usr/bin/env node
// Detects weakened tests (.skip/.only/.todo/.fixme/retries) and arbitrary sleeps in added test lines.
//
// Usage:
//   node harness-kit/core/scripts/harness-claim-check.mjs [--mode warn|error] [--base <ref>] [--overlay <dir>] [--json] [--help]
//
// Pure Node (zero external dependencies). Scans only added lines (+) from:
//   - git diff -U0 <base>...HEAD
//   - git diff -U0 HEAD
//   - untracked files matching test paths
// Excludes harness-kit/tests/fixtures/**.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_MODE = "warn";
export const VALID_MODES = new Set(["warn", "error"]);
export const MIN_ALLOW_REASON_LENGTH = 10;
export const GIT_MAX_BUFFER = 64 * 1024 * 1024;

export const CLAIM_RULES = Object.freeze([
  Object.freeze({
    id: "test.modifier",
    label: "weakened test modifier (.skip/.only/.todo/.fixme/.skipIf/.runIf)",
    regex: /\b(it|test|describe|suite)(\.describe)?\.(skip|only|todo|fixme|skipIf|runIf)\s*\(/,
  }),
  Object.freeze({
    id: "test.x-prefix",
    label: "disabled test prefix (xit/xdescribe/xtest)",
    regex: /\bx(it|describe|test)\s*\(/,
  }),
  Object.freeze({
    id: "sleep.wait-for-timeout",
    label: "arbitrary sleep (.waitForTimeout)",
    regex: /\.waitForTimeout\s*\(/,
  }),
  Object.freeze({
    id: "sleep.promise-set-timeout",
    label: "arbitrary sleep (new Promise + setTimeout)",
    regex: /new\s+Promise\s*\(.*setTimeout/,
  }),
  Object.freeze({
    id: "test.retries",
    label: "flake masking via retries",
    regex: /(?:describe\.configure\s*\(\s*\{[^}]*retries|\bretries\s*:)/,
  }),
]);

const ALLOW_COMMENT_RE = /\/\/\s*harness-allow:\s*(.+)$/;
const TARGET_FILE_EXT_RE = /\.(spec|test|e2e)\.(ts|tsx|js|mjs)$/i;
const SAFE_BRANCH_RE = /^[A-Za-z0-9._/-]+$/;

const USAGE = `harness-claim-check — detects weakened tests and arbitrary sleeps in added test lines

Usage:
  node harness-kit/core/scripts/harness-claim-check.mjs [options]

Options:
  --mode <warn|error>  warn exits 0 with warnings (default); error exits 1 on violations
  --base <ref>         Git base ref for <base>...HEAD diff (default: project.json default_base_branch or main)
  --overlay <dir>      Harness overlay directory containing project.json (default: <repo>/harness)
  --json               Output machine-readable JSON to stdout
  -h, --help           Show this help message

Auditable exception:
  Append "// harness-allow: <reason>" (reason >= ${MIN_ALLOW_REASON_LENGTH} chars) on the same line.
  All exceptions are listed in stdout for QA review.
`;

/** Parse CLI flags. */
export function parseArgs(argv) {
  const opts = {
    mode: DEFAULT_MODE,
    base: "",
    hasExplicitBase: false,
    overlay: "",
    json: false,
    help: false,
    error: "",
  };

  const readVal = (flag, arg, idx) => {
    const eq = arg.indexOf("=");
    if (eq > 0 && arg.startsWith(`${flag}=`)) {
      return { value: arg.slice(eq + 1), nextIdx: idx };
    }
    return { value: argv[idx + 1], nextIdx: idx + 1 };
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--mode" || arg.startsWith("--mode=")) {
      const { value, nextIdx } = readVal("--mode", arg, i);
      i = nextIdx;
      if (!value || !VALID_MODES.has(value)) {
        opts.error = `Invalid --mode "${value ?? ""}": expected "warn" or "error".`;
        return opts;
      }
      opts.mode = value;
    } else if (arg === "--base" || arg.startsWith("--base=")) {
      const { value, nextIdx } = readVal("--base", arg, i);
      i = nextIdx;
      if (!value || value.startsWith("-")) {
        opts.error = `Missing or invalid value for --base.`;
        return opts;
      }
      opts.base = value;
      opts.hasExplicitBase = true;
    } else if (arg === "--overlay" || arg.startsWith("--overlay=")) {
      const { value, nextIdx } = readVal("--overlay", arg, i);
      i = nextIdx;
      if (!value || value.startsWith("-")) {
        opts.error = `Missing or invalid value for --overlay.`;
        return opts;
      }
      opts.overlay = value;
    } else {
      opts.error = `Unknown argument: ${arg}`;
      return opts;
    }
  }

  return opts;
}

/** Normalize a repository-relative path to POSIX separators without leading "./". */
export function normalizeRepoPath(relPath) {
  let p = String(relPath || "").trim();
  if (p.startsWith('"') && p.endsWith('"') && p.length >= 2) {
    p = p.slice(1, -1);
  }
  p = p.replace(/\\/g, "/").replace(/^\.\//, "");
  return p;
}

/** Returns true if a file path is within the claim-check test scope. */
export function isTargetTestFile(relPath) {
  const p = normalizeRepoPath(relPath);
  if (!p) return false;
  if (p.startsWith("harness-kit/tests/fixtures/")) return false;
  if (
    p.startsWith("src/__tests__/") ||
    p.startsWith("tests/") ||
    p.startsWith("harness-kit/tests/")
  ) {
    return true;
  }
  return TARGET_FILE_EXT_RE.test(p);
}

/** Extract trimmed reason from `// harness-allow: <reason>` on the line, or null. */
export function extractAllowReason(line) {
  const m = String(line || "").match(ALLOW_COMMENT_RE);
  if (!m) return null;
  return m[1].trim();
}

/** Returns true when a `harness-allow` reason meets the minimum length requirement. */
export function isValidAllowReason(reason) {
  return typeof reason === "string" && reason.trim().length >= MIN_ALLOW_REASON_LENGTH;
}

/** Returns true when the entire line is a comment without executable code. */
export function isPureCommentLine(line) {
  const s = String(line || "");
  return /^\s*\/\//.test(s) || /^\s*\*(?:\s|$|\/)/.test(s) || /^\s*\/\*((?!\*\/)[\s\S])*\*\/\s*$/.test(s);
}

/** Inspect a single added line and return its violations and auditable exceptions. */
export function inspectLine(file, lineNumber, text) {
  const violations = [];
  const exceptions = [];
  const raw = String(text || "").replace(/\r$/, "");
  if (!raw.trim() || isPureCommentLine(raw)) {
    return { violations, exceptions };
  }

  const allowReason = extractAllowReason(raw);
  const allowed = isValidAllowReason(allowReason);

  for (const rule of CLAIM_RULES) {
    if (!rule.regex.test(raw)) continue;
    if (allowed) {
      exceptions.push({
        file,
        line: lineNumber,
        rule: rule.id,
        reason: allowReason,
        text: raw.trim(),
      });
    } else {
      violations.push({
        file,
        line: lineNumber,
        rule: rule.id,
        label: rule.label,
        reason_too_short: allowReason !== null,
        text: raw.trim(),
      });
    }
  }

  return { violations, exceptions };
}

/** Parse added lines (`+`, excluding `+++`) from `git diff -U0` output for target test files. */
export function parseAddedLinesFromUnifiedDiff(diffText) {
  const entries = [];
  const lines = String(diffText || "").split("\n");
  let currentFile = null;
  let currentLine = 0;

  for (const rawLine of lines) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.startsWith("diff --git ")) {
      currentFile = null;
      currentLine = 0;
      continue;
    }
    if (line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      if (target === "/dev/null") {
        currentFile = null;
        continue;
      }
      let unquoted = target;
      if (unquoted.startsWith('"') && unquoted.endsWith('"') && unquoted.length >= 2) {
        unquoted = unquoted.slice(1, -1);
      }
      const rel = unquoted.startsWith("b/") ? unquoted.slice(2) : unquoted;
      const normalized = normalizeRepoPath(rel);
      currentFile = isTargetTestFile(normalized) ? normalized : null;
      continue;
    }
    if (!currentFile) continue;

    if (line.startsWith("@@ ")) {
      const m = line.match(/\+(\d+)(?:,(\d+))?/);
      currentLine = m ? Number(m[1]) : 0;
      continue;
    }
    if (line.startsWith("+") && !line.startsWith("+++")) {
      entries.push({
        file: currentFile,
        line: currentLine > 0 ? currentLine : 1,
        text: line.slice(1),
      });
      currentLine++;
    } else if (line.startsWith(" ")) {
      currentLine++;
    }
  }

  return entries;
}

/** Inspect an array of `{ file, line, text }` added entries, deduplicating identical entries. */
export function inspectAddedEntries(entries) {
  const seen = new Set();
  const filesScanned = new Set();
  const violations = [];
  const exceptions = [];

  for (const entry of entries || []) {
    const file = normalizeRepoPath(entry.file);
    if (!isTargetTestFile(file)) continue;
    const lineNum = Number(entry.line) || 1;
    const text = String(entry.text ?? "").replace(/\r$/, "");
    const key = `${file}\0${lineNum}\0${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    filesScanned.add(file);

    const res = inspectLine(file, lineNum, text);
    violations.push(...res.violations);
    exceptions.push(...res.exceptions);
  }

  return {
    files_scanned: filesScanned.size,
    violations,
    exceptions,
  };
}

function isSafeBranchName(name) {
  return (
    Boolean(name) &&
    SAFE_BRANCH_RE.test(name) &&
    !name.includes("..") &&
    !name.startsWith("/") &&
    !name.endsWith("/") &&
    name !== "HEAD"
  );
}

/**
 * Resolve base ref following harness-merge-check.mjs:486,519 (`default_base_branch` in project.json,
 * falling back to origin/main -> main) unless `--base` was passed explicitly.
 */
export function resolveBaseRef(root, project, requestedBase = "", hasExplicitBase = Boolean(requestedBase), execGit) {
  const runGit =
    execGit ||
    ((args) =>
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: GIT_MAX_BUFFER,
      }));

  const verifyRef = (ref) => {
    try {
      runGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return true;
    } catch {
      return false;
    }
  };

  if (hasExplicitBase) {
    const ref = String(requestedBase || "").trim();
    if (!ref || ref.startsWith("-")) {
      return { ok: false, error: `invalid --base ref "${ref}"` };
    }
    if (!verifyRef(ref)) {
      return { ok: false, error: `base ref "${ref}" does not exist in git repository` };
    }
    return { ok: true, baseRef: ref };
  }

  const defaultBranch = typeof project?.default_base_branch === "string" ? project.default_base_branch.trim() : "";
  const candidates = [];
  if (defaultBranch && isSafeBranchName(defaultBranch)) {
    candidates.push(`origin/${defaultBranch}`, defaultBranch);
  }
  candidates.push("origin/main", "main");

  for (const candidate of new Set(candidates)) {
    if (verifyRef(candidate)) {
      return { ok: true, baseRef: candidate };
    }
  }

  if (verifyRef("HEAD~1")) {
    return { ok: true, baseRef: "HEAD~1" };
  }
  return { ok: true, baseRef: null };
}

/** Collect all added lines from `<base>...HEAD`, `HEAD` (working tree + index), and untracked test files. */
export function collectAddedEntries(root, baseRef) {
  const entries = [];
  const runGit = (args) =>
    execFileSync("git", ["-c", "core.quotepath=false", ...args], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: GIT_MAX_BUFFER,
    });

  let hasHead = true;
  try {
    runGit(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  } catch {
    hasHead = false;
  }

  if (hasHead && baseRef) {
    try {
      const committedDiff = runGit(["diff", "-U0", "--no-color", `${baseRef}...HEAD`]);
      entries.push(...parseAddedLinesFromUnifiedDiff(committedDiff));
    } catch {
      // If merge-base cannot be computed (e.g., unrelated histories), continue with working tree scan.
    }
  }

  if (hasHead) {
    try {
      const workingDiff = runGit(["diff", "-U0", "--no-color", "HEAD"]);
      entries.push(...parseAddedLinesFromUnifiedDiff(workingDiff));
    } catch {
      // Ignore if working diff fails.
    }
  } else {
    try {
      const cachedDiff = runGit(["diff", "--cached", "-U0", "--no-color"]);
      entries.push(...parseAddedLinesFromUnifiedDiff(cachedDiff));
    } catch {}
  }

  let untrackedFiles = [];
  try {
    const out = runGit(["ls-files", "--others", "--exclude-standard"]);
    untrackedFiles = out
      .split(/\r?\n/)
      .map((f) => normalizeRepoPath(f))
      .filter((f) => isTargetTestFile(f));
  } catch {
    untrackedFiles = [];
  }

  for (const rel of untrackedFiles) {
    const abs = path.join(root, rel);
    if (!existsSync(abs)) continue;
    let content = "";
    try {
      content = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const fileLines = content.split(/\r?\n/);
    for (let i = 0; i < fileLines.length; i++) {
      entries.push({ file: rel, line: i + 1, text: fileLines[i] });
    }
  }

  return entries;
}

function loadProject(root, overlayDir) {
  const dir = overlayDir ? path.resolve(overlayDir) : path.join(root, "harness");
  const projectPath = path.join(dir, "project.json");
  if (!existsSync(projectPath)) return {};
  try {
    return JSON.parse(readFileSync(projectPath, "utf8"));
  } catch {
    return {};
  }
}

/** Run claim-check against a git repository. */
export function runClaimCheck({
  root,
  project,
  base = "",
  hasExplicitBase = false,
  mode = DEFAULT_MODE,
  overlay = "",
} = {}) {
  const repoRoot = root || resolveRepoRoot();
  const cfg = project || loadProject(repoRoot, overlay);
  const resolved = resolveBaseRef(repoRoot, cfg, base, hasExplicitBase);
  if (!resolved.ok) {
    return {
      ok: false,
      exitCode: 1,
      mode,
      status: "failed",
      base: base || null,
      files_scanned: 0,
      violations: [],
      exceptions: [],
      error: resolved.error,
    };
  }

  const entries = collectAddedEntries(repoRoot, resolved.baseRef);
  const inspected = inspectAddedEntries(entries);
  const hasViolations = inspected.violations.length > 0;
  const status = !hasViolations ? "passed" : mode === "error" ? "failed" : "warn";
  const ok = status !== "failed";

  return {
    ok,
    exitCode: ok ? 0 : 1,
    mode,
    status,
    base: resolved.baseRef,
    files_scanned: inspected.files_scanned,
    violations: inspected.violations,
    exceptions: inspected.exceptions,
    error: null,
  };
}

function resolveRepoRoot() {
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return process.cwd();
  }
}

/** Format human-readable output lines (exceptions on stdout; violations on stdout in warn mode or stderr in error mode). */
export function formatReport(result) {
  const stdoutLines = [];
  const stderrLines = [];

  if (result.error) {
    stderrLines.push(`[harness-claim-check ERROR] ${result.error}`);
    return { stdout: "", stderr: `${stderrLines.join("\n")}\n` };
  }

  if (result.exceptions.length > 0) {
    stdoutLines.push(`[harness-claim-check] Auditable exceptions (${result.exceptions.length}) for QA:`);
    for (const ex of result.exceptions) {
      stdoutLines.push(`  - ${ex.file}:${ex.line} [${ex.rule}] harness-allow: ${ex.reason}`);
    }
  }

  if (result.violations.length > 0) {
    const isError = result.mode === "error";
    const target = isError ? stderrLines : stdoutLines;
    const tag = isError ? "FAIL" : "WARN";
    target.push(
      `[harness-claim-check ${tag}] ${result.violations.length} violation(s) found (base: ${result.base ?? "working-tree"}, mode: ${result.mode}):`,
    );
    for (const v of result.violations) {
      const hint = v.reason_too_short ? ` (harness-allow reason must be >= ${MIN_ALLOW_REASON_LENGTH} chars)` : "";
      target.push(`  - ${v.file}:${v.line} [${v.rule}] ${v.label}${hint}`);
      target.push(`      ${v.text}`);
    }
    target.push(
      `  Fix the root cause or document an auditable exception with "// harness-allow: <reason >= ${MIN_ALLOW_REASON_LENGTH} chars>".`,
    );
  } else {
    stdoutLines.push(
      `[harness-claim-check OK] 0 violations (base: ${result.base ?? "working-tree"}, mode: ${result.mode}, files: ${result.files_scanned}, exceptions: ${result.exceptions.length}).`,
    );
  }

  return {
    stdout: stdoutLines.length ? `${stdoutLines.join("\n")}\n` : "",
    stderr: stderrLines.length ? `${stderrLines.join("\n")}\n` : "",
  };
}

export function main(argv, deps = {}) {
  const out = deps.stdout || ((s) => process.stdout.write(s));
  const err = deps.stderr || ((s) => process.stderr.write(s));
  const opts = parseArgs(argv);

  if (opts.help) {
    out(USAGE);
    return { exitCode: 0 };
  }
  if (opts.error) {
    err(`ERROR: ${opts.error}\n\n${USAGE}`);
    return { exitCode: 2 };
  }

  const result = runClaimCheck({
    root: deps.root,
    project: deps.project,
    base: opts.base,
    hasExplicitBase: opts.hasExplicitBase,
    mode: opts.mode,
    overlay: opts.overlay,
  });

  if (opts.json) {
    const payload = {
      ok: result.ok,
      mode: result.mode,
      status: result.status,
      base: result.base,
      files_scanned: result.files_scanned,
      violations: result.violations,
      exceptions: result.exceptions,
      ...(result.error ? { error: result.error } : {}),
    };
    out(`${JSON.stringify(payload, null, 2)}\n`);
    return { exitCode: result.exitCode, result };
  }

  const report = formatReport(result);
  if (report.stdout) out(report.stdout);
  if (report.stderr) err(report.stderr);
  return { exitCode: result.exitCode, result };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { exitCode } = main(process.argv.slice(2));
  process.exit(exitCode);
}

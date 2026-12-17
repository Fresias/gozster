/**
 * telemetry.mjs
 * Deterministic, privacy-safe guard telemetry. Emits one event per guard
 * invocation to <git common dir>/harness/telemetry/events.jsonl, shared by every
 * worktree of the same clone. No PII, no secrets:
 * local paths are relativized (<repo>, <workdir>, ~), `sk-…`, `eyJ…`, GitHub
 * tokens and credentials are redacted, and `cmd` is bounded to 300 chars.
 * Writes are best-effort and never throw into the guard hot path.
 *
 * Schema 4 (additive over 3; readers that accept v >= 3 need no change):
 *   branch, issue  checkout branch and its issue id, on every event (attribution without joins)
 *   reason         block message the agent saw (blocks only, redacted and bounded)
 *   match          the fragment that tripped the rule, when the rule reports one (`matchDetail`): blocks,
 *                  observe hits and post advisories
 *   tok            cumulative session tokens {in,out,cr,cw,api,tools} on post events (Claude Code transcript);
 *                  a snapshot per session: take the last one, never add snapshots up
 *   phases         "resume" and "quota-hit" (kind "session"): not agent actions
 *
 * Besides events.jsonl, each post event of a write or a shell call leaves one line in
 * <repo>/.harness/last-actions.jsonl (the last 20 actions of that checkout, for harness-resume.mjs).
 */

import { execFileSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { compactDataHeredocs } from "./heredoc.mjs";
import { classifyNativeRead, isCwdLostOutput } from "./guard-core.mjs";
import { readSessionUsage } from "./session-usage.mjs";
import { branchInfo } from "../lib/branch-info.mjs";

export const TELEMETRY_SCHEMA = 4;
export const CMD_MAX = 1000;
/** Bounds of the v4 `reason` and `match` fields. */
export const REASON_MAX = 300;
export const MATCH_MAX = 200;
/** Ring buffer of the checkout's last actions (read by harness-resume.mjs). */
export const LAST_ACTIONS_FILE = "last-actions.jsonl";
export const LAST_ACTIONS_MAX = 20;
export const LAST_ACTION_CMD_MAX = 160;
/** Claude Code model fallback reads at most this head of `transcript_path` (L-003 #6). */
export const TRANSCRIPT_HEAD_BYTES = 64 * 1024;

/**
 * Strips ANSI escape sequences (colors, styles, cursor codes) from text.
 * @param {string} raw
 * @returns {string}
 */
export function stripAnsi(raw) {
  return String(raw || "").replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "");
}

/**
 * Redact secrets from text:
 * - OpenAI-style keys: sk-...
 * - JWT / Supabase keys: eyJ...
 * - GitHub classic and fine-grained tokens: gh[pousr]_... and github_pat_...
 * - URL credentials: ://user:secret@host -> ://[REDACTED]@host
 * - Authorization headers: Authorization: (token|Bearer|Basic) <value> -> Authorization: <type> [REDACTED]
 * @param {string} raw
 * @returns {string}
 */
export function redactSecrets(raw) {
  let s = String(raw || "");
  // URL credentials: ://usuario:secreto@ -> ://[REDACTED]@
  s = s.replace(/:\/\/[^/\s:@]+:[^/\s@]+@/g, "://[REDACTED]@");
  // Authorization headers: Authorization: (token|Bearer|Basic) <valor> -> Authorization: <tipo> [REDACTED]
  s = s.replace(/(Authorization:\s*(?:token|Bearer|Basic))\s+[^\s"'\\]+/gi, "$1 [REDACTED]");
  // GitHub classic and fine-grained tokens
  s = s.replace(/gh[pousr]_[A-Za-z0-9_]{20,}/g, "gh*_[REDACTED]");
  s = s.replace(/github_pat_[A-Za-z0-9_]{20,}/g, "github_pat_[REDACTED]");
  // OpenAI-style keys: sk-<16+ token chars>
  s = s.replace(/sk-[A-Za-z0-9_-]{16,}/g, "sk-[REDACTED]");
  // JWT / Supabase keys: eyJ<base64url header>.<...>
  s = s.replace(/eyJ[A-Za-z0-9_\-.]{10,}/g, "eyJ[REDACTED]");
  return s;
}

/**
 * Sanitizes command outputs and probe previews:
 * 1. Strips ANSI escape codes.
 * 2. Redacts tokens, keys, credentials, and authorization headers.
 * 3. Enmascara rutas absolutas locales preservando las rutas relativas al repo y el diagnóstico.
 * @param {string} raw
 * @param {string} [repoDir]
 * @returns {string}
 */
export function sanitizePreview(raw, repoDir = "") {
  let s = stripAnsi(raw);
  s = redactSecrets(s);

  if (repoDir) {
    const normFwd = repoDir.replace(/\\/g, "/");
    const normBack = repoDir.replace(/\//g, "\\");
    const escape = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(escape(normFwd) + "[/\\\\]?", "gi"), "[repo]/");
    s = s.replace(new RegExp(escape(normBack) + "[/\\\\]?", "gi"), "[repo]/");
  }

  // Mask common absolute home/user path prefixes while keeping repository/subpath and test info intact
  s = s.replace(/(?:[A-Za-z]:)?[\/\\]Users[\/\\][^\/\s"':;<>]+[\/\\]/gi, "[USER_HOME]/");
  s = s.replace(/\/home\/[^\/\s"':;<>]+[\/\\]/gi, "[USER_HOME]/");

  // Clean up any redundant slashes introduced by replacement
  s = s.replace(/\[repo\]\/[/\\\\]+/g, "[repo]/");
  s = s.replace(/\[USER_HOME\]\/[/\\\\]+/g, "[USER_HOME]/");

  return s;
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripTrailingSep(p) {
  return String(p || "").replace(/[\\/]+$/, "");
}

function normalizeSlashes(p) {
  return stripTrailingSep(p).replace(/\\/g, "/");
}

function isRootPath(p) {
  return !p || p === "/" || /^[A-Za-z]:$/.test(p);
}

/**
 * Cross-platform parent directory extraction: normalizes `\` -> `/` before calling
 * `path.posix.dirname` so Windows-style paths resolve their parent identically on Linux/macOS.
 * @param {string} p
 * @returns {string}
 */
function parentDirCrossPlatform(p) {
  const norm = normalizeSlashes(p);
  if (!norm || isRootPath(norm)) return "";
  const parent = stripTrailingSep(path.posix.dirname(norm));
  if (!parent || parent === "." || parent === norm) return "";
  return parent;
}

/**
 * Build a case-insensitive regex matching an absolute path prefix regardless of
 * `\` or `/` separators (plus MSYS `/c/...` form for Windows drive paths).
 * @param {string} prefix
 * @returns {RegExp | null}
 */
function buildPrefixRegex(prefix) {
  const clean = stripTrailingSep(prefix);
  if (isRootPath(clean)) return null;
  const parts = clean.split(/[\\/]+/).filter(Boolean);
  if (parts.length === 0) return null;

  const isDrive = /^[A-Za-z]:$/.test(parts[0]);
  const isPosixAbs = clean.startsWith("/");
  let body;
  if (isDrive) {
    const driveLetter = parts[0][0];
    const rest = parts.slice(1).map(escapeRegex).join("[/\\\\]");
    const drivePat = `(?:${escapeRegex(driveLetter)}:|/${escapeRegex(driveLetter)})`;
    body = rest ? `${drivePat}[/\\\\]${rest}` : drivePat;
  } else {
    body = (isPosixAbs ? "/" : "") + parts.map(escapeRegex).join("[/\\\\]");
  }
  return new RegExp(`${body}(?=$|[/\\\\\\s"'\`;|&<>)\\]}:,])`, "gi");
}

/**
 * Relativize absolute local paths in telemetry text (case-insensitive, `\` or `/`):
 * - `repoRoot` -> `<repo>`
 * - `path.dirname(repoRoot)` (Multica workdir) -> `<workdir>`
 * - `os.homedir()` -> `~` (normalizing `~\` -> `~/`)
 * Runs BEFORE secret redaction and truncation.
 * @param {string} text
 * @param {string} [repoRoot]
 * @returns {string}
 */
export function relativizeForTelemetry(text, repoRoot = "") {
  let s = String(text || "");
  if (!s) return "";

  const cleanRepo = normalizeSlashes(repoRoot);
  const home = normalizeSlashes(os.homedir());
  const workdir = cleanRepo ? parentDirCrossPlatform(cleanRepo) : "";

  const replacements = [];
  if (cleanRepo && !isRootPath(cleanRepo)) {
    replacements.push({ prefix: cleanRepo, token: "<repo>" });
  }
  if (
    workdir &&
    !isRootPath(workdir) &&
    workdir.toLowerCase() !== cleanRepo.toLowerCase() &&
    workdir.toLowerCase() !== home.toLowerCase()
  ) {
    replacements.push({ prefix: workdir, token: "<workdir>" });
  }
  if (home && !isRootPath(home)) {
    replacements.push({ prefix: home, token: "~" });
  }

  // Apply longest prefixes first so <repo> wins over <workdir> and ~.
  replacements.sort((a, b) => b.prefix.length - a.prefix.length);

  for (const { prefix, token } of replacements) {
    const re = buildPrefixRegex(prefix);
    if (!re) continue;
    s = s.replace(re, token);
  }

  // Ensure home-relative paths use forward slash (~/...) without leaking username.
  s = s.replace(/~\\/g, "~/");

  return s;
}

/**
 * Relativize a file path (read/write/search):
 * - Inside `repoRoot`: relative path with `/` (e.g. `src/components/coach/coach-studio-view.tsx`).
 * - Outside `repoRoot`: apply `relativizeForTelemetry` and normalize separators to `/`.
 * @param {string} filePath
 * @param {string} [repoRoot]
 * @returns {string}
 */
function relativizeFilePath(filePath, repoRoot = "") {
  const raw = String(filePath || "").trim();
  if (!raw) return "";

  const normPath = raw.replace(/\\/g, "/");
  const cleanRepo = stripTrailingSep(repoRoot).replace(/\\/g, "/");

  if (cleanRepo) {
    const repoLower = cleanRepo.toLowerCase();
    const pathLower = normPath.toLowerCase();
    if (pathLower.startsWith(repoLower + "/")) {
      return normPath.slice(cleanRepo.length + 1);
    }
    if (pathLower === repoLower) {
      return "<repo>";
    }
  }

  return relativizeForTelemetry(raw, repoRoot).replace(/\\/g, "/");
}

/**
 * Relativize a working directory path (`cwd`) with `<repo>`, `<workdir>`, `~`
 * and forward slashes.
 * @param {string} cwd
 * @param {string} [repoRoot]
 * @returns {string}
 */
function relativizeCwd(cwd, repoRoot = "") {
  const raw = String(cwd || "").trim();
  if (!raw) return "";
  let out = relativizeForTelemetry(raw, repoRoot).replace(/\\/g, "/");
  if (out.length > 1 && out !== "~/") out = out.replace(/\/+$/, "");
  out = redactSecrets(out);
  if (out.length > CMD_MAX) out = out.slice(0, CMD_MAX);
  return out;
}

/**
 * Relativize paths, compact data heredoc bodies (`‹heredoc: N líneas›`), redact secrets,
 * collapse whitespace, and bound length to `CMD_MAX`.
 * Order is strictly: relativize -> compact data heredocs -> redactSecrets -> normalize whitespace -> truncate.
 * Returns `{ cmd, cmdLen }` where `cmdLen` is the pre-truncation length.
 * @param {string} raw
 * @param {string} [repoRoot]
 * @returns {{ cmd: string, cmdLen: number }}
 */
export function prepareCmd(raw, repoRoot = "") {
  let s = relativizeForTelemetry(String(raw || ""), repoRoot);
  s = compactDataHeredocs(s);
  s = redactSecrets(s);
  s = s.replace(/\s+/g, " ").trim();
  const cmdLen = s.length;
  const cmd = s.length > CMD_MAX ? s.slice(0, CMD_MAX) : s;
  return { cmd, cmdLen };
}

/**
 * Relativize paths, compact data heredocs, redact secrets, and bound the length of a command/path string.
 * @param {string} raw
 * @param {string} [repoRoot]
 * @returns {string}
 */
export function redactCmd(raw, repoRoot = "") {
  return prepareCmd(raw, repoRoot).cmd;
}

/**
 * Resolve a stable session id from the raw hook payload across runtimes,
 * falling back to an env override or "unknown".
 * @param {object} raw
 * @returns {string}
 */
export function resolveSession(raw) {
  const candidate =
    raw?.session_id ??
    raw?.sessionId ??
    raw?.conversationId ??
    raw?.session?.id ??
    raw?.input?.session_id ??
    raw?.input?.sessionID ??
    process.env.HARNESS_SESSION_ID;
  return candidate ? String(candidate) : "unknown";
}

function assistantModel(line) {
  if (!/"type"\s*:\s*"assistant"/.test(line)) return "";
  let model = "";
  try {
    model = JSON.parse(line)?.message?.model || "";
  } catch {
    // Line cut at the byte limit: take the field straight from the text.
    model = /"model"\s*:\s*"([^"]{1,100})"/.exec(line)?.[1] || "";
  }
  return typeof model === "string" ? model.trim().slice(0, 100) : "";
}

/**
 * Model of a Claude Code session: `message.model` of the first `"type":"assistant"` line within the first
 * TRANSCRIPT_HEAD_BYTES of the transcript, else of the last one within its last TRANSCRIPT_HEAD_BYTES (GOZS-1130:
 * the Multica brief pushes the first assistant line past 64 KB). Never reads more than 2 × maxBytes, whatever the
 * size. Empty string when absent or unreadable.
 * @param {string} transcriptPath
 * @param {number} [maxBytes]
 * @returns {string}
 */
export function readTranscriptModel(transcriptPath, maxBytes = TRANSCRIPT_HEAD_BYTES) {
  if (!transcriptPath) return "";
  let fd = null;
  try {
    fd = openSync(transcriptPath, "r");
    const buf = Buffer.alloc(maxBytes);
    const n = readSync(fd, buf, 0, maxBytes, 0);
    for (const line of buf.subarray(0, n).toString("utf8").split("\n")) {
      const model = assistantModel(line);
      if (model) return model;
    }
    const size = fstatSync(fd).size;
    if (size > n) {
      const start = Math.max(n, size - maxBytes);
      const t = readSync(fd, buf, 0, size - start, start);
      const lines = buf.subarray(0, t).toString("utf8").split("\n");
      for (let i = lines.length - 1; i >= 0; i--) {
        const model = assistantModel(lines[i]);
        if (model) return model;
      }
    }
  } catch {
    // Missing or unreadable transcript: no model.
  } finally {
    if (fd !== null) closeSync(fd);
  }
  return "";
}

/**
 * Model for a telemetry event: normalized.model (runtime payload or env), else for Claude Code the transcript head,
 * cached once per session in `<telemetry dir>/model-<session>.txt` (the "initial model" of the session).
 * @param {object} normalized
 * @param {string} dir telemetry directory
 * @returns {string}
 */
export function resolveEventModel(normalized, dir) {
  if (normalized?.model) return String(normalized.model);
  const transcript = normalized?.raw?.transcript_path;
  if (normalized?.runtime !== "claude-code" || typeof transcript !== "string" || !transcript) return "";
  const session = resolveSession(normalized?.raw);
  if (session === "unknown") return readTranscriptModel(transcript);
  const marker = path.join(dir, `model-${session.replace(/[^\w.-]/g, "_").slice(0, 120)}.txt`);
  try {
    const cached = readFileSync(marker, "utf8").trim();
    if (cached) return cached;
  } catch {
    // Not cached yet.
  }
  const model = readTranscriptModel(transcript);
  if (model) {
    try {
      writeFileSync(marker, model, { flag: "wx" });
    } catch {
      // Another call cached it first, or the dir is read-only: the value read is still valid.
    }
  }
  return model;
}

// Git common dir per repoRoot, resolved once per process (null when not a git repo).
const commonDirs = new Map();

/**
 * Resolve the telemetry directory: HARNESS_TELEMETRY_DIR, else
 * `$(git rev-parse --git-common-dir)/harness/telemetry` (shared by all worktrees
 * of a clone, survives worktree deletion), else <repoRoot>/.harness/telemetry.
 * @param {string} [repoRoot]
 * @returns {string}
 */
export function resolveTelemetryDir(repoRoot = process.cwd()) {
  if (process.env.HARNESS_TELEMETRY_DIR) return process.env.HARNESS_TELEMETRY_DIR;
  if (!commonDirs.has(repoRoot)) {
    let dir = null;
    try {
      const out = execFileSync("git", ["rev-parse", "--git-common-dir"], {
        cwd: repoRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 2000,
      }).trim();
      if (out) dir = path.resolve(repoRoot, out);
    } catch {
      // Not a git repo (or git unavailable): use the in-repo fallback.
    }
    commonDirs.set(repoRoot, dir);
  }
  const commonDir = commonDirs.get(repoRoot);
  return commonDir
    ? path.join(commonDir, "harness", "telemetry")
    : path.join(repoRoot, ".harness", "telemetry");
}

/**
 * Build a telemetry event from a normalized call and the guard result.
 * Preserves existing fields and adds optional fidelity/post fields only when present.
 * @param {object} normalized Output of normalize()
 * @param {object} result Output of evaluateRules()
 * @param {Date | { now?: Date, repoRoot?: string }} [nowOrOptions]
 * @param {{ repoRoot?: string }} [maybeOptions]
 * @returns {object}
 */
export function buildEvent(normalized, result, nowOrOptions = new Date(), maybeOptions = {}) {
  let now = new Date();
  let repoRoot = "";
  if (nowOrOptions instanceof Date) {
    now = nowOrOptions;
    repoRoot = maybeOptions?.repoRoot || "";
  } else if (nowOrOptions && typeof nowOrOptions === "object") {
    now = nowOrOptions.now instanceof Date ? nowOrOptions.now : new Date();
    repoRoot = nowOrOptions.repoRoot || "";
  }

  const kind = normalized?.kind || "";
  let cmd = "";
  let cmdLen = null;
  if (kind === "search") {
    const pat = redactSecrets(
      relativizeForTelemetry(String(normalized?.pattern || "").replace(/\s+/g, " ").trim(), repoRoot),
    );
    const rawPath = String(normalized?.filePath || "").replace(/\s+/g, " ").trim();
    const relPath = rawPath ? redactSecrets(relativizeFilePath(rawPath, repoRoot)) : "";
    cmd = relPath ? (pat ? `${pat} ${relPath}` : relPath) : pat;
    if (cmd.length > CMD_MAX) cmd = cmd.slice(0, CMD_MAX);
  } else if (kind === "read" || kind === "write") {
    const rawPath = normalized?.targetPath || normalized?.filePath || "";
    let relPath = relativizeFilePath(String(rawPath).replace(/\s+/g, " ").trim(), repoRoot);
    relPath = redactSecrets(relPath);
    if (relPath.length > CMD_MAX) relPath = relPath.slice(0, CMD_MAX);
    cmd = relPath;
  } else if (kind === "skill") {
    cmd = String(normalized?.skill || "").slice(0, CMD_MAX);
  } else {
    const prepared = prepareCmd(normalized?.command || normalized?.targetPath || normalized?.filePath || "", repoRoot);
    cmd = prepared.cmd;
    if (kind === "shell") cmdLen = prepared.cmdLen;
  }

  const event = {
    v: TELEMETRY_SCHEMA,
    ts: now.toISOString(),
    session: resolveSession(normalized?.raw),
    runtime: normalized?.runtime || "",
    phase: normalized?.phase || "",
    kind,
    tool: normalized?.tool || "",
    decision: result?.allowed === false ? "block" : result?.observe === true ? "observe" : "allow",
    rule: result?.ruleId || null,
    inject: result?.inject === true,
    cmd,
  };
  // GOZS-1130: Antigravity PostToolUse must answer {} (core/runtimes/antigravity.json "post": "unsupported"), so a
  // post injection is never delivered there: count only what the runtime receives.
  const isPostPhase = normalized?.phase === "post" || normalized?.phase === "result";
  if (isPostPhase && normalized?.runtime === "antigravity") event.inject = false;
  if (cmdLen !== null) event.cmdLen = cmdLen;
  // Calibration runs (HARNESS_CALIB=1) are marked so the aggregators can leave them out.
  if (process.env.HARNESS_CALIB === "1") event.calib = true;
  // Provenance (L-003 #6, optional v3 field): only when the model is known.
  if (normalized?.model) event.model = String(normalized.model).slice(0, 100);
  // Observe-mode hits (v3-compatible optional field): rules seen but not acted on in this call.
  if (Array.isArray(result?.observed) && result.observed.length) event.observed = result.observed.slice(0, 8);
  // v4: attribution on every event; what the agent was told and what tripped the rule on blocks.
  if (repoRoot) {
    const { branch, issue } = branchInfo(repoRoot);
    if (branch) event.branch = branch.slice(0, 120);
    if (issue) event.issue = issue;
  }
  if (result?.allowed === false && result?.reason) {
    event.reason = redactSecrets(relativizeForTelemetry(String(result.reason).replace(/\s+/g, " ").trim(), repoRoot)).slice(0, REASON_MAX);
  }
  if (result?.matchDetail && (result?.allowed === false || result?.observe === true || result?.inject === true)) {
    event.match = redactSecrets(relativizeForTelemetry(String(result.matchDetail).replace(/\s+/g, " ").trim(), repoRoot)).slice(0, MATCH_MAX);
  }
  // shell.redundant-cd applied (L-003 #7): the command ran without its redundant `cd <dir>` prefix.
  if (result?.allowed !== false && result?.rewrite) event.rewrite = true;

  const isPost = normalized?.phase === "post" || normalized?.phase === "result";
  if (!isPost && kind === "shell" && normalized?.command) {
    try {
      const nr = classifyNativeRead(normalized.command, repoRoot || "<repo>", normalized?.cwd || repoRoot || "<repo>");
      if (nr === "read" || nr === "edit") event.nr = nr;
    } catch {}
  }

  if (kind === "read") {
    if (typeof normalized?.startLine === "number") event.start = normalized.startLine;
    if (typeof normalized?.limit === "number") event.limit = normalized.limit;
    if (typeof normalized?.isBounded === "boolean") event.bounded = normalized.isBounded;
  }

  const rawCwd =
    normalized?.cwd ||
    (normalized?.runtime === "antigravity"
      ? normalized?.raw?.workspacePaths?.[0] || normalized?.raw?.cwd
      : normalized?.raw?.cwd) ||
    "";
  const cwd = relativizeCwd(rawCwd, repoRoot);
  if (cwd) event.cwd = cwd;

  const callId =
    normalized?.toolUseId ||
    normalized?.raw?.tool_use_id ||
    normalized?.raw?.toolCall?.id ||
    normalized?.raw?.input?.callID ||
    "";
  if (callId) event.id = String(callId);

  if (isPost) {
    if (typeof normalized?.ok === "boolean") {
      event.ok = normalized.ok;
    } else {
      event.ok = true;
    }
    if (result?.cwdLost === true || (kind === "shell" && isCwdLostOutput(normalized?.output))) {
      event.cwdLost = true;
    }
    // GOZS-1130: size of what the tool returned to the model (UTF-8 bytes), when the runtime sends it.
    if (typeof normalized?.output === "string" && normalized.output) event.outBytes = Buffer.byteLength(normalized.output, "utf8");
  }

  return event;
}

/**
 * GOZS-1130: one `phase: "session-start"` event per SessionStart delivery (not a tool call; the aggregators keep it
 * out of the action stream). `repoResolved`: SessionStart itself found the repo; `deferred`: the context reached the
 * agent on its first tool call / invocation inside the repo instead; `chars`: injected length (0 = nothing sent).
 * Best-effort, honours HARNESS_TELEMETRY=0.
 * @param {string} repoRoot
 * @param {{ runtime: string, session: string, repoResolved: boolean, deferred: boolean, chars: number, model?: string, dir?: string, now?: Date }} info
 */
export function recordSessionStart(repoRoot, info) {
  try {
    if (process.env.HARNESS_TELEMETRY === "0") return;
    const dir = info.dir || resolveTelemetryDir(repoRoot || process.cwd());
    mkdirSync(dir, { recursive: true });
    const event = {
      v: TELEMETRY_SCHEMA,
      ts: (info.now instanceof Date ? info.now : new Date()).toISOString(),
      session: String(info.session || "unknown"),
      runtime: String(info.runtime || ""),
      phase: "session-start",
      kind: "session",
      tool: "SessionStart",
      decision: "allow",
      rule: null,
      inject: info.chars > 0,
      cmd: "",
      repoResolved: info.repoResolved === true,
      deferred: info.deferred === true,
      chars: Number(info.chars) || 0,
    };
    if (info.model) event.model = String(info.model).slice(0, 100);
    if (process.env.HARNESS_CALIB === "1") event.calib = true;
    appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify(event) + "\n");
  } catch {
    // Telemetry is best-effort.
  }
}

/**
 * One `kind: "session"` event that is not a tool call (the aggregators keep these phases out of the action
 * stream). Best-effort, honours HARNESS_TELEMETRY=0.
 */
function recordSessionPhase(repoRoot, phase, tool, info, extra) {
  try {
    if (process.env.HARNESS_TELEMETRY === "0") return;
    const dir = info.dir || resolveTelemetryDir(repoRoot || process.cwd());
    mkdirSync(dir, { recursive: true });
    const event = {
      v: TELEMETRY_SCHEMA,
      ts: (info.now instanceof Date ? info.now : new Date()).toISOString(),
      session: String(info.session || "unknown"),
      runtime: String(info.runtime || ""),
      phase,
      kind: "session",
      tool,
      decision: "allow",
      rule: null,
      cmd: "",
      ...extra,
    };
    if (repoRoot) {
      const { branch, issue } = branchInfo(repoRoot);
      if (branch) event.branch = branch.slice(0, 120);
      if (issue) event.issue = issue;
    }
    if (process.env.HARNESS_CALIB === "1") event.calib = true;
    appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify(event) + "\n");
  } catch {
    // Telemetry is best-effort.
  }
}

/**
 * L-004: one `phase: "resume"` event per run of harness-resume.mjs (a relay or a fresh session picking the work
 * up). `chars`: size of what the agent received; `progress`: `.harness/progress.md` was there; `gate`: state of
 * the last gate ("ok" | "failed" | "none"); `ahead`/`dirty`: commits over the base and files changed.
 * @param {string} repoRoot
 * @param {{ runtime?: string, session?: string, chars: number, progress: boolean, gate: string, ahead: number, dirty: number, dir?: string, now?: Date }} info
 */
export function recordResume(repoRoot, info) {
  recordSessionPhase(repoRoot, "resume", "harness-resume", info, {
    chars: Number(info.chars) || 0,
    progress: info.progress === true,
    gate: String(info.gate || "none"),
    ahead: Number(info.ahead) || 0,
    dirty: Number(info.dirty) || 0,
  });
}

/**
 * L-004: one `phase: "quota-hit"` event when a session ended on a provider limit (passive: nothing reads it to
 * act). `limit`: "usage" | "rate" | "quota"; never the provider's message.
 * @param {string} repoRoot
 * @param {{ runtime?: string, session?: string, limit: string, hook?: string, dir?: string, now?: Date }} info
 */
export function recordQuotaHit(repoRoot, info) {
  recordSessionPhase(repoRoot, "quota-hit", String(info.hook || "Stop"), info, { limit: String(info.limit || "quota").slice(0, 20) });
}

/**
 * GOZS-1162: one `phase: "stop-tests"` event per real run of the Stop/TaskCompleted hook (harness-stop-tests.mjs).
 * Not a tool call: the aggregators leave it out of duration, TTFE and C4 (L-003). `blocked`: exit 2 sent the agent
 * back. Best-effort, honours HARNESS_TELEMETRY=0.
 * @param {string} repoRoot
 * @param {{ runtime: string, session?: string, hook: string, files: number, durationMs: number, blocked: boolean, dir?: string, now?: Date }} info
 */
export function recordStopTests(repoRoot, info) {
  try {
    if (process.env.HARNESS_TELEMETRY === "0") return;
    const dir = info.dir || resolveTelemetryDir(repoRoot || process.cwd());
    mkdirSync(dir, { recursive: true });
    const event = {
      v: TELEMETRY_SCHEMA,
      ts: (info.now instanceof Date ? info.now : new Date()).toISOString(),
      session: String(info.session || "unknown"),
      runtime: String(info.runtime || ""),
      phase: "stop-tests",
      kind: "session",
      tool: String(info.hook || "Stop"),
      decision: "allow",
      rule: null,
      cmd: "",
      files: Number(info.files) || 0,
      duration_ms: Number(info.durationMs) || 0,
      blocked: info.blocked === true,
    };
    if (process.env.HARNESS_CALIB === "1") event.calib = true;
    appendFileSync(path.join(dir, "events.jsonl"), JSON.stringify(event) + "\n");
  } catch {
    // Telemetry is best-effort.
  }
}

/**
 * L-004: keep the checkout's last LAST_ACTIONS_MAX actions in <repo>/.harness/last-actions.jsonl so the next
 * session (or another runtime taking over) can see where this one stopped without exploring. Only finished
 * writes and shell calls; only in a repo run by the harness (it has harness/project.json, so `.harness/` is
 * ignored there). recordEvent() skips it when the telemetry dir is redirected (HARNESS_TELEMETRY_DIR or
 * options.dir): that is a test or a probe run. Atomic replace; a lost line under concurrent calls is acceptable.
 * @returns {boolean} true when a line was written
 */
export function appendLastAction(repoRoot, event) {
  try {
    if (!repoRoot || !event) return false;
    if (event.phase !== "post" && event.phase !== "result") return false;
    if (event.kind !== "write" && event.kind !== "shell") return false;
    if (!existsSync(path.join(repoRoot, "harness", "project.json"))) return false;
    const dir = path.join(repoRoot, ".harness");
    const file = path.join(dir, LAST_ACTIONS_FILE);
    let lines = [];
    try {
      lines = readFileSync(file, "utf8").split("\n").filter(Boolean);
    } catch {
      // first action in this checkout
    }
    const cmd = String(event.cmd || "").replace(/\s+/g, " ").trim();
    lines.push(
      JSON.stringify({
        ts: event.ts,
        runtime: event.runtime,
        tool: event.tool,
        cmd_short: cmd.length > LAST_ACTION_CMD_MAX ? `${cmd.slice(0, LAST_ACTION_CMD_MAX - 1)}…` : cmd,
        ok: event.ok !== false,
      }),
    );
    mkdirSync(dir, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, lines.slice(-LAST_ACTIONS_MAX).join("\n") + "\n");
    renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}

/**
 * Build a dedicated circuit-breaker telemetry event (`guard.circuit-breaker`).
 * Emits `decision: "observe"` in observe mode with concrete alternative suggestion.
 */
export function buildCircuitBreakerEvent(normalized, circuitBreaker, nowOrOptions = new Date(), maybeOptions = {}) {
  const base = buildEvent(
    normalized,
    {
      allowed: circuitBreaker?.mode === "observe",
      observe: circuitBreaker?.mode === "observe",
      ruleId: "guard.circuit-breaker",
      inject: false,
      observed: circuitBreaker?.mode === "observe" ? ["guard.circuit-breaker"] : undefined,
    },
    nowOrOptions,
    maybeOptions,
  );
  if (circuitBreaker?.blockedRule) base.blockedRule = circuitBreaker.blockedRule;
  if (typeof circuitBreaker?.count === "number") base.count = circuitBreaker.count;
  if (circuitBreaker?.suggestion) base.suggestion = redactSecrets(String(circuitBreaker.suggestion)).slice(0, CMD_MAX);
  return base;
}

/**
 * Append a telemetry event for a guard invocation. Both pre-phase and post-phase
 * calls are always recorded (pre for actions/blocks, post for duration and ok).
 * Best-effort: any failure is swallowed so telemetry can never break the guard.
 * @param {object} normalized
 * @param {object} result
 * @param {{ repoRoot?: string, dir?: string, now?: Date }} [options]
 */
export function recordEvent(normalized, result, options = {}) {
  try {
    if (process.env.HARNESS_TELEMETRY === "0") return;

    const repoRoot = options.repoRoot || "";
    const dir = options.dir || resolveTelemetryDir(repoRoot || process.cwd());

    mkdirSync(dir, { recursive: true });
    const model = resolveEventModel(normalized, dir);
    if (model && model !== normalized?.model) normalized = { ...normalized, model };
    const event = buildEvent(normalized, result, { now: options.now, repoRoot });
    // v4: cumulative session tokens, on post events only (one incremental transcript read per call).
    if ((event.phase === "post" || event.phase === "result") && normalized?.runtime === "claude-code") {
      const tok = readSessionUsage({
        transcriptPath: normalized?.raw?.transcript_path,
        stateDir: dir,
        session: event.session,
      });
      if (tok) event.tok = tok;
    }
    const hasCb = Boolean(result?.circuitBreaker?.triggered);
    if (hasCb && result.circuitBreaker.mode === "observe" && Array.isArray(event.observed)) {
      // Avoid double counting in telemetry-deep observeHits(): the dedicated event below carries the hit.
      const remaining = event.observed.filter((id) => id !== "guard.circuit-breaker");
      if (remaining.length > 0) event.observed = remaining;
      else delete event.observed;
    }
    const lines = [JSON.stringify(event)];
    if (hasCb) {
      const cbEvent = buildCircuitBreakerEvent(normalized, result.circuitBreaker, { now: options.now, repoRoot });
      lines.push(JSON.stringify(cbEvent));
    }
    appendFileSync(path.join(dir, "events.jsonl"), lines.join("\n") + "\n");
    // Only a real session leaves its trail: a redirected telemetry dir (tests, probe candidates) is not the
    // agent's own work, and its calls must not show up in the next session's handoff.
    if (!options.dir && !process.env.HARNESS_TELEMETRY_DIR) appendLastAction(repoRoot, event);
  } catch {
    // Telemetry is best-effort; never surface errors into the guard.
  }
}

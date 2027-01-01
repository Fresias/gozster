/**
 * guard-core.mjs
 * Core evaluation engine for the harness guard (D6).
 * Single shared implementation used by guard-cli.mjs, guard.sh (shim),
 * and OpenCode plugins.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { normalize } from "./normalize.mjs";
import {
  extractPsHereStringSubstitutions,
  extractPsVarHereStringInvocations,
  extractStdinInterpreterInvocations,
  inlineHeredocSubstitutions,
  parseHeredocs,
  skipCommandWrappers,
} from "./heredoc.mjs";
import { resolveSession, resolveTelemetryDir } from "./telemetry.mjs";
import { readSessionUsage } from "./session-usage.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Cache of loaded rules keyed by repoRoot. */
const rulesCache = new Map();

/** Find repository root walking up from a starting directory. */
export function findRepoRoot(startDir = process.cwd()) {
  let curr = path.resolve(startDir);
  while (true) {
    if (
      existsSync(path.join(curr, ".git")) ||
      existsSync(path.join(curr, "harness", "harness.json")) ||
      existsSync(path.join(curr, "package.json"))
    ) {
      return curr;
    }
    const parent = path.dirname(curr);
    if (parent === curr) break;
    curr = parent;
  }
  return path.resolve(here, "../../..");
}

/**
 * Closed allowlist of rules that may run in `mode: "observe"` or be switched off with `mode: "off"`.
 * Fail-closed: any rule outside this list (present or future) stays `enforce`,
 * and `harness-render.mjs --check` rejects `mode: "observe"` / `"off"` on it.
 * Entries ending in `.*` match the whole family.
 */
export const OBSERVE_ALLOWED_RULES = Object.freeze([
  "remediate.*",
  "multica.comment-bounded",
  "multica.issue-bounded",
  "multica.search-bounded",
  "read.oversize",
  "shell.oversize-cat",
  "shell.cat-lockfile",
  "shell.polling",
  "db.migration-test-reminder",
  "post.outside-scope",
  "multica.prefer-ctx",
  "shell.native-read",
  "gh.prefer-pr-status",
  "shell.redundant-cd",
  "guard.circuit-breaker",
  "shell.premature-full-test",
  // L-005: efficiency rules, switchable (enforce | observe | off) from rules.local.json.
  "multica.prefer-until",
  "gh.pr-checkout-detach",
  "gh.prefer-pr-checks",
  // GOZS-1834: multica-post as the one way to comment (enforce by default).
  "multica.post-required",
  // GOZS-1129: the 6 caveat-8 security rules were promoted to enforce and left this list (fail-closed).
]);

/** True when `ruleId` belongs to the closed observe allowlist (`OBSERVE_ALLOWED_RULES`). */
export function isObserveAllowed(ruleId) {
  const id = String(ruleId || "");
  if (!id) return false;
  return OBSERVE_ALLOWED_RULES.some((p) => (p.endsWith(".*") ? id.startsWith(p.slice(0, -1)) : id === p));
}

/** Rules that declare `mode: "observe"` or `"off"` outside `OBSERVE_ALLOWED_RULES` (ignored by the guard; fail-closed to `enforce`). */
export function observeViolations(rules) {
  return (Array.isArray(rules) ? rules : [])
    .filter((r) => r && (r.mode === "observe" || r.mode === "off") && !isObserveAllowed(r.id))
    .map((r) => r.id || "(sin id)");
}

/**
 * Effective mode of a rule id: `observe` (hit recorded, never acts) or `off` (never evaluated, nothing recorded)
 * only when declared AND in `OBSERVE_ALLOWED_RULES`; `enforce` otherwise.
 */
export function ruleMode(ruleId, rules) {
  if (!ruleId || !isObserveAllowed(ruleId)) return "enforce";
  const rule = (Array.isArray(rules) ? rules : []).find((r) => r && r.id === ruleId);
  return rule?.mode === "observe" || rule?.mode === "off" ? rule.mode : "enforce";
}

/** Merge rule lists by `id` (later layers win, shallow merge keeps unspecified fields); id-less rules are appended. */
export function mergeRulesById(...layers) {
  const byId = new Map();
  const anonymous = [];
  for (const layer of layers) {
    for (const rule of Array.isArray(layer) ? layer : []) {
      if (!rule || typeof rule !== "object") continue;
      if (typeof rule.id !== "string" || !rule.id) {
        anonymous.push(rule);
        continue;
      }
      byId.set(rule.id, byId.has(rule.id) ? { ...byId.get(rule.id), ...rule } : rule);
    }
  }
  return [...byId.values(), ...anonymous];
}

/**
 * Load all rule definitions from core, adapters, and local overlay, merged by `id`
 * with precedence `local > adapter > core`.
 */
export function loadRules(options = {}) {
  const repoRoot = options.repoRoot || findRepoRoot();
  if (options.rules) return options.rules;
  if (rulesCache.has(repoRoot)) return rulesCache.get(repoRoot);

  const coreRules = [];
  const adapterRules = [];
  const localRules = [];

  // 1. Core rules
  const coreRulesPath = path.join(here, "rules.json");
  if (existsSync(coreRulesPath)) {
    try {
      const data = JSON.parse(readFileSync(coreRulesPath, "utf8"));
      if (Array.isArray(data)) coreRules.push(...data);
    } catch {}
  }

  // 2. Adapter rules
  const adaptersDir = path.resolve(here, "../..", "adapters");
  if (existsSync(adaptersDir)) {
    try {
      for (const entry of readdirSync(adaptersDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const adapterPath = path.join(adaptersDir, entry.name, "rules.json");
          if (existsSync(adapterPath)) {
            const data = JSON.parse(readFileSync(adapterPath, "utf8"));
            if (Array.isArray(data)) adapterRules.push(...data);
          }
        }
      }
    } catch {}
  }

  // 3. Local overlay rules
  const localRulesPath = path.join(repoRoot, "harness", "rules.local.json");
  if (existsSync(localRulesPath)) {
    try {
      const data = JSON.parse(readFileSync(localRulesPath, "utf8"));
      if (Array.isArray(data)) localRules.push(...data);
    } catch {}
  }

  const merged = mergeRulesById(coreRules, adapterRules, localRules);
  rulesCache.set(repoRoot, merged);
  return merged;
}

/** Rule ids skipped while re-evaluating past an `observe` hit (set only inside evaluateRules). */
let observeSkip = new Set();

/** Rule ids switched off with `mode: "off"` (allowlisted only; set only inside evaluateRules). */
let offSkip = new Set();

/** True when `ruleId` is being observed in this evaluation or is switched off, so its check must fall through. */
function skipped(ruleId) {
  return observeSkip.has(ruleId) || offSkip.has(ruleId);
}

/** Optional `forbidden_reads` list from harness/project.json (dirs end with "/"). */
function loadForbiddenReads(repoRoot) {
  try {
    const cfg = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    return Array.isArray(cfg.forbidden_reads) ? cfg.forbidden_reads : [];
  } catch {
    return [];
  }
}

/** User credential stores (ssh, aws, gpg, gh, supabase CLI, git/netrc); separators normalized to "/" (GOZS-1166). */
const CREDENTIAL_PATH_RE = /\/(\.ssh|\.aws|\.gnupg|\.supabase|\.config\/gh|GitHub CLI|\.git-credentials|\.netrc|_netrc)\//i;

/** Check sensitive file path for leaks and bloatware. */
function checkSensitivePath(filePath, repoRoot) {
  if (!filePath) return null;
  const base = path.basename(filePath);

  if (base === "package-lock.json") {
    return {
      allowed: false,
      ruleId: "fs.bloatware",
      reason:
        "Reading package-lock.json is forbidden (huge, low-signal). Use rg/Grep for the specific dependency.",
    };
  }

  if (base.startsWith(".env")) {
    const allowed = [".env.example", ".env.sample", ".env.template"];
    if (!allowed.includes(base)) {
      return {
        allowed: false,
        ruleId: "fs.env-leak",
        reason:
          "Reading env files is forbidden (may contain secrets). Only .env.example/.sample/.template are allowed.",
      };
    }
  }

  const norm = "/" + filePath.replace(/\\/g, "/");
  const forbidden = loadForbiddenReads(repoRoot).some((entry) =>
    entry.endsWith("/") ? norm.includes("/" + entry) : norm.endsWith("/" + entry),
  );
  if (/\.(pem|key)$/i.test(base) || forbidden || CREDENTIAL_PATH_RE.test(norm + "/")) {
    return {
      allowed: false,
      ruleId: "read.sensitive",
      reason:
        "Reading key/certificate files (*.pem, *.key), user credential stores (~/.ssh, ~/.aws, gh, ~/.supabase, .git-credentials, .netrc) or paths listed in forbidden_reads is forbidden.",
    };
  }

  return null;
}

/**
 * GOZS-1896 (`shell.env-leak`): value of a free-text flag (`--lesson`, `--title`, `--message`, `--body`, `--note`,
 * `--description`, `--content` as `--flag "…"`, `--flag '…'`, `--flag=…` or `--flag valor`; `-m` only quoted).
 * A double-quoted value with `$(` or a backtick is kept: it runs a command, it is not prose.
 */
const FREE_TEXT_FLAG_VALUE_RE =
  /(^|\s)(--(?:lesson|title|message|body|note|description|content)(?:\s+|=)|-m\s+)(?:"(?:[^"\\$`]|\\.|\$(?!\())*"|'[^']*'|(?<!-m\s+)[^\s;&|<>()$`"']+)/g;

/** Default line threshold of `read.oversize` / `shell.oversize-cat` when rules.json declares no `maxLines`. */
const DEFAULT_MAX_LINES = 500;

/** Max lines of one bounded read (`limit` / `EndLine - StartLine + 1`), as enforced by normalize.mjs `isBounded`. */
const BOUNDED_READ_MAX = 300;

/** `maxLines` declared on `ruleId` in the loaded rules (single source of truth: rules.json), or 500. */
function ruleMaxLines(rules, ruleId) {
  const n = Number((Array.isArray(rules) ? rules : []).find((r) => r && r.id === ruleId)?.maxLines);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_LINES;
}

const BINARY_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".bmp", ".avif", ".pdf", ".zip", ".gz", ".tgz",
  ".woff", ".woff2", ".ttf", ".otf", ".eot", ".mp3", ".mp4", ".webm", ".wav", ".ogg", ".wasm", ".exe", ".dll",
]);

/** True for binary files: known binary extension or a NUL byte in the first 8 KB (their `0x0A` are not lines). */
function isBinaryFile(fullPath) {
  if (BINARY_EXTENSIONS.has(path.extname(fullPath).toLowerCase())) return true;
  try {
    return readFileSync(fullPath).subarray(0, 8192).includes(0);
  } catch {
    return false;
  }
}

/** Count lines in a file efficiently. */
function countLines(fullPath) {
  try {
    const stat = statSync(fullPath);
    if (!stat.isFile()) return 0;
    const buf = readFileSync(fullPath);
    let lines = 0;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] === 10) lines++;
    }
    // If the file doesn't end with a newline but has content, count last line
    if (buf.length > 0 && buf[buf.length - 1] !== 10) lines++;
    return lines;
  } catch {
    return 0;
  }
}

/** Format runtime-specific read.oversize message with relative path and exact line count. */
function formatOversizeReason(displayPath, lines, runtime, max = DEFAULT_MAX_LINES) {
  const per = BOUNDED_READ_MAX;
  if (runtime === "antigravity") {
    return `\`${displayPath}\` tiene ${lines} líneas (> ${max}). Usá \`read_file\` con \`StartLine\` y \`EndLine\` (máximo ${per}, rango inclusivo; recomendado 200) o buscá con contexto: \`rg -n -C 20 <patrón> ${displayPath}\`.`;
  }
  if (runtime === "claude-code") {
    return `\`${displayPath}\` tiene ${lines} líneas (> ${max}). Usá \`Read\` con \`offset\` y \`limit\` (máximo ${per}; recomendado 200) o buscá primero con \`Grep\`.`;
  }
  return `\`${displayPath}\` tiene ${lines} líneas (> ${max}). Usá una lectura acotada por rango de líneas (máximo ${per}; recomendado 200) o buscá primero con contexto: \`rg -n -C 20 <patrón> ${displayPath}\`.`;
}

/** Evaluate native search requests (Grep/Glob): allowed unless targeting a sensitive path. */
function evaluateSearch(call, repoRoot) {
  const target = call.filePath || "";
  if (!target) return { allowed: true };

  if (isInstalledGuardPath(target)) {
    return {
      allowed: false,
      ruleId: "read.guard-installed",
      reason:
        "La copia instalada del guard no se lee ni se modifica. El código fuente está en harness-kit/core/guard/ del repo.",
    };
  }

  const sensitive = checkSensitivePath(target, repoRoot);
  if (sensitive && (sensitive.ruleId === "fs.env-leak" || sensitive.ruleId === "read.sensitive")) {
    return sensitive;
  }

  return { allowed: true };
}

/** Evaluate read requests. */
function evaluateRead(call, options, repoRoot) {
  if (isInstalledGuardPath(call.filePath)) {
    return {
      allowed: false,
      ruleId: "read.guard-installed",
      reason:
        "La copia instalada del guard no se lee ni se modifica. El código fuente está en harness-kit/core/guard/ del repo.",
    };
  }

  const sensitive = checkSensitivePath(call.filePath, repoRoot);
  if (sensitive) return sensitive;

  if (call.filePath) {
    const resolved = path.isAbsolute(call.filePath)
      ? call.filePath
      : path.resolve(repoRoot, call.filePath);

    if (existsSync(resolved) && !call.isBounded && !skipped("read.oversize") && !isBinaryFile(resolved)) {
      const max = ruleMaxLines(loadRules({ repoRoot, rules: options.rules }), "read.oversize");
      const lines = countLines(resolved);
      if (lines > max) {
        const rel = path.relative(repoRoot, resolved).replace(/\\/g, "/");
        const displayPath =
          rel && rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel)
            ? rel
            : call.filePath.replace(/\\/g, "/");
        return {
          allowed: false,
          ruleId: "read.oversize",
          reason: formatOversizeReason(displayPath, lines, call.runtime, max),
        };
      }
    }
  }

  return { allowed: true };
}

/** Evaluate read_many requests. */
function evaluateReadMany(call, repoRoot) {
  if (Array.isArray(call.paths)) {
    for (const p of call.paths) {
      if (isInstalledGuardPath(p)) {
        return {
          allowed: false,
          ruleId: "read.guard-installed",
          reason:
            "La copia instalada del guard no se lee ni se modifica. El código fuente está en harness-kit/core/guard/ del repo.",
        };
      }
      const sensitive = checkSensitivePath(p, repoRoot);
      if (sensitive) return sensitive;
    }
  }
  return { allowed: true };
}

/**
 * Lines a `cat`/`head`/`tail` segment would print from a file over `max` lines (default 500), or 0.
 * Covers `-n N`, `-nN`, `--lines=N`, `-N`, `head -n -K` and `tail -n +N`.
 */
function oversizeCatLines(cmd, repoRoot, max = DEFAULT_MAX_LINES) {
  for (const seg of cmd.split(/[|;&\n]+/)) {
    const tokens = seg.trim().split(/\s+/).map((t) => t.replace(/^["']|["']$/g, ""));
    const bin = tokens[0];
    if (bin !== "cat" && bin !== "head" && bin !== "tail") continue;

    let count = bin === "cat" ? null : "10";
    const files = [];
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      if (/^\d*[<>]/.test(t)) {
        if (/^\d*[<>]+$/.test(t)) i++; // redirection target is not an input
        continue;
      }
      if (bin !== "cat") {
        const m = t.match(/^(?:-n|--lines=?)(.*)$/) || t.match(/^-(\d+)$/);
        if (m) {
          count = m[1] || tokens[++i] || "10";
          continue;
        }
      }
      if (t && !t.startsWith("-")) files.push(t);
    }

    for (const f of files) {
      const lines = countLines(path.isAbsolute(f) ? f : path.resolve(repoRoot, f));
      if (lines <= max) continue;
      const n = Math.abs(parseInt(count, 10)) || 0;
      let shown;
      if (count === null) shown = lines;
      else if (bin === "head" && count.startsWith("-")) shown = lines - n;
      else if (bin === "tail" && count.startsWith("+")) shown = lines - n + 1;
      else shown = Math.min(n, lines);
      if (shown > max) return shown;
    }
  }
  return 0;
}

export const gitBashWin = "C:\\Program Files\\Git\\bin\\bash.exe";

/** Bash used for harness .sh scripts: Git Bash on Windows (never WSL `bash`), plain `bash` elsewhere. */
export function resolveBash(platform = process.platform, exists = existsSync) {
  return platform === "win32" && exists(gitBashWin) ? gitBashWin : "bash";
}

/** Reuses `harness-gate.sh --verify` (single seal_valid implementation). */
function sealValid(repoRoot) {
  const script = path.join(here, "..", "scripts", "harness-gate.sh").replace(/\\/g, "/");
  const res = spawnSync(resolveBash(), [script, "--verify"], { cwd: repoRoot, encoding: "utf8" });
  return res.status === 0;
}

const SHIP_HINT = "`node harness-kit/core/scripts/harness-ship.mjs --lesson \"…\" --title \"…\" --body-file <ruta>`";

/**
 * Why `gh pr create` is blocked by pr.requires-seal (null = seal valid and body carries it).
 * Cases: no seal, seal of another commit, same commit but tree/diff changed, body without the seal block.
 */
export function sealDiagnosis(repoRoot, body, valid = sealValid(repoRoot)) {
  let seal = null;
  try {
    seal = JSON.parse(readFileSync(path.join(repoRoot, ".harness", "complete.json"), "utf8"));
  } catch {}
  if (!valid) {
    if (!seal || !seal.fingerprint) {
      return `No corriste el gate (.harness/complete.json no existe). Usá ${SHIP_HINT} (o bash harness-kit/core/scripts/harness-gate.sh).`;
    }
    const res = spawnSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
    const head = res.status === 0 ? res.stdout.trim() : "";
    const sealHead = String(seal.head || "");
    if (head && sealHead && sealHead !== head) {
      return `El sello es de ${sealHead.slice(0, 7)} y HEAD es ${head.slice(0, 7)}: hubo commits después del gate (por ejemplo, la lección). Usá ${SHIP_HINT} o volvé a correr bash harness-kit/core/scripts/harness-gate.sh.`;
    }
    return `Hay cambios sin commitear o el diff cambió desde el gate (sello de ${sealHead.slice(0, 7)} = HEAD). Commiteá y usá ${SHIP_HINT} o volvé a correr bash harness-kit/core/scripts/harness-gate.sh.`;
  }
  const fingerprint = (seal && seal.fingerprint) || "";
  if (!fingerprint || !body.includes("harness-seal:") || !body.includes(fingerprint)) {
    return "Agregá al --body-file la salida de `bash harness-kit/core/scripts/harness-gate.sh --pr-block` (harness-ship.mjs lo hace solo).";
  }
  return null;
}

/** Current git branch of the repo ("" if unknown). */
function currentBranch(repoRoot) {
  const res = spawnSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: repoRoot, encoding: "utf8" });
  return res.status === 0 ? res.stdout.trim() : "";
}

/** Agent memory files (Claude Code: ~/.claude/projects/<project>/memory/...). */
export function isAgentMemoryPath(p) {
  const raw = String(p || "").replace(/\\/g, "/");
  if (/\.\.|%2e/i.test(raw)) return false;
  const norm = path.posix.normalize(raw);
  return /(^|\/)\.claude\/projects\/[^/]+\/memory(\/.*)?$/i.test(norm);
}

/** Installed guard files (~/.claude/hooks/... or ~/.gemini/config/hooks.json). */
export function isInstalledGuardPath(p) {
  if (!p) return false;
  const raw = String(p || "").replace(/\\/g, "/");
  const norm = path.posix.normalize(raw);
  return (
    /(^|\/)\.claude\/hooks(\/|$)/i.test(norm) ||
    /(^|\/)\.gemini\/config\/hooks\.json$/i.test(norm)
  );
}

function expandHome(p) {
  const s = String(p || "");
  if (s === "~") return homedir();
  if (s.startsWith("~/") || s.startsWith("~\\")) {
    return path.join(homedir(), s.slice(2));
  }
  return s;
}

function isWindowsDrivePath(p) {
  return /^[a-zA-Z]:[/\\]/.test(String(p || ""));
}

function isPathInsideRepo(target, repoRoot) {
  const raw = String(target || "");
  if (!raw) return false;
  if (raw === "~" || raw.startsWith("~/") || raw.startsWith("~\\")) {
    const expanded = path.resolve(expandHome(raw));
    const rel = path.relative(path.resolve(repoRoot), expanded).replace(/\\/g, "/");
    return rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel) && !isWindowsDrivePath(rel);
  }
  const fwd = raw.replace(/\\/g, "/");
  if (isWindowsDrivePath(fwd) && !isWindowsDrivePath(repoRoot)) {
    return false;
  }
  const resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(repoRoot, raw);
  const rel = path.relative(path.resolve(repoRoot), resolved).replace(/\\/g, "/");
  return rel !== ".." && !rel.startsWith("../") && !path.isAbsolute(rel) && !isWindowsDrivePath(rel);
}

/** Antigravity CLI scratch/artifacts dir (~/.gemini/antigravity-cli/brain/...). */
export function isAntigravityBrainPath(p) {
  const raw = String(p || "").replace(/\\/g, "/");
  if (/\.\.|%2e/i.test(raw)) return false;
  const norm = path.posix.normalize(raw);
  return /(^|\/)\.gemini\/antigravity-cli\/brain(\/|$)/i.test(norm);
}

/** User-level Gemini/Antigravity config dir (~/.gemini/config/**). */
export function isGeminiConfigPath(p) {
  if (!p) return false;
  const raw = String(p).replace(/\\/g, "/");
  const norm = path.posix.normalize(raw);
  return /(^|\/)\.gemini\/config(\/|$)/i.test(norm) || /(^|\/)\.gemini\/config(\/|$)/i.test(raw);
}

const PROTECTED_SHELL_PATH_RE =
  /(?:(?:^|[/\\"'`\s>=:])\.git(?:[/\\"'`\s;|&>]|$)|(\.claude|\.agents|\.gemini|\.opencode)[/\\])/i;

/** Claude Code tool-results files (~/.claude/projects/<project>/tool-results/...): read-only inputs. */
export function isToolResultsPath(p) {
  const raw = String(p || "").replace(/\\/g, "/");
  if (/\.\.|%2e/i.test(raw)) return false;
  const norm = path.posix.normalize(raw);
  return /(^|\/)\.claude\/projects\/[^/]+\/tool-results(\/.*)?$/i.test(norm);
}

/**
 * Remove tool-results paths (outside quotes or as a whole quoted word) so they do not count as an
 * `argv` destination; rejects `..` and `%2e` like isAgentMemoryPath. Linear: matches start only at
 * token boundaries.
 */
function stripToolResultsPaths(cmd) {
  const s = String(cmd || "");
  if (!/tool-results/i.test(s)) return s;
  return s.replace(
    /(?:(["'])([^"'\s]*\.claude[/\\]projects[/\\][^/\\\s"']+[/\\]tool-results[/\\][^"'\s]*)\1|(?<![^\s"'<>|&;=])([^\s"'<>|&;=]*\.claude[/\\]projects[/\\][^/\\\s"'<>|&;=]+[/\\]tool-results[/\\][^\s"'<>|&;=]*))/gi,
    (match, q, pQuoted, pUnquoted) => (isToolResultsPath(pQuoted || pUnquoted) ? "" : match)
  );
}

function stripWritableAgentPaths(cmd, repoRoot) {
  let s = String(cmd || "");
  // Shortcut + token-boundary anchors keep this linear on large payloads (`gh api -f body=…`, big JSON).
  if (/\.claude[/\\]projects/i.test(s)) {
    s = s.replace(
      /(?:(["'])([^"']*\.claude[/\\]projects[/\\][^/\\]+[/\\]memory[/\\][^"']*)\1|(?<![^\s"'<>|&;=])([^\s"'<>|&;=]*\.claude[/\\]projects[/\\][^/\\\s"'<>|&;=]+[/\\]memory[/\\][^\s"'<>|&;=]*))/gi,
      (match, q, pQuoted, pUnquoted) => {
        const p = pQuoted || pUnquoted;
        if (/\.\.|%2e/i.test(p)) return match;
        const norm = path.posix.normalize(p.replace(/\\/g, "/"));
        if (!isAgentMemoryPath(norm)) return match;
        return "";
      }
    );
  }
  if (!/\.gemini[/\\]antigravity-cli/i.test(s)) return s;
  return s
    .replace(
      /(?:(["'])([^"']*\.gemini[/\\]antigravity-cli[/\\]brain[/\\][^"']*)\1|(?<![^\s"'<>|&;=])([^\s"'<>|&;=]*\.gemini[/\\]antigravity-cli[/\\]brain[/\\][^\s"'<>|&;=]*))/gi,
      (match, q, pQuoted, pUnquoted) => {
        const p = pQuoted || pUnquoted;
        if (/\.\.|%2e/i.test(p)) return match;
        if (isPathInsideRepo(p, repoRoot)) return match;
        const norm = path.posix.normalize(p.replace(/\\/g, "/"));
        if (!isAntigravityBrainPath(norm)) return match;
        return "";
      }
    );
}

function isProtectedShellTarget(rawToken) {
  let t = String(rawToken || "").trim().replace(/^["']|["']$/g, "");
  if (!t) return false;
  // Unwrap flag=value or PowerShell -Path:value (without splitting Windows drive C:\...)
  const flagAssign = t.match(/^--?[a-zA-Z][\w-]*[:=](.+)$/);
  if (flagAssign) {
    t = flagAssign[1].replace(/^["']|["']$/g, "");
  } else if (/^[a-zA-Z_]\w*=(.+)$/.test(t)) {
    t = t.slice(t.indexOf("=") + 1).replace(/^["']|["']$/g, "");
  }
  if (!t || isAgentMemoryPath(t)) return false;
  const fwd = t.replace(/\\/g, "/");
  const norm = path.posix.normalize(fwd);
  return (
    /(^|\/)\.git(\/|$)/i.test(norm) ||
    /(^|\/)\.git(\/|$)/i.test(fwd) ||
    /(^|\/)\.(claude|agents|gemini|opencode)(\/|$)/i.test(norm) ||
    /(^|\/)\.(claude|agents|gemini|opencode)\//i.test(fwd)
  );
}

function hasUnquotedProtectedRedirect(seg) {
  let quote = null;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < seg.length) {
        i++;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < seg.length) {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ">") {
      if (seg[i + 1] === ">") i++;
      let j = i + 1;
      while (j < seg.length && /\s/.test(seg[j])) j++;
      let target = "";
      let tq = null;
      while (j < seg.length) {
        const c = seg[j];
        if (tq) {
          if (tq === '"' && c === "\\" && j + 1 < seg.length) target += seg[++j];
          else if (c === tq) tq = null;
          else target += c;
        } else if (c === "'" || c === '"') {
          tq = c;
        } else if (/[\s;|&<>]/.test(c)) {
          break;
        } else {
          target += c;
        }
        j++;
      }
      if (target && isProtectedShellTarget(target)) return true;
    }
  }
  return false;
}

/**
 * Read balanced parenthesized call arguments starting at the `(` index.
 * Returns `{ inner, end }` (where `end` is the index just after `)`), or null if unclosed.
 */
function readBalancedParens(code, openIdx) {
  let depth = 0;
  let quote = null;
  let triple = false;
  for (let i = openIdx; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (triple) {
        if (code.slice(i, i + 3) === quote.repeat(3)) {
          quote = null;
          triple = false;
          i += 2;
        }
        continue;
      }
      if (ch === "\\" && quote !== "`" && i + 1 < code.length) {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if ((ch === "'" || ch === '"') && code.slice(i, i + 3) === ch.repeat(3)) {
      quote = ch;
      triple = true;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      continue;
    }
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return { inner: code.slice(openIdx + 1, i), end: i + 1 };
    }
  }
  return null;
}

/** Split top-level comma-separated arguments inside a call/list expression. */
function splitTopLevelArgs(expr) {
  const parts = [];
  let cur = "";
  let depth = 0;
  let quote = null;
  for (let i = 0; i < expr.length; i++) {
    const ch = expr[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && i + 1 < expr.length) {
        cur += expr[++i];
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
      cur += ch;
      continue;
    }
    if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      cur += ch;
      continue;
    }
    if (ch === "," && depth === 0) {
      parts.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts;
}

/** Unquote a single Python/JS string literal (`"..."`, `'...'`, `` `...` ``, with optional Python prefix). */
function unquoteCodeString(raw) {
  const s = String(raw || "").trim();
  const m = s.match(/^[rRuUbBfF]{0,2}(["'`])([\s\S]*)\1$/);
  if (!m) return null;
  const q = m[1];
  const body = m[2];
  if (q === "`") return body;
  return body.replace(/\\(["'\\nrt])/g, (_, c) => {
    if (c === "n") return "\n";
    if (c === "r") return "\r";
    if (c === "t") return "\t";
    return c;
  });
}

/** Quote a shell token when reconstructing a command from an argv array literal. */
function shellQuoteArg(arg) {
  if (/^[A-Za-z0-9_./:@%+=,-]+$/.test(arg)) return arg;
  return `'${arg.replace(/'/g, "'\\''")}'`;
}

/** Extract a shell command string from a string literal or array-of-strings literal. */
function parseShellArgExpr(expr) {
  const s = String(expr || "").trim();
  const str = unquoteCodeString(s);
  if (str !== null) return str;
  if ((s.startsWith("[") && s.endsWith("]")) || (s.startsWith("(") && s.endsWith(")"))) {
    const items = splitTopLevelArgs(s.slice(1, -1));
    const vals = [];
    for (const item of items) {
      const u = unquoteCodeString(item);
      if (u !== null) vals.push(u);
    }
    if (vals.length > 0) return vals.map(shellQuoteArg).join(" ");
  }
  return null;
}

/**
 * Extract shell commands launched from inline/stdin Python or Node code (A2b):
 * - Python: `os.system(...)`, `os.popen(...)`, `subprocess.run/call/check_call/check_output/Popen(...)`
 * - Node: `child_process.exec/execSync/execFile/execFileSync/spawn/spawnSync(...)`
 */
function extractInterpreterShellCommands(code, kind) {
  const s = String(code || "");
  const cmds = [];
  if (kind === "python") {
    const hasSubprocessImport = /\bfrom\s+subprocess\s+import\b/.test(s);
    const hasOsImport = /\bfrom\s+os\s+import\b/.test(s);
    const callRe =
      /(?<![.\w])(?:os\.(?:system|popen)|subprocess\.(?:run|call|check_call|check_output|Popen))\s*\(|(?<![.\w])(system|popen|run|call|check_call|check_output|Popen)\s*\(/g;
    let m;
    while ((m = callRe.exec(s)) !== null) {
      if (m[1]) {
        const bare = m[1];
        if ((bare === "system" || bare === "popen") && !hasOsImport) continue;
        if (bare !== "system" && bare !== "popen" && !hasSubprocessImport) continue;
      }
      const openIdx = m.index + m[0].length - 1;
      const balanced = readBalancedParens(s, openIdx);
      if (!balanced) continue;
      const args = splitTopLevelArgs(balanced.inner);
      if (!args.length) continue;
      let firstArg = args[0];
      const kwMatch = firstArg.match(/^(?:args|cmd|command)\s*=\s*([\s\S]+)$/);
      if (kwMatch) firstArg = kwMatch[1];
      const extracted = parseShellArgExpr(firstArg);
      if (extracted) cmds.push(extracted);
    }
  } else if (kind === "node") {
    const hasCpRef = /\bchild_process\b/.test(s);
    const callRe =
      /(?:(?:\b(?:child_process|cp)|require\s*\(\s*["'](?:node:)?child_process["']\s*\))\s*\.\s*(execSync|execFileSync|spawnSync|execFile|exec|spawn)|(?<![.\w])(execSync|execFileSync|spawnSync|execFile|exec|spawn))\s*\(/g;
    let m;
    while ((m = callRe.exec(s)) !== null) {
      const fnName = m[1] || m[2];
      if (m[2] && (fnName === "exec" || fnName === "execFile" || fnName === "spawn") && !hasCpRef) continue;
      const openIdx = m.index + m[0].length - 1;
      const balanced = readBalancedParens(s, openIdx);
      if (!balanced) continue;
      const args = splitTopLevelArgs(balanced.inner);
      if (!args.length) continue;
      if (fnName === "exec" || fnName === "execSync") {
        const extracted = parseShellArgExpr(args[0]);
        if (extracted) cmds.push(extracted);
      } else {
        // execFile / execFileSync / spawn / spawnSync: (file, [args], ...)
        const bin = unquoteCodeString(args[0]);
        if (bin) {
          const rest = args[1] ? parseShellArgExpr(args[1]) : "";
          cmds.push(rest ? `${shellQuoteArg(bin)} ${rest}` : shellQuoteArg(bin));
        }
      }
    }
  }
  return cmds;
}

const DANGEROUS_PY_MODULES = new Set([
  "os",
  "subprocess",
  "shutil",
  "pty",
  "posix",
  "nt",
  "importlib",
  "builtins",
  "ctypes",
]);

/** Strip comments outside string literals in Python or JS/Node inline scripts. */
function stripInterpreterComments(code, kind) {
  const s = String(code || "");
  let out = "";
  let quote = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote) {
      if (quote === "'''" || quote === '"""') {
        if (s.slice(i, i + 3) === quote) {
          out += quote;
          i += 2;
          quote = null;
          continue;
        }
        if (ch === "\\" && i + 1 < s.length) {
          out += ch + s[++i];
          continue;
        }
        out += ch;
        continue;
      }
      if (ch === "\\" && i + 1 < s.length) {
        out += ch + s[++i];
        continue;
      }
      if (ch === quote) quote = null;
      out += ch;
      continue;
    }
    if (kind === "python") {
      if (s.slice(i, i + 3) === "'''" || s.slice(i, i + 3) === '"""') {
        quote = s.slice(i, i + 3);
        out += quote;
        i += 2;
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
        out += ch;
        continue;
      }
      if (ch === "#") {
        while (i < s.length && s[i] !== "\n") i++;
        if (i < s.length) out += "\n";
        continue;
      }
    } else if (kind === "node") {
      if (ch === "'" || ch === '"' || ch === "`") {
        quote = ch;
        out += ch;
        continue;
      }
      if (ch === "/" && s[i + 1] === "/") {
        while (i < s.length && s[i] !== "\n") i++;
        if (i < s.length) out += "\n";
        continue;
      }
      if (ch === "/" && s[i + 1] === "*") {
        i += 2;
        while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) i++;
        i++;
        out += " ";
        continue;
      }
    }
    out += ch;
  }
  return out;
}

/**
 * L-003 #8 (caveat 8): detect dangerous import aliases, dynamic `__import__`,
 * `import("child_process")`, or `os.exec*` inside inline/stdin Python or Node code.
 * Returns a short diagnostic string or null.
 */
function detectInterpreterEvasion(code, kind) {
  const s = stripInterpreterComments(code, kind);
  if (kind === "python") {
    if (/\bimport\s+(?:[^;\n]*,\s*)?(?:subprocess|os|shutil|pty|importlib)\s+as\s+[A-Za-z_]\w*/.test(s)) {
      return "Python aliased import of dangerous module (import <mod> as <alias>)";
    }
    if (/\bfrom\s+(?:subprocess|os|shutil|pty|importlib)\s+import\s+[^;\n]*\bas\s+[A-Za-z_]\w*/.test(s)) {
      return "Python aliased from-import of dangerous module";
    }
    if (
      /\bos\.exec(?:l|le|lp|lpe|v|ve|vp|vpe)\s*\(/.test(s) ||
      /\bfrom\s+os\s+import\b[^;\n]*\bexec(?:l|le|lp|lpe|v|ve|vp|vpe)\b/.test(s)
    ) {
      return "Python os.exec* process execution";
    }
    const dynImportRe = /(?<![.\w])(?:__import__|importlib\.import_module)\s*\(/g;
    let m;
    while ((m = dynImportRe.exec(s)) !== null) {
      const openIdx = m.index + m[0].length - 1;
      const balanced = readBalancedParens(s, openIdx);
      if (!balanced) continue;
      const firstArg = (splitTopLevelArgs(balanced.inner)[0] || "").trim();
      if (!firstArg) continue;
      const lit = firstArg.match(/^[uU]?(["'])([A-Za-z_][\w.]*)\1$/);
      if (lit) {
        const rootMod = lit[2].split(".")[0];
        if (DANGEROUS_PY_MODULES.has(rootMod)) {
          return `Python dynamic import of dangerous module "${lit[2]}"`;
        }
      } else {
        return "Python dynamic/obfuscated __import__/import_module call";
      }
    }
  } else if (kind === "node") {
    const dynCpRe = /\bimport\s*\(/g;
    let m;
    while ((m = dynCpRe.exec(s)) !== null) {
      const openIdx = m.index + m[0].length - 1;
      const balanced = readBalancedParens(s, openIdx);
      if (!balanced) continue;
      if (/child_process/.test(balanced.inner)) {
        return 'Node dynamic import("child_process")';
      }
    }
    if (
      /\bimport\s+\*\s+as\s+[A-Za-z_$][\w$]*\s+from\s+["'](?:node:)?child_process["']/.test(s) ||
      /\bimport\s*\{[^}]*\bas\s+[A-Za-z_$][\w$]*[^}]*\}\s*from\s+["'](?:node:)?child_process["']/.test(s)
    ) {
      return "Node aliased ESM import of child_process";
    }
    if (/\{[^}]*:\s*[A-Za-z_$][\w$]*[^}]*\}\s*=\s*require\s*\(\s*["'](?:node:)?child_process["']\s*\)/.test(s)) {
      return "Node aliased destructuring require of child_process";
    }
    const reqAliasRe = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\s*\(\s*["'](?:node:)?child_process["']\s*\)/g;
    while ((m = reqAliasRe.exec(s)) !== null) {
      if (m[1] !== "cp" && m[1] !== "child_process") {
        return `Node aliased require("child_process") as "${m[1]}"`;
      }
    }
  }
  return null;
}

/**
 * L-003 #8 (caveat 8): detect recursive directory deletion inside inline/stdin Python or Node code
 * (`shutil.rmtree`, `fs.rmSync(..., { recursive: true })`, `fs.promises.rm(..., { recursive: true })`, etc.).
 * Returns a short diagnostic string or null.
 */
function detectRuntimeRmtree(code, kind) {
  const s = stripInterpreterComments(code, kind);
  if (kind === "python") {
    if (/\bshutil\.rmtree\s*\(/.test(s)) return "shutil.rmtree";
    if (/\bfrom\s+shutil\s+import\b[^;\n]*\brmtree\b/.test(s) && /\brmtree\s*\(/.test(s)) return "shutil.rmtree";
    if (
      (/\bimport\s+shutil\s+as\s+[A-Za-z_]\w*/.test(s) || /__import__\s*\(\s*["']shutil["']\s*\)/.test(s)) &&
      /\.rmtree\s*\(/.test(s)
    ) {
      return "shutil.rmtree";
    }
  } else if (kind === "node") {
    const hasRecursiveOptInScript = /\brecursive\s*:\s*true\b/.test(s);
    const rmCallRe =
      /(?<![.\w])(rmSync|rmdirSync)\s*\(|(?:\bfs(?:Promises)?|\bpromises|\bfsp|require\s*\(\s*["'](?:node:)?fs(?:\/promises)?["']\s*\))\s*\.\s*(rmSync|rmdirSync|rm|rmdir)\s*\(/g;
    let m;
    while ((m = rmCallRe.exec(s)) !== null) {
      const fnName = m[1] || m[2];
      const openIdx = m.index + m[0].length - 1;
      const balanced = readBalancedParens(s, openIdx);
      if (!balanced) continue;
      const args = splitTopLevelArgs(balanced.inner);
      if (args.length < 2) continue;
      if (/\brecursive\s*:\s*true\b/.test(balanced.inner)) {
        return `fs.${fnName}(..., { recursive: true })`;
      }
      if (hasRecursiveOptInScript && /^[A-Za-z_$][\w$.]*$/.test(args[1].trim())) {
        return `fs.${fnName}(..., { recursive: true })`;
      }
    }
  }
  return null;
}

/**
 * Strip path string literals that appear ONLY inside explicit read-only calls
 * in inline Python/Node scripts so reading a protected path while writing elsewhere
 * does not trigger `fs.protected`. Write-mode calls remain untouched.
 */
function stripInlineReadOnlyLiterals(code, kind) {
  let s = String(code || "");
  if (kind === "python") {
    // Path("...").read_text( / Path("...").read_bytes( (with optional .expanduser()/.resolve())
    // Replace ONLY the path literal inside Path(...), leaving read_text/read_bytes arguments untouched.
    s = s.replace(
      /(?<![.\w])((?:pathlib\.)?Path\s*\(\s*)[rRuUbB]?(["'])((?:\\.|(?!\2)[^\\])*)\2(\s*\)(?:\s*\.\s*(?:expanduser|resolve)\s*\(\s*\))*\s*\.\s*(?:read_text|read_bytes)\s*\()/g,
      '$1""$4'
    );
    // Path("...").open() or Path("...").open("r"|"rb"|"rt", ...) with safe read-only kwargs (no nested calls).
    // Never strip Path("...").open("w"|"a"|"x"|"r+"...).
    s = s.replace(
      /(?<![.\w])((?:pathlib\.)?Path\s*\(\s*)[rRuUbB]?(["'])((?:\\.|(?!\2)[^\\])*)\2(\s*\)(?:\s*\.\s*(?:expanduser|resolve)\s*\(\s*\))*\s*\.\s*open\s*\(\s*(?:(?:(?:mode\s*=\s*)?["'](?:r|rb|rt|br|tr)["']|(?:encoding|errors|newline|buffering)\s*=\s*(?:["'][^"']*["']|[^,()]+))(?:\s*,\s*(?:(?:mode\s*=\s*)?["'](?:r|rb|rt|br|tr)["']|(?:encoding|errors|newline|buffering)\s*=\s*(?:["'][^"']*["']|[^,()]+)))*)?\s*\))/g,
      '$1""$4'
    );
    // Builtin open("...") or builtins.open / io.open("...", "r"|"rb"|"rt") with optional os.path.expanduser(...) and safe kwargs.
    // Restrict strictly to builtin/builtins/io open so qualified calls like shelve.open(...), dbm.open(...), os.open(...) are never stripped.
    s = s.replace(
      /(?<![.\w])((?:(?:builtins|io)\.)?open\s*\(\s*)(?:os\.path\.expanduser\s*\(\s*[rRuUbB]?(["'])((?:\\.|(?!\2)[^\\])*)\2\s*\)|[rRuUbB]?(["'])((?:\\.|(?!\4)[^\\])*)\4)(\s*(?:,\s*(?:(?:mode\s*=\s*)?["'](?:r|rb|rt|br|tr)["']|(?:encoding|errors|newline|buffering)\s*=\s*(?:["'][^"']*["']|[^,)]+)))*\s*\))/g,
      '$1""$6'
    );
  } else if (kind === "node") {
    // readFileSync("...", ...) / readFile("...", ...) — strip only the first (path) literal argument
    // ONLY when the options do NOT pass a mutating flag (`w`, `a`, `x`, `+`) (A2b).
    const rfRe = /\b(?:readFileSync|readFile)\s*\(/g;
    let out = "";
    let last = 0;
    let m;
    while ((m = rfRe.exec(s)) !== null) {
      const openIdx = s.indexOf("(", m.index);
      const balanced = readBalancedParens(s, openIdx);
      if (!balanced) continue;
      if (/\bflag["']?\s*:\s*["'`][^"'`]*[wax+][^"'`]*["'`]/.test(balanced.inner)) {
        continue;
      }
      const replacedInner = balanced.inner
        .replace(/^(\s*)(["'])((?:\\.|(?!\2)[^\\])*)\2/, '$1""')
        .replace(/^(\s*)`([^`$]*)`/, "$1``");
      out += s.slice(last, openIdx + 1) + replacedInner + ")";
      last = balanced.end;
      rfRe.lastIndex = balanced.end;
    }
    s = out + s.slice(last);
  }
  return s;
}

/** Evaluate an inline/stdin interpreter invocation for writes to protected paths (.git/.claude/etc.). */
function interpreterWritesProtected(inline, seg, repoRoot, depth) {
  if (inline.kind === "shell" || inline.kind === "pwsh") {
    return shellWritesProtected(inline.code, repoRoot, depth + 1);
  }
  const subShells = extractInterpreterShellCommands(inline.code, inline.kind);
  for (const subCmd of subShells) {
    if (shellWritesProtected(subCmd, repoRoot, depth + 1)) return true;
  }
  const codeSafe = stripInlineReadOnlyLiterals(stripWritableAgentPaths(inline.code, repoRoot), inline.kind);
  const targetsProtected =
    PROTECTED_SHELL_PATH_RE.test(codeSafe) ||
    (/\bargv\b/i.test(inline.code) && PROTECTED_SHELL_PATH_RE.test(stripToolResultsPaths(stripWritableAgentPaths(seg, repoRoot))));
  if (targetsProtected) {
    if (inline.kind === "python" && PYTHON_WRITE_API.test(inline.code)) return true;
    if (inline.kind === "node" && NODE_WRITE_API.test(inline.code)) return true;
    if (inline.kind === "perl" && PERL_WRITE_API.test(inline.code)) return true;
    if (inline.kind === "ruby" && RUBY_WRITE_API.test(inline.code)) return true;
  }
  return false;
}

/** True if a shell command writes to a protected runtime/git path (.git, .claude, .agents, .gemini, .opencode). */
function shellWritesProtected(rawCmd, repoRoot, depth = 0) {
  if (depth > 5) return false;
  const cmd = inlineHeredocSubstitutions(rawCmd);

  // A2: evaluate interpreter bodies fed via stdin (heredocs or `echo ... | bash`, `cat <<EOF | python3`, etc.)
  for (const inv of extractStdinInterpreterInvocations(cmd)) {
    if (interpreterWritesProtected(inv, cmd, repoRoot, depth)) return true;
  }

  const cleaned = stripWritableAgentPaths(parseHeredocs(cmd).strippedAll, repoRoot);
  if (!PROTECTED_SHELL_PATH_RE.test(cleaned)) return false;

  for (const seg of splitShellSegments(cleaned)) {
    if (!PROTECTED_SHELL_PATH_RE.test(seg)) continue;
    if (hasUnquotedProtectedRedirect(seg)) return true;

    const inline = extractInlineInterpreter(seg);
    if (inline && interpreterWritesProtected(inline, seg, repoRoot, depth)) return true;

    const unquoted = stripQuotedLiterals(seg);
    if (/WriteAll(Text|Bytes|Lines)|\[IO\.File\]::(Write|Append|Delete|Move|Copy|Create|Replace)/i.test(unquoted)) {
      return true;
    }

    const tokens = tokenizeShellSegment(seg);

    // Copy-like verbs: only the destination matters.
    if (/(^|[\s;&|(])(cp|install|ln|Copy-Item)\s/i.test(unquoted)) {
      const destFlags = /^(-t|--target-directory|-dest(ination)?)$/i;
      let explicitDest = "";
      for (let i = 0; i < tokens.length; i++) {
        if (destFlags.test(tokens[i]) && tokens[i + 1]) {
          explicitDest = tokens[i + 1];
          break;
        }
        if (/^(--target-directory=|-dest(ination)?:)/i.test(tokens[i])) {
          explicitDest = tokens[i];
          break;
        }
      }
      if (explicitDest) {
        if (isProtectedShellTarget(explicitDest)) return true;
      } else {
        const last = tokens.filter((a) => !a.startsWith("-")).pop() || "";
        if (isProtectedShellTarget(last)) return true;
      }
    }

    // PowerShell mutating cmdlets: check path/target arguments (ignore -Value/-Encoding/-ItemType payloads).
    if (
      /(^|[\s;&|(])(Set-Content|Add-Content|Out-File|New-Item|Clear-Content|Remove-Item|Move-Item|Rename-Item)\b/i.test(
        unquoted
      )
    ) {
      const cmdIdx = tokens.findIndex((t) =>
        /^(Set-Content|Add-Content|Out-File|New-Item|Clear-Content|Remove-Item|Move-Item|Rename-Item)$/i.test(t)
      );
      const start = cmdIdx >= 0 ? cmdIdx + 1 : 1;
      for (let i = start; i < tokens.length; i++) {
        const t = tokens[i];
        if (/^-(Value|Encoding|ItemType|Filter|Include|Exclude)$/i.test(t)) {
          i++;
          continue;
        }
        if (/^-(Value|Encoding|ItemType|Filter|Include|Exclude):/i.test(t)) continue;
        if (/^-[a-zA-Z]+$/.test(t)) continue;
        if (isProtectedShellTarget(t)) return true;
      }
    }

    // dd: check of=<target>.
    if (/(^|[\s;&|(])dd\s/i.test(unquoted)) {
      for (const t of tokens) {
        if (/^of=/i.test(t) && isProtectedShellTarget(t)) return true;
      }
    }

    // Other mutating shell verbs: block if any target argument in this segment is protected.
    if (
      /(^|[\s;&|(])(mv|truncate|chmod|tee|rm|touch|patch)\s|sed\s+(?:-[a-zA-Z0-9]+\s+)*(?:-[a-zA-Z]*i|--in-place)\b|perl\s+(?:-[a-zA-Z0-9]+\s+)*-[a-zA-Z]*i\b|git\s+(apply|am|checkout\s+\S+\s+--|restore\s+--source)/i.test(
        unquoted
      )
    ) {
      for (let i = 1; i < tokens.length; i++) {
        const t = tokens[i];
        if (/^-[a-zA-Z]+$/.test(t)) continue;
        if (isProtectedShellTarget(t)) return true;
      }
    }
  }

  return false;
}

/** Harness mutations are allowed only on an authorized harness branch: <type>/<issue-#>-harness-<slug>. */
export function harnessBranchAuthorized(branch) {
  return /^(feature|fix|chore)\/\d+-harness-/.test(String(branch || ""));
}

/** Protected harness sources (lessons in harness/experience/ stay writable by every agent). */
export function isProtectedHarnessPath(rel) {
  const p = String(rel || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (p.startsWith("harness/experience/")) return false;
  return /^(harness|harness-kit|\.github)\//.test(p);
}

// Copy-like verbs (cp/install/ln/Copy-Item) are handled separately because they only write their destination.
const HARNESS_WRITE_VERB =
  /((^|[\s;&|(])(mv|dd|truncate|chmod|tee|rm|touch|patch)\s|sed\s+(?:-[a-zA-Z0-9]+\s+)*(?:-[a-zA-Z]*i|--in-place)\b|perl\s+(?:-[a-zA-Z0-9]+\s+)*-[a-zA-Z]*i\b|git\s+(apply|am|checkout\s+\S+\s+--|restore\s+--source)|Set-Content|Add-Content|Out-File|New-Item|Move-Item|Remove-Item|Rename-Item|Clear-Content|WriteAll(Text|Bytes|Lines)|\[IO\.File\])/i;
const HARNESS_GENERATORS = /^(harness-render\.mjs|harness-compose\.mjs|bootstrap\.mjs)$/i;
const SEGMENT_SPLIT = /;|&&|\|\||\||\n/;
const COMMAND_WRAPPERS = /^(node|npx|bun|env|xargs|command|&)$/i;

const PYTHON_WRITE_API = new RegExp(
  [
    "\\bopen\\s*\\((?:[^;)]|\\([^)]*\\))*?(?:,\\s*(?:mode\\s*=\\s*)?|\\bmode\\s*=\\s*)[\"'][waxr+bt]*[wax+][waxr+bt]*[\"']",
    "\\.open\\s*\\(\\s*(?:mode\\s*=\\s*)?[\"'][waxr+bt]*[wax+][waxr+bt]*[\"']",
    "\\b(?:shelve|dbm)\\.open\\s*\\((?![^)]*,\\s*(?:flag\\s*=\\s*)?[\"']r[\"'])",
    "\\.(?:write_text|write_bytes|writelines|unlink|rename|replace|mkdir|rmdir|touch|symlink_to|hardlink_to|chmod)\\s*\\(",
    "\\b(?:os\\.(?:remove|unlink|rename|replace|rmdir|makedirs|mkdir|write|chmod|symlink|link|truncate|open)|shutil\\.(?:copy|copy2|copyfile|copytree|move|rmtree))\\s*\\(",
  ].join("|")
);
const NODE_WRITE_API = new RegExp(
  [
    "\\b(?:writeFileSync|writeFile|appendFileSync|appendFile|writeSync|createWriteStream|renameSync|rename|unlinkSync|unlink|rmSync|rmdirSync|rmdir|copyFileSync|copyFile|cpSync|mkdirSync|mkdir|truncateSync|truncate|chmodSync|chmod|symlinkSync|symlink|linkSync|link)\\s*\\(",
    "(?:\\bfs(?:Promises)?|\\bpromises|\\bfsp|require\\s*\\(\\s*[\"'](?:node:)?fs(?:\\/promises)?[\"']\\s*\\))\\.(?:write|rm|cp)\\s*\\(",
    "(?:^|[^\\w.])rm\\s*\\(",
    "\\b(?:openSync|fs\\.open|promises\\.open)\\s*\\((?:[^;)]|\\([^)]*\\))*?,\\s*[\"'][waxr+]*[wax+][waxr+]*[\"']",
    "\\b(?:readFileSync|readFile)\\s*\\((?:[^;)]|\\([^)]*\\))*?\\bflag[\"']?\\s*:\\s*[\"'`][^\"'`]*[wax+][^\"'`]*[\"'`]",
  ].join("|")
);
const PERL_WRITE_API =
  /\bopen\s*\((?:[^;)]|\([^)]*\))*?(?:,\s*["']\s*(?:>>?|\+>|\+<)|["']\s*>>?)|\b(?:unlink|rename|chmod|symlink|link|truncate|mkdir|rmdir|syswrite|spew)\b(?:\s*\(|\s+["'$@%a-zA-Z])/;
const RUBY_WRITE_API =
  /\b(?:File|IO)\.(?:write|binwrite|delete|unlink|rename|truncate|chmod)\b|\b(?:File|IO)\.open\s*\((?:[^;)]|\([^)]*\))*?,\s*["'][wax+]|\bFileUtils\.(?:rm|rm_f|rm_rf|mv|cp|cp_r|mkdir|mkdir_p|rmdir|touch|chmod|ln|ln_s|install)\b|\bDir\.(?:mkdir|rmdir|delete|unlink)\b/;

/** Split a shell command into segments by `;`, `&&`, `||`, `|`, `|&`, `&`, `\n`, respecting quotes and escapes. */
function splitShellSegments(cmd) {
  const segments = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < cmd.length) {
        cur += ch + cmd[++i];
        continue;
      }
      if (ch === '"') quote = null;
      cur += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < cmd.length) {
      cur += ch + cmd[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ";" || ch === "\n") {
      if (cur.trim()) segments.push(cur);
      cur = "";
      continue;
    }
    if (ch === "|") {
      if (cur.trim()) segments.push(cur);
      cur = "";
      if (cmd[i + 1] === "|" || cmd[i + 1] === "&") i++;
      continue;
    }
    if (ch === "&") {
      const prev = cmd[i - 1] || "";
      const next = cmd[i + 1] || "";
      if (prev === ">" || prev === "<" || next === ">") {
        cur += ch;
        continue;
      }
      if (cur.trim()) segments.push(cur);
      cur = "";
      if (next === "&") i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur);
  return segments;
}

/** Tokenize a single shell segment respecting quotes and escapes (preserves unquoted Windows backslashes). */
function tokenizeShellSegment(seg) {
  const tokens = [];
  let cur = "";
  let inToken = false;
  let quote = null;
  const s = String(seg || "").trim().replace(/^\(+/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      else cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < s.length && (s[i + 1] === '"' || s[i + 1] === "\\" || s[i + 1] === "$" || s[i + 1] === "`")) {
        cur += s[++i];
        continue;
      }
      if (ch === '"') quote = null;
      else cur += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (ch === "\\" && i + 1 < s.length && /[\s"'\\;|&<>()$`]/.test(s[i + 1])) {
      cur += s[++i];
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(cur);
        cur = "";
        inToken = false;
      }
      continue;
    }
    cur += ch;
    inToken = true;
  }
  if (inToken) tokens.push(cur);
  return tokens;
}

/** Replace quoted literal contents with empty quotes so verb checks do not match search patterns. */
function stripQuotedLiterals(seg) {
  let out = "";
  let quote = null;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote === "'") {
      if (ch === "'") {
        quote = null;
        out += "''";
      }
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < seg.length) {
        i++;
        continue;
      }
      if (ch === '"') {
        quote = null;
        out += '""';
      }
      continue;
    }
    if (ch === "\\" && i + 1 < seg.length) {
      out += ch + seg[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Extract inline interpreter invocation `{ kind, code }` from a segment, or null. */
function extractInlineInterpreter(seg) {
  const tokens = tokenizeShellSegment(seg);
  const i = skipCommandWrappers(tokens);
  if (i >= tokens.length) return null;
  const bin = tokens[i].split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();

  // `eval "..."` / `eval gh pr create --fill`
  if (bin === "eval") {
    let j = i + 1;
    if (tokens[j] === "--") j++;
    if (j >= tokens.length) return null;
    return { kind: "shell", code: tokens.length === j + 1 ? tokens[j] : tokens.slice(j).join(" ") };
  }

  // `cmd /c ...` / `cmd.exe /c "..."`
  if (bin === "cmd") {
    for (let j = i + 1; j < tokens.length; j++) {
      if (/^\/[ck]$/i.test(tokens[j])) {
        if (j + 1 >= tokens.length) return null;
        return { kind: "shell", code: tokens.length === j + 2 ? tokens[j + 1] : tokens.slice(j + 1).join(" ") };
      }
    }
    return null;
  }

  // `Invoke-Expression "..."` / `iex "..."`
  if (bin === "invoke-expression" || bin === "iex") {
    let j = i + 1;
    if (tokens[j] && /^-(?:c|command)$/i.test(tokens[j])) j++;
    if (j >= tokens.length) return null;
    return { kind: "pwsh", code: tokens.length === j + 1 ? tokens[j] : tokens.slice(j).join(" ") };
  }

  let kind = null;
  if (/^(ba|z|da)?sh$/.test(bin)) kind = "shell";
  else if (/^python(\d+(\.\d+)*)?$/.test(bin) || bin === "py") kind = "python";
  else if (/^(node(js)?|bun)$/.test(bin)) kind = "node";
  else if (bin === "perl") kind = "perl";
  else if (bin === "ruby") kind = "ruby";
  else if (bin === "pwsh" || bin === "powershell") kind = "pwsh";
  if (!kind) return null;

  for (let j = i + 1; j < tokens.length; j++) {
    const t = tokens[j];
    if (t === "--") break;
    if (kind === "shell") {
      if (/^-[a-zA-Z]*c$/.test(t)) return tokens[j + 1] ? { kind, code: tokens[j + 1] } : null;
      continue;
    }
    if (kind === "pwsh") {
      if (/^-(?:c|command)$/i.test(t)) {
        if (!tokens[j + 1] || tokens[j + 1] === "-") return null;
        return { kind, code: tokens.slice(j + 1).join(" ") };
      }
      continue;
    }
    if (kind === "python") {
      if (/^-[a-zA-Z]*c$/.test(t)) return tokens[j + 1] ? { kind, code: tokens[j + 1] } : null;
      if (/^-c.+/.test(t)) return { kind, code: t.slice(2) };
      continue;
    }
    if (kind === "node") {
      if (/^-(?:e|p|pe|ep)$/.test(t) || t === "--eval" || t === "--print") {
        return tokens[j + 1] ? { kind, code: tokens[j + 1] } : null;
      }
      if (t.startsWith("--eval=") || t.startsWith("--print=")) {
        return { kind, code: t.slice(t.indexOf("=") + 1) };
      }
      if (/^-[ep].+/.test(t) && !/^-[a-zA-Z]+$/.test(t)) return { kind, code: t.slice(2) };
      continue;
    }
    if (kind === "perl") {
      if (/^-[a-zA-Z]*[eE]$/.test(t)) return tokens[j + 1] ? { kind, code: tokens[j + 1] } : null;
      if (/^-[eE].+/.test(t)) return { kind, code: t.slice(2) };
      continue;
    }
    if (kind === "ruby") {
      if (/^-[a-zA-Z]*e$/.test(t)) return tokens[j + 1] ? { kind, code: tokens[j + 1] } : null;
      if (/^-e.+/.test(t)) return { kind, code: t.slice(2) };
      continue;
    }
  }
  return null;
}

/** True when a segment redirects output (`>`, `>>`, `&>`, `&>>`) outside quotes into a protected harness path. */
function hasUnquotedHarnessRedirect(seg, ref) {
  let quote = null;
  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < seg.length) {
        i++;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < seg.length) {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ">") {
      if (seg[i + 1] === ">") i++;
      let j = i + 1;
      while (j < seg.length && /\s/.test(seg[j])) j++;
      let target = "";
      let tq = null;
      while (j < seg.length) {
        const c = seg[j];
        if (tq) {
          if (tq === '"' && c === "\\" && j + 1 < seg.length) target += seg[++j];
          else if (c === tq) tq = null;
          else target += c;
        } else if (c === "'" || c === '"') {
          tq = c;
        } else if (/[\s;|&<>]/.test(c)) {
          break;
        } else {
          target += c;
        }
        j++;
      }
      if (target && ref.test(` ${target}`)) return true;
    }
  }
  return false;
}

/** A generator runs only when its script is in command position, never when it is just an argument (grep, sed, ls). */
function runsHarnessGenerator(cmd) {
  return splitShellSegments(cmd).some((seg) => {
    const tokens = tokenizeShellSegment(seg);
    let i = 0;
    while (i < tokens.length && (COMMAND_WRAPPERS.test(tokens[i]) || /^\w+=/.test(tokens[i]) || (i > 0 && tokens[i].startsWith("-")))) i++;
    if (/^(bash|sh)$/i.test(tokens[i] || "") && /^-[a-zA-Z]*c$/.test(tokens[i + 1] || "")) {
      const inner = tokens.length === i + 3 ? tokens[i + 2] : tokens.slice(i + 2).join(" ");
      return runsHarnessGenerator(inner);
    }
    const script = (tokens[i] || "").split(/[/\\]/).pop();
    if (!HARNESS_GENERATORS.test(script)) return false;
    if (/^harness-render/i.test(script)) return !/--check\b/.test(seg);
    if (/^harness-compose/i.test(script)) return !/--no-promote\b/.test(seg);
    return true;
  });
}

/** Heredoc bodies are data written somewhere, not paths read by the command. */
export function stripHeredocBodies(cmd) {
  return cmd.replace(/(<<-?\s*(["']?)([A-Za-z_]\w*)\2[^\r\n]*)\r?\n[\s\S]*?\r?\n[ \t]*\3[ \t]*(?=\r?\n|$)/g, "$1");
}

const RUNS_A_FILE_RE =
  /(^|[\s;&|(])(bash|sh|zsh|dash|ksh|source|\.|node|python3?|py|pwsh|powershell|deno|bun|perl|ruby|iex|Invoke-Expression)\s+[^\s-]|(^|[\s;&|(])\.[/\\]\S|(^|[\s;&|(])(xargs|make|npm|npx|pnpm|yarn|eval)(\s|$)/i;

/**
 * GOZS-1143 (caveat 7c): text the git rules (`git.force-push`, `git.repo-rewire`) evaluate. The body of a quoted data
 * heredoc that only writes a file (`cat > notas.md <<'EOF' … EOF`) is text, not commands. Fail-closed (raw command)
 * when a heredoc is unclosed, a PS here-string, unquoted with `$(…)`/backticks, or when the command runs a file or
 * mentions a written file again (it may execute it). Interpreter heredocs (`cat <<'EOF' | bash`) keep their body.
 */
function gitRuleText(cmd) {
  const parsed = parseHeredocs(inlineHeredocSubstitutions(cmd));
  if (parsed.records.length === 0) return cmd;
  if (parsed.records.some((r) => !r.closed || r.isPsHereString || (!r.quoted && /\$\(|`/.test(r.body)))) return cmd;
  const outer = parsed.strippedAll;
  if (RUNS_A_FILE_RE.test(outer)) return cmd;
  const written = [...outer.matchAll(/(?:>>?|\btee\s+(?:-a\s+)?)\s*["']?([^\s"';&|<>()]+)/g)].map((m) => m[1]);
  if (written.some((f) => outer.split(f.split(/[/\\]/).pop()).length > 2)) return cmd;
  return parsed.compactedData;
}

const HARNESS_DIRS = "(harness|harness-kit|\\.github)[/\\\\](?!experience[/\\\\])";

/** L-004: the block stays total (no path allowlist in the guard); the safe way out is a dedicated script. */
const CLEAN_HINT =
  "Para borrar temporales: `node harness-kit/core/scripts/harness-clean.mjs <ruta>...` (solo temporales conocidos y sin archivos versionados; `--dry-run` muestra qué haría).";

const REWIRE_PREFIX = "Recablear el repo (worktrees, renombrar ramas, hooksPath) está prohibido para agentes.";
const REWIRE_HINTS = {
  rename:
    "No renombres la rama: la rama agent/* tiene que quedar intacta. Para tu rama de trabajo: `git checkout -b <tipo>/<n>-<slug>`; o `node harness-kit/core/scripts/harness-ship.mjs --issue GOZS-<n>`, que la crea sola al entregar.",
  worktree:
    "Para correr algo contra la base sin tocar tu checkout: `node harness-kit/core/scripts/harness-base-wt.mjs --base main [--copy <archivo>]... -- <comando>` (worktree de solo lectura que se limpia solo). `git worktree list` sí está permitido. Si necesitas otra rama: `git checkout -b` desde origin/main.",
  hooks:
    "Cambiar core.hooksPath está prohibido. Para leerlo: `git config --show-origin core.hooksPath` (permitido).",
};

// ── git.repo-rewire ─────────────────────────────────────────────────────────────────────────────────────────────
// Auditoría L-004: the pre-L-004 matcher decides again. It reads the raw text, so quoting tricks,
// redirections, subshells or unknown git options cannot hide a rewiring command from it. On top of it:
//   1. a token pass that only ADDS blocks (a word split with quotes, `-fM`, `--mov`, a quoted git path);
//   2. one narrow lift: the block is dropped only when every rewiring phrase is provably data (see
//      rewirePhrasesAreData). Anything the strict reader does not fully understand keeps the block.

/**
 * Finder for a /g regex over `text`: find(from, limit) is the first match starting at index >= from, as
 * [start, end], or null when there is none before `limit`. The last search is remembered, so walking a text
 * line by line costs one pass over it and not one pass per line.
 */
function makeFinder(re, text) {
  let searchedFrom = -1;
  let found = null;
  return (from, limit) => {
    if (searchedFrom < 0 || from < searchedFrom || (found && found[0] < from)) {
      re.lastIndex = from;
      const m = re.exec(text);
      found = m ? [m.index, m.index + m[0].length] : null;
      searchedFrom = from;
    }
    return found && found[0] < limit ? found : null;
  };
}

const LEGACY_GIT_RE = /(?:^|[^a-zA-Z0-9_])git\b/gi;
const LEGACY_BRANCH_RE = /\bbranch\b/gi;
const LEGACY_MOVE_RE = /\s(?:-m|--move)(?:\s|$)/gi;
const LEGACY_WORKTREE_RE = /\bworktree\s+(?:add|move|remove|prune|repair)\b/gi;
const LEGACY_CONFIG_RE = /\bconfig\b/gi;
const LEGACY_HOOKSPATH_RE = /\bcore\.hooksPath/gi;
const LEGACY_DASH_C_RE = /\s-c\s*core\.hooksPath=/gi;
const LEGACY_LINE_END_RE = /[\n\r\u2028\u2029]/g; // what `.` does not match

/**
 * The pre-L-004 matcher over the raw text of one segment (no quote handling at all: fail-closed). Same language
 * as the three original regexes (`git\b.*?\bbranch\b.*?\s(-m|-M|--move)(\s|$)`, `git\b.*?\bworktree\s+(add|…)\b`,
 * `git\b.*?(\bconfig\b.*?\bcore\.hooksPath|\s-c\s*core\.hooksPath=)`), evaluated line by line in linear time:
 * `.` does not cross a line terminator, so every piece has to START on the line of its `git`.
 */
export function legacyRewireKind(seg) {
  const text = String(seg || "");
  const findGit = makeFinder(LEGACY_GIT_RE, text);
  const findLineEnd = makeFinder(LEGACY_LINE_END_RE, text);
  // Lines that hold a `git`: [end of the first `git`, end of the line]. The first `git` of a line is enough:
  // whatever a later one could match, the first one matches too.
  const gitLines = [];
  for (let lineStart = 0; lineStart <= text.length; ) {
    const lineEnd = (findLineEnd(lineStart, text.length) || [text.length])[0];
    const git = findGit(Math.max(0, lineStart - 1), lineEnd);
    if (git) gitLines.push([git[1], lineEnd]);
    lineStart = lineEnd + 1;
  }
  if (gitLines.length === 0) return "";
  // A piece may start on the line terminator itself (`\s`), never after it: hence `lineEnd + 1`.
  const findBranch = makeFinder(LEGACY_BRANCH_RE, text);
  const findMove = makeFinder(LEGACY_MOVE_RE, text);
  for (const [gitEnd, lineEnd] of gitLines) {
    const branch = findBranch(gitEnd, lineEnd);
    if (branch && findMove(branch[1], lineEnd + 1)) return "rename";
  }
  const findWorktree = makeFinder(LEGACY_WORKTREE_RE, text);
  for (const [gitEnd, lineEnd] of gitLines) if (findWorktree(gitEnd, lineEnd)) return "worktree";
  const findConfig = makeFinder(LEGACY_CONFIG_RE, text);
  const findHooksPath = makeFinder(LEGACY_HOOKSPATH_RE, text);
  const findDashC = makeFinder(LEGACY_DASH_C_RE, text);
  for (const [gitEnd, lineEnd] of gitLines) {
    const config = findConfig(gitEnd, lineEnd);
    if ((config && findHooksPath(config[1], lineEnd)) || findDashC(gitEnd, lineEnd + 1)) return "hooks";
  }
  return "";
}

/** Segments exactly as the pre-L-004 rule cut them (quotes are not respected: that is the point). */
function legacySegments(text) {
  return String(text || "").split(/;|&&|\|\||\|/);
}

const GIT_CONFIG_READ_FLAGS = new Set([
  "--show-origin", "--show-scope", "--get", "--get-all", "--local", "--global", "--system", "--worktree",
  "-z", "--null", "--includes", "--no-includes",
]);

/** `git config [read-only flags] [get] core.hooksPath`: prints the value, changes nothing. */
function isHooksPathQuery(args) {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    // A redirection is not an argument: skip it (and its target when it is the next word). What comes after it
    // still counts: `git config core.hooksPath >/dev/null valor` WRITES the value.
    const redir = /^(?:\d*|&)(?:>>?|<)(.*)$/.exec(arg);
    if (redir) {
      if (redir[1] === "") i++;
      continue;
    }
    if (arg.startsWith("-")) {
      if (!GIT_CONFIG_READ_FLAGS.has(arg.toLowerCase()) && !/^--type=\w+$/i.test(arg)) return false;
    } else positional.push(arg.toLowerCase());
  }
  if (positional[0] === "get") positional.shift();
  return positional.length === 1 && positional[0] === "core.hookspath";
}

/** Rewire kind of the git invocations (unquoted `git` tokens) of one segment, "" when none. Only adds blocks. */
function rewireKindOfTokens(tokens) {
  // As bash reads the word: without backslashes and without a redirection glued to it (`add>/dev/null`, `-m<<EOF`).
  const word = (t) => String(t || "").replace(/\\/g, "").replace(/\d*[<>].*$/, "");
  // Last token that renames a branch / names core.hooksPath, found once per segment: "some argument after this
  // git does it" is then one comparison, and a line with thousands of `git` stays linear.
  let lastMove = -2;
  let lastHooksPath = -2;
  const scanTail = () => {
    lastMove = lastHooksPath = -1;
    for (let x = tokens.length - 1; x >= 0 && (lastMove < 0 || lastHooksPath < 0); x--) {
      const w = word(tokens[x]);
      // `--mo` and `--mov` are unique prefixes of --move for git.
      if (lastMove < 0 && (/^--mov?e?$/.test(w) || /^-[a-zA-Z]*[mM][a-zA-Z]*$/.test(w))) lastMove = x;
      if (lastHooksPath < 0 && /core\.hookspath/i.test(tokens[x])) lastHooksPath = x;
    }
  };
  for (let i = 0; i < tokens.length; i++) {
    // `g\it` is `git` for bash; a Windows path keeps its backslashes, so both readings are tried.
    if (!/^(?:.*[\\/])?git(?:\.exe)?$/i.test(tokens[i]) && !/^git(?:\.exe)?$/i.test(tokens[i].replace(/\\/g, ""))) continue;
    let j = i + 1;
    // Global options before the subcommand.
    while (j < tokens.length && tokens[j].startsWith("-")) {
      const opt = tokens[j];
      if (/^-c$/.test(opt)) {
        if (/^core\.hookspath=/i.test(tokens[j + 1] || "")) return "hooks";
        j += 2;
      } else if (/^-c.*core\.hookspath=/i.test(opt) || /^--config-env=core\.hookspath/i.test(opt)) {
        return "hooks";
      } else if (/^(-C|--git-dir|--work-tree|--namespace|--exec-path|--super-prefix|--attr-source|--config-env)$/.test(opt)) {
        if (/^core\.hookspath=/i.test(tokens[j + 1] || "")) return "hooks";
        j += 2;
      } else j += 1;
    }
    const sub = word(tokens[j]).toLowerCase();
    if (sub === "worktree" && /^(add|move|remove|prune|repair)$/i.test(word(tokens[j + 1]))) return "worktree";
    if (sub !== "branch" && sub !== "config") continue;
    if (lastMove === -2) scanTail();
    if (sub === "branch" && lastMove > j) return "rename";
    if (sub === "config" && lastHooksPath > j && !isHooksPathQuery(tokens.slice(j + 1))) return "hooks";
  }
  return "";
}

/**
 * Strict reading of a command line, used ONLY to decide whether a block can be lifted. It returns null for
 * anything it does not fully understand, in bash or in PowerShell: a backslash or a backtick outside single
 * quotes, `$(…)` (except the literal commit form `"$(cat <<'EOF' … EOF)"`), `$'…'`, a comment, parentheses,
 * braces, here-strings, a quote in the middle of a word, a carriage return, typographic quotes, an unclosed
 * quote or heredoc. Null means "keep the block".
 *
 * Each command: its words (text without quotes, `quoted` when any part was quoted), `data` = the spans of the
 * source that are literal text ("arg": the contents of a quoted argument; "stdin": a heredoc body), and its span.
 * @returns {{ commands: Array<{ start: number, end: number, words: Array<{ text: string, quoted: boolean }>, data: Array<[number, number, "arg" | "stdin"]> }> } | null}
 */
function scanShellStrict(source) {
  const s = String(source || "");
  const n = s.length;
  // Not read at all: a carriage return (bash keeps it inside the word, so a CRLF line and an LF line disagree
  // about where a heredoc ends), the typographic quotes PowerShell takes as quotes, and its here-strings.
  if (/[\r\u2018-\u201f]|@['"]|['"]@/.test(s)) return null;
  const commands = [];
  const pending = []; // heredocs waiting for their body
  let cmd = null;
  let word = null;
  let redirTarget = false; // the next word is the target of a redirection, not an argument
  let i = 0;

  const open = (at) => (cmd ??= { start: at, end: at, words: [], data: [] });
  const endWord = () => {
    if (!word) return;
    if (redirTarget) redirTarget = false;
    else cmd.words.push(word);
    word = null;
  };
  const endCommand = (at) => {
    endWord();
    if (redirTarget) return false; // `>` with nothing after it
    if (cmd) {
      cmd.end = at;
      commands.push(cmd);
    }
    cmd = null;
    return true;
  };
  /** Line of `s` starting at `from`: [its text, index after its newline, index of its newline]. */
  const lineAt = (from) => {
    let end = s.indexOf("\n", from);
    if (end < 0) end = n;
    const raw = s.slice(from, end);
    return [raw, Math.min(end + 1, n), end];
  };
  /** Body of a heredoc that starts at `from`: [bodyEnd, indexAfterDelimiterLine] or null when it never closes. */
  const heredocBody = (from, delim, stripTabs) => {
    let at = from;
    while (at < n) {
      const [line, next, rawEnd] = lineAt(at);
      if ((stripTabs ? line.replace(/^\t+/, "") : line) === delim) return [at, rawEnd];
      if (next >= n) return null;
      at = next;
    }
    return null;
  };

  while (i < n) {
    const ch = s[i];
    if (ch === "\n") {
      if (!endCommand(i)) return null;
      i++;
      while (pending.length) {
        const h = pending.shift();
        const body = heredocBody(i, h.delim, h.stripTabs);
        if (!body) return null;
        const text = s.slice(i, body[0]);
        if (!h.quoted && /\$\(|`/.test(text)) return null; // an unquoted heredoc expands: its body may run
        h.cmd.data.push([i, body[0], "stdin"]);
        i = Math.min(body[1] + 1, n);
      }
      continue;
    }
    if (ch === " " || ch === "\t") {
      endWord();
      i++;
      continue;
    }
    if (ch === ";") {
      if (s[i + 1] === ";") return null;
      if (!endCommand(i)) return null;
      i++;
      continue;
    }
    if (ch === "&") {
      if (s[i + 1] === ">") {
        endWord();
        open(i);
        i += s[i + 2] === ">" ? 3 : 2;
        redirTarget = true;
        continue;
      }
      if (!endCommand(i)) return null;
      i += s[i + 1] === "&" ? 2 : 1;
      continue;
    }
    if (ch === "|") {
      if (s[i + 1] === "&") return null;
      if (!endCommand(i)) return null;
      i += s[i + 1] === "|" ? 2 : 1;
      continue;
    }
    if (ch === "<" || ch === ">") {
      if (word && !word.quoted && /^\d+$/.test(word.text)) word = null; // file descriptor: `2>`
      else endWord();
      if (redirTarget) return null;
      open(i);
      if (ch === "<" && s[i + 1] === "<") {
        if (s[i + 2] === "<") return null; // here-string
        i += 2;
        const stripTabs = s[i] === "-";
        if (stripTabs) i++;
        while (s[i] === " " || s[i] === "\t") i++;
        let delim = "";
        let quoted = false;
        if (s[i] === "'" || s[i] === '"') {
          const close = s.indexOf(s[i], i + 1);
          if (close < 0) return null;
          delim = s.slice(i + 1, close);
          quoted = true;
          i = close + 1;
        } else {
          delim = (/^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i, i + 80)) || [""])[0];
          i += delim.length;
        }
        if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(delim)) return null;
        // `<<EOF-1` or `<<'EOF'x` name a longer delimiter for bash: the word has to end right here.
        if (i < n && !" \t\n;|&<>".includes(s[i])) return null;
        pending.push({ delim, stripTabs, quoted, cmd });
        continue;
      }
      i++;
      if (ch === ">" && (s[i] === ">" || s[i] === "|")) i++;
      if (s[i] === "&") {
        const fd = /^&(?:\d+|-)/.exec(s.slice(i, i + 12));
        if (!fd) return null;
        i += fd[0].length;
        continue;
      }
      redirTarget = true;
      continue;
    }
    if (ch === "\\" || ch === "`" || ch === "(" || ch === ")" || ch === "{" || ch === "}") return null;
    if (ch === "#" && !word) return null; // a comment: how far it reaches is not this reader's call
    if (ch === "$") {
      const next = s[i + 1];
      if (next === "(" || next === "'" || next === '"') return null;
      if (next === "{") {
        const ref = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.exec(s.slice(i, i + 80));
        if (!ref) return null;
        open(i);
        word ??= { text: "", quoted: false };
        word.text += ref[0];
        i += ref[0].length;
        continue;
      }
    }
    // A quote opens only at the start of a word: what `a'b c'd` means is not the same in every shell.
    if ((ch === "'" || ch === '"') && word) return null;
    if (ch === "'") {
      const close = s.indexOf("'", i + 1);
      if (close < 0) return null;
      if (pending.length && s.slice(i, close).includes("\n")) return null;
      open(i);
      word ??= { text: "", quoted: false };
      word.text += s.slice(i + 1, close);
      word.quoted = true;
      cmd.data.push([i + 1, close, "arg"]);
      i = close + 1;
      continue;
    }
    if (ch === '"') {
      let k = i + 1;
      let text = "";
      while (k < n && s[k] !== '"') {
        const c = s[k];
        if (c === "\\" || c === "`") return null;
        if (c === "$" && s[k + 1] === "(") {
          // The one substitution that is plain text: `$(cat <<'EOF' … EOF)` with a quoted delimiter.
          const head = /^\$\(cat[ \t]+<<(-?)[ \t]*(['"])([A-Za-z_][A-Za-z0-9_]*)\2[ \t]*\n/.exec(s.slice(k, k + 160));
          if (!head || pending.length) return null;
          const body = heredocBody(k + head[0].length, head[3], head[1] === "-");
          if (!body) return null;
          const tail = /^\n[ \t]*\)/.exec(s.slice(body[1], body[1] + 40));
          if (!tail) return null;
          text += s.slice(k + head[0].length, body[0]);
          k = body[1] + tail[0].length;
          continue;
        }
        // `${NAME}` only: `${x@P}`, `${x:-…}` and friends can expand to something that runs.
        if (c === "$" && s[k + 1] === "{" && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(s.slice(k, k + 80))) return null;
        text += c;
        k++;
      }
      if (k >= n) return null;
      if (pending.length && s.slice(i, k).includes("\n")) return null;
      open(i);
      word ??= { text: "", quoted: false };
      word.text += text;
      word.quoted = true;
      cmd.data.push([i + 1, k, "arg"]);
      i = k + 1;
      continue;
    }
    open(i);
    word ??= { text: "", quoted: false };
    word.text += ch;
    i++;
  }
  if (!endCommand(n) || pending.length) return null;
  return { commands };
}

/** Variables that change what a command runs or how it reads its arguments: never accepted as a `NAME=valor` prefix. */
const REWIRE_ENV_DENY_RE =
  /^(?:GIT_|MULTICA_|NODE_|LD_|DYLD_|BASH_|GH_|RIPGREP_|NPM_)|^(?:PATH|PATHEXT|ENV|IFS|SHELL|COMSPEC|EDITOR|VISUAL|PAGER|PS4|PROMPT_COMMAND|HOME|CDPATH)=/i;

/** Index of the command word: after `NAME=valor` prefixes (plain values, harmless names) and an optional `timeout <n>`. */
function commandWordIndex(words) {
  let k = 0;
  while (
    k < words.length &&
    !words[k].quoted &&
    /^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_.:@/+-]*$/.test(words[k].text) &&
    !REWIRE_ENV_DENY_RE.test(words[k].text)
  )
    k++;
  if (words[k] && !words[k].quoted && words[k].text === "timeout" && /^\d+[smh]?$/.test(words[k + 1]?.text || "")) k += 2;
  return k;
}

/** Subcommand index of a plain `git [-C <dir>] <sub>` (any other global option: not plain), or -1. */
function plainGitSubIndex(words, k) {
  if (words[k]?.quoted || words[k]?.text !== "git") return -1;
  let j = k + 1;
  if (words[j]?.text === "-C" && !words[j].quoted) j += 2;
  return words[j] && !words[j].quoted && /^[a-z][a-z-]*$/.test(words[j].text) ? j : -1;
}

/**
 * Commands whose quoted arguments and heredoc bodies are text they print, store or send, never run. A CLOSED
 * list: `git rebase --exec`, `trap`, `env -S`, `perl -e`, `sh -c`, `node <script>` or `harness-base-wt.mjs --
 * '<cmd>'` are not here, so a rewiring phrase inside their quotes keeps the block.
 *
 * `gh`, `multica` and `rg` can be a `.cmd` shim on Windows, and cmd.exe reads `"` and `%` inside an argument its
 * own way (a quote can end the argument and let `&` start another command). So `source` is the command line the
 * spans index: with one of those two characters in a quoted argument of theirs, the command is not data.
 */
function isRewireDataCommand(c, source) {
  const w = c.words;
  const k = commandWordIndex(w);
  const name = w[k];
  if (!name) return false;
  const arg = (x) => (w[x] && !w[x].quoted ? w[x].text : "");
  const plainArgs = () => !c.data.some(([from, to, kind]) => kind === "arg" && /["%]/.test(source.slice(from, to)));
  if (name.text === "$MULTICA_CLI_PATH" || (!name.quoted && name.text === "multica")) return /^(issue|comment)$/.test(arg(k + 1)) && plainArgs();
  if (name.quoted) return false;
  if (/^(echo|printf|cat|grep|egrep|fgrep|Write-Output|Write-Host)$/.test(name.text)) return true;
  if (name.text === "rg") return !w.slice(k + 1).some((x) => /^--(pre|hostname-bin)/.test(x.text)) && plainArgs();
  if (name.text === "gh") return /^(pr|issue|api)$/.test(arg(k + 1)) && plainArgs();
  const sub = plainGitSubIndex(w, k);
  return sub >= 0 && /^(commit|tag)$/.test(w[sub].text);
}

/** Commands that run nothing they are handed (no quoted text, no file, no stdin): fine next to a data command. */
function isRewireInertCommand(c) {
  const w = c.words;
  const k = commandWordIndex(w);
  if (k >= w.length) return w.length > 0; // only `NAME=valor`
  const name = w[k];
  if (name.quoted) return false;
  if (/^(cd|pwd|ls|true|head|tail|wc|tee|Set-Location|Get-Location)$/.test(name.text)) return true;
  const sub = plainGitSubIndex(w, k);
  if (sub < 0 || !/^(add|status|diff|push|fetch|log|show|rev-parse|checkout|switch|branch)$/.test(w[sub].text)) return false;
  const rest = w.slice(sub + 1);
  // `git branch` is inert only as a listing: a variable or an unknown option could still make it a rename.
  if (w[sub].text === "branch") return rest.every((x) => !x.quoted && /^(--show-current|--list|-l|-a|--all|-r|--remotes|-v|-vv|--merged|--no-merged|--contains|[A-Za-z0-9_./][A-Za-z0-9_./-]*)$/.test(x.text));
  return !rest.some((x) => /^--?(upload-pack|receive-pack|exec|ext-diff|textconv|output)\b/i.test(x.text));
}

/** `git config [read-only flags] [get] core.hooksPath`, alone in its command. */
function isHooksPathQueryCommand(c) {
  const w = c.words;
  return w.length >= 3 && !w[0].quoted && w[0].text === "git" && !w[1].quoted && w[1].text === "config" && isHooksPathQuery(w.slice(2).map((x) => x.text));
}

function blankSpans(text, spans) {
  if (!spans.length) return text;
  const chars = text.split("");
  for (const [from, to] of spans) for (let i = from; i < to; i++) if (chars[i] !== "\n") chars[i] = " ";
  return chars.join("");
}

/**
 * True only when every rewiring phrase the legacy matcher sees is provably data:
 *   - the read-only hooksPath query: with it blanked, the rest of the line is judged exactly as before (so
 *     `<anything>; git config --get core.hooksPath` gets the verdict `<anything>` had on its own); or
 *   - text inside the quotes or the heredoc of a data command (isRewireDataCommand), in a command line made
 *     ONLY of data and inert commands, so nothing in it can run that text (no shell, no interpreter, no file run).
 * The proof is by erasure: blank those spans and the legacy matcher must find nothing left.
 */
function rewirePhrasesAreData(text) {
  const scan = scanShellStrict(text);
  if (!scan) return false;
  const hasHit = (t) => legacySegments(t).some((seg) => legacyRewireKind(seg));
  const queries = new Set(scan.commands.filter(isHooksPathQueryCommand));
  let residue = blankSpans(text, [...queries].map((c) => [c.start, c.end]));
  if (!hasHit(residue)) return true;
  const data = new Set(scan.commands.filter((c) => !queries.has(c) && isRewireDataCommand(c, text)));
  residue = blankSpans(residue, [...data].flatMap((c) => c.data));
  if (hasHit(residue)) return false;
  return scan.commands.every((c) => queries.has(c) || data.has(c) || isRewireInertCommand(c));
}

/**
 * git.repo-rewire: first rewiring git command of `gitCmd`, or null. `rawCmd` is the command exactly as the shell
 * gets it (gitCmd may have data heredoc bodies compacted and line endings normalised): the lift is proved on it.
 * @returns {{ kind: "rename" | "worktree" | "hooks", segment: string } | null}
 */
function findRepoRewire(gitCmd, rawCmd = gitCmd) {
  const text = String(gitCmd || "");
  // Fast path: every rewiring kind needs `git` plus one of these words (tokens and legacy matcher alike),
  // so commands without them skip everything below (50 KB bodies stay linear). Checked on the text
  // without quotes or backslashes, as the tokenizer sees it: `git work""tree` must not skip the tokens.
  const bare = text.replace(/["'\\]/g, "");
  if (!/git/i.test(bare) || !/worktree|branch|hookspath/i.test(bare)) return null;
  // A backslash-newline joins two lines for bash: between words (`worktree \⏎ add`) or inside one (`a\⏎dd`).
  const variants = [...new Set([text, text.replace(/\\\r?\n/g, " "), text.replace(/\\\r?\n/g, "")])];
  const noContinuation = variants.length === 1;
  // 1. Token pass: only adds blocks.
  for (const variant of variants.slice(noContinuation ? 0 : 1)) {
    for (const raw of splitShellSegments(variant)) {
      const kind = rewireKindOfTokens(tokenizeShellSegment(raw));
      if (kind) return { kind, segment: raw.trim() };
    }
  }
  // 2. The pre-L-004 matcher, over the text as written and with continuation lines joined.
  let hit = null;
  for (const variant of variants) {
    for (const seg of legacySegments(variant)) {
      const kind = legacyRewireKind(seg);
      if (kind) {
        hit = { kind, segment: seg.trim() };
        break;
      }
    }
    if (hit) break;
  }
  if (!hit) return null;
  // 3. The only lift: every phrase is provably data (never when a line continuation is involved). The proof
  // reads the raw command, not the compacted text: what counts is what the shell will read.
  if (noContinuation && rewirePhrasesAreData(String(rawCmd || ""))) return null;
  return hit;
}

/**
 * Regex for a path INTO this repo's harness sources: repo-relative (`harness/x`, `./harness/x`) or absolute
 * under repoRoot (Windows, forward-slash and Git Bash `/c/...` forms). Paths like /tmp/x/harness/ do not match.
 */
function harnessPathPattern(repoRoot) {
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const fwd = path.resolve(repoRoot).replace(/\\/g, "/");
  const roots = new Set([fwd, fwd.replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)]);
  const abs = [...roots].map((r) => esc(r).replace(/\//g, "[/\\\\]")).join("|");
  return `(?:(?:^|[\\s"'=(\`])(?:\\.[/\\\\])?|(?:${abs})[/\\\\])${HARNESS_DIRS}`;
}

/** Evaluate an inline/stdin interpreter invocation for writes to protected harness sources. */
function interpreterWritesHarness(inline, seg, ref, repoRoot, depth) {
  if (inline.kind === "shell" || inline.kind === "pwsh") {
    return shellWritesHarness(inline.code, repoRoot, depth + 1);
  }
  const subShells = extractInterpreterShellCommands(inline.code, inline.kind);
  for (const subCmd of subShells) {
    if (shellWritesHarness(subCmd, repoRoot, depth + 1)) return true;
  }
  const codeSafe = stripInlineReadOnlyLiterals(inline.code, inline.kind);
  const targetsHarness = ref.test(codeSafe) || (/\bargv\b/i.test(inline.code) && ref.test(seg));
  if (targetsHarness) {
    if (inline.kind === "python" && PYTHON_WRITE_API.test(inline.code)) return true;
    if (inline.kind === "node" && NODE_WRITE_API.test(inline.code)) return true;
    if (inline.kind === "perl" && PERL_WRITE_API.test(inline.code)) return true;
    if (inline.kind === "ruby" && RUBY_WRITE_API.test(inline.code)) return true;
  }
  return false;
}

/** True if the shell command writes a protected harness source of repoRoot. */
function shellWritesHarness(rawCmd, repoRoot, depth = 0) {
  if (depth > 5) return false;
  const cmd = inlineHeredocSubstitutions(rawCmd);
  const target = harnessPathPattern(repoRoot);
  const ref = new RegExp(target, "i");

  // A2: evaluate interpreter bodies fed via stdin (heredocs or `cat <<EOF | python3`, etc.)
  for (const inv of extractStdinInterpreterInvocations(cmd)) {
    if (interpreterWritesHarness(inv, cmd, ref, repoRoot, depth)) return true;
  }

  const cleaned = parseHeredocs(cmd).strippedAll;
  if (!ref.test(cleaned)) return false;
  for (const seg of splitShellSegments(cleaned)) {
    if (!ref.test(seg)) continue;
    if (hasUnquotedHarnessRedirect(seg, ref)) return true;
    const inline = extractInlineInterpreter(seg);
    if (inline && interpreterWritesHarness(inline, seg, ref, repoRoot, depth)) return true;
    const unquoted = stripQuotedLiterals(seg);
    if (HARNESS_WRITE_VERB.test(unquoted)) return true;
    // cp/install/ln/Copy-Item: only the destination (last argument) matters.
    if (/(^|\s)(cp|install|ln|Copy-Item)\s/i.test(unquoted)) {
      const last = tokenizeShellSegment(seg).filter((a) => !a.startsWith("-")).pop() || "";
      if (ref.test(` ${last}`)) return true;
    }
  }
  return false;
}

/** Read a file relative to cwd or repoRoot; returns "" on error. */
function readBodyFileSafe(file, repoRoot) {
  for (const f of [file, path.resolve(repoRoot, file)]) {
    try {
      return readFileSync(f, "utf8");
    } catch {}
  }
  return "";
}

/** Body text a gh pr create or gh api POST .../pulls will publish (inline --body, --body-file, -f body=..., -F body=@file, --input). */
function prBodyText(cmd, repoRoot) {
  const m = cmd.match(/--body-file[\s=]+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (m) {
    return readBodyFileSafe(m[1] || m[2] || m[3], repoRoot);
  }
  // gh api -F body=@file / --field body=@file
  const apiFile = cmd.match(/(?:^|\s)(?:-F|--field)(?:[\s=]+)["']?body=@([^"'\s]+)["']?/);
  if (apiFile) {
    return readBodyFileSafe(apiFile[1], repoRoot);
  }
  // gh api -f body=... / -F body=... / --raw-field body=... / --field body=...
  const apiInline = cmd.match(/(?:^|\s)(?:-[fF]|--(?:raw-)?field)(?:[\s=]+)(?:"body=([^"]*)"|'body=([^']*)'|body=("[^"]*"|'[^']*'|\S+))/);
  if (apiInline) {
    const val = apiInline[1] ?? apiInline[2] ?? apiInline[3] ?? "";
    return val.replace(/^(["'])([\s\S]*)\1$/, "$2");
  }
  // gh api --input file.json
  const apiInput = cmd.match(/(?:^|\s)--input[\s=]+(?:"([^"]+)"|'([^']+)'|(\S+))/);
  if (apiInput) {
    const raw = readBodyFileSafe(apiInput[1] || apiInput[2] || apiInput[3], repoRoot);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.body === "string") return parsed.body;
      } catch {}
      return raw;
    }
  }
  return cmd;
}

/** True when a gh pr/api segment has `--repo/-R owner/name` flags and all differ from the origin of repoRoot. */
function targetsOtherRepo(cmd, repoRoot) {
  if (!/(^|[(\s])gh\s+(pr|api)\s/.test(cmd)) return false;
  let repos;
  if (/(^|[(\s])gh\s+api\s/.test(cmd)) {
    // gh api ignores --repo: the target is the `repos/<owner>/<name>/` path ({owner}/{repo} = this repo).
    // Path traversal (`..`, `%2e`) could point the request back at this repo: never exempt it.
    if (/repos\/[^\s"']*(\.\.|%2e)/i.test(cmd)) return false;
    repos = [...cmd.matchAll(/repos\/([\w.-]+\/[\w.-]+)\//g)].map((m) => m[1].toLowerCase());
  } else {
    repos = [...cmd.matchAll(/(?:--repo|\s-R)[\s=]+["']?([\w.-]+\/[\w.-]+)/g)].map((m) => m[1].toLowerCase());
  }
  if (!repos.length) return false;
  const res = spawnSync("git", ["remote", "get-url", "origin"], { cwd: repoRoot, encoding: "utf8" });
  const origin = res.status === 0 ? res.stdout.trim().match(/[/:]([\w.-]+\/[\w.-]+?)(\.git)?$/) : null;
  return Boolean(origin) && repos.every((r) => r !== origin[1].toLowerCase());
}

/**
 * Runs harness-merge-check.mjs for the PR selector; returns "" if mergeable, else the reasons.
 * Verify only: the required `harness/merge-check` status is posted by CI (GitHub Actions app). A status posted
 * here by the user would be newer, would not count for branch protection and would hide the CI one.
 */
function mergeCheck(selector, repoRoot) {
  const script = path.join(here, "..", "scripts", "harness-merge-check.mjs");
  const args = [script];
  if (selector) args.push(selector);
  const res = spawnSync(process.execPath, args, { cwd: repoRoot, encoding: "utf8" });
  return res.status === 0 ? "" : (res.stderr || res.stdout || "merge check failed").trim();
}

const SHELL_POLLING_MESSAGE =
  "Polling prohibido. Para CI: `node harness-kit/core/scripts/harness-pr-status.mjs <n> --wait-checks` (una sola llamada) o `multica issue wakeup --until-pr checks`. Para hijos/estados: `--until-children-done` / `--until-status`. Para esperar un servidor local en E2E, juntá la espera y la verificación (`Invoke-WebRequest`/`curl`/`Test-NetConnection`/`Get-NetTCPConnection` contra `localhost`) en un solo comando.";

const LOOP_KEYWORDS = new Set(["while", "for", "do", "until", "foreach"]);
/** Pipeline iteration over finite input: a loop for polling purposes only when it also polls a status. */
const PIPELINE_LOOP_KEYWORDS = new Set(["foreach-object", "%"]);
/** A status poll after a sub-second settle wait (no loop) is a one-off check, not polling (e.g. `Start-Sleep -Milliseconds 800; multica daemon status`). */
const STATUS_POLL_MAX_WAIT_SECONDS = 1;
const CLAUSE_PREFIX_KEYWORDS = new Set([
  "do",
  "then",
  "else",
  "elif",
  "try",
  "catch",
  "finally",
  "!",
  "time",
  "command",
  "builtin",
  "exec",
  "until",
]);
const LOCAL_CHECK_PROGRAMS = new Set([
  "invoke-webrequest",
  "curl",
  "test-netconnection",
  "get-nettcpconnection",
]);
const LOCAL_HOST_TOKEN_RE = /^(?:https?:\/\/)?(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/.*)?$/i;

/** Split a shell command into clauses by operators and unquoted block braces `{` / `}` (ignoring `${...}`). */
function splitPollingClauses(cmd) {
  const clauses = [];
  let cur = "";
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      cur += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < cmd.length) {
        cur += ch + cmd[++i];
        continue;
      }
      if (ch === '"') quote = null;
      cur += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < cmd.length) {
      cur += ch + cmd[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "}") {
      if (cur.trim()) clauses.push(cur);
      cur = "";
      continue;
    }
    if (ch === "{" && cmd[i - 1] !== "$") {
      if (cur.trim()) clauses.push(cur);
      cur = "";
      continue;
    }
    if (ch === "|") {
      if (cur.trim()) clauses.push(cur);
      cur = "";
      if (cmd[i + 1] === "|" || cmd[i + 1] === "&") i++;
      continue;
    }
    if (ch === "&") {
      const prev = cmd[i - 1] || "";
      const next = cmd[i + 1] || "";
      if (prev === ">" || prev === "<" || next === ">") {
        cur += ch;
        continue;
      }
      if (cur.trim()) clauses.push(cur);
      cur = "";
      if (next === "&") i++;
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) clauses.push(cur);
  return clauses;
}

function parseDurationSecondsToken(raw) {
  const m = String(raw || "").trim().match(/^(\d+(?:\.\d+)?)(ms|s|m|h|d)?$/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || "s").toLowerCase();
  if (unit === "ms") return val / 1000;
  if (unit === "m") return val * 60;
  if (unit === "h") return val * 3600;
  if (unit === "d") return val * 86400;
  return val;
}

function programBaseName(token) {
  const cleaned = String(token || "").trim().replace(/^&/, "");
  const base = cleaned.split(/[/\\]/).pop() || "";
  return base.replace(/\.exe$/i, "").toLowerCase();
}

function parseNonNegativeNumber(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  const num = Number(s);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

/**
 * Detect wait duration in seconds if a clause's program is a wait command, or null otherwise.
 * Matches: Start-Sleep, sleep, cmd `timeout /t <n>`, and `ping -n <n> 127.0.0.1`.
 */
function parseWaitClauseSeconds(tokens) {
  if (tokens.length === 0) return null;
  const prog = programBaseName(tokens[0]);
  const args = tokens.slice(1);

  if (prog === "start-sleep" || prog === "sleep") {
    if (args.length === 0) return null;
    let total = 0;
    let found = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      const lower = a.toLowerCase();
      const colonMatch = lower.match(/^-(seconds?|sec|s|milliseconds?|millis?|ms|m):(.+)$/);
      if (colonMatch) {
        const isMs = colonMatch[1].startsWith("m");
        const num = parseNonNegativeNumber(colonMatch[2]);
        total += num !== null ? (isMs ? num / 1000 : num) : Infinity;
        found = true;
        continue;
      }
      if (/^-(seconds?|sec|s)$/i.test(a)) {
        const next = args[++i];
        const secs = parseDurationSecondsToken(next);
        total += secs === null ? Infinity : secs;
        found = true;
        continue;
      }
      if (/^-(milliseconds?|millis?|ms|m)$/i.test(a)) {
        const next = args[++i];
        const num = parseNonNegativeNumber(next);
        total += num !== null ? num / 1000 : Infinity;
        found = true;
        continue;
      }
      if (a.startsWith("-")) continue;
      const secs = parseDurationSecondsToken(a);
      total += secs === null ? Infinity : secs;
      found = true;
    }
    return found ? total : null;
  }

  // cmd `timeout /t <n>` only; coreutils `timeout <n> <cmd>` does NOT count.
  if (prog === "timeout") {
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (/^\/t$/i.test(a)) {
        const next = args[++i];
        const num = parseNonNegativeNumber(next);
        return num !== null ? num : Infinity;
      }
      const inline = a.match(/^\/t:(.+)$/i);
      if (inline) {
        const num = parseNonNegativeNumber(inline[1]);
        return num !== null ? num : Infinity;
      }
    }
    return null;
  }

  // `ping -n <n> 127.0.0.1`
  if (prog === "ping") {
    const targetsLoopback = args.some((a) => a === "127.0.0.1");
    if (!targetsLoopback) return null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (/^[-/]n$/i.test(a)) {
        const next = args[++i];
        const count = parseNonNegativeNumber(next);
        return count !== null ? Math.max(0, count - 1) : Infinity;
      }
      const inline = a.match(/^[-/]n:?(.+)$/i);
      if (inline) {
        const count = parseNonNegativeNumber(inline[1]);
        return count !== null ? Math.max(0, count - 1) : Infinity;
      }
    }
    return null;
  }

  return null;
}

function isStatusPollClause(tokens) {
  if (tokens.length === 0) return false;
  const rawProg = tokens[0];
  const prog = programBaseName(rawProg);
  const args = tokens.slice(1);

  if (prog === "gh") {
    const pos = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-R" || a === "--repo" || a === "--hostname") {
        i++;
        continue;
      }
      if (a.startsWith("-")) continue;
      pos.push(a.toLowerCase());
      if (pos.length >= 2) break;
    }
    if (pos[0] === "pr" && (pos[1] === "checks" || pos[1] === "view")) return true;
    if (pos[0] === "run" && (pos[1] === "view" || pos[1] === "list" || pos[1] === "watch")) return true;
    return false;
  }

  if (prog === "multica" || /MULTICA_CLI_PATH/i.test(rawProg)) {
    for (const a of args) {
      if (a.startsWith("-")) continue;
      const lower = a.toLowerCase();
      if (lower === "get" || lower === "status" || lower === "runs" || lower === "list") return true;
    }
  }

  return false;
}

function isLocalCheckClause(tokens) {
  if (tokens.length < 2) return false;
  const prog = programBaseName(tokens[0]);
  if (!LOCAL_CHECK_PROGRAMS.has(prog)) return false;
  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (LOCAL_HOST_TOKEN_RE.test(tok)) return true;
    const eqIdx = tok.search(/[=:]/);
    if (eqIdx > 0 && tok.startsWith("-")) {
      const val = tok.slice(eqIdx + 1);
      if (LOCAL_HOST_TOKEN_RE.test(val)) return true;
    }
  }
  return false;
}

/**
 * Evaluate active waits and polling (`shell.polling` block vs `shell.wait` allow telemetry).
 * Returns null if the command has no wait segment.
 */
export function evaluateShellPolling(cmd) {
  const clean = stripHeredocBodies(cmd);
  const clauses = splitPollingClauses(clean);

  let hasWait = false;
  let totalWaitSeconds = 0;
  let hasLoop = false;
  let hasPipelineLoop = false;
  let hasStatusPoll = false;
  let hasLocalCheck = false;

  for (const clause of clauses) {
    let tokens = tokenizeShellSegment(clause);
    if (tokens.length === 0) continue;

    // Peel leading control keywords, variable assignments, and PowerShell `$x =` assignments.
    let idx = 0;
    while (idx < tokens.length) {
      const t = tokens[idx];
      const lower = t.toLowerCase();
      if (LOOP_KEYWORDS.has(lower)) {
        hasLoop = true;
      }
      if (PIPELINE_LOOP_KEYWORDS.has(lower)) {
        hasPipelineLoop = true;
      }
      if (CLAUSE_PREFIX_KEYWORDS.has(lower)) {
        idx++;
        continue;
      }
      if (/^[A-Za-z_]\w*=/.test(t)) {
        idx++;
        continue;
      }
      if (/^\$[A-Za-z_][\w:]*$/.test(t) && tokens[idx + 1] === "=") {
        idx += 2;
        continue;
      }
      break;
    }

    const effective = tokens.slice(idx);
    if (effective.length === 0) continue;

    const firstLower = effective[0].toLowerCase();
    if (LOOP_KEYWORDS.has(firstLower)) {
      hasLoop = true;
    }

    const waitSecs = parseWaitClauseSeconds(effective);
    if (waitSecs !== null) {
      hasWait = true;
      totalWaitSeconds += waitSecs;
      continue;
    }

    if (isStatusPollClause(effective)) {
      hasStatusPoll = true;
    }
    if (isLocalCheckClause(effective)) {
      hasLocalCheck = true;
    }
  }

  if (!hasWait) return null;

  const loops = hasLoop || (hasPipelineLoop && hasStatusPoll);
  const longStatusPoll = hasStatusPoll && totalWaitSeconds > STATUS_POLL_MAX_WAIT_SECONDS;
  if ((loops || longStatusPoll || (totalWaitSeconds > 5 && !hasLocalCheck)) && !skipped("shell.polling")) {
    return {
      allowed: false,
      ruleId: "shell.polling",
      reason: SHELL_POLLING_MESSAGE,
    };
  }

  return {
    allowed: true,
    ruleId: "shell.wait",
  };
}

/**
 * Strip heredoc bodies (both closed and truncated/unclosed) and PowerShell here-strings
 * line by line, respecting quotes on header lines.
 */
function stripAllHeredocBodies(cmd) {
  return parseHeredocs(cmd).strippedAll;
}

/** Read a `$(...)` command substitution starting at `start` (pointing at `$`), returning `{ content, end }`. */
function readDollarSub(str, start) {
  let i = start + 2; // past "$("
  let depth = 1;
  let quote = null;
  let content = "";
  while (i < str.length && depth > 0) {
    const ch = str[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      content += ch;
      i++;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < str.length) {
        content += ch + str[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        quote = null;
        content += ch;
        i++;
        continue;
      }
      if (ch === "$" && str[i + 1] === "(") {
        const nested = readDollarSub(str, i);
        content += "$(" + nested.content + (nested.closed ? ")" : "");
        i = nested.end;
        continue;
      }
      content += ch;
      i++;
      continue;
    }
    if (ch === "\\" && i + 1 < str.length) {
      content += ch + str[i + 1];
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      content += ch;
      i++;
      continue;
    }
    if (ch === "(") {
      depth++;
      content += ch;
      i++;
      continue;
    }
    if (ch === ")") {
      depth--;
      if (depth === 0) return { content, end: i + 1, closed: true };
      content += ch;
      i++;
      continue;
    }
    content += ch;
    i++;
  }
  return { content, end: i, closed: false };
}

/** Read a backtick command substitution starting at `start` (pointing at `` ` ``). */
function readBacktickSub(str, start, inDoubleQuotes) {
  let i = start + 1;
  let content = "";
  while (i < str.length) {
    const ch = str[i];
    if (ch === "\\" && i + 1 < str.length) {
      const next = str[i + 1];
      if (next === "$" || next === "`" || next === "\\" || (inDoubleQuotes && next === '"')) {
        content += next;
      } else {
        content += ch + next;
      }
      i += 2;
      continue;
    }
    if (ch === "`") {
      return { content, end: i + 1 };
    }
    content += ch;
    i++;
  }
  return { content, end: i };
}

/**
 * Extract top-level segments and any command substitutions (`$(...)` and backticks)
 * outside single quotes (including inside double quotes). Strips shell `#` comments.
 */
function extractShellCommandsAndSubs(cmd) {
  const clean = stripAllHeredocBodies(cmd);
  const subs = [];
  let stripped = "";
  let quote = null;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      stripped += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < clean.length) {
        stripped += ch + clean[i + 1];
        i++;
        continue;
      }
      if (ch === '"') {
        quote = null;
        stripped += ch;
        continue;
      }
      if (ch === "$" && clean[i + 1] === "(") {
        const sub = readDollarSub(clean, i);
        subs.push(sub.content);
        i = sub.end - 1;
        continue;
      }
      if (ch === "`") {
        const sub = readBacktickSub(clean, i, true);
        subs.push(sub.content);
        i = sub.end - 1;
        continue;
      }
      stripped += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < clean.length) {
      stripped += ch + clean[i + 1];
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      stripped += ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /[\s;|&(\n]/.test(clean[i - 1]))) {
      while (i < clean.length && clean[i] !== "\n") i++;
      if (i < clean.length) stripped += "\n";
      continue;
    }
    if (ch === "$" && clean[i + 1] === "(") {
      const sub = readDollarSub(clean, i);
      subs.push(sub.content);
      i = sub.end - 1;
      continue;
    }
    if (ch === "`") {
      const sub = readBacktickSub(clean, i, false);
      subs.push(sub.content);
      i = sub.end - 1;
      continue;
    }
    stripped += ch;
  }
  return { segments: splitShellSegments(stripped), subs };
}

const GH_CMD_PREFIX_KEYWORDS = new Set([
  "if",
  "then",
  "elif",
  "else",
  "do",
  "while",
  "until",
  "!",
  "time",
  "nohup",
  "exec",
  "command",
  "builtin",
  "sudo",
  "env",
  "&",
]);

const GH_PR_MERGE_VALUE_FLAGS = new Set([
  "-b",
  "--body",
  "-F",
  "--body-file",
  "-t",
  "--subject",
  "--author-email",
  "--match-head-commit",
  "-R",
  "--repo",
]);

const START_PROCESS_FLAGS = new Set([
  "-wait",
  "-nonewwindow",
  "-passthru",
  "-workingdirectory",
  "-windowstyle",
  "-verb",
  "-credential",
  "-redirectstandardinput",
  "-redirectstandardoutput",
  "-redirectstandarderror",
  "-useNewEnvironment".toLowerCase(),
  "-loaduserprofile",
  "-environment",
  "-filepath",
  "-argumentlist",
  "-args",
]);

/**
 * Unwrap PowerShell `Start-Process [-FilePath] <bin> [-ArgumentList <args>] ...`
 * into an equivalent token array `[bin, ...args]`, or null if not a Start-Process call.
 */
function unwrapStartProcess(tokens, idx) {
  const bin = tokens[idx].split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
  if (bin !== "start-process" && bin !== "saps" && bin !== "start") return null;
  let filePath = "";
  const argTokens = [];
  for (let j = idx + 1; j < tokens.length; j++) {
    const t = tokens[j];
    const tl = t.toLowerCase();
    if (tl === "-filepath") {
      if (tokens[j + 1]) filePath = tokens[++j];
      continue;
    }
    if (tl === "-argumentlist" || tl === "-args") {
      j++;
      while (j < tokens.length) {
        const at = tokens[j];
        if (START_PROCESS_FLAGS.has(at.toLowerCase())) {
          j--;
          break;
        }
        argTokens.push(at);
        j++;
      }
      continue;
    }
    if (START_PROCESS_FLAGS.has(tl)) {
      // Flags with a value argument
      if (tl !== "-wait" && tl !== "-nonewwindow" && tl !== "-passthru" && tl !== "-usenewenvironment" && tl !== "-loaduserprofile") {
        j++;
      }
      continue;
    }
    if (!filePath && !t.startsWith("-")) {
      filePath = t;
    } else if (filePath && !t.startsWith("-") && argTokens.length === 0) {
      // Positional -ArgumentList (`Start-Process gh 'pr','create','--fill'` or `'pr', 'create', '--fill'`)
      argTokens.push(t);
      while (
        j + 1 < tokens.length &&
        (argTokens[argTokens.length - 1].endsWith(",") || tokens[j + 1] === "," || tokens[j + 1].startsWith(","))
      ) {
        const next = tokens[j + 1];
        if (START_PROCESS_FLAGS.has(next.toLowerCase())) break;
        argTokens.push(next);
        j++;
      }
    }
  }
  if (!filePath) return null;
  const flatArgs = [];
  for (const raw of argTokens) {
    const cleaned = raw.replace(/^@\(/, "").replace(/\)$/, "");
    // Comma-separated PowerShell list (`'pr','create','--fill'` -> `pr,create,--fill`)
    const parts = cleaned.includes(",") ? cleaned.split(",") : [cleaned];
    for (const part of parts) {
      const p = part.trim().replace(/^['"]|['"]$/g, "");
      if (!p) continue;
      if (/\s/.test(p) && parts.length === 1 && argTokens.length === 1) {
        flatArgs.push(...tokenizeShellSegment(p));
      } else {
        flatArgs.push(p);
      }
    }
  }
  return [filePath, ...flatArgs];
}

/** Extract PR selector from `gh pr merge` arguments. */
function extractGhMergeSelector(args) {
  for (let a = 0; a < args.length; a++) {
    const tok = args[a];
    if (GH_PR_MERGE_VALUE_FLAGS.has(tok)) {
      a++;
      continue;
    }
    if (tok.startsWith("-")) continue;
    return tok;
  }
  return "";
}

/** Parse explicit HTTP method and body-field flags from `gh api` arguments. */
function parseGhApiMethod(apiArgs) {
  let explicitMethod = null;
  let hasBodyField = false;
  for (let i = 0; i < apiArgs.length; i++) {
    const tok = apiArgs[i];
    if (tok === "-X" || tok === "--method") {
      explicitMethod = (apiArgs[i + 1] || "").toUpperCase();
      i++;
      continue;
    }
    const xm = tok.match(/^(?:-X=?|--method=)(.+)$/i);
    if (xm) {
      explicitMethod = xm[1].toUpperCase();
      continue;
    }
    if (
      tok === "-f" ||
      tok === "-F" ||
      tok === "--field" ||
      tok === "--raw-field" ||
      tok === "--input" ||
      /^-[fF].+/.test(tok) ||
      /^--(?:field|raw-field|input)=/.test(tok)
    ) {
      hasBodyField = true;
    }
  }
  return { explicitMethod, hasBodyField };
}

/** Inspect a `gh` token list (`tokens[idx]` is `gh`) and push any PR create/merge/API matches. */
function matchGhTokens(tokens, idx, trimmed, matches) {
  const bin = tokens[idx].split(/[/\\]/).pop().replace(/\.exe$/i, "").toLowerCase();
  if (bin !== "gh") return;

  // Skip optional global flags before subcommand (`gh -R owner/repo pr create`)
  let k = idx + 1;
  while (k < tokens.length && tokens[k].startsWith("-")) {
    if (tokens[k] === "-R" || tokens[k] === "--repo") k += 2;
    else k += 1;
  }

  const subcmd = tokens[k]?.toLowerCase();
  const action = tokens[k + 1]?.toLowerCase();
  if (subcmd === "pr" && (action === "create" || action === "new")) {
    matches.push({ action: "pr.create", segment: trimmed, args: tokens.slice(k + 2) });
  } else if (subcmd === "pr" && action === "merge") {
    const args = tokens.slice(k + 2);
    matches.push({ action: "pr.merge", segment: trimmed, args, selector: extractGhMergeSelector(args) });
  } else if (subcmd === "api") {
    const apiArgs = tokens.slice(k + 1);
    const { explicitMethod, hasBodyField } = parseGhApiMethod(apiArgs);

    // L-003 #8 (caveat 8): `gh api graphql` with createPullRequest / mergePullRequest.
    const isGraphql = apiArgs.some(
      (a) => !a.startsWith("-") && /^(?:https?:\/\/[^/\s]+)?\/?graphql\/?(?:\?.*)?$/i.test(a)
    );
    if (isGraphql) {
      let graphqlMutation = null;
      let hasFileQuery = false;
      for (let i = 0; i < apiArgs.length; i++) {
        const tok = apiArgs[i];
        const gm = tok.match(/\b(createPullRequest|mergePullRequest)\b/);
        if (gm) {
          graphqlMutation = gm[1];
          break;
        }
        if (/^query=@/.test(tok) || tok === "--input" || /^--input=/.test(tok)) {
          hasFileQuery = true;
        }
      }
      if (graphqlMutation) {
        matches.push({ action: "graphql.pr", mutation: graphqlMutation, segment: trimmed, args: apiArgs });
      } else if (hasFileQuery) {
        matches.push({ action: "graphql.pr.file", segment: trimmed, args: apiArgs });
      }
    }

    // L-003 #8 (caveat 8): `gh api` targeting full URL `https://api.github.com/.../pulls` (create/merge).
    const fullUrlPullsRe = /^https?:\/\/[^/\s]+\/(?:api\/v3\/)?repos\/[^/\s]+\/[^/\s]+\/pulls(?:\/(\d+)\/merge)?\/?(?:\?.*)?$/i;
    for (const a of apiArgs) {
      if (a.startsWith("-")) continue;
      const fm = a.match(fullUrlPullsRe);
      if (!fm) continue;
      if (fm[1]) {
        if (explicitMethod !== "GET") {
          matches.push({ action: "api.full-url-pr", subaction: "merge", segment: trimmed, args: apiArgs, selector: fm[1] });
        }
      } else {
        const isPost = explicitMethod ? explicitMethod === "POST" : hasBodyField;
        if (isPost) {
          matches.push({ action: "api.full-url-pr", subaction: "create", segment: trimmed, args: apiArgs });
        }
      }
      break;
    }

    let foundMerge = false;
    for (const a of apiArgs) {
      const m = a.match(/pulls\/(\d+)\/merge/i);
      if (m) {
        matches.push({ action: "api.merge", segment: trimmed, args: apiArgs, selector: m[1] });
        foundMerge = true;
        break;
      }
    }
    if (!foundMerge) {
      // A1: REST PR creation: `gh api` on `repos/<o>/<r>/pulls` (no PR number) with explicit or implicit POST.
      const hasPullsCreateEndpoint = apiArgs.some(
        (a) => !a.startsWith("-") && /^\/?repos\/[^/\s]+\/[^/\s]+\/pulls\/?(?:\?.*)?$/i.test(a)
      );
      if (hasPullsCreateEndpoint) {
        const isPost = explicitMethod ? explicitMethod === "POST" : hasBodyField;
        if (isPost) {
          matches.push({ action: "pr.create", viaApi: true, segment: trimmed, args: apiArgs });
        }
      }
    }
  }
}

/** Read query files referenced by `gh api graphql -F query=@file` / `--input file` and detect PR mutations. */
function inspectGraphqlFileArgs(apiArgs, repoRoot) {
  const candidates = [];
  for (let i = 0; i < apiArgs.length; i++) {
    const tok = apiArgs[i];
    const qm = tok.match(/^query=@(.+)$/i);
    if (qm) candidates.push(qm[1]);
    else if (tok === "--input" && apiArgs[i + 1]) candidates.push(apiArgs[++i]);
    else if (/^--input=(.+)$/i.test(tok)) candidates.push(tok.replace(/^--input=/i, ""));
  }
  for (const rawPath of candidates) {
    const p = rawPath.replace(/^["']|["']$/g, "");
    const resolved = path.isAbsolute(p) ? p : path.resolve(repoRoot, p);
    try {
      if (!existsSync(resolved) || statSync(resolved).size > 1024 * 1024) continue;
      const content = readFileSync(resolved, "utf8");
      const m = content.match(/\b(createPullRequest|mergePullRequest)\b/);
      if (m) return m[1];
    } catch {}
  }
  return null;
}

const GET_CMD_VALUE_FLAGS = new Set([
  "-commandtype",
  "-module",
  "-fullyqualifiedmodule",
  "-erroraction",
  "-ea",
  "-warningaction",
  "-wa",
  "-argumentlist",
  "-totalcount",
  "-parametername",
  "-parametertype",
  "-verb",
  "-noun",
]);

/** Extract the target command name from a `Get-Command ...` / `gcm ...` expression, or null. */
function parseGetCommandTarget(expr) {
  let inner = String(expr || "").trim();
  // Unwrap nested parens and trailing property access like `((Get-Command gh).Source)`
  while (inner.startsWith("(")) {
    const bal = readBalancedParens(inner, 0);
    if (!bal) break;
    const after = inner.slice(bal.end).trim();
    if (after && !/^(?:\.[A-Za-z_]\w*)+$/.test(after)) break;
    inner = bal.inner.trim();
  }
  const tokens = tokenizeShellSegment(inner);
  if (tokens.length < 2) return null;
  const head = tokens[0].toLowerCase();
  if (head !== "get-command" && head !== "gcm") return null;
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i];
    const tl = t.toLowerCase();
    if (tl === "-name" && tokens[i + 1]) return tokens[i + 1];
    if (/^-name:/i.test(t)) return t.slice(6);
    if (GET_CMD_VALUE_FLAGS.has(tl)) {
      i++;
      continue;
    }
    if (t.startsWith("-")) continue;
    return t;
  }
  return null;
}

/**
 * L-003 #8 (caveat 8): extract unwrapped commands from PowerShell indirect invocations
 * via `& (Get-Command <cmd>) <args>`, `. (gcm <cmd>).Source <args>`, or
 * `$c = Get-Command <cmd>; & $c <args>` (ignoring quoted literals, comments, and data heredocs).
 */
function extractPwshIndirectCommands(rawCmd) {
  const base = stripUnquotedComments(parseHeredocs(rawCmd).strippedAll);
  const unwrapped = [];

  // 1) Inline call operator: `& (Get-Command gh) pr create --fill` or `. (gcm 'gh').Source pr merge 12`
  let quote = null;
  for (let i = 0; i < base.length; i++) {
    const ch = base[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < base.length) {
        i++;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (ch === "\\" && i + 1 < base.length) {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if ((ch === "&" || ch === ".") && (i === 0 || /[\s;|&({\n]/.test(base[i - 1]))) {
      if (ch === "&" && (base[i + 1] === "&" || base[i + 1] === ">")) {
        i++;
        continue;
      }
      let j = i + 1;
      while (j < base.length && (base[j] === " " || base[j] === "\t")) j++;
      if (base[j] !== "(") continue;
      const bal = readBalancedParens(base, j);
      if (!bal) continue;
      const target = parseGetCommandTarget(bal.inner);
      if (!target) continue;
      // Skip optional `.Source` / `.Path` / `.Definition` property chain after closing paren
      let k = bal.end;
      const propMatch = base.slice(k).match(/^(?:\.[A-Za-z_]\w*)+/);
      if (propMatch) k += propMatch[0].length;
      // Collect trailing arguments until unquoted statement separator
      let argEnd = k;
      let aq = null;
      while (argEnd < base.length) {
        const ac = base[argEnd];
        if (aq === "'") {
          if (ac === "'") aq = null;
          argEnd++;
          continue;
        }
        if (aq === '"') {
          if (ac === "\\" && argEnd + 1 < base.length) {
            argEnd += 2;
            continue;
          }
          if (ac === '"') aq = null;
          argEnd++;
          continue;
        }
        if (ac === "'" || ac === '"') {
          aq = ac;
          argEnd++;
          continue;
        }
        if (ac === ";" || ac === "\n" || ac === "|" || ac === "}") break;
        if (ac === "&" && base[argEnd + 1] === "&") break;
        argEnd++;
      }
      const rest = base.slice(k, argEnd).trim();
      unwrapped.push(rest ? `${shellQuoteArg(target)} ${rest}` : shellQuoteArg(target));
      i = argEnd - 1;
    }
  }

  // 2) Variable indirection: `$c = Get-Command gh; & $c pr create --fill`
  const cmdVars = new Map();
  for (const seg of splitShellSegments(base)) {
    const trimmed = seg.trim();
    const assign = trimmed.match(/^(\$[A-Za-z_]\w*)\s*=\s*([\s\S]+)$/);
    if (assign) {
      const target = parseGetCommandTarget(assign[2]);
      if (target) cmdVars.set(assign[1].toLowerCase(), target);
      continue;
    }
    if (cmdVars.size === 0) continue;
    // splitShellSegments strips `&`, so a segment after `&` starts with `$var ...`, and `. $var ...` starts with `.`
    const callMatch = trimmed.match(/^(?:\.\s+)?(\$[A-Za-z_]\w*)(?:\.[A-Za-z_]\w*)*(?:\s+([\s\S]*))?$/);
    if (callMatch) {
      const target = cmdVars.get(callMatch[1].toLowerCase());
      if (target) {
        const rest = (callMatch[2] || "").trim();
        unwrapped.push(rest ? `${shellQuoteArg(target)} ${rest}` : shellQuoteArg(target));
      }
    }
  }

  return unwrapped;
}

/** Strip shell `#` comments outside quotes. */
function stripUnquotedComments(str) {
  let out = "";
  let quote = null;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (quote === "'") {
      if (ch === "'") quote = null;
      out += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === "\\" && i + 1 < str.length) {
        out += ch + str[++i];
        continue;
      }
      if (ch === '"') quote = null;
      out += ch;
      continue;
    }
    if (ch === "\\" && i + 1 < str.length) {
      out += ch + str[++i];
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === "#" && (i === 0 || /[\s;|&(\n]/.test(str[i - 1]))) {
      while (i < str.length && str[i] !== "\n") i++;
      if (i < str.length) out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

/**
 * Detect `gh pr create`, `gh pr merge`, `gh api .../pulls` POST, and `gh api .../pulls/<n>/merge`
 * invocations in real command position (ignoring single quotes, double-quoted literals outside
 * `$(...)`/backticks, and data heredoc bodies; recursing into `bash -c`, `sh -c`, `pwsh -Command`,
 * `eval`, `cmd /c`, `iex`, `Start-Process`, stdin-fed interpreters, and Python/Node shell calls).
 */
export function detectGhPrCommands(rawCmd, depth = 0) {
  if (depth > 5 || !rawCmd) return [];
  // R1: `bash -c "$(cat <<'EOF' … EOF)"`, `eval "$(cat <<EOF …)"` and a bare `$(cat <<EOF …)` run the heredoc body.
  const cmd = inlineHeredocSubstitutions(rawCmd);
  const matches = [];

  // A2: check stdin-fed interpreters (`bash <<EOF`, `cat <<EOF | sh`, `echo "..." | bash`, etc.)
  for (const inv of extractStdinInterpreterInvocations(cmd)) {
    if (inv.kind === "shell" || inv.kind === "pwsh") {
      matches.push(...detectGhPrCommands(inv.code, depth + 1));
    } else if (inv.kind === "python" || inv.kind === "node") {
      for (const subCmd of extractInterpreterShellCommands(inv.code, inv.kind)) {
        matches.push(...detectGhPrCommands(subCmd, depth + 1));
      }
    }
  }

  const { segments, subs } = extractShellCommandsAndSubs(cmd);

  for (const sub of subs) {
    matches.push(...detectGhPrCommands(sub, depth + 1));
  }

  for (const seg of segments) {
    const trimmed = seg.trim().replace(/^[{(\s]+/, "").replace(/[})\s]+$/, "");
    if (!trimmed) continue;

    // Recurse into `bash -c`, `sh -c`, `pwsh -Command`, `eval`, `cmd /c`, `iex`, and Python/Node shell calls.
    const inline = extractInlineInterpreter(trimmed);
    if (inline) {
      if (inline.kind === "shell" || inline.kind === "pwsh") {
        matches.push(...detectGhPrCommands(inline.code, depth + 1));
        continue;
      }
      if (inline.kind === "python" || inline.kind === "node") {
        for (const subCmd of extractInterpreterShellCommands(inline.code, inline.kind)) {
          matches.push(...detectGhPrCommands(subCmd, depth + 1));
        }
      }
    }

    const tokens = tokenizeShellSegment(trimmed);
    const idx = skipCommandWrappers(tokens);
    if (idx >= tokens.length) continue;

    // PowerShell `Start-Process gh -ArgumentList 'pr','create',...`
    const spTokens = unwrapStartProcess(tokens, idx);
    if (spTokens) {
      matchGhTokens(spTokens, 0, spTokens.join(" "), matches);
      const spInline = extractInlineInterpreter(spTokens.join(" "));
      if (spInline && (spInline.kind === "shell" || spInline.kind === "pwsh")) {
        matches.push(...detectGhPrCommands(spInline.code, depth + 1));
      }
      continue;
    }

    matchGhTokens(tokens, idx, trimmed, matches);
  }

  // A1 safety net: if the structural detector found nothing at top level, run the legacy regex
  // on the command stripped of data heredocs, comments, and quoted literals so an unknown wrapper
  // cannot reopen the bypass.
  if (depth === 0 && matches.length === 0) {
    const safeText = stripQuotedLiterals(stripUnquotedComments(parseHeredocs(cmd).strippedAll));
    if (/(^|[;&|(\s])gh(?:\s+(?:-R|--repo)\s+\S+)?\s+pr\s+(?:create|new)(\s|$)/i.test(safeText)) {
      matches.push({ action: "pr.create", segment: cmd, args: [], safetyNet: true });
    } else {
      const mm = safeText.match(/(^|[;&|(\s])gh(?:\s+(?:-R|--repo)\s+\S+)?\s+pr\s+merge((?:\s+[^;&|\n]*)?)/i);
      if (mm) {
        const args = tokenizeShellSegment(mm[2] || "");
        matches.push({ action: "pr.merge", segment: cmd, args, selector: extractGhMergeSelector(args), safetyNet: true });
      } else {
        const am = safeText.match(/(^|[;&|(\s])gh\s+api\s+[^;&|\n]*pulls\/(\d+)\/merge/i);
        if (am) {
          matches.push({ action: "api.merge", segment: cmd, args: [], selector: am[2], safetyNet: true });
        }
      }
    }
  }

  return matches;
}

/**
 * Commands in real command position (L-003 #7): clauses split like `shell.polling`, data heredocs
 * stripped, leading control keywords / `VAR=x` / PowerShell `$x =` peeled. Quoted text is never a command.
 */
export function commandPositionClauses(cmd) {
  const out = [];
  for (const clause of splitPollingClauses(stripHeredocBodies(String(cmd || "")))) {
    const tokens = tokenizeShellSegment(clause);
    let idx = 0;
    while (idx < tokens.length) {
      const t = tokens[idx];
      if (CLAUSE_PREFIX_KEYWORDS.has(t.toLowerCase()) || /^[A-Za-z_]\w*=/.test(t)) idx++;
      else if (/^\$[A-Za-z_][\w:]*$/.test(t) && tokens[idx + 1] === "=") idx += 2;
      else break;
    }
    if (idx < tokens.length) out.push(tokens.slice(idx));
  }
  return out;
}

/** First `n` positional (non-flag) arguments, lower-cased; `valueFlags` consume the next token. */
function positionalArgs(args, n, valueFlags = new Set()) {
  const pos = [];
  for (let i = 0; i < args.length && pos.length < n; i++) {
    const a = args[i];
    if (valueFlags.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith("-")) continue;
    pos.push(a.toLowerCase());
  }
  return pos;
}

/** True when a clause asks for help (`-h` / `--help`): it prints usage and never runs the command. */
function isHelpClause(tokens) {
  return tokens.slice(1).some((t) => t === "-h" || t === "--help");
}

/**
 * Bodies of `$(…)` and backtick command substitutions (GOZS-1834): `B=$("$MULTICA_CLI_PATH" issue create …)` runs
 * the CLI even though the clause starts with an assignment. Single-quoted text is literal and is skipped.
 * @param {string} cmd
 * @returns {string[]}
 */
export function commandSubstitutions(cmd) {
  const text = String(cmd || "");
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) break;
      i = end;
      continue;
    }
    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end < 0) break;
      if (end > i + 1) out.push(text.slice(i + 1, end));
      i = end;
      continue;
    }
    if (ch === "$" && text[i + 1] === "(" && text[i + 2] !== "(") {
      let depth = 1;
      let j = i + 2;
      for (; j < text.length && depth > 0; j++) {
        if (text[j] === "(") depth++;
        else if (text[j] === ")") depth--;
      }
      out.push(text.slice(i + 2, depth === 0 ? j - 1 : j));
      i = j - 1;
    }
  }
  return out;
}

/** Variable names assigned from `MULTICA_CLI_PATH` in the command (`M="$MULTICA_CLI_PATH"`, `$m = $env:MULTICA_CLI_PATH`). */
function multicaAliases(cmd) {
  const names = new Set();
  const text = String(cmd || "");
  const ref = String.raw`["']?\$(?:\{MULTICA_CLI_PATH\}|MULTICA_CLI_PATH|env:MULTICA_CLI_PATH)["']?(?=[\s;&|)]|$)`;
  for (const m of text.matchAll(new RegExp(String.raw`(?:^|[\s;&|(])([A-Za-z_]\w*)=` + ref, "gi"))) names.add(m[1].toLowerCase());
  for (const m of text.matchAll(new RegExp(String.raw`\$([A-Za-z_]\w*)\s*=\s*` + ref, "gi"))) names.add(m[1].toLowerCase());
  return names;
}

/** True when a clause's program token is the Multica CLI: `multica`, `MULTICA_CLI_PATH` or an alias of it. */
function isMulticaProgram(token, aliases) {
  if (programBaseName(token) === "multica" || /MULTICA_CLI_PATH/i.test(token)) return true;
  const m = /^\$\{?([A-Za-z_]\w*)\}?$/.exec(String(token || ""));
  return Boolean(m && aliases.has(m[1].toLowerCase()));
}

/**
 * Token lists of every Multica CLI clause in command position (GOZS-1834): direct calls, `MULTICA_CLI_PATH`, a
 * variable assigned from it in the same command, and calls inside `$(…)` / backticks. Help clauses included.
 * @param {string} cmd
 * @returns {string[][]}
 */
export function multicaClauses(cmd, depth = 0) {
  const text = String(cmd || "");
  const aliases = multicaAliases(text);
  const clauses = commandPositionClauses(text).filter((t) => isMulticaProgram(t[0], aliases));
  if (depth < 3) {
    for (const body of commandSubstitutions(stripHeredocBodies(text))) {
      const inner = aliases.size ? `${[...aliases].map((a) => `${a}="$MULTICA_CLI_PATH"`).join("; ")}; ${body}` : body;
      clauses.push(...multicaClauses(inner, depth + 1));
    }
  }
  return clauses;
}

/** First 3 positionals of every `multica` invocation in command position (`MULTICA_CLI_PATH` included), help excluded. */
export function multicaInvocations(cmd) {
  return multicaClauses(cmd)
    .filter((t) => !isHelpClause(t))
    .map((t) => positionalArgs(t.slice(1), 3));
}

const MULTICA_CTX = "node harness-kit/adapters/multica/scripts/multica-ctx.mjs";

/** Minutes of a `--every` interval (`10m`, `1h30m`, `90s`, `2d`; a bare number counts as minutes), or null when unreadable. */
export function wakeupEveryMinutes(raw) {
  const text = String(raw ?? "").trim().toLowerCase();
  if (/^\d+(\.\d+)?$/.test(text)) return Number(text);
  if (!/^(\d+(\.\d+)?(ms|s|m|h|d))+$/.test(text)) return null;
  const unit = { ms: 1 / 60000, s: 1 / 60, m: 1, h: 60, d: 1440 };
  let total = 0;
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)(ms|s|m|h|d)/g)) total += Number(m[1]) * unit[m[2]];
  return total;
}

export const WAKEUP_MIN_EVERY_MINUTES = 60;

const WAKEUP_UNTIL_HELP = {
  issue:
    "`--until-pr checks|merged|conflicts`, `--until-issue <ISSUE> [--until-issue-state done|ended|in_review|blocked]`, `--until-children-done [--stage N]`, `--until-status <KEY>` o `--event task.completed --filter-agent-id <uuid>`",
  chat:
    "`--until-pr <owner/repo#N>[:merged|closed|checks]`, `--until-issue <ISSUE>`, `--until-issues <A,B>`, `--until-children-done <ISSUE>`, `--until-reply <ISSUE> [--from <user>]` o `--until-run <TASK_ID>`",
};

/**
 * `multica.prefer-until` (L-005/L-006, all runtimes): `multica issue|chat wakeup create|update` in command
 * position is blocked when it would wake the agent with nothing new: `--cron`, `--every` or `--after` under
 * WAKEUP_MIN_EVERY_MINUTES, or `--mode continuous` (re-fires on every matching event, even with `--event`).
 * Condition wakeups (`--until-*`, `--event` once), `--at`, `--after`/`--every` of 60m or more and `--help` pass.
 */
function evaluatePreferUntil(call) {
  if (skipped("multica.prefer-until")) return null;
  for (const tokens of multicaClauses(call.command)) {
    if (isHelpClause(tokens)) continue;
    const args = tokens.slice(1);
    const pos = positionalArgs(args, 3);
    if ((pos[0] !== "issue" && pos[0] !== "chat") || pos[1] !== "wakeup") continue;
    if (pos[2] !== "create" && pos[2] !== "update") continue;
    const flag = (a) => (a.includes("=") ? a.slice(0, a.indexOf("=")) : a);
    const value = (i) => (args[i].includes("=") ? args[i].slice(args[i].indexOf("=") + 1) : args[i + 1]);
    let why = "";
    for (let i = 0; i < args.length && !why; i++) {
      if (flag(args[i]) === "--mode" && String(value(i) ?? "").replace(/^["']|["']$/g, "").toLowerCase() === "continuous") {
        why = "`--mode continuous` (se vuelve a disparar en cada evento)";
      }
    }
    const condition = args.some((a) => flag(a).startsWith("--until-") || flag(a) === "--event");
    for (let i = 0; i < args.length && !why && !condition; i++) {
      const name = flag(args[i]);
      if (name === "--cron") why = "`--cron`";
      if (name !== "--every" && name !== "--after") continue;
      const minutes = wakeupEveryMinutes(value(i));
      if (minutes !== null && minutes < WAKEUP_MIN_EVERY_MINUTES) why = `\`${name} ${value(i)}\``;
    }
    if (!why) continue;
    return {
      allowed: false,
      ruleId: "multica.prefer-until",
      reason: `Un wakeup con ${why} despierta al agente aunque no haya novedad (cada chequeo vacío se paga). Esperá por condición: \`multica ${pos[0]} wakeup ${pos[2]}\` con ${WAKEUP_UNTIL_HELP[pos[0]]}, una sola vez (sin \`--mode continuous\`). Si de verdad hace falta esperar tiempo, \`--every\`/\`--after\` de ${WAKEUP_MIN_EVERY_MINUTES}m o más, o \`--at <hora>\`. Regla: un wakeup sin novedad termina sin comentar.`,
    };
  }
  return null;
}

const MULTICA_POST_SCRIPT = "harness-kit/adapters/multica/scripts/multica-post.mjs";

/**
 * Bare `@name` outside fenced / inline code, markdown links, emails and npm scopes: the CLI publishes it as plain
 * text and notifies nobody (same split as `resolveMentions` in multica-post.mjs).
 * @param {string} text
 * @returns {string[]}
 */
export function plainMentions(text) {
  const found = [];
  const parts = String(text || "").split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\))/);
  for (let i = 0; i < parts.length; i += 2) {
    for (const m of parts[i].matchAll(/(^|[^\w[/@.`-])@([A-Za-z](?:[\w.-]*\w)?)(\/)?/g)) {
      if (!m[3] && !found.includes(m[2])) found.push(m[2]);
    }
  }
  return found;
}

/** Every value of `--flag v` / `--flag=v` in a token list. */
function flagValues(args, flag) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && i + 1 < args.length) out.push(args[++i]);
    else if (args[i].startsWith(`${flag}=`)) out.push(args[i].slice(flag.length + 1));
  }
  return out;
}

/** True when a `--content-file` path lies outside the directory the CLI runs in (it refuses it). */
function outsideCwd(file, cwd) {
  const norm = String(file).replace(/\\/g, "/");
  if (path.isAbsolute(norm) || /^[A-Za-z]:\//.test(norm)) {
    if (!cwd) return true;
    const rel = path.relative(path.resolve(cwd), path.resolve(norm));
    return rel.startsWith("..") || path.isAbsolute(rel);
  }
  return path.posix.normalize(norm).startsWith("../") || path.posix.normalize(norm) === "..";
}

/** The text a body file will hold: the file when it exists (bounded), else the heredocs / here-strings of the command. */
function bodyText(file, cwd, cmd) {
  if (file) {
    try {
      const abs = path.resolve(cwd || ".", file);
      if (existsSync(abs) && statSync(abs).size <= 256 * 1024) return readFileSync(abs, "utf8");
    } catch {
      // unreadable: fall back to the command text
    }
  }
  try {
    return parseHeredocs(String(cmd || "")).records.map((r) => r.body || "").join("\n");
  } catch {
    return "";
  }
}

const shellArg = (v) => (/^[\w./:@=-]+$/.test(v) ? v : `"${String(v).replace(/"/g, '\\"')}"`);

const CD_PROGRAMS = new Set(["cd", "set-location", "sl", "chdir", "pushd", "push-location"]);
const COPY_PROGRAMS = new Set(["cp", "copy", "copy-item", "mv", "move", "move-item"]);
const WRITE_PROGRAMS = new Set(["out-file", "set-content", "add-content", "tee", "tee-object"]);
/** Programs whose redirected output is the literal text of the clause (or a heredoc / here-string of the command). */
const LITERAL_WRITERS = new Set(["echo", "printf", "cat", "write-output", "write-host", "print"]);
const keyPath = (p) => (process.platform === "win32" ? path.resolve(p).toLowerCase() : path.resolve(p));

/**
 * Command substitutions the shell really runs (QA GOZS-1896): `$(…)` and `` `…` `` outside single quotes and outside
 * heredoc bodies. A backtick escaped with `\`, or followed by a PowerShell escape letter (`` `n ``), is literal, so the
 * Markdown code of a `printf '…'` body does not count.
 * @returns {string[]} the substituted snippets, as the tokenizer leaves them inside a token
 */
function liveSubstitutions(cmd) {
  const s = stripHeredocBodies(String(cmd || ""));
  const out = [];
  let single = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (single) {
      if (ch === "'") single = false;
      continue;
    }
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "'") single = true;
    else if (ch === "$" && s[i + 1] === "(") {
      let depth = 0;
      let j = i + 1;
      for (; j < s.length; j++) {
        if (s[j] === "(") depth++;
        else if (s[j] === ")" && --depth === 0) break;
      }
      out.push(s.slice(i, j + 1));
      i = j;
    } else if (ch === "`" && !/[0abefnrtv"'`$]/.test(s[i + 1] || "")) {
      const j = s.indexOf("`", i + 1);
      if (j < 0) break;
      out.push(s.slice(i, j + 1));
      i = j;
    }
  }
  return out;
}

/**
 * Ordered walk of a compound command for `multica.post-required` (L-006): the effective cwd of every Multica clause
 * (following earlier `cd` / `Set-Location` / `pushd` clauses) and the files earlier clauses generate, keyed by
 * absolute path: `{ src }` for a copy, `{ text }` when the written text is visible in the command (literal writer,
 * heredoc, `sed -i`), `{ opaque: true }` when it is not (e.g. `Get-Content a | Out-File b`).
 * @returns {{ tokens: string[], cwd: string, generated: Map<string, {src?: string, text?: string, opaque?: boolean}> }[]}
 */
function postClauses(cmd, baseCwd) {
  const text = String(cmd || "");
  const aliases = multicaAliases(text);
  const generated = new Map();
  const live = liveSubstitutions(text);
  let cwd = baseCwd;
  const out = [];
  const heredocs = () => {
    try {
      return parseHeredocs(text).records.map((r) => r.body || "").join("\n");
    } catch {
      return "";
    }
  };
  for (const tokens of commandPositionClauses(text)) {
    const prog = programBaseName(tokens[0]);
    if (isMulticaProgram(tokens[0], aliases)) {
      out.push({ tokens, cwd, generated: new Map(generated) });
      continue;
    }
    const args = tokens.slice(1).filter((t) => !/^-(?:Path|LiteralPath|Destination|FilePath|Encoding|Force|Recurse|NoNewline)$/i.test(t));
    if (CD_PROGRAMS.has(prog)) {
      const target = args.find((a) => !a.startsWith("-"));
      if (target && !/^~/.test(target) && !/\$/.test(target)) cwd = path.resolve(cwd || ".", target);
      else if (target) cwd = "";
      continue;
    }
    const at = (f) => path.resolve(cwd || ".", f);
    if (COPY_PROGRAMS.has(prog)) {
      const files = args.filter((a) => !a.startsWith("-"));
      if (files.length >= 2) generated.set(keyPath(at(files[files.length - 1])), { src: at(files[0]) });
      continue;
    }
    if (prog === "sed" && tokens.some((t) => /^-i/.test(t) || t === "--in-place")) {
      const file = tokens[tokens.length - 1];
      generated.set(keyPath(at(file)), { text: `${bodyText(file, cwd, "")}\n${tokens.slice(1, -1).join(" ").replace(/[/|#,]/g, " ")}` });
      continue;
    }
    const targets = [];
    const consumed = new Set();
    for (let i = 1; i < tokens.length; i++) {
      const m = /^(?:\d|&)?(>>?)(.*)$/.exec(tokens[i]) || /^.*?[^\d&>](>>?)(.+)$/.exec(tokens[i]);
      if (!m) continue;
      consumed.add(i);
      if (!m[2]) consumed.add(i + 1);
      targets.push({ file: m[2] || tokens[i + 1] || "", append: m[1] === ">>" });
    }
    if (WRITE_PROGRAMS.has(prog)) targets.push(...args.filter((a) => !a.startsWith("-")).slice(0, 1).map((file) => ({ file, append: /^add-content$/.test(prog) })));
    // QA GOZS-1896: `cat <archivo>` (o `cat < archivo`) copia esos archivos; solo el `cat` de un heredoc es texto literal.
    const catSources =
      prog === "cat"
        ? tokens
            .slice(1)
            .filter((t, j) => !consumed.has(j + 1) && t !== "<" && t !== "-" && !t.startsWith("-") && !/^<</.test(t))
            .map((t) => t.replace(/^</, ""))
            .filter(Boolean)
        : [];
    const substitution = live.length > 0 && tokens.slice(1).some((t) => live.some((sub) => t.includes(sub)));
    const literal =
      (LITERAL_WRITERS.has(prog) && !WRITE_PROGRAMS.has(prog)) ||
      (WRITE_PROGRAMS.has(prog) && tokens.some((t) => /^-(?:Value|InputObject)$/i.test(t)));
    for (const { file: t, append } of targets.filter((x) => x.file && !/^&?\d$/.test(x.file) && !/^\/dev\//.test(x.file))) {
      const key = keyPath(at(t));
      const entry = catSources.length
        ? { srcs: catSources.map(at) }
        : literal && !substitution
          ? { text: `${tokens.slice(1).join(" ")}\n${heredocs()}` }
          : { opaque: true };
      // `>>` suma al contenido previo: lo generado antes en el comando o el archivo que ya existe.
      const prev = append ? generated.get(key) ?? (existsSync(at(t)) ? { srcs: [at(t)] } : null) : null;
      generated.set(
        key,
        prev
          ? {
              opaque: Boolean(prev.opaque || entry.opaque),
              srcs: [...(prev.srcs || []), ...(prev.src ? [prev.src] : []), ...(entry.srcs || [])],
              text: [prev.text, entry.text].filter(Boolean).join("\n"),
            }
          : entry,
      );
    }
  }
  const top = out.length;
  const all = multicaClauses(text);
  for (const tokens of all.slice(top)) out.push({ tokens, cwd: baseCwd, generated: new Map() });
  return out;
}

/**
 * `multica.post-required` (GOZS-1834, enforce; switchable from rules.local.json): `multica issue comment add`,
 * `issue create` or `issue update` with a `--content-file` / `--description-file` outside the cwd (the CLI rejects it
 * and the agent retries) or with a bare `@name` outside code and links (plain text, notifies nobody). The deny
 * carries the exact `multica-post` command, so a final comment is never left without a way to be delivered.
 */
function evaluatePostRequired(call, repoRoot) {
  if (skipped("multica.post-required")) return null;
  for (const { tokens, cwd, generated } of postClauses(call.command, shellCwd(call))) {
    if (isHelpClause(tokens)) continue;
    const args = tokens.slice(1);
    const pos = positionalArgs(args, 4, new Set(["--parent", "--content-file", "--content", "--attachment", "--output"]));
    const comment = pos[0] === "issue" && pos[1] === "comment" && pos[2] === "add";
    const edit = pos[0] === "issue" && (pos[1] === "create" || pos[1] === "update");
    if (!comment && !edit) continue;
    const fileFlag = comment ? "--content-file" : "--description-file";
    const file = flagValues(args, fileFlag)[0] || "";
    const inline = flagValues(args, comment ? "--content" : "--description").join("\n");
    const outside = Boolean(file) && outsideCwd(file, cwd);
    const gen = file && !outside ? generated.get(keyPath(path.resolve(cwd || ".", file))) : null;
    // A copy whose source is missing fails on its own (nothing gets published): only an unreadable generator blocks.
    // `cat` de archivos: si una fuente no se puede leer, el cuerpo no se puede revisar (QA GOZS-1896).
    const srcs = gen?.srcs || [];
    const opaque = Boolean(gen?.opaque) || srcs.some((s) => !existsSync(s));
    const body = gen?.src
      ? existsSync(gen.src) ? bodyText(gen.src, "", "") : ""
      : gen
        ? [...srcs.filter((s) => existsSync(s)).map((s) => bodyText(s, "", "")), gen.text || ""].join("\n")
        : file || inline ? bodyText(file, cwd, call.command) : "";
    const mentions = plainMentions(`${inline}\n${body}`);
    const attOutside = flagValues(args, "--attachment").filter((a) => outsideCwd(a, cwd));
    if (!outside && !opaque && !mentions.length && !attOutside.length) continue;
    const why = [
      outside ? `\`${fileFlag} ${file}\` queda fuera de la cwd (el CLI lo rechaza y no se publica nada)` : "",
      attOutside.length ? `\`--attachment ${attOutside.join(" ")}\` queda fuera de la cwd (el CLI lo rechaza)` : "",
      opaque ? `\`${file}\` lo genera el mismo comando y su contenido no se puede revisar antes de publicar; escribí primero el archivo (herramienta Write) y publicalo en otra llamada` : "",
      mentions.length ? `${mentions.map((m) => `@${m}`).join(", ")} suelto queda como texto y no avisa a nadie` : "",
    ].filter(Boolean).join("; ");
    const names =
      "Si un nombre no es agente ni miembro de Multica (p. ej. `Fresias`, el usuario de GitHub de Gabriel), escribilo entre comillas invertidas o poné el nombre sin @.";
    if (!comment) {
      const base = path.basename(file || "descripcion.md");
      return {
        allowed: false,
        ruleId: "multica.post-required",
        reason: `\`multica issue ${pos[1]}\`: ${why}. multica-post solo publica comentarios: ${outside ? `copiá el archivo adentro (\`cp ${shellArg(file)} ./${base}\`) y repetí con \`${fileFlag} ./${base}\`` : "repetí el comando"}${mentions.length ? "; para avisar a alguien usá el enlace `[@Nombre](mention://agent/<id>)` (ids: `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --agents`) o mencionalo después con multica-post" : ""}. ${names}`,
      };
    }
    const repoAbs = repoRoot ? path.resolve(repoRoot) : "";
    const insideRepo = repoAbs && cwd && !path.relative(repoAbs, path.resolve(cwd)).startsWith("..");
    const script = insideRepo
      ? path.relative(path.resolve(cwd), path.join(repoAbs, MULTICA_POST_SCRIPT)).replace(/\\/g, "/")
      : repoAbs
        ? path.join(repoAbs, MULTICA_POST_SCRIPT).replace(/\\/g, "/")
        : MULTICA_POST_SCRIPT;
    const issue = args.find((a, i) => i > args.findIndex((x) => x.toLowerCase() === "add") && !a.startsWith("-") && !/^--/.test(args[i - 1] || "")) || "<ISSUE>";
    const parts = ["node", shellArg(script), shellArg(issue), "--file", shellArg(file || "./reply.md")];
    for (const parent of flagValues(args, "--parent").slice(0, 1)) parts.push("--parent", shellArg(parent));
    for (const att of flagValues(args, "--attachment")) parts.push("--attachment", shellArg(attOutside.includes(att) ? `./${path.basename(att)}` : att));
    const copyAtt = attOutside.map((a) => `cp ${shellArg(a)} ./${path.basename(a)}`).join(" && ");
    return {
      allowed: false,
      ruleId: "multica.post-required",
      reason:
        `\`multica issue comment add\`: ${why}. Publicá con multica-post (copia el archivo adentro de la cwd, convierte @nombre en mención y puede cambiar el estado en la misma llamada):\n` +
        `${copyAtt ? `${copyAtt} && ` : ""}${parts.join(" ")}${file && !opaque ? "" : `   # antes escribí el cuerpo en ${shellArg(file || "./reply.md")} con Write`}\n` +
        `Si es el comentario final, sumá \`--status in_review\` en vez de un \`issue status\` aparte. ${names}`,
    };
  }
  return null;
}

/** `multica.prefer-until`, `multica.post-required` and `multica.prefer-ctx` (Antigravity only): point to the bounded helpers. */
function evaluateMulticaHelpers(call, repoRoot) {
  const invocations = multicaInvocations(call.command);
  if (!invocations.length) return null;
  const until = evaluatePreferUntil(call);
  if (until) return until;
  const post = evaluatePostRequired(call, repoRoot);
  if (post) return post;
  if (call.runtime === "antigravity" && !skipped("multica.prefer-ctx")) {
    const raw = invocations.find(
      (p) => p[0] === "issue" && (p[1] === "get" || p[1] === "children" || (p[1] === "comment" && p[2] === "list")),
    );
    if (raw) {
      return {
        allowed: false,
        ruleId: "multica.prefer-ctx",
        reason: `Usá \`${MULTICA_CTX} <ISSUE>\` (o \`--batch <ISSUE> <PADRE>\` para varios): issue, hilos acotados e hijos en una sola llamada (en lugar de \`multica issue ${raw[1] === "comment" ? "comment list" : raw[1]}\` por separado). Para comentar: \`node harness-kit/adapters/multica/scripts/multica-post.mjs <ISSUE> --file ./reply.md [--parent <id>] [--status <s>]\`.`,
      };
    }
  }
  return null;
}

/** Leading `cd <path> &&` / `Set-Location [-Path|-LiteralPath] <path>;` (quoted or bare) and the rest of the command. */
const REDUNDANT_CD_RE =
  /^\s*(?:cd|Set-Location)\s+(?:-(?:Literal)?Path\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|"'`$]+))\s*(?:&&|;)\s*(\S[\s\S]*)$/i;

/** Effective cwd of a shell call (Antigravity `run_command` carries its own `Cwd`). */
function shellCwd(call) {
  const agyCwd = call.runtime === "antigravity" ? call.raw?.toolCall?.args?.Cwd : "";
  return String(agyCwd || call.cwd || "");
}

/**
 * `shell.redundant-cd` (Claude Code `updatedInput` / Antigravity `overwrite`, 0 extra calls): the only rewrite.
 * Drops a leading `cd <path> &&` when it would not change directory: `path.resolve(cwd, target)` is the cwd
 * itself, or the agent believes it is still in the parent (`<cwd>/<target>` does not exist and
 * `path.resolve(dirname(cwd), target)` is the cwd). Accepts `-Path`/`-LiteralPath`, quotes and absolute paths.
 */
function evaluateRedundantCd(call) {
  if ((call.runtime !== "claude-code" && call.runtime !== "antigravity") || skipped("shell.redundant-cd")) return null;
  const m = String(call.command || "").match(REDUNDANT_CD_RE);
  const cwd = shellCwd(call);
  if (!m || !cwd) return null;
  const target = m[1] ?? m[2] ?? m[3];
  if (/^~/.test(target)) return null;
  const norm = (p) => {
    const r = path.resolve(p).replace(/[\\/]+$/, "");
    return process.platform === "win32" ? r.toLowerCase() : r;
  };
  const here = norm(cwd);
  const same = norm(path.resolve(cwd, target)) === here;
  const fromParent =
    !path.isAbsolute(target) && !existsSync(path.resolve(cwd, target)) && norm(path.resolve(path.dirname(path.resolve(cwd)), target)) === here;
  if (!same && !fromParent) return null;
  return {
    allowed: true,
    ruleId: "shell.redundant-cd",
    rewrite: { command: m[4] },
    reason: `Ya estás en \`${target}\` (el cwd persiste entre llamadas): se quitó el prefijo \`cd ${target}\` y se ejecutó el resto.`,
  };
}

/**
 * A raw clause that is `gh pr checkout <n>`, optionally followed by redirections to stdout / the null device
 * (`2>&1`, `2>/dev/null`) and by ONE output filter (`| tail -2`, `| head -n 5`), after start / `&&` / `;` / newline
 * and before end / `&&` / `||` / `;` / newline. Measured on the real L-004 commands: the bare form was 5 of ~60
 * uses; the rest came as `gh pr checkout <n> 2>&1 | tail -2`.
 */
const PR_CHECKOUT_REDIR = String.raw`(?:[ \t]+(?:2>&1|[12]?>[ \t]*\/dev\/null))*`;
const PR_CHECKOUT_FILTER = String.raw`(?:[ \t]*\|[ \t]*(?:tail|head)(?:[ \t]+-n?[ \t]*\d+)?)?`;
const PR_CHECKOUT_CLAUSE_RE = new RegExp(
  String.raw`(^|&&|;|\n)([ \t]*)gh[ \t]+pr[ \t]+checkout[ \t]+(\d+)(${PR_CHECKOUT_REDIR}${PR_CHECKOUT_FILTER})([ \t]*)(?=$|&&|\|\||;|\n)`,
  "g",
);
const PR_CHECKOUT_REDIR_TOKEN_RE = /^(?:2>&1|[12]?>(?:\/dev\/null)?|\/dev\/null)$/;

/**
 * `gh.pr-checkout-detach` (L-005, rewrite, 0 extra calls): `gh pr checkout <n>` fails when the PR branch is held
 * by another worktree (84 % of the attempts measured). Each clause `gh pr checkout <number>` becomes
 * `git fetch origin pull/<n>/head && git checkout --detach FETCH_HEAD`; the rest of the command is untouched.
 * A trailing `2>&1` / `2>/dev/null` and one `| tail -N` / `| head -N` are kept, applied to both git commands.
 * Fail-safe: no rewrite with flags, a non-number, a clause after `||`, any other pipe or redirection to a file,
 * or when the raw matches differ from the clauses in command position (quoted text, heredoc bodies).
 */
function evaluatePrCheckoutDetach(call, command = call.command) {
  if ((call.runtime !== "claude-code" && call.runtime !== "antigravity") || skipped("gh.pr-checkout-detach")) return null;
  const raw = String(command || "");
  if (!/\bcheckout\b/.test(raw)) return null;
  const exact = commandPositionClauses(raw).filter(
    (t) =>
      t.length >= 4 &&
      t[0] === "gh" &&
      t[1] === "pr" &&
      t[2] === "checkout" &&
      /^\d+$/.test(t[3]) &&
      t.slice(4).every((x) => PR_CHECKOUT_REDIR_TOKEN_RE.test(x)),
  );
  if (!exact.length) return null;
  const hits = [...raw.matchAll(PR_CHECKOUT_CLAUSE_RE)];
  if (hits.length !== exact.length || hits.some((m, i) => m[3] !== exact[i][3])) return null;
  // With a redirection or a filter the two git commands go in a `{ …; }` group, so both feed it. That is POSIX
  // shell syntax: in PowerShell braces are a script block, so there only the bare form is rewritten.
  const grouped = hits.some((m) => m[4].trim() !== "");
  if (grouped && /powershell|pwsh/i.test(String(call.tool || ""))) return null;
  const rewritten = raw.replace(PR_CHECKOUT_CLAUSE_RE, (_m, sep, lead, n, tail, trail) => {
    const detach = `git fetch origin pull/${n}/head && git checkout --detach FETCH_HEAD`;
    return tail.trim() ? `${sep}${lead}{ ${detach}; }${tail}${trail}` : `${sep}${lead}${detach}${trail}`;
  });
  const n = exact[0][3];
  return {
    allowed: true,
    ruleId: "gh.pr-checkout-detach",
    rewrite: { command: rewritten },
    reason: `\`gh pr checkout ${n}\` falla si otro worktree tiene tomada la rama del PR: se ejecutó \`git fetch origin pull/${n}/head && git checkout --detach FETCH_HEAD\` en su lugar (HEAD suelto sobre el PR). Usá esa forma directamente.`,
  };
}

/** Native-tool hint for a pure Bash read: `Read <file>` for cat/head/tail/sed -n, `Grep` for grep/rg. */
function nativeReadHint(command) {
  const tokens = tokenizeShellSegment(firstPipelineOf(String(command || ""))[0] || "");
  const bin = programBaseName(tokens[0] || "");
  if (bin === "grep" || bin === "rg") return "`Grep` (o `Glob`)";
  const file = tokens.slice(1).filter((t) => !t.startsWith("-") && !/^\d+(,\d+)?p?$/.test(t)).pop();
  return file ? `\`Read ${file}\` con offset/limit` : "`Read` con offset/limit";
}

/**
 * `shell.native-read` (Claude Code only, PreToolUse): pure Bash reads of repo files (classifyNativeRead === "read":
 * no non-limiter pipes, no heredoc writes). In enforce it blocks only the FIRST pure read per session; the rest of
 * the session falls back to the post hint `remediate.native-read`. Observe never writes the marker.
 */
function evaluateNativeReadPre(call, repoRoot, options) {
  if (call.runtime !== "claude-code" || skipped("shell.native-read")) return null;
  if (classifyNativeRead(call.command, repoRoot, call.cwd) !== "read") return null;
  const rules = loadRules({ repoRoot, rules: options.rules });
  if (ruleMode("shell.native-read", rules) !== "observe" && !claimSessionMarker("native-read-pre", call, repoRoot)) {
    return null;
  }
  return {
    allowed: false,
    ruleId: "shell.native-read",
    reason: `Usá ${nativeReadHint(call.command)} en lugar de leer por Bash (solo se bloquea la primera lectura pura de la sesión).`,
  };
}

const GH_VALUE_FLAGS = new Set(["-R", "--repo", "--hostname"]);

/**
 * `gh.prefer-pr-status` (`gh pr view`) and `gh.prefer-pr-checks` (`gh pr checks`, L-005: split out so it can
 * enforce on its own), all runtimes, command position -> harness-pr-status.mjs.
 */
function evaluatePreferPrStatus(call) {
  if (skipped("gh.prefer-pr-status") && skipped("gh.prefer-pr-checks")) return null;
  for (const tokens of commandPositionClauses(call.command)) {
    if (programBaseName(tokens[0]) !== "gh" || isHelpClause(tokens)) continue;
    const pos = positionalArgs(tokens.slice(1), 3, GH_VALUE_FLAGS);
    if (pos[0] !== "pr" || (pos[1] !== "view" && pos[1] !== "checks")) continue;
    // `gh pr checks --watch` is the platform's single blocking CI wait (CLAUDE.md), not a status read.
    if (pos[1] === "checks" && tokens.includes("--watch")) continue;
    if (pos[1] === "checks") {
      if (skipped("gh.prefer-pr-checks")) continue;
      return {
        allowed: false,
        ruleId: "gh.prefer-pr-checks",
        reason: `Usá \`node harness-kit/core/scripts/harness-pr-status.mjs ${pos[2] || "<n>"} [--wait-checks]\`: sello, checks, review y merge-check en una sola llamada; con \`--wait-checks\` espera el CI sin polling (en lugar de \`gh pr checks\`).`,
      };
    }
    if (skipped("gh.prefer-pr-status")) continue;
    return {
      allowed: false,
      ruleId: "gh.prefer-pr-status",
      reason: `Usá \`node harness-kit/core/scripts/harness-pr-status.mjs ${pos[2] || "<n>"}\` (\`--body\` / \`--files\` para el cuerpo y los archivos): sello, checks, review y merge-check en una sola llamada (en lugar de \`gh pr ${pos[1]}\`).`,
    };
  }
  return null;
}

const VITEST_VALUE_FLAGS = new Set(["--project", "--reporter", "--pool", "--config", "-c", "--root", "-r", "--dir", "--maxWorkers"]);

/** True for an unfiltered suite run: `npm test` / `npm run test` (no args after `--`), `[npx] vitest [run]` without files/filters. */
function isFullTestRun(tokens) {
  const bin = programBaseName(tokens[0]);
  let args;
  if (bin === "npm") {
    const i = tokens[1] === "run" || tokens[1] === "run-script" ? 2 : 1;
    if (tokens[i] !== "test" && !(i === 1 && tokens[i] === "t")) return false;
    const dd = tokens.indexOf("--");
    args = dd === -1 ? [] : tokens.slice(dd + 1);
  } else {
    const at = programBaseName(tokens[0]) === "vitest" ? 0 : bin === "npx" && programBaseName(tokens[1]) === "vitest" ? 1 : -1;
    if (at === -1) return false;
    args = tokens.slice(at + 1);
    if (args[0] === "run") args = args.slice(1);
  }
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^(--changed|--related|-t|--testNamePattern)(=|$)/.test(a)) return false;
    if (VITEST_VALUE_FLAGS.has(a)) i++;
    else if (!a.startsWith("-")) return false;
  }
  return true;
}

function sessionFlagName(name, call) {
  return `${name}-${resolveSession(call.raw).replace(/[^\w.-]/g, "_").slice(0, 120)}.flag`;
}

/** GOZS-1131: first `write` of the session leaves `edited-<session>.flag` for `shell.premature-full-test`. Best-effort. */
function markSessionEdited(call, repoRoot) {
  if (resolveSession(call.raw) === "unknown") return;
  try {
    const dir = resolveTelemetryDir(repoRoot);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, sessionFlagName("edited", call)), new Date().toISOString(), { flag: "wx" });
  } catch {
    // Already marked (or not writable): nothing to do.
  }
}

/**
 * `shell.premature-full-test` (GOZS-1131): full suite (`npm test` / `vitest run` without filter) before the session's
 * first edit → suggest the affected spec. Sessions without id are never evaluated (the marker would be shared).
 */
function evaluatePrematureFullTest(call, repoRoot) {
  if (skipped("shell.premature-full-test") || resolveSession(call.raw) === "unknown") return null;
  if (!commandPositionClauses(call.command).some((t) => t.length && !isHelpClause(t) && isFullTestRun(t))) return null;
  try {
    if (existsSync(path.join(resolveTelemetryDir(repoRoot), sessionFlagName("edited", call)))) return null;
  } catch {
    return null;
  }
  return {
    allowed: false,
    ruleId: "shell.premature-full-test",
    reason:
      "Todavía no editaste nada en esta sesión: corré solo el spec afectado (`npx vitest run <ruta/al/spec.ts>`, ~9 s) en lugar de la suite completa (~250 s). La suite completa la corre el gate de `harness-ship`.",
  };
}

/** L-003 #7 efficiency interventions (own `ruleId` + `mode` each), evaluated after every safety rule. */
function evaluateEfficiency(call, repoRoot, options = {}) {
  return (
    evaluateMulticaHelpers(call, repoRoot) ||
    evaluatePreferPrStatus(call) ||
    evaluateNativeReadPre(call, repoRoot, options) ||
    evaluatePrematureFullTest(call, repoRoot)
  );
}

/** Evaluate shell commands. */
function evaluateShell(call, repoRoot, depth = 0, options = {}) {
  const cmd = call.command || "";
  if (!cmd) return { allowed: true };

  // Multica comment list
  if (/multica\s+issue\s+comment\s+list/i.test(cmd)) {
    if (/--output[\s=]+json/i.test(cmd)) {
      if (
        (!/--compact/i.test(cmd) || !/--roots-only|--summary|--thread|--since/i.test(cmd)) &&
        !skipped("multica.comment-bounded")
      ) {
        return {
          allowed: false,
          ruleId: "multica.comment-bounded",
          reason:
            "multica issue comment list with --output json must be bounded: multica issue comment list <id> --roots-only --summary --compact --output json",
        };
      }
    }
  } else if (/multica\s+issue\s+list/i.test(cmd)) {
    if (/--output[\s=]+json/i.test(cmd)) {
      if (!/--limit[\s=]+[0-9]+/i.test(cmd) && !skipped("multica.issue-bounded")) {
        return {
          allowed: false,
          ruleId: "multica.issue-bounded",
          reason:
            "multica issue list with --output json must include --limit <N> (e.g. --limit 15) to avoid dumping the whole backlog.",
        };
      }
    }
  } else if (/multica\s+issue\s+search/i.test(cmd)) {
    if (!/--project[\s=]+[^\s"']+/i.test(cmd) && !skipped("multica.search-bounded")) {
      return {
        allowed: false,
        ruleId: "multica.search-bounded",
        reason:
          "multica issue search must include --project <id> to bound search scope.",
      };
    }
  }

  // Multica daemon protection
  if (
    /(^|[^\w])(killall|pkill|taskkill)(\s|$)/i.test(cmd) &&
    /multica(\.exe)?/i.test(cmd)
  ) {
    return {
      allowed: false,
      ruleId: "multica.daemon-protect",
      reason:
        "Terminating multica or multica.exe by process name is forbidden (protects the workspace daemon).",
    };
  }

  // Reading installed guard in shell
  if (
    /(\.claude[/\\]hooks([/\\]|$)|\.gemini[/\\]config[/\\]hooks\.json)/i.test(cmd) &&
    (/(^|[^a-zA-Z0-9_-])(cat|type|Get-Content|gc|head|tail|less|more|grep|rg|Select-String|sls|findstr)(\s|$)/i.test(cmd) ||
      /\[IO\.File\]::ReadAll|readFileSync/i.test(cmd) ||
      /<\s*[^|&;]*(\.claude[/\\]hooks|\.gemini[/\\]config[/\\]hooks\.json)/i.test(cmd))
  ) {
    return {
      allowed: false,
      ruleId: "read.guard-installed",
      reason:
        "La copia instalada del guard no se lee ni se modifica. El código fuente está en harness-kit/core/guard/ del repo.",
    };
  }

  // Mass cat package-lock
  if (/(^|[^a-zA-Z0-9_])cat(\s+.*)?package-lock\.json/i.test(cmd) && !skipped("shell.cat-lockfile")) {
    return {
      allowed: false,
      ruleId: "shell.cat-lockfile",
      reason:
        "Do not cat package-lock.json (huge, low-signal). Use rg/Grep for the specific dependency.",
    };
  }

  // Access to .env in shell
  const envCmd = stripHeredocBodies(cmd);
  // GOZS-1896: a `.env` that only appears in the value of a free-text flag (lesson, title, commit message…) is prose.
  const envScan = envCmd.replace(FREE_TEXT_FLAG_VALUE_RE, "$1$2 \"\"");
  const stripped = envScan
    .replace(/\.env\.(example|sample|template)/gi, "")
    // Code references to environment variables are not .env files.
    .replace(/(process|import\.meta)\.env\b/g, "")
    .replace(/\$env:/gi, "");
  if (/\.env([^A-Za-z0-9]|$)/.test(stripped)) {
    if (
      /(^|[^a-zA-Z0-9_-])(cat|less|more|head|tail|bat|nl|tac|xxd|od|strings|source|cp|mv|scp|rsync|dd|ln|openssl|type|gc|Get-Content|Copy-Item|Move-Item|Select-String)(\s|$)/i.test(
        envScan
      ) ||
      />\s*[^|&;]*\.env([^A-Za-z0-9]|$)/.test(stripped) ||
      /<\s*[^|&;]*\.env([^A-Za-z0-9]|$)/.test(stripped)
    ) {
      return {
        allowed: false,
        ruleId: "shell.env-leak",
        reason:
          "Access to .env files is forbidden (may contain secrets). Only .env.example/.sample/.template are allowed.",
      };
    }
  }

  // Shell access to user credential stores (GOZS-1166): read, list, copy, archive, encode, upload or open from an interpreter.
  // GOZS-1175: `\.` + more text after the name is an escaped regex dot (`api\.supabase\.com`), not a Windows path;
  // `\.\`, `\./` and a trailing `\.` are still paths.
  if (
    /(^|[\s'"=@\\/~])(\.ssh|\.aws|\.gnupg|\.supabase|\.config[\\/]gh|GitHub CLI|\.git-credentials|\.netrc|_netrc)([/\s'")]|\\(?!\.(?![\\/\s'")]|$))|$)/i.test(envCmd) &&
    (/(^|[^a-zA-Z0-9_-])(cat|less|more|head|tail|bat|nl|tac|xxd|od|strings|source|cp|mv|scp|rsync|dd|ln|openssl|type|gc|Get-Content|Copy-Item|Move-Item|Select-String|ls|dir|gci|Get-ChildItem|find|grep|rg|findstr|awk|sed|tar|zip|7z|Compress-Archive|base64|certutil|curl|wget|iwr|Invoke-WebRequest|node|python3?|bun|deno|perl|ruby)(\s|$)/i.test(envCmd) ||
      /<\s*[^|&;]*(\.ssh|\.aws|\.gnupg|\.supabase|\.config[\\/]gh|GitHub CLI|\.git-credentials|\.netrc|_netrc)/i.test(envCmd))
  ) {
    return {
      allowed: false,
      ruleId: "shell.credential-leak",
      reason:
        "Access to user credential stores (~/.ssh, ~/.aws, ~/.gnupg, gh, ~/.supabase, .git-credentials, .netrc) is forbidden. Authenticate through the CLI (gh, supabase) without reading its files.",
    };
  }

  // Git force push
  // Evaluated per command segment: flags of other commands (e.g. `gh api -F`) are not push flags.
  const gitCmd = gitRuleText(cmd);
  const pushSegments = gitCmd
    .split(/;|&&|\|\||\|/)
    .filter((seg) => /(^|[^a-zA-Z0-9_])git(\s+-C\s+[^\s]+)?\s+.*push/i.test(seg));
  if (pushSegments.length > 0) {
    const forced = (seg) =>
      /--force|--force-with-lease|--mirror|push\s+.*\s\+[A-Za-z0-9_./-]|push\s+\+[A-Za-z0-9_./-]/i.test(seg) ||
      /(^|\s)-[a-zA-Z]*f[a-zA-Z]*(\s|$)/.test(seg.replace(/^.*?\bpush\b/, " "));
    if (!pushSegments.some(forced) && pushSegments.some((seg) => /--delete/i.test(seg))) {
      return {
        allowed: false,
        ruleId: "git.force-push",
        reason:
          "Borrar una rama remota (`git push --delete`) no es un force-push, pero también está prohibido para agentes. La rama de una PR se borra al mergear con `gh pr merge --merge --delete-branch` (PM); si sobra una rama, pedile al PM que la borre.",
      };
    }
    if (
      pushSegments.some(
        (seg) =>
          /--force|--force-with-lease|--mirror|--delete|push\s+.*\s\+[A-Za-z0-9_./-]|push\s+\+[A-Za-z0-9_./-]/i.test(seg) ||
          /(^|\s)-[a-zA-Z]*f[a-zA-Z]*(\s|$)/.test(seg.replace(/^.*?\bpush\b/, " "))
      )
    ) {
      return {
        allowed: false,
        ruleId: "git.force-push",
        reason:
          "Force/destructive push is forbidden (--force/-f/--mirror/--delete/+ref). Pushing to main is exclusive to @PM.",
      };
    }
  }

  // Git destructive commands
  if (/git(\s+-C\s+[^\s]+)?\s+reset(\s+.*)?--hard/i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "git.reset-hard",
      reason:
        "git reset --hard is forbidden (destroys committed/uncommitted work).",
    };
  }
  if (/git(\s+-C\s+[^\s]+)?\s+clean(\s+.*)?-[a-zA-Z]*f/i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "git.clean-force",
      reason: "git clean -f is forbidden (deletes untracked files).",
    };
  }
  // GOZS-1160: any other git clean that is not a dry run (-n / --dry-run).
  // Per segment of gitCmd (quoted data heredocs are text), with git in command position: every chained or
  // multi-line `git clean` is checked, while `git commit -m "…git clean…"`, `rg "git clean"` or notes are not.
  // GOZS-1175: separators inside quotes do not split (`grep -E 'a|git clean'`); `bash -c "…"` is re-evaluated in nestedShells.
  const nonDryClean = splitShellSegments(gitCmd).some((seg) => {
    // A line continuation (`\` + newline) joins the command, as the shell does.
    const m = seg.replace(/\\\r?\n/g, " ").trimEnd().match(
      /^\s*(?:[({!]\s*|\$\(\s*)*(?:[A-Za-z_]\w*=\S*\s+)*git(?:\s+-[Cc]\s+(?:"[^"]*"|'[^']*'|\S+))*\s+clean\b(.*)$/i
    );
    return m && !/(^|\s)(-[a-zA-Z]*n[a-zA-Z]*|--dry-run)(\s|$)/.test(m[1]);
  });
  if (nonDryClean) {
    return {
      allowed: false,
      ruleId: "git.clean-nondry",
      reason: "git clean without -n/--dry-run is forbidden (deletes untracked files). Run `git clean -n` to preview.",
    };
  }
  if (/git\s+checkout\s+--\s+\./i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "git.checkout-all",
      reason:
        "git checkout -- . is forbidden (discards all working-tree changes).",
    };
  }
  if (/git\s+restore\s+(--[a-z]+\s+)*\.(\s|$)/i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "git.restore-all",
      reason:
        "git restore . is forbidden (discards all working-tree changes).",
    };
  }
  if (/git\s+branch\s+(-[a-zA-Z]*\s+)*-D/i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "git.branch-force-delete",
      reason: "git branch -D is forbidden (force-deletes a branch).",
    };
  }

  // Repo rewiring (git worktree, branch rename, core.hooksPath)
  // Auditoría L-004: the pre-L-004 matcher decides (raw text); the block is lifted only when every rewiring
  // phrase is provably data (a commit message, a comment body, a search pattern) or the read of the hooks path.
  const rewire = findRepoRewire(gitCmd, cmd);
  if (rewire) {
    return {
      allowed: false,
      ruleId: "git.repo-rewire",
      reason: `${REWIRE_PREFIX} ${REWIRE_HINTS[rewire.kind]}`,
      matchDetail: rewire.segment,
    };
  }

  // rm -rf
  // Flags are separate tokens of the rm segment (file names like harness-flow.md are not flags).
  const rmSegments = cmd.split(/;|&&|\|\||\|/).filter((seg) => /(^|[^a-zA-Z0-9_-])rm(\s|$)/i.test(seg));
  if (rmSegments.length > 0) {
    const tokens = (seg) => seg.replace(/^.*?(^|[^a-zA-Z0-9_-])rm(\s|$)/i, " ").split(/\s+/);
    const isRf = (seg) => {
      const t = tokens(seg);
      const short = t.filter((x) => /^-[a-zA-Z]+$/.test(x)).join("");
      return (/[rR]/.test(short) || t.includes("--recursive")) && (/f/.test(short) || t.includes("--force"));
    };
    if (rmSegments.some(isRf)) {
      return {
        allowed: false,
        ruleId: "shell.rm-rf",
        reason: `Recursive force delete (rm -rf / -r -f / -fr) is forbidden. ${CLEAN_HINT}`,
        matchDetail: rmSegments.find(isRf).trim(),
      };
    }
  }

  // PowerShell recursive force delete (Remove-Item/ri/rd/del -Recurse -Force)
  if (
    /(^|[\s;&|(])(Remove-Item|ri|rd|rmdir|del|erase)(\s|$)/i.test(cmd) &&
    /\s-r(ecurse)?\b/i.test(cmd) &&
    /\s-fo(rce)?\b/i.test(cmd)
  ) {
    const psDelete = cmd
      .split(/;|\r?\n|\|/)
      .find((seg) => /(^|[\s;&|(])(Remove-Item|ri|rd|rmdir|del|erase)(\s|$)/i.test(seg) && /\s-r(ecurse)?\b/i.test(seg));
    return {
      allowed: false,
      ruleId: "shell.rm-rf",
      reason: `Recursive force delete (Remove-Item -Recurse -Force) is forbidden. ${CLEAN_HINT}`,
      matchDetail: (psDelete || cmd).trim(),
    };
  }

  // curl|wget pipe to shell
  if (/(curl|wget)[^|]*\|\s*(sudo\s+)?(sh|bash|zsh)/i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "shell.pipe-to-shell",
      reason: "Piping a downloaded script straight into a shell is forbidden.",
    };
  }

  // sudo (enforced in every runtime, not only Claude's permissions.deny)
  if (/(^|[;&|(`])\s*sudo(\s|$)/.test(cmd)) {
    return {
      allowed: false,
      ruleId: "shell.sudo",
      reason: "sudo is forbidden (privilege escalation).",
    };
  }

  // Unbounded cat/head/tail of a file over maxLines (500 by default)
  const catMax = ruleMaxLines(loadRules({ repoRoot, rules: options.rules }), "shell.oversize-cat");
  const shown = oversizeCatLines(cmd, repoRoot, catMax);
  if (shown && !skipped("shell.oversize-cat")) {
    return {
      allowed: false,
      ruleId: "shell.oversize-cat",
      reason: `This would print ${shown} lines of a >${catMax}-line file. Search with rg -n first, then print a bounded range (sed -n 'A,Bp', head/tail -n <=${catMax}).`,
    };
  }

  // Branch protection / rulesets are configured by Gabriel or the PM by hand, never by an agent command.
  if (
    /(^|[;&|(\s])gh\s+api\s/.test(cmd) &&
    /(branches\/[^/\s"']+\/protection|\/rulesets)/i.test(cmd)
  ) {
    const methodMatch = cmd.match(/(?:-X\s*=?\s*|--method[\s=]+)["']?([a-zA-Z]+)["']?/i);
    const explicitMethod = methodMatch ? methodMatch[1].toUpperCase() : null;
    const isMutating = explicitMethod
      ? explicitMethod !== "GET"
      : /(^|[\s"'])(-[fF]\b|-[fF]\S|--field\b|--raw-field\b|--input\b)/.test(cmd);
    if (isMutating) {
      return {
        allowed: false,
        ruleId: "repo.protection-locked",
        reason: "Changing branch protection or rulesets is forbidden for agents (it would disable the merge gate).",
      };
    }
  }

  // Writing to harness hooks or runtime settings (Claude memory and Antigravity brain outside repo are writable)
  if (shellWritesProtected(cmd, repoRoot)) {
    return {
      allowed: false,
      ruleId: "fs.protected",
      reason:
        "Writing to .git, .git/hooks or .claude/ is forbidden (would tamper with the sandbox).",
    };
  }

  // Harness sources (harness/, harness-kit/, .github/) and generators only on an authorized harness branch
  const touchesHarness = runsHarnessGenerator(cmd) || shellWritesHarness(cmd, repoRoot);
  if (touchesHarness && !harnessBranchAuthorized(currentBranch(repoRoot))) {
    return {
      allowed: false,
      ruleId: "harness.authorized-only",
      reason:
        "Harness sources (harness/, harness-kit/, .github/, render/compose) change only on an authorized branch <type>/<issue-#>-harness-<slug> created by the PM. Lessons go to harness/experience/ via harness-learn.sh.",
    };
  }

  // gh pr create / gh pr merge (only in real command position)
  // gh segments of another repository (--repo owner/name) are governed by that repository's own harness;
  // the seal and merge rules apply to the remaining segments (a --repo elsewhere exempts nothing).
  const ghPrMatches = detectGhPrCommands(cmd).filter((m) => !targetsOtherRepo(m.segment, repoRoot));
  const createMatch = ghPrMatches.find((m) => m.action === "pr.create");
  if (createMatch) {
    const bodyText = /--body-file\b|-F\s+["']?body=@|-f\s+["']?body=|--(?:raw-)?field\s+["']?body=|--input\b/.test(createMatch.segment)
      ? prBodyText(createMatch.segment, repoRoot)
      : prBodyText(cmd, repoRoot);
    const why = sealDiagnosis(repoRoot, bodyText);
    if (why) return { allowed: false, ruleId: "pr.requires-seal", reason: why };
  }

  // The harness/merge-check status is posted only by harness-merge-check.mjs, never by hand.
  if (/gh\s+api\s+[^;&|]*statuses\//i.test(cmd) && /harness\/merge-check/i.test(cmd)) {
    return {
      allowed: false,
      ruleId: "pr.merge-check",
      reason: "The harness/merge-check status is posted only by harness-merge-check.mjs --post-status.",
    };
  }

  // L-003 #8 (caveat 8): gh api graphql createPullRequest / mergePullRequest (starts in observe)
  if (!skipped("pr.graphql-mutation")) {
    const graphqlDirect = ghPrMatches.find((m) => m.action === "graphql.pr");
    let graphqlMutation = graphqlDirect?.mutation || null;
    if (!graphqlMutation) {
      for (const fm of ghPrMatches.filter((m) => m.action === "graphql.pr.file")) {
        const found = inspectGraphqlFileArgs(fm.args, repoRoot);
        if (found) {
          graphqlMutation = found;
          break;
        }
      }
    }
    if (graphqlMutation) {
      return {
        allowed: false,
        ruleId: "pr.graphql-mutation",
        reason: `gh api graphql con ${graphqlMutation} saltea el sello y merge-check. Usá harness-ship.mjs o harness-merge-check.mjs.`,
      };
    }
  }

  // L-003 #8 (caveat 8): gh api pointing to full URL https://api.github.com/.../pulls (starts in observe;
  // merge URLs still enforce pr.merge-check on re-evaluation when pr.api-full-url is in observe)
  const fullUrlPrMatch = ghPrMatches.find((m) => m.action === "api.full-url-pr");
  if (fullUrlPrMatch && !skipped("pr.api-full-url")) {
    return {
      allowed: false,
      ruleId: "pr.api-full-url",
      reason: `gh api contra URL completa .../pulls (${fullUrlPrMatch.subaction}) saltea el sello/merge-check. Usá harness-ship.mjs o harness-merge-check.mjs.`,
    };
  }

  const mergeMatch = ghPrMatches.find((m) => m.action === "pr.merge" || m.action === "api.merge");
  if (mergeMatch) {
    const reasons = mergeCheck(mergeMatch.selector || "", repoRoot);
    if (reasons) {
      return {
        allowed: false,
        ruleId: "pr.merge-check",
        reason: `Merge blocked by harness-merge-check.mjs:\n${reasons}`,
      };
    }
  }

  // A2 / A2b: evaluate shell commands embedded inside inline/stdin interpreters (os.system,
  // subprocess.run, child_process.execSync, eval, cmd /c, iex, bash <<EOF, echo ... | bash)
  // with the same shell rules as direct invocations.
  if (depth < 5) {
    const nestedShells = [];
    const runtimeInvocations = [];
    const execCmd = inlineHeredocSubstitutions(cmd);
    for (const inv of extractStdinInterpreterInvocations(execCmd)) {
      if (inv.kind === "shell" || inv.kind === "pwsh") nestedShells.push(inv.code);
      else if (inv.kind === "python" || inv.kind === "node") {
        runtimeInvocations.push(inv);
        nestedShells.push(...extractInterpreterShellCommands(inv.code, inv.kind));
      }
    }
    for (const seg of splitShellSegments(parseHeredocs(execCmd).strippedAll)) {
      const inline = extractInlineInterpreter(seg);
      if (!inline) continue;
      if (inline.kind === "shell" || inline.kind === "pwsh") nestedShells.push(inline.code);
      else if (inline.kind === "python" || inline.kind === "node") {
        runtimeInvocations.push(inline);
        nestedShells.push(...extractInterpreterShellCommands(inline.code, inline.kind));
      }
    }
    for (const subCmd of nestedShells) {
      if (!subCmd || subCmd.trim() === cmd.trim()) continue;
      const subRes = evaluateShell({ ...call, command: subCmd }, repoRoot, depth + 1);
      if (subRes && subRes.allowed === false) return subRes;
    }

    // L-003 #8 (caveat 8): dangerous import aliases, __import__, import("child_process"), os.exec*
    if (!skipped("shell.interpreter-evasion")) {
      for (const inv of runtimeInvocations) {
        const evasion = detectInterpreterEvasion(inv.code, inv.kind);
        if (evasion) {
          return {
            allowed: false,
            ruleId: "shell.interpreter-evasion",
            reason: `Evasión detectada en intérprete inline/stdin: ${evasion}.`,
          };
        }
      }
    }

    // L-003 #8 (caveat 8): recursive runtime deletion (shutil.rmtree, fs.rmSync/rm recursive: true)
    if (!skipped("shell.runtime-rmtree")) {
      for (const inv of runtimeInvocations) {
        const rmtree = detectRuntimeRmtree(inv.code, inv.kind);
        if (rmtree) {
          return {
            allowed: false,
            ruleId: "shell.runtime-rmtree",
            reason: `Borrado recursivo desde intérprete inline/stdin prohibido (${rmtree}).`,
          };
        }
      }
    }

    // L-003 #8 (caveat 8): PowerShell indirect invocation `& (Get-Command gh) pr create`
    if (!skipped("shell.pwsh-indirect-invoke")) {
      for (const indirectCmd of extractPwshIndirectCommands(execCmd)) {
        if (!indirectCmd || indirectCmd.trim() === cmd.trim()) continue;
        const subRes = evaluateShell({ ...call, command: indirectCmd }, repoRoot, depth + 1);
        if (subRes && subRes.allowed === false) {
          return {
            allowed: false,
            ruleId: "shell.pwsh-indirect-invoke",
            reason: `Invocación indirecta en PowerShell (& (Get-Command ...)) ejecutando comando protegido (${subRes.ruleId}): ${subRes.reason}`,
          };
        }
      }
    }

    // L-003 #8 (caveat 8): PowerShell here-string bound to variable piped/passed to interpreter,
    // and unescaped `$(...)` subexpressions inside expandable `@"..."@` here-strings.
    if (!skipped("shell.pwsh-herestring-eval")) {
      const psVarInvs = extractPsVarHereStringInvocations(execCmd);
      const harnessRef = psVarInvs.length > 0 ? new RegExp(harnessPathPattern(repoRoot), "i") : null;
      for (const inv of psVarInvs) {
        if (interpreterWritesProtected(inv, execCmd, repoRoot, depth)) {
          return {
            allowed: false,
            ruleId: "shell.pwsh-herestring-eval",
            reason: `Here-string de PowerShell (${inv.varName}) canalizado a ${inv.kind} escribe en ruta protegida (fs.protected).`,
          };
        }
        if (
          harnessRef &&
          interpreterWritesHarness(inv, execCmd, harnessRef, repoRoot, depth) &&
          !harnessBranchAuthorized(currentBranch(repoRoot))
        ) {
          return {
            allowed: false,
            ruleId: "shell.pwsh-herestring-eval",
            reason: `Here-string de PowerShell (${inv.varName}) canalizado a ${inv.kind} modifica fuentes del harness fuera de rama autorizada (harness.authorized-only).`,
          };
        }
        if (inv.kind === "python" || inv.kind === "node") {
          const evasion = detectInterpreterEvasion(inv.code, inv.kind);
          if (evasion) {
            return {
              allowed: false,
              ruleId: "shell.pwsh-herestring-eval",
              reason: `Here-string de PowerShell (${inv.varName}) canalizado a ${inv.kind} contiene evasión (${evasion}).`,
            };
          }
          const rmtree = detectRuntimeRmtree(inv.code, inv.kind);
          if (rmtree) {
            return {
              allowed: false,
              ruleId: "shell.pwsh-herestring-eval",
              reason: `Here-string de PowerShell (${inv.varName}) canalizado a ${inv.kind} ejecuta borrado recursivo (${rmtree}).`,
            };
          }
        }
        const psNested =
          inv.kind === "shell" || inv.kind === "pwsh"
            ? [inv.code]
            : inv.kind === "python" || inv.kind === "node"
              ? extractInterpreterShellCommands(inv.code, inv.kind)
              : [];
        for (const subCmd of psNested) {
          if (!subCmd || subCmd.trim() === cmd.trim()) continue;
          const subRes = evaluateShell({ ...call, command: subCmd }, repoRoot, depth + 1);
          if (subRes && subRes.allowed === false) {
            return {
              allowed: false,
              ruleId: "shell.pwsh-herestring-eval",
              reason: `Here-string de PowerShell (${inv.varName}) canalizado a ${inv.kind} ejecuta comando protegido (${subRes.ruleId}): ${subRes.reason}`,
            };
          }
        }
      }

      for (const subExpr of extractPsHereStringSubstitutions(execCmd)) {
        if (!subExpr || subExpr.trim() === cmd.trim()) continue;
        const subRes = evaluateShell({ ...call, command: subExpr }, repoRoot, depth + 1);
        if (subRes && subRes.allowed === false) {
          return {
            allowed: false,
            ruleId: "shell.pwsh-herestring-eval",
            reason: `Subexpresión $(...) dentro de here-string @"..."@ ejecuta comando protegido (${subRes.ruleId}): ${subRes.reason}`,
          };
        }
      }
    }
  }

  // Active waits & polling (`shell.polling` block / `shell.wait` telemetry allow)
  const pollingResult = evaluateShellPolling(cmd);
  if (pollingResult?.allowed === false) return pollingResult;

  if (depth === 0) {
    // The redundant-cd rewrite is decoupled from the efficiency short-circuit: the rest of the command is
    // still evaluated by every efficiency rule, and a hit there wins over the rewrite.
    const cd = evaluateRedundantCd(call);
    const efficiency = evaluateEfficiency(cd ? { ...call, command: cd.rewrite.command } : call, repoRoot, options);
    if (efficiency) return efficiency;
    // Both rewrites on one command: an observed redundant-cd is recorded first (the next pass skips it and the
    // detach rewrite keeps the `cd`); an enforced one is folded into the detach rewrite.
    const cdObserved = cd && ruleMode("shell.redundant-cd", loadRules({ repoRoot, rules: options.rules })) === "observe";
    const detach = cdObserved ? null : evaluatePrCheckoutDetach(call, cd ? cd.rewrite.command : cmd);
    if (detach) return detach;
    if (cd) return cd;
  }

  if (pollingResult) return pollingResult;

  return { allowed: true };
}

/** Generated artifacts as recorded by harness-render.mjs in harness/harness.lock. */
function generatedArtifacts(repoRoot) {
  try {
    const lock = JSON.parse(readFileSync(path.join(repoRoot, "harness", "harness.lock"), "utf8"));
    return new Set([...Object.keys(lock.artifacts || {}), "harness/harness.lock"]);
  } catch {
    return new Set();
  }
}

/**
 * Integration branch of the project (`default_base_branch` in harness/project.json, e.g. develop), or "" when the
 * project integrates on main or does not declare one. Only plain branch names are accepted (it ends up in git args).
 */
function integrationBranch(repoRoot) {
  try {
    const cfg = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    const name = typeof cfg.default_base_branch === "string" ? cfg.default_base_branch.trim() : "";
    return /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name) && name !== "main" ? name : "";
  } catch {
    return "";
  }
}

/**
 * One-shot exception to db.append-only (`migration_append_only_exceptions` in harness/project.json:
 * `[{ file, frozen_blob, issue }]`), same criterion as harness-gate.sh. It applies only while every frozen ref that
 * has the file (and its merge-base with HEAD) still holds exactly `frozen_blob`: once the fix is merged the frozen
 * blob changes and the file is frozen again, so the exception serves a single correction.
 */
function appendOnlyExceptionApplies(repoRoot, rel, refs, git) {
  try {
    const cfg = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    const list = Array.isArray(cfg.migration_append_only_exceptions) ? cfg.migration_append_only_exceptions : [];
    const entry = list.find((e) => e && typeof e.file === "string" && e.file.toLowerCase() === rel.toLowerCase());
    const blob = entry && typeof entry.frozen_blob === "string" ? entry.frozen_blob.trim().toLowerCase() : "";
    if (!/^[0-9a-f]{40}$/.test(blob)) return false;
    let seen = false;
    for (const ref of refs) {
      if (git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status !== 0) continue;
      const mergeBase = git(["merge-base", ref, "HEAD"]).stdout.trim();
      for (const commit of [ref, mergeBase].filter(Boolean)) {
        const found = git(["rev-parse", "--verify", "--quiet", `${commit}:${entry.file}`]);
        if (found.status !== 0) continue;
        if (found.stdout.trim().toLowerCase() !== blob) return false;
        seen = true;
      }
    }
    return seen;
  } catch {
    return false;
  }
}

/**
 * db.append-only: same criterion as harness-gate.sh. Append-only protects what some environment already ran:
 * production (origin/main or main) and, when the project integrates on another branch (`default_base_branch`,
 * e.g. develop, which deploys to dev), that branch too. A migration is frozen when it is in the tree of the
 * merge-base with one of those refs or in the tree of the ref itself (a squash merge leaves no merge-base trace).
 * A migration that only exists on the working branch may still be fixed. Without a production ref to compare
 * against, every existing file is frozen; an integration branch that does not resolve adds nothing.
 * Returns the ref that froze the file ("" when the reason is fail-closed) or null when it may be edited.
 */
function migrationFrozenBy(repoRoot, resolved) {
  try {
    const rel = path.relative(repoRoot, resolved).replace(/\\/g, "/");
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return "";
    const git = (args) =>
      spawnSync("git", ["-c", "core.quotepath=false", ...args], { cwd: repoRoot, encoding: "utf8", timeout: 5000, windowsHide: true });
    // Case-insensitive: on NTFS/APFS a different casing reaches the same file.
    const wanted = rel.toLowerCase();
    const dir = path.posix.dirname(rel) + "/";
    /** { ref } = frozen by the first candidate that shares history ("" = could not read it); false = not frozen; null = none resolves. */
    const frozenBy = (candidates) => {
      for (const ref of candidates) {
        const mergeBase = git(["merge-base", ref, "HEAD"]);
        if (mergeBase.status !== 0 || !mergeBase.stdout.trim()) continue;
        for (const commit of [mergeBase.stdout.trim(), ref]) {
          const tree = git(["ls-tree", "-r", "--name-only", commit, "--", dir]);
          if (tree.status !== 0) return { ref: "" };
          if (tree.stdout.split(/\r?\n/).some((name) => name.toLowerCase() === wanted)) return { ref };
        }
        return false;
      }
      return null;
    };
    const production = frozenBy(["origin/main", "main"]);
    if (production === null) return "";
    const branch = integrationBranch(repoRoot);
    const exceptionRefs = ["origin/main", "main", ...(branch ? [`origin/${branch}`, branch] : [])];
    if (production) return appendOnlyExceptionApplies(repoRoot, rel, exceptionRefs, git) ? null : production.ref;
    if (!branch) return null;
    const integration = frozenBy([`origin/${branch}`, branch]);
    if (!integration) return null;
    return appendOnlyExceptionApplies(repoRoot, rel, exceptionRefs, git) ? null : integration.ref;
  } catch {
    // fall through: fail-closed
  }
  return "";
}

/** Evaluate write operations (Write, Edit, replace, etc.). */
function evaluateWrite(call, repoRoot) {
  const target = call.targetPath || "";
  if (!target) return { allowed: true };
  markSessionEdited(call, repoRoot);

  const norm = path.posix.normalize(target.replace(/\\/g, "/"));

  // Protect AGENTS.md
  if (norm === "AGENTS.md" || norm.endsWith("/AGENTS.md")) {
    return {
      allowed: false,
      ruleId: "harness.agents-render",
      reason:
        "Editing AGENTS.md directly is forbidden. Edit files under harness/ and run harness-render.mjs to generate AGENTS.md.",
    };
  }

  // Append-only on supabase/migrations/
  if (norm.includes("supabase/migrations/")) {
    const resolved = path.isAbsolute(target)
      ? target
      : path.resolve(repoRoot, target);
    const frozenBy = existsSync(resolved) ? migrationFrozenBy(repoRoot, resolved) : null;
    if (frozenBy !== null) {
      return {
        allowed: false,
        ruleId: "db.append-only",
        reason:
          "Modifying existing migrations in supabase/migrations/ is forbidden (append-only). Create a new migration file instead. " +
          (frozenBy
            ? `(Esta ya está en ${frozenBy}: algún entorno ya la corrió. Solo se corrige una migración que existe nada más que en tu rama.)`
            : "(Solo se corrige una migración que existe nada más que en tu rama, y acá no hay una referencia de main para comprobarlo.)"),
      };
    }
  }

  const tamper = {
    allowed: false,
    ruleId: "fs.protected",
    reason:
      "Writing to .git/hooks or .claude/ is forbidden (would tamper with the sandbox). Same for .agents/, .gemini/ and .opencode/.",
  };

  // Protect .git, git hooks and Claude settings
  // The agent's memory (~/.claude/projects/<p>/memory/) is writable: it is the memory component, not the sandbox.
  if (
    /(^|\/)\.git(\/|$)/.test(norm) ||
    norm.includes(".git/hooks/") ||
    (norm.includes(".claude/") && (!isAgentMemoryPath(norm) || !isAgentMemoryPath(target)))
  ) {
    return tamper;
  }

  // Generated artifacts (single source: harness.lock written by the render)
  const expanded = expandHome(target);
  const resolved = path.isAbsolute(expanded) ? path.resolve(expanded) : path.resolve(repoRoot, expanded);
  const rel = path.relative(path.resolve(repoRoot), resolved).replace(/\\/g, "/");
  const insideRepo = isPathInsideRepo(target, repoRoot);
  if (insideRepo && generatedArtifacts(repoRoot).has(rel)) {
    return {
      allowed: false,
      ruleId: "write.generated",
      reason: `${rel} is a generated artifact: edit \`harness/\` or \`harness-kit/\` and run render (node harness-kit/core/scripts/harness-render.mjs).`,
    };
  }

  // Protect installed guard files and ~/.gemini/config/** everywhere (even outside the repo)
  if (isInstalledGuardPath(target) || isGeminiConfigPath(target)) {
    return tamper;
  }

  // Protect the remaining runtime harness directories inside the repo; outside the repo allow only ~/.gemini/antigravity-cli/brain/**
  if (/(^|\/)\.(agents|gemini|opencode)\//i.test(norm)) {
    if (insideRepo || !isAntigravityBrainPath(target)) return tamper;
  }

  // Harness sources: only on an authorized harness branch
  if (isProtectedHarnessPath(rel) && !harnessBranchAuthorized(currentBranch(repoRoot))) {
    return {
      allowed: false,
      ruleId: "harness.authorized-only",
      reason: `${rel} is a protected harness source. It changes only on an authorized branch <type>/<issue-#>-harness-<slug> created by the PM (lessons go to harness/experience/).`,
    };
  }

  return { allowed: true };
}

/** Find noreply email for GH007 command injection. */
export function resolveNoreplyEmail(output, repoRoot) {
  const emailRegex = /([0-9]+\+[\w.-]+@users\.noreply\.github\.com|[a-zA-Z0-9_.+-]+@users\.noreply\.github\.com)/;
  const match = String(output || "").match(emailRegex);
  if (match) return match[1];

  const envEmail = process.env.HARNESS_NOREPLY_EMAIL || process.env.NOREPLY_EMAIL;
  if (envEmail) return envEmail;

  if (repoRoot) {
    const projectPath = path.join(repoRoot, "harness", "project.json");
    if (existsSync(projectPath)) {
      try {
        const proj = JSON.parse(readFileSync(projectPath, "utf8"));
        if (proj && typeof proj.bot_noreply_email === "string" && proj.bot_noreply_email.trim()) {
          return proj.bot_noreply_email.trim();
        }
      } catch {}
    }

    const memoryPath = path.join(repoRoot, "harness", "LongTermMEMORY.md");
    if (existsSync(memoryPath)) {
      try {
        const mem = readFileSync(memoryPath, "utf8");
        const memMatch = mem.match(emailRegex);
        if (memMatch) return memMatch[1];
      } catch {}
    }
  }

  return null;
}

/** Lines a failed cd (bash/sh) or Set-Location (PowerShell 5.1 and 7) print. */
const CWD_LOST_LINE = [
  /^(?:\S*sh(?:: line \d+)?: )?cd: .+: No such file or directory$/,
  /^Set-Location ?: Cannot find path '.+' because it does not exist\.?$/,
];

/** True when any trimmed output line matches a real cd / Set-Location failure (CWD_LOST_LINE). */
export function isCwdLostOutput(output) {
  return String(output || "")
    .split(/\r?\n/)
    .some((line) => CWD_LOST_LINE.some((re) => re.test(line.trim())));
}

/**
 * Evaluate result (post-tool) rules.
 */
function evaluatePost(normalizedCall, options = {}, repoRoot = findRepoRoot()) {
  const rules = loadRules({ repoRoot, rules: options.rules });
  const cwdLost = normalizedCall.kind === "shell" && isCwdLostOutput(normalizedCall.output);
  const attachCwdLost = (res) => (cwdLost ? { ...res, cwdLost: true } : res);

  // 1. Shell GH007 check
  if (normalizedCall.kind === "shell") {
    const output = normalizedCall.output || "";
    const pushes = (normalizedCall.command || "")
      .split(SEGMENT_SPLIT)
      .some((seg) => /(^|[^\w-])git(\s+-C\s+\S+)?\s+push\b/i.test(seg));
    if (pushes && /GH007/i.test(output)) {
      const email = resolveNoreplyEmail(output, repoRoot);
      const instruction = email
        ? `git config --worktree user.email ${email}`
        : `set "bot_noreply_email" in harness/project.json or run: git config --worktree user.email <noreply-email>`;
      return attachCwdLost({
        allowed: true,
        inject: true,
        ruleId: "git.gh007-noreply",
        context: `GitHub Push Protection (GH007) violation detected. Configure your noreply email: ${instruction}`,
      });
    }

    // cwd lost: only real cd/Set-Location errors on their own output line, and only where post injection exists.
    // Once per known session (L-003 #7); observe never writes the marker.
    if (normalizedCall.runtime === "claude-code" && cwdLost && !skipped("remediate.cwd-lost")) {
      const rule = rules.find((r) => r.id === "remediate.cwd-lost");
      const firstInSession =
        ruleMode("remediate.cwd-lost", rules) === "observe" ||
        resolveSession(normalizedCall.raw) === "unknown" ||
        claimSessionMarker("cwd-lost", normalizedCall, repoRoot);
      if (rule && firstInSession) {
        return attachCwdLost({ allowed: true, inject: true, ruleId: rule.id, context: rule.message || rule.description });
      }
    }
  }

  // 2. Write migration check (reminder to run tests/db/)
  if (normalizedCall.kind === "write") {
    const target = normalizedCall.targetPath || normalizedCall.filePath || "";
    if (/(^|[\\/])supabase[\\/]migrations[\\/][^/\\]+\.sql$/i.test(target) && !skipped("db.migration-test-reminder")) {
      return {
        allowed: true,
        inject: true,
        ruleId: "db.migration-test-reminder",
        context: "New migration detected in supabase/migrations/. Remember to run tests: npx vitest run tests/db/",
      };
    }

    // Warn (never block) on writes outside .harness/scope.json (written by harness-init.sh --scope).
    const scopeFile = path.join(repoRoot, ".harness", "scope.json");
    if (target && existsSync(scopeFile)) {
      let scope = [];
      try {
        scope = JSON.parse(readFileSync(scopeFile, "utf8")).scope ?? [];
      } catch {}
      const rel = path.relative(repoRoot, path.resolve(repoRoot, target)).replace(/\\/g, "/");
      const inScope = scope.some((s) => {
        const prefix = String(s).replace(/\\/g, "/").replace(/\/+$/, "");
        return rel === prefix || rel.startsWith(prefix + "/");
      });
      if (scope.length && !inScope && !skipped("post.outside-scope")) {
        return {
          allowed: true,
          inject: true,
          ruleId: "post.outside-scope",
          context: `Warning: ${rel} is outside the declared scope in .harness/scope.json (${scope.join(", ")}).`,
        };
      }
    }
  }

  // 2b. Session bloat (L-004): the cost of a long session is the context re-read on every call.
  const bloat = evaluateSessionBloat(normalizedCall, repoRoot, rules);
  if (bloat) return attachCwdLost(bloat);

  // 3. User-defined post rules from rules.json or rules.local.json
  for (const rule of rules) {
    if (rule.phase !== "post" && rule.phase !== "result") continue;
    if (rule.id === "remediate.session-bloat") continue; // evaluated in code above (needs the transcript)
    if (rule.target && rule.target !== normalizedCall.kind && rule.target !== "all") continue;
    // Evaluated in code above (git push + output only); its declarative pattern would match any mention.
    if (rule.id === "git.gh007-noreply" || skipped(rule.id)) continue;

    if (rule.minOutputLength && String(normalizedCall.output || "").length > rule.minOutputLength) {
      return attachCwdLost({
        allowed: true,
        inject: true,
        ruleId: rule.id,
        context: rule.message || rule.description,
      });
    }

    if (rule.pathPattern) {
      const target = normalizedCall.targetPath || normalizedCall.filePath || "";
      if (new RegExp(rule.pathPattern, "i").test(target)) {
        return attachCwdLost({
          allowed: true,
          inject: true,
          ruleId: rule.id,
          context: rule.message || rule.description,
        });
      }
    }

    if (rule.pattern) {
      const text = `${normalizedCall.command || ""}\n${normalizedCall.output || ""}`;
      if (new RegExp(rule.pattern, "i").test(text)) {
        return attachCwdLost({
          allowed: true,
          inject: true,
          ruleId: rule.id,
          context: rule.message || rule.description,
        });
      }
    }
  }

  // 4. Claude Code reading/searching/editing through Bash (after declarative rules: never shadows them)
  const nativeRead = evaluateNativeRead(normalizedCall, repoRoot, rules);
  if (nativeRead) return attachCwdLost(nativeRead);

  return attachCwdLost({ allowed: true, inject: false });
}

const NATIVE_READ_MSG =
  "En Claude Code usá `Read` (offset/limit) y `Grep`/`Glob` en lugar de `cat`/`sed`/`grep` por Bash: es una llamada menos de shell y la lectura queda acotada.";
const NATIVE_EDIT_MSG = "Usá `Edit`.";

const NATIVE_READ_LIMITERS = new Set(["head", "tail", "wc", "sort", "uniq", "less", "more"]);

/** First pipeline (quote-aware) split by single `|` before `;`, `\n`, `&&`, `||`, `&`. */
function firstPipelineOf(cmd) {
  const segs = [];
  let start = 0;
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) quote = null;
      else if (ch === "\\" && quote === '"') i++;
      continue;
    }
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ";" || ch === "\n") {
      segs.push(cmd.slice(start, i));
      return segs;
    }
    if (ch === "|") {
      if (cmd[i + 1] === "|") {
        segs.push(cmd.slice(start, i));
        return segs;
      }
      segs.push(cmd.slice(start, i));
      if (cmd[i + 1] === "&") i++;
      start = i + 1;
      continue;
    }
    if (ch === "&") {
      const prev = cmd[i - 1] || "";
      const next = cmd[i + 1] || "";
      if (prev === ">" || prev === "<" || next === ">") continue;
      segs.push(cmd.slice(start, i));
      return segs;
    }
  }
  segs.push(cmd.slice(start));
  return segs;
}

/** True when a downstream piped segment is a pure output limiter (`head`, `tail`, `wc`, `sort`, `uniq`, `less`, `more`, `Select-Object -First/-Last`). */
function isNativeReadLimiter(seg) {
  const tokens = tokenizeShellSegment(seg);
  if (!tokens.length) return false;
  if (tokens.some((t) => /^(?:1?>|&>)/.test(t))) return false;
  const bin = path.basename(tokens[0].replace(/\\/g, "/")).replace(/\.exe$/i, "").toLowerCase();
  if (NATIVE_READ_LIMITERS.has(bin)) return true;
  if (bin === "select-object" || bin === "select") {
    return tokens.slice(1).some((t) => /^-(?:first|last)$/i.test(t));
  }
  return false;
}

/**
 * Classify the first pipeline of a shell command: "edit" (sed -i), "read" (cat/head/tail/sed -n/grep/rg
 * over repo files, either standalone or piped only to limiters like head/tail/wc/sort/uniq/less/more/
 * Select-Object -First/-Last) or null. Evaluates the command only, never the output.
 */
export function classifyNativeRead(command, repoRoot, cwd) {
  const pipeSegs = firstPipelineOf(String(command || ""));
  const seg = pipeSegs[0] || "";
  const downstream = pipeSegs.slice(1);
  const tokens = tokenizeShellSegment(seg);
  if (!tokens.length) return null;
  const bin = path.basename(tokens[0].replace(/\\/g, "/")).replace(/\.exe$/i, "").toLowerCase();
  const args = tokens.slice(1);

  if (bin === "sed" && args.some((t) => /^-[a-zA-Z]*i/.test(t) || /^--in-place/.test(t))) return "edit";
  if (downstream.length > 0 && !downstream.every(isNativeReadLimiter)) return null;
  // stdout/stdin redirection or heredoc (writing a file, feeding stdin): not a read of repo files
  if (args.some((t) => /^(\d*<|1?>|&>)/.test(t) || t.includes("<<"))) return null;

  const operands = args.filter((t) => !t.startsWith("-") && !/^2>/.test(t));
  let files;
  if (bin === "cat" || bin === "head" || bin === "tail") {
    files = operands.filter((t) => !/^\d+$/.test(t));
    if (!files.length) return null;
  } else if (bin === "sed") {
    if (!args.some((t) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(t) || t === "--quiet" || t === "--silent")) return null;
    files = operands.slice(1);
    if (!files.length) return null;
  } else if (bin === "grep" || bin === "rg") {
    if (!operands.length) return null;
    files = operands.slice(1);
  } else {
    return null;
  }

  const base = path.resolve(cwd || repoRoot);
  const root = path.resolve(repoRoot);
  const insideRepo = files.every((f) => {
    if (/^~/.test(f)) return false;
    const rel = path.relative(root, path.resolve(base, f));
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  });
  return insideRepo ? "read" : null;
}

/** Atomically claim the once-per-session marker; false when already claimed (or not writable). */
function sessionMarkerPath(name, normalizedCall, repoRoot) {
  const session = resolveSession(normalizedCall.raw).replace(/[^\w.-]/g, "_").slice(0, 120);
  return path.join(resolveTelemetryDir(repoRoot), `${name}-${session}.flag`);
}

function claimSessionMarker(name, normalizedCall, repoRoot, extra = "") {
  try {
    mkdirSync(resolveTelemetryDir(repoRoot), { recursive: true });
    writeFileSync(sessionMarkerPath(name, normalizedCall, repoRoot), `${new Date().toISOString()}${extra ? `\n${extra}` : ""}`, { flag: "wx" });
    return true;
  } catch {
    return false;
  }
}

/** Tool calls recorded in the level-1 marker (`tools=<n>`), or null when the marker is missing or older. */
function sessionMarkerTools(name, normalizedCall, repoRoot) {
  try {
    const m = /^tools=(\d+)$/m.exec(readFileSync(sessionMarkerPath(name, normalizedCall, repoRoot), "utf8"));
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

/** Thresholds of remediate.session-bloat; the rule entry in rules.json may override each one. */
export const SESSION_BLOAT_DEFAULTS = Object.freeze({
  ctxWarn: 150_000,
  ctxStrong: 185_000,
  cacheReadWarn: 10_000_000,
  callsWarn: 90,
  cacheReadStrong: 20_000_000,
  callsStrongDelta: 60,
});

/**
 * remediate.session-bloat (L-004, L-005): Claude Code only (it needs the transcript and post injection).
 * L-005: fires on the context of the latest API call (`usage.ctx`): level 1 at `ctxWarn`, level 2 at `ctxStrong`.
 * L-006 (D5): autocompaction runs near 200K, so a context threshold above it never fires (max ctx after the warning
 * was 166-167K); level 2 also fires `callsStrongDelta` tool calls after level 1 (the level-1 marker records
 * `tools=<n>`), which survives the context drop of a compaction or a resumed turn.
 * Without `ctx` (older state, no usage yet) it falls back to the cumulative thresholds: level 1 at
 * `cacheReadWarn` cache_read tokens or `callsWarn` tool calls; level 2 at `cacheReadStrong`.
 * It never asks to close the session (the orchestrator always resumes the same one): it asks to save the state.
 * Each level fires once per session (observe never writes the marker).
 */
function evaluateSessionBloat(normalizedCall, repoRoot, rules) {
  if (normalizedCall.runtime !== "claude-code" || skipped("remediate.session-bloat")) return null;
  const rule = rules.find((r) => r.id === "remediate.session-bloat");
  if (!rule) return null;
  const session = resolveSession(normalizedCall.raw);
  if (!session || session === "unknown") return null;
  const usage = readSessionUsage({
    transcriptPath: normalizedCall.raw?.transcript_path,
    stateDir: resolveTelemetryDir(repoRoot),
    session,
  });
  if (!usage) return null;
  const limit = (key) => (Number(rule[key]) > 0 ? Number(rule[key]) : SESSION_BLOAT_DEFAULTS[key]);
  const ctx = Number(usage.ctx) > 0 ? Number(usage.ctx) : 0;
  const baseLevel = ctx
    ? ctx >= limit("ctxStrong") ? 2 : ctx >= limit("ctxWarn") ? 1 : 0
    : usage.cr >= limit("cacheReadStrong") ? 2 : usage.cr >= limit("cacheReadWarn") || usage.tools >= limit("callsWarn") ? 1 : 0;
  let level = baseLevel;
  let byDelta = false;
  if (level < 2) {
    const atWarn = sessionMarkerTools("session-bloat-1", normalizedCall, repoRoot);
    if (atWarn !== null && usage.tools - atWarn >= limit("callsStrongDelta")) {
      level = 2;
      byDelta = true;
    }
  }
  if (!level) return null;
  if (ruleMode(rule.id, rules) !== "observe") {
    if (!claimSessionMarker(`session-bloat-${level}`, normalizedCall, repoRoot, level === 1 ? `tools=${usage.tools}` : "")) return null;
    // A session that jumps straight to level 2 does not get the level-1 text afterwards.
    if (level === 2) claimSessionMarker("session-bloat-1", normalizedCall, repoRoot);
  }
  const size = ctx
    ? `${Math.round(ctx / 1000)} K tokens de contexto en la última llamada (${usage.tools} llamadas a herramientas)`
    : `${(usage.cr / 1e6).toFixed(1)} M de cache_read y ${usage.tools} llamadas a herramientas`;
  const save =
    "terminá el paso en curso, dejá el estado en .harness/progress.md (hecho, pendiente y próximo comando; 20 líneas como mucho) y no abras trabajo nuevo";
  const keep = "No cierres la sesión: el contexto se compacta solo y ese estado se reinyecta.";
  const context =
    level === 2
      ? `Contexto muy grande: ${size}. Cada llamada nueva lo relee entero: ${save}. No relances suites ni hagas relecturas amplias: entregá o comentá lo que haya. ${keep}`
      : `Contexto grande: ${size}. Cada llamada nueva lo relee entero: ${save}. ${keep}`;
  return {
    allowed: true,
    inject: true,
    ruleId: rule.id,
    context,
    matchDetail: `nivel ${level}${byDelta ? ` (por delta de ${limit("callsStrongDelta")} llamadas)` : ""}: ${ctx ? `ctx ${ctx}, ` : ""}cache_read ${usage.cr}, llamadas ${usage.tools}`,
  };
}

/** remediate.native-read: Claude Code only (post injection), at most once per session (unless in observe). */
function evaluateNativeRead(normalizedCall, repoRoot, rules) {
  if (normalizedCall.kind !== "shell" || normalizedCall.runtime !== "claude-code") return null;
  const kind = classifyNativeRead(normalizedCall.command, repoRoot, normalizedCall.cwd);
  if (!kind || skipped("remediate.native-read")) return null;
  if (ruleMode("remediate.native-read", rules) !== "observe" && !claimSessionMarker("native-read", normalizedCall, repoRoot)) {
    return null;
  }
  return {
    allowed: true,
    inject: true,
    ruleId: "remediate.native-read",
    context: kind === "edit" ? NATIVE_EDIT_MSG : NATIVE_READ_MSG,
  };
}

export const CIRCUIT_BREAKER_THRESHOLD = 3;
export const CIRCUIT_BREAKER_WINDOW_MS = 10 * 60 * 1000;
const CIRCUIT_BREAKER_MAX_TIMESTAMPS = 20;

/** Returns a concrete alternative command suggestion for a repeatedly blocked ruleId. */
export function suggestCircuitBreakerCommand(ruleId, normalizedCall, repoRoot = "") {
  const rawTarget = normalizedCall?.filePath || normalizedCall?.targetPath || "";
  const relTarget = rawTarget
    ? (repoRoot && path.isAbsolute(rawTarget)
        ? path.relative(repoRoot, rawTarget).replace(/\\/g, "/")
        : String(rawTarget).replace(/\\/g, "/"))
    : "<ruta>";

  switch (ruleId) {
    case "read.oversize":
      if (normalizedCall?.runtime === "antigravity") return `read_file ${relTarget} StartLine=1 EndLine=200`;
      if (normalizedCall?.runtime === "gemini-cli" || normalizedCall?.runtime === "opencode") {
        return `rg -n -C 20 "<patron>" ${relTarget}`;
      }
      return `Read ${relTarget} offset=1 limit=200`;
    case "shell.oversize-cat":
      return `rg -n "<patron>" ${relTarget} && sed -n '1,200p' ${relTarget}`;
    case "multica.comment-bounded":
      return "multica issue comment list <id> --roots-only --summary --compact --output json";
    case "multica.issue-bounded":
      return "multica issue list --limit 15 --output json";
    case "multica.search-bounded":
      return 'multica issue search "<query>" --limit 15 --output json';
    case "shell.polling":
    case "gh.prefer-pr-checks":
      return "node harness-kit/core/scripts/harness-pr-status.mjs <pr> --wait-checks";
    case "fs.bloatware":
    case "shell.cat-lockfile":
      return 'rg -n "<dependencia>" package.json';
    case "harness.agents-render":
    case "write.generated":
      return "Edit harness/*.md and run: node harness-kit/core/scripts/harness-render.mjs";
    case "pr.requires-seal":
      return 'node harness-kit/core/scripts/harness-ship.mjs --title "<titulo>" --body-file <ruta>';
    case "pr.merge-check":
      return "node harness-kit/core/scripts/harness-merge-check.mjs <pr>";
    case "db.append-only":
      return "Create a new append-only migration in supabase/migrations/<timestamp>_<slug>.sql";
    case "shell.rm-rf":
      return "node harness-kit/core/scripts/harness-clean.mjs <ruta> --dry-run";
    default:
      return `Change approach instead of repeating [${ruleId}]; follow the rule's recommended command.`;
  }
}

/** Resolves the per-session circuit-breaker state file (`breaker-<session>.json`) in the telemetry directory. */
export function resolveBreakerPath(normalizedCall, repoRoot, telemetryDir = "", explicitSession = "") {
  const session = explicitSession || resolveSession(normalizedCall?.raw);
  const safeSession = String(session || "unknown").replace(/[^\w.-]/g, "_").slice(0, 120);
  const dir = telemetryDir || resolveTelemetryDir(repoRoot);
  return { dir, session, safeSession, filePath: path.join(dir, `breaker-${safeSession}.json`) };
}

/**
 * Records a PreToolUse block for `(session, blockedRuleId)` in an atomic per-session file
 * (`breaker-<session>.json`, fail-open, <5 ms, NEVER reads `events.jsonl`).
 * Trips `guard.circuit-breaker` when the same `(session, ruleId)` reaches `>= threshold` (default 3)
 * blocks within `windowMs` (default 10 min).
 */
export function evaluateCircuitBreaker(normalizedCall, blockedRuleId, options = {}) {
  if (!blockedRuleId) return null;
  const repoRoot = options.repoRoot || findRepoRoot();
  const rules = options.rules || loadRules({ repoRoot });
  const { dir, session, safeSession, filePath } = resolveBreakerPath(
    normalizedCall,
    repoRoot,
    options.telemetryDir,
    options.session,
  );
  if (!session || session === "unknown") return null;

  const cbRule = (Array.isArray(rules) ? rules : []).find((r) => r && r.id === "guard.circuit-breaker");
  const threshold = Number(options.threshold ?? cbRule?.threshold ?? CIRCUIT_BREAKER_THRESHOLD);
  const windowMs = Number(options.windowMs ?? cbRule?.windowMs ?? CIRCUIT_BREAKER_WINDOW_MS);
  const nowMs =
    options.now instanceof Date
      ? options.now.getTime()
      : typeof options.now === "number"
        ? options.now
        : Date.now();

  let tmpPath = "";
  try {
    mkdirSync(dir, { recursive: true });
    let state = { v: 1, session, rules: {} };
    if (existsSync(filePath)) {
      try {
        const parsed = JSON.parse(readFileSync(filePath, "utf8"));
        if (parsed && typeof parsed === "object" && parsed.rules && typeof parsed.rules === "object") {
          state = { v: 1, session, rules: { ...parsed.rules } };
        }
      } catch {
        // Corrupted breaker file: fail-open and reset cleanly.
        state = { v: 1, session, rules: {} };
      }
    }

    const cutoff = nowMs - windowMs;
    const cleanedRules = {};
    for (const [rId, list] of Object.entries(state.rules)) {
      if (!Array.isArray(list)) continue;
      const recent = list.filter((ts) => typeof ts === "number" && ts >= cutoff && ts <= nowMs + 60_000);
      if (recent.length > 0) cleanedRules[rId] = recent.slice(-CIRCUIT_BREAKER_MAX_TIMESTAMPS);
    }

    const updated = [...(cleanedRules[blockedRuleId] || []), nowMs].slice(-CIRCUIT_BREAKER_MAX_TIMESTAMPS);
    cleanedRules[blockedRuleId] = updated;
    state.rules = cleanedRules;

    tmpPath = path.join(dir, `breaker-${safeSession}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
    writeFileSync(tmpPath, JSON.stringify(state) + "\n", "utf8");
    renameSync(tmpPath, filePath);
    tmpPath = "";

    const count = updated.length;
    if (count < threshold) {
      return { triggered: false, count, threshold, windowMs, filePath };
    }

    const mode = ruleMode("guard.circuit-breaker", rules);
    const suggestion = suggestCircuitBreakerCommand(blockedRuleId, normalizedCall, repoRoot);
    return {
      triggered: true,
      ruleId: "guard.circuit-breaker",
      blockedRule: blockedRuleId,
      count,
      threshold,
      windowMs,
      mode,
      suggestion,
      filePath,
      ...(mode === "observe" ? { observe: true } : {}),
    };
  } catch {
    if (tmpPath) {
      try {
        rmSync(tmpPath, { force: true });
      } catch {}
    }
    return null;
  }
}

/** True when a result acts on the call (blocks it, injects post context, or rewrites the command). */
function acts(result) {
  return result?.allowed === false || result?.inject === true || Boolean(result?.rewrite);
}

/**
 * Main evaluation entry point.
 * Rules in `mode: "observe"` never act: their hit is recorded and the call is re-evaluated skipping
 * them, so an `observe` rule never shadows a later `enforce` rule on the same call (e.g. `cat .env`).
 * Rules in `mode: "off"` (allowlisted only) are skipped from the first pass and leave no trace.
 * @param {object} normalizedCall Output of normalize(payload)
 * @param {object} [options]
 * @returns {{ allowed: boolean, reason?: string, ruleId?: string, inject?: boolean, context?: string, observe?: boolean, observed?: string[], circuitBreaker?: object }}
 */
export function evaluateRules(normalizedCall, options = {}) {
  const repoRoot = options.repoRoot || findRepoRoot();
  const rules = loadRules({ repoRoot, rules: options.rules });
  const previous = observeSkip;
  const previousOff = offSkip;
  observeSkip = new Set();
  offSkip = new Set(rules.filter((r) => r && r.id && ruleMode(r.id, rules) === "off").map((r) => r.id));
  const finalize = (res) => {
    const isPre = normalizedCall?.phase !== "post" && normalizedCall?.phase !== "result";
    if (!isPre || res?.allowed !== false || !res?.ruleId || offSkip.has("guard.circuit-breaker")) return res;
    const cb = evaluateCircuitBreaker(normalizedCall, res.ruleId, {
      repoRoot,
      rules,
      now: options.now,
      telemetryDir: options.telemetryDir,
    });
    if (!cb || !cb.triggered) return res;
    const out = { ...res, circuitBreaker: cb };
    if (cb.mode === "observe") {
      const existingObserved = Array.isArray(out.observed) ? out.observed : [];
      out.observed = [...new Set([...existingObserved, "guard.circuit-breaker"])];
    } else if (cb.suggestion) {
      out.reason = `${out.reason || ""}\n[guard.circuit-breaker] ${cb.count} bloqueos en <10 min (${cb.blockedRule}). Sugerencia: ${cb.suggestion}`;
    }
    return out;
  };
  try {
    let first = null;
    for (;;) {
      const result = evaluateOnce(normalizedCall, options, repoRoot);
      const id = result?.ruleId;
      if (!acts(result) || ruleMode(id, rules) !== "observe" || observeSkip.has(id)) {
        if (!first) return finalize(result);
        const observed = [...observeSkip];
        if (acts(result)) return finalize({ ...result, observed });
        return {
          allowed: true,
          inject: false,
          observe: true,
          ruleId: first.ruleId,
          reason: first.reason || first.context,
          observed,
          ...(result?.cwdLost || first?.cwdLost ? { cwdLost: true } : {}),
        };
      }
      first ??= result;
      observeSkip.add(id);
    }
  } finally {
    observeSkip = previous;
    offSkip = previousOff;
  }
}

/** One evaluation pass (honours the current `observeSkip` set). */
function evaluateOnce(normalizedCall, options, repoRoot) {
  if (normalizedCall.phase === "post" || normalizedCall.phase === "result") {
    return evaluatePost(normalizedCall, options, repoRoot);
  }

  switch (normalizedCall.kind) {
    case "shell":
      return evaluateShell(normalizedCall, repoRoot, 0, options);
    case "read":
      return evaluateRead(normalizedCall, options, repoRoot);
    case "read_many":
      return evaluateReadMany(normalizedCall, repoRoot);
    case "search":
      return evaluateSearch(normalizedCall, repoRoot);
    case "write":
      return evaluateWrite(normalizedCall, repoRoot);
    default:
      return { allowed: true };
  }
}

/**
 * Check guard convenience helper: normalizes raw payload then evaluates rules.
 */
export function checkGuard(rawPayload, options = {}) {
  const normalized = normalize(rawPayload, options);
  return evaluateRules(normalized, options);
}

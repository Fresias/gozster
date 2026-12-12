// Shared by the user-level dispatchers (claude-code, antigravity) and their installers:
//   - resolveRepo: the harness repo a tool call touches, also when the session starts outside it (Multica <workdir>/).
//   - sessionContext: SessionStart text (harness-context + agents + cwd note) injected at 0 agent calls (L-003 #6).
//   - markSessionPending / claimSessionPending / deliverSessionStart: when SessionStart runs before `multica repo
//     checkout` (no repo yet), the first tool call / invocation inside the repo delivers it once (GOZS-1130).
//   - installKit / syncKit: the kit copy those dispatchers run (<hooksDir>/harness-kit), installed atomically and kept
//     equal to origin/main, so a branch can never weaken its own rules and a merge reaches every session.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { readTranscriptModel, recordSessionStart } from "../../guard/telemetry.mjs";

export const GUARD = path.join("harness-kit", "core", "guard", "guard-cli.mjs");
export const KIT_PARTS = ["core", "adapters"];
export const MARKER = ".installed.json";
export const CONTEXT_SCRIPT = path.join("harness-kit", "core", "scripts", "harness-context.mjs");
export const SESSION_CONTEXT_MAX_LINES = 100;
export const SESSION_CONTEXT_MAX_CHARS = 9000;
export const SESSION_CONTEXT_TIMEOUT_MS = 20000;
/** Installed dispatcher file (next to the kit) -> its source inside the kit. */
export const DISPATCHERS = {
  "harness-dispatch.mjs": "core/plugins/claude-code/dispatch.mjs",
  "harness-dispatch-antigravity.mjs": "core/plugins/antigravity/dispatch.mjs",
};

/** A real git checkout (dir or worktree file `.git`) that vendors the harness guard; stray kit copies don't count. */
function hasGuard(dir) {
  return existsSync(path.join(dir, GUARD)) && existsSync(path.join(dir, ".git"));
}

/** Walk up from dir to the first ancestor that contains the harness guard. */
function upward(dir) {
  let cur = path.resolve(dir);
  for (;;) {
    if (hasGuard(cur)) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) return "";
    cur = parent;
  }
}

/** Single child repo with a guard (Multica workdir layout). */
function child(dir) {
  try {
    const found = readdirSync(dir, { withFileTypes: true })
      .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith("."))
      .map((e) => path.join(dir, e.name))
      .filter(hasGuard);
    return found.length === 1 ? found[0] : "";
  } catch {
    return "";
  }
}

/** Repo of the first file path that lives in one, else the repo at/above cwd, else the single repo below cwd. */
export function resolveRepo(cwd, filePaths = []) {
  const base = cwd || process.cwd();
  for (const p of filePaths) {
    if (typeof p === "string" && p) {
      const hit = upward(path.dirname(path.resolve(base, p)));
      if (hit) return hit;
    }
  }
  return upward(base) || child(base);
}

const blobSha = (buf) => createHash("sha1").update(`blob ${buf.length}\0`).update(buf).digest("hex");

/** Kit files (core + adapters) under root: Map<posix path relative to the kit, Buffer>. */
export function readKit(root) {
  const files = new Map();
  const walk = (rel) => {
    const abs = path.join(root, rel);
    if (!existsSync(abs)) return;
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else files.set(r, readFileSync(path.join(root, r)));
    }
  };
  KIT_PARTS.forEach(walk);
  return files;
}

/** Order-independent fingerprint of a kit file map (git blob ids). */
export function kitHash(files) {
  const h = createHash("sha256");
  for (const rel of [...files.keys()].sort()) h.update(`${rel}\0${blobSha(files.get(rel))}\n`);
  return h.digest("hex");
}

function writeAtomic(file, data) {
  const tmp = `${file}.tmp-${process.pid}-${randomBytes(4).toString("hex")}`;
  writeFileSync(tmp, data);
  renameSync(tmp, file);
}

function readMarker(kitRoot) {
  try {
    return JSON.parse(readFileSync(path.join(kitRoot, MARKER), "utf8"));
  } catch {
    return {};
  }
}

/**
 * Install files as <hooksDir>/harness-kit atomically: write a temp dir, then swap it in with rename. A concurrent
 * reader sees the old or the new complete kit (or, for an instant, none). If another process wins the swap, its
 * copy (same source) stays. Returns true when this call's copy was installed.
 * Each call owns its `old` copy and decides its fate from its own outcome, never from `target`'s state at cleanup
 * time: another process may have moved `target` aside in between (GOZS-1422).
 */
export function installKit(hooksDir, files, meta) {
  const target = path.join(hooksDir, "harness-kit");
  const tag = `${process.pid}-${randomBytes(4).toString("hex")}`;
  const tmp = `${target}.tmp-${tag}`;
  const old = `${target}.old-${tag}`;
  let moved = false;
  try {
    for (const [rel, data] of files) {
      mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true });
      writeFileSync(path.join(tmp, rel), data);
    }
    writeFileSync(path.join(tmp, MARKER), JSON.stringify(meta) + "\n");
    try {
      renameSync(target, old);
      moved = true;
    } catch {
      // absent, or another process is swapping it right now
    }
    try {
      renameSync(tmp, target);
      return true; // our complete copy was installed: the previous one is no longer needed
    } catch {
      if (moved) {
        try {
          renameSync(old, target);
          moved = false; // restored
        } catch {
          // Another process installed its copy (same source) meanwhile; keep ours only if none is in place.
          if (!existsSync(path.join(target, MARKER))) moved = false;
        }
      }
      return false;
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    if (moved) rmSync(old, { recursive: true, force: true });
  }
}

/** Copy a dispatcher source next to the kit (atomic replace) unless it is already identical. */
export function installDispatcher(hooksDir, name, data) {
  const file = path.join(hooksDir, name);
  if (existsSync(file) && readFileSync(file).equals(data)) return false;
  mkdirSync(hooksDir, { recursive: true });
  writeAtomic(file, data);
  return true;
}

/** Install the kit and one dispatcher from a checkout (install.mjs). Returns true when something changed. */
export function installLocal(hooksDir, kitDir, dispatcherName) {
  const files = readKit(kitDir);
  const current = readKit(path.join(hooksDir, "harness-kit"));
  let changed = false;
  if (kitHash(files) !== kitHash(current)) changed = installKit(hooksDir, files, { source: "checkout", sha: "" }) || changed;
  const src = files.get(DISPATCHERS[dispatcherName]);
  return installDispatcher(hooksDir, dispatcherName, src) || changed;
}

/** True when the installed kit and dispatcher equal the checkout (install.mjs --check). */
export function isInstalled(hooksDir, kitDir, dispatcherName) {
  const files = readKit(kitDir);
  const file = path.join(hooksDir, dispatcherName);
  return (
    kitHash(files) === kitHash(readKit(path.join(hooksDir, "harness-kit"))) &&
    existsSync(file) &&
    readFileSync(file).equals(files.get(DISPATCHERS[dispatcherName]))
  );
}

function git(repo, args, input) {
  const r = spawnSync("git", ["-C", repo, ...args], { input, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed`);
  return r.stdout;
}

/** Kit blobs at a commit: Map<path relative to the kit, blob sha>. */
function listKit(repo, sha) {
  const out = git(repo, ["ls-tree", "-r", "-z", sha, "--", ...KIT_PARTS.map((p) => `harness-kit/${p}`)]).toString("utf8");
  const blobs = new Map();
  for (const entry of out.split("\0")) {
    const m = /^\d+ blob ([0-9a-f]+)\tharness-kit\/(.+)$/.exec(entry);
    if (m) blobs.set(m[2], m[1]);
  }
  return blobs;
}

/** Contents of blobs, read in one `git cat-file --batch`. */
function readBlobs(repo, blobs) {
  const shas = [...new Set(blobs.values())];
  const out = git(repo, ["cat-file", "--batch"], shas.join("\n") + "\n");
  const bySha = new Map();
  let at = 0;
  while (at < out.length) {
    const nl = out.indexOf(10, at);
    const [sha, , size] = out.subarray(at, nl).toString("utf8").split(" ");
    bySha.set(sha, out.subarray(nl + 1, nl + 1 + Number(size)));
    at = nl + 1 + Number(size) + 1;
  }
  return new Map([...blobs].map(([rel, sha]) => [rel, bySha.get(sha)]));
}

/**
 * GOZS-1140: agy's hooks.json (<home>/.gemini/config) is host config outside the kit, so a new agy event
 * (PostInvocation) never reached it by sync alone. When agy's dispatcher is installed, re-run the synced installer
 * (idempotent: writes only on drift). Assumes install.mjs's layout, hooksDir = <home>/.claude/hooks. Fail-open.
 */
function reconcileAntigravityHooks(hooksDir, log) {
  if (!existsSync(path.join(hooksDir, "harness-dispatch-antigravity.mjs"))) return;
  const installer = path.join(hooksDir, "harness-kit", "core", "plugins", "antigravity", "install.mjs");
  const home = path.resolve(hooksDir, "..", "..");
  const r = spawnSync(process.execPath, [installer, "--home", home], { encoding: "utf8", timeout: 10000, windowsHide: true });
  if (r.status === 0 && !String(r.stdout).includes("already installed")) log(`harness-kit: antigravity hooks.json reconciled (${home})`);
}

/**
 * Keep <hooksDir>/harness-kit (and the dispatchers installed next to it) equal to origin/main of repo.
 * Cached per origin/main sha in the kit marker: one comparison per new sha, not per tool call.
 * Never reads the working branch. Any git failure leaves the installed copy as it is.
 * Returns "cached" | "unchanged" | "synced" | "skipped".
 */
export function syncKit(repo, hooksDir, log = (line) => process.stderr.write(line + "\n")) {
  const kitRoot = path.join(hooksDir, "harness-kit");
  try {
    const marker = readMarker(kitRoot);
    const sha = git(repo, ["rev-parse", "--verify", "-q", "origin/main^{commit}"]).toString("utf8").trim();
    if (!sha) return "skipped";
    if (marker.sha === sha) return "cached";
    const blobs = listKit(repo, sha);
    if (!blobs.has(DISPATCHERS["harness-dispatch.mjs"]) || !blobs.has("core/guard/guard-cli.mjs")) return "skipped";

    const installed = readKit(kitRoot);
    const kitSame = installed.size === blobs.size && [...blobs].every(([rel, b]) => installed.has(rel) && blobSha(installed.get(rel)) === b);
    const staleDispatchers = Object.entries(DISPATCHERS).filter(([name, rel]) => {
      const file = path.join(hooksDir, name);
      return existsSync(file) && blobs.has(rel) && blobSha(readFileSync(file)) !== blobs.get(rel);
    });
    if (kitSame && staleDispatchers.length === 0) {
      writeAtomic(path.join(kitRoot, MARKER), JSON.stringify({ ...marker, sha }) + "\n");
      reconcileAntigravityHooks(hooksDir, log);
      return "unchanged";
    }

    const files = readBlobs(repo, blobs);
    if (!kitSame) installKit(hooksDir, files, { source: "origin/main", sha });
    else writeAtomic(path.join(kitRoot, MARKER), JSON.stringify({ source: "origin/main", sha }) + "\n");
    for (const [name, rel] of staleDispatchers) installDispatcher(hooksDir, name, files.get(rel));
    const from = marker.sha ? marker.sha.slice(0, 7) : marker.source || "unknown";
    log(`harness-kit: installed guard synced from origin/main (${from} -> ${sha.slice(0, 7)})`);
    reconcileAntigravityHooks(hooksDir, log);
    return "synced";
  } catch {
    return "skipped";
  }
}

/**
 * SessionStart context for repo: cwd note + bounded `harness-context` output (branch, issue, PR, lessons, agents
 * from the 24 h cache). `kitRoot` is the kit to run (the installed copy of origin/main when present); `prompt` is the
 * user's last message, used to find the issue when the branch has no number; `persistentCwd` differentiates shells
 * that keep cwd across calls (Claude Code) from fresh-session runners (Antigravity). Fail-open: "" on error/timeout.
 */
export function sessionContext(
  repo,
  { kitRoot = "", cwd = "", prompt = "", persistentCwd = true, timeoutMs = SESSION_CONTEXT_TIMEOUT_MS } = {},
) {
  try {
    const installed = kitRoot ? path.join(kitRoot, "core", "scripts", "harness-context.mjs") : "";
    const script = installed && existsSync(installed) ? installed : path.join(repo, CONTEXT_SCRIPT);
    if (!existsSync(script)) return "";
    const args = [script, "--max-lines", String(SESSION_CONTEXT_MAX_LINES)];
    if (prompt) args.push("--prompt", String(prompt).slice(0, 2000));
    const r = spawnSync(process.execPath, args, { cwd: repo, encoding: "utf8", timeout: timeoutMs, windowsHide: true });
    const out = String(r.stdout || "").trim();
    if (r.error || r.status !== 0 || !out) return "";
    const here = cwd || repo;
    const sameDir = path.resolve(here) === path.resolve(repo);
    const repoName = path.basename(repo);
    const cwdNote = persistentCwd
      ? `La cwd del shell persiste entre llamadas: si ya estás en el repo, no antepongas \`cd ${repoName} &&\`.`
      : sameDir
        ? `Cada comando abre una sesión nueva en \`${here}\`.`
        : `Cada comando abre una sesión nueva en \`${here}\`: en comandos del repo entra a \`${repoName}\` (\`Set-Location ${repoName};\` en PowerShell o \`cd ${repoName} &&\` en bash).`;
    const note =
      `[harness SessionStart] cwd: ${here}${sameDir ? "" : ` | repo: ${repo}`}. ` +
      `${cwdNote} Contexto inicial (no hace falta correr harness-context):`;
    const text = `${note}\n${out}`;
    return text.length > SESSION_CONTEXT_MAX_CHARS ? `${text.slice(0, SESSION_CONTEXT_MAX_CHARS - 1)}…` : text;
  } catch {
    return "";
  }
}

/** Per-session SessionStart markers (outside any repo: SessionStart may run before the checkout exists). */
export function sessionMarkerDir() {
  return process.env.HARNESS_SESSION_DIR || path.join(os.tmpdir(), "harness-session-start");
}
const PENDING_TTL_MS = 24 * 60 * 60 * 1000;
function pendingFile(runtime, session) {
  return path.join(sessionMarkerDir(), `${runtime}-${String(session).replace(/[^\w.-]/g, "_").slice(0, 120)}.pending`);
}

/** SessionStart found no repo: remember it so the first call inside one delivers the context. Prunes markers > 24 h. */
export function markSessionPending(runtime, session) {
  if (!session) return false;
  try {
    const dir = sessionMarkerDir();
    mkdirSync(dir, { recursive: true });
    for (const f of readdirSync(dir)) {
      const file = path.join(dir, f);
      if (f.endsWith(".pending") && Date.now() - statSync(file).mtimeMs > PENDING_TTL_MS) rmSync(file, { force: true });
    }
    writeFileSync(pendingFile(runtime, session), new Date().toISOString());
    return true;
  } catch {
    return false;
  }
}

/** True exactly once per pending session: the unlink is atomic, so concurrent calls cannot both claim it. */
export function claimSessionPending(runtime, session) {
  if (!session) return false;
  try {
    unlinkSync(pendingFile(runtime, session));
    return true;
  } catch {
    return false;
  }
}

/**
 * SessionStart text for repo plus its `session-start` telemetry event (`deferred` when it arrives on a later call).
 * Model: `model` when the runtime sends it, else the Claude Code transcript (bounded read). Fail-open: "".
 */
export function deliverSessionStart(repo, { runtime, session, deferred = false, model = "", transcriptPath = "", ...ctx } = {}) {
  const text = sessionContext(repo, ctx);
  let m = model;
  try {
    if (!m && transcriptPath) m = readTranscriptModel(transcriptPath);
  } catch {
    // No model: the event goes without it.
  }
  recordSessionStart(repo, { runtime, session, repoResolved: !deferred, deferred, chars: text.length, model: m });
  return text;
}

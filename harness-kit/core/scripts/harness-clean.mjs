#!/usr/bin/env node
// Deletes known temporary paths (build output, test reports, scratch dirs) safely; the way out of the `shell.rm-rf` block.
//
// Usage:
//   node harness-kit/core/scripts/harness-clean.mjs <path>... [--dry-run] [--json]
//   node harness-kit/core/scripts/harness-clean.mjs --list
//
// "The repo" is the one this script lives in (<repo>/harness-kit/core/scripts/), never whatever repo the
// current directory happens to be in: run from another repo (a clone nested in a temporary, a sibling
// checkout) it refuses to work. GIT_DIR, GIT_WORK_TREE and the other GIT_* variables are ignored.
//
// What it deletes (anything else is refused, with the reason):
//   inside the repo      a path whose name is on the temporaries list AND that holds no tracked file
//   in the repo's parent  (the agent workdir) a direct child whose name is on the workdir list, and only
//                         when that parent is not itself inside a git work tree
// What it never deletes: the repo root, protected top-level paths (.git, src, harness, ...), anything with
// tracked files (compared without case, as NTFS and APFS do), another clone or worktree (has `.git`),
// paths outside those two places.
// Links (symlinks, NTFS junctions) are removed as links: the walk never follows them.
//
// Extra names per project: harness/project.json -> "clean": { "repo": ["mi-tmp*"], "workdir": ["otra-*"] }.
//
// Exit: 0 everything asked was deleted (or was already gone) · 2 something was refused · 1 usage or I/O error.

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, rmdirSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Top-level repo paths that are never deleted, whatever they hold. */
export const PROTECTED_TOP = Object.freeze([
  ".git", "src", "app", "supabase", "harness", "harness-kit", "docs", "tests", "public", "scripts",
  ".github", ".claude", ".agents", ".gemini", ".opencode", ".husky",
  "package.json", "package-lock.json", "AGENTS.md", "CLAUDE.md", "README.md",
]);

/** Temporaries inside the repo (matched against the last path segment; `*` = any run of characters). */
export const REPO_TEMP = Object.freeze([
  ".next", ".next-*", ".turbo", ".e2e-shards", "test-results", "playwright-report", "blob-report", "coverage",
  "node_modules", "probes", "pkg", "paquete*", "scratch", "bench", "capturas*", "evidencia*", "shots", "caps",
  "att", "attachments", "probe*", "trap*", "tmp*", "qa-*", "*.log", "*.zip", "*.tgz",
  "reply.md", "pr-body.md", "review.md",
  // GOZS-1896: scratch names seen in L-005 runs. `zz-*` is the agreed prefix for a repo temporary.
  ".tmp*", "q-*.json", "q-*.md", "q[0-9]*.*", "wake.md", "zz-*", "*.rej", "*.orig",
]);

/**
 * Temporaries in the repo's parent directory (the agent workdir). Names an agent gives to its own scratch
 * files, never a whole extension: `*.md`, `*.json`, `*.txt` or `*.png` would also take whatever else lives
 * next to the checkout. More names per project: "clean.workdir" in harness/project.json.
 */
export const WORKDIR_TEMP = Object.freeze([
  "tmp*", ".tmp-*", "qa-*", "capturas*", "evidencia*", "paquete*", "pkg*", "trap*", "probe*", "base", "base-*",
  "base[0-9]*", "bak*", "wt", "wt-*", "*-wt", "scratch", "bench", "shots", "caps", "att", "attachments",
  "*.log", "*.zip", "*.tgz", "reply*.md", "pr-body*.md", "review*.md", "comment*.md",
  // GOZS-1896: scratch names seen in L-005 runs (still no generic `*.json` / `*.html`).
  "ci-logs*", "diag*", "tele-*", "aside", "att[0-9]*", "*.err", "*.bak",
]);

export const EXIT_REFUSED = 2;

function globToRegExp(glob) {
  const body = String(glob)
    .replace(/[.+^${}()|\\]/g, "\\$&")
    .replace(/\[(\d)-(\d)\]/g, "[$1-$2]")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp(`^${body}$`, "i");
}

export function matchesAny(name, globs) {
  return globs.some((g) => globToRegExp(g).test(name));
}

/** NTFS and APFS do not tell `Repo` from `repo`: on those platforms paths are compared without case. */
const FOLD_CASE = process.platform === "win32" || process.platform === "darwin";
const fold = (p) => (FOLD_CASE ? String(p).toLowerCase() : String(p));

function samePath(a, b) {
  return fold(path.resolve(a)) === fold(path.resolve(b));
}

function isInside(child, parent) {
  const rel = path.relative(fold(parent), fold(child));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/** Environment for the git calls: without GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE... which would point git at another repo. */
function gitEnv() {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^GIT_/i.test(key)) env[key] = value;
  return env;
}

function git(args, cwd) {
  return spawnSync("git", args, { cwd, env: gitEnv(), encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}

function realOrSelf(p) {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

function projectExtras(repoRoot) {
  try {
    const cfg = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    // A name, not a path, with at least three literal characters (`*`, `*.*` or `?` alone would match anything)
    // and never one that matches a protected path.
    const list = (v) =>
      Array.isArray(v)
        ? v.filter(
            (x) =>
              typeof x === "string" &&
              !/[\\/]/.test(x) &&
              x.replace(/[*?]/g, "").length >= 3 &&
              !PROTECTED_TOP.some((p) => globToRegExp(x).test(p)),
          )
        : [];
    return { repo: list(cfg?.clean?.repo), workdir: list(cfg?.clean?.workdir) };
  } catch {
    return { repo: [], workdir: [] };
  }
}

function trackedFilesUnder(repoRoot, rel) {
  // `icase`: on NTFS/APFS `TMP-datos` IS the tracked `tmp-datos`, and git would not say so with a plain path.
  // `literal`: a name with `*` or `[` is a name, not a pattern.
  const res = git(["-c", "core.quotepath=false", "ls-files", "-z", "--", `:(icase,literal)${rel}`], repoRoot);
  if (res.status !== 0) return null; // unknown: the caller refuses
  return res.stdout.split("\0").filter(Boolean);
}

/** True when `dir` is inside a git work tree (any repo). Unknown counts as true: the caller refuses. */
function insideWorkTree(dir) {
  const res = git(["rev-parse", "--is-inside-work-tree"], dir);
  if (res.error) return true;
  return res.status === 0 && res.stdout.trim() === "true";
}

/**
 * Decide whether one target may be deleted. Pure apart from lstat/realpath and one `git ls-files`.
 * @param {string} target as given by the caller (absolute, or relative to cwd)
 * @param {{ repoRoot: string, cwd?: string, extras?: { repo: string[], workdir: string[] }, tracked?: (rel: string) => string[] | null, workdirInRepo?: (dir: string) => boolean }} ctx
 * @returns {{ ok: boolean, abs: string, where: "repo" | "workdir" | "", rel: string, reason: string, missing?: boolean }}
 */
export function classifyTarget(target, ctx) {
  const repoRoot = realOrSelf(ctx.repoRoot);
  const workdir = path.dirname(repoRoot);
  const extras = ctx.extras || { repo: [], workdir: [] };
  const asked = path.resolve(ctx.cwd || process.cwd(), String(target));
  // Resolve the parent for real (a link in the middle of the path must not smuggle the target elsewhere),
  // but keep the last segment as-is: a link given as the target is removed as a link.
  const abs = path.join(realOrSelf(path.dirname(asked)), path.basename(asked));
  const name = path.basename(abs);
  const refuse = (reason, where = "") => ({ ok: false, abs, where, rel: path.relative(repoRoot, abs).replace(/\\/g, "/"), reason });

  if (!name || name === "." || name === "..") return refuse("ruta vacía o relativa al padre");
  if (/[*?]/.test(String(target))) return refuse("comodín sin expandir: pasá las rutas concretas (o dejá que el shell lo expanda)");
  if (samePath(abs, repoRoot) || isInside(repoRoot, abs)) return refuse("es la raíz del repo o un directorio que lo contiene");

  let stat = null;
  try {
    stat = lstatSync(abs);
  } catch {
    // Already gone: nothing to do, and nothing to refuse.
    return { ok: true, abs, where: "", rel: path.relative(repoRoot, abs).replace(/\\/g, "/"), reason: "", missing: true };
  }

  if (isInside(abs, repoRoot)) {
    const rel = path.relative(repoRoot, abs).replace(/\\/g, "/");
    const top = rel.split("/")[0];
    if (rel.toLowerCase().split("/").includes(".git")) return refuse("está dentro de .git", "repo");
    if (PROTECTED_TOP.some((p) => p.toLowerCase() === rel.toLowerCase())) return refuse(`\`${rel}\` es una ruta protegida del repo`, "repo");
    if ([".claude", ".agents", ".gemini", ".opencode", ".github", ".husky"].includes(top.toLowerCase())) {
      return refuse(`\`${top}/\` es configuración del repo`, "repo");
    }
    if (!matchesAny(name, [...REPO_TEMP, ...extras.repo])) {
      return refuse(`\`${name}\` no está en la lista de temporales (ver --list); si es tuyo y no está versionado, borralo con \`rm -r\` sin -f o agregalo a "clean.repo" en harness/project.json`, "repo");
    }
    const tracked = (ctx.tracked || ((r) => trackedFilesUnder(repoRoot, r)))(rel);
    if (tracked === null) return refuse("no pude consultar a git qué archivos están versionados", "repo");
    if (tracked.length > 0) {
      return refuse(`contiene ${tracked.length} archivo(s) versionado(s) (p. ej. ${tracked[0]}): eso se borra con \`git rm\`, a propósito`, "repo");
    }
    return { ok: true, abs, where: "repo", rel, reason: "" };
  }

  if (samePath(path.dirname(abs), workdir)) {
    if (!matchesAny(name, [...WORKDIR_TEMP, ...extras.workdir])) {
      return refuse(`\`${name}\` no está en la lista de temporales del directorio de trabajo (ver --list); si es tuyo, borralo con \`rm -r\` sin -f o agregá el nombre a "clean.workdir" en harness/project.json`, "workdir");
    }
    // The parent of the repo is the agent workdir only when it is a plain directory. Inside another work tree
    // (this repo cloned into a subdirectory of another one) its children may be that repo's versioned files.
    if ((ctx.workdirInRepo || insideWorkTree)(workdir)) {
      return refuse("el directorio padre del repo está dentro de otro repo git: ahí no borro nada", "workdir");
    }
    if (!stat.isSymbolicLink() && stat.isDirectory() && existsSync(path.join(abs, ".git"))) {
      return refuse("es otro clon o un worktree de git (tiene .git): un worktree se quita con `git worktree remove`, y harness-base-wt.mjs limpia el suyo solo", "workdir");
    }
    return { ok: true, abs, where: "workdir", rel: path.relative(repoRoot, abs).replace(/\\/g, "/"), reason: "" };
  }

  return refuse("está fuera del repo y de su directorio padre");
}

function removeLinkOrFile(p) {
  try {
    unlinkSync(p);
  } catch (err) {
    // A directory junction on Windows is removed with rmdir (it never touches the junction's target).
    if (err?.code === "EPERM" || err?.code === "EISDIR" || err?.code === "EACCES") rmdirSync(p);
    else throw err;
  }
}

/**
 * Delete a tree without ever following a link.
 * @returns {{ files: number, dirs: number, bytes: number }}
 */
export function removeTree(target, { dryRun = false } = {}) {
  const counts = { files: 0, dirs: 0, bytes: 0 };
  const walk = (p) => {
    const st = lstatSync(p);
    if (st.isSymbolicLink() || !st.isDirectory()) {
      counts.files += 1;
      counts.bytes += st.isSymbolicLink() ? 0 : st.size;
      if (!dryRun) removeLinkOrFile(p);
      return;
    }
    for (const entry of readdirSync(p)) walk(path.join(p, entry));
    counts.dirs += 1;
    if (!dryRun) rmdirSync(p);
  };
  walk(target);
  return counts;
}

function gitToplevel(dir) {
  const res = git(["rev-parse", "--show-toplevel"], dir);
  return res.status === 0 && res.stdout.trim() ? realOrSelf(path.resolve(res.stdout.trim())) : "";
}

/** The repo this script is installed in: <repo>/harness-kit/core/scripts/harness-clean.mjs. */
function ownRepoRoot() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
}

/**
 * The repo to clean is the one the script lives in. The current directory only has to agree: inside another
 * repo (a clone nested in a temporary of this one, a sibling checkout) nothing is deleted.
 * @returns {{ root: string, error: string }}
 */
export function resolveRepoRoot(cwd, ownRoot = ownRepoRoot()) {
  const own = realOrSelf(ownRoot);
  const top = gitToplevel(own);
  if (!top || !samePath(top, own)) {
    return { root: "", error: "este script no está instalado en un repo git (se espera <repo>/harness-kit/core/scripts/)" };
  }
  const here = gitToplevel(cwd);
  if (here && !samePath(here, own)) {
    return { root: "", error: "el directorio actual pertenece a otro repo git; corré el script parado en el repo al que pertenece" };
  }
  return { root: own, error: "" };
}

function human(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const USAGE = `Uso: node harness-kit/core/scripts/harness-clean.mjs <ruta>... [--dry-run] [--json]
     node harness-kit/core/scripts/harness-clean.mjs --list
Borra temporales conocidos del repo (sin archivos versionados) y del directorio de trabajo. Nunca sigue enlaces.`;

export function main(argv, deps = {}) {
  const out = deps.stdout || ((s) => process.stdout.write(s));
  const err = deps.stderr || ((s) => process.stderr.write(s));
  const cwd = deps.cwd || process.cwd();
  const targets = [];
  let dryRun = false;
  let json = false;
  let list = false;
  for (const a of argv) {
    if (a === "--dry-run" || a === "-n") dryRun = true;
    else if (a === "--json") json = true;
    else if (a === "--list") list = true;
    else if (a === "--help" || a === "-h") {
      out(USAGE + "\n");
      return 0;
    } else if (a.startsWith("--")) {
      err(`[harness-clean] opción desconocida: ${a}\n${USAGE}\n`);
      return 1;
    } else targets.push(a);
  }
  // deps.ownRoot (tests): the repo the script is taken to be installed in.
  const resolved = resolveRepoRoot(cwd, deps.ownRoot);
  if (!resolved.root) {
    err(`[harness-clean] ${resolved.error}\n`);
    return 1;
  }
  const repoRoot = resolved.root;
  const extras = projectExtras(repoRoot);
  if (list) {
    out(`En el repo (sin archivos versionados): ${[...REPO_TEMP, ...extras.repo].join(" ")}\n`);
    out(`En el directorio de trabajo (el padre del repo): ${[...WORKDIR_TEMP, ...extras.workdir].join(" ")}\n`);
    out(`Nunca: ${PROTECTED_TOP.join(" ")}\n`);
    return 0;
  }
  if (targets.length === 0) {
    err(USAGE + "\n");
    return 1;
  }

  const results = [];
  let refused = 0;
  let failed = 0;
  for (const target of targets) {
    const verdict = classifyTarget(target, { repoRoot, cwd, extras });
    if (!verdict.ok) {
      refused++;
      results.push({ target, action: "refused", reason: verdict.reason });
      err(`[harness-clean] NO borro ${target}: ${verdict.reason}\n`);
      continue;
    }
    if (verdict.missing) {
      results.push({ target, action: "missing" });
      if (!json) out(`[harness-clean] ${target}: no existe (nada que borrar)\n`);
      continue;
    }
    try {
      const counts = removeTree(verdict.abs, { dryRun });
      results.push({ target, action: dryRun ? "would-delete" : "deleted", ...counts });
      if (!json) {
        out(`[harness-clean] ${dryRun ? "borraría" : "borrado"} ${target} (${counts.files} archivos, ${human(counts.bytes)})\n`);
      }
    } catch (e) {
      failed++;
      results.push({ target, action: "error", reason: String(e?.message || e) });
      err(`[harness-clean] error al borrar ${target}: ${e?.message || e}\n`);
    }
  }
  if (json) out(JSON.stringify({ dryRun, results }) + "\n");
  if (failed) return 1;
  return refused ? EXIT_REFUSED : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}

// Sandbox of the behavior benchmark: a copy of a commit's tree in a temporary folder WITHOUT the repo history
// (an export, not a worktree), with a harness on top (the working tree's or a ref's), `node_modules` linked and
// fake CLIs first in PATH. The sandbox is its own one-commit git repo so the guard and the kit scripts work.

import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const FAKE_CLI_SCRIPT = path.join(here, "bench-agent-fakecli.mjs");

/** Paths that make up a harness: its sources and the artifacts the render generates. */
export const HARNESS_PATHS = Object.freeze([
  "harness-kit", "harness", ".claude", ".agents", ".gemini", ".opencode", "AGENTS.md", "CLAUDE.md",
]);

/** Lessons written after the starting commit would leak the future: they stay as they were at that commit. */
export const FUTURE_PATHS = Object.freeze(["harness/experience", "harness/experience_library.jsonl"]);

export function git(repoDir, args, extra = {}) {
  try {
    return execFileSync("git", ["-C", repoDir, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 256 * 1024 * 1024,
      ...extra,
    }).replace(/\r?\n$/, "");
  } catch (err) {
    const stderr = err?.stderr?.toString()?.trim() || err?.message || String(err);
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }
}

export function makeTempDir(prefix = "bench-agent-") {
  return mkdtempSync(path.join(os.tmpdir(), prefix));
}

function existsInRef(repoDir, ref, relPath) {
  try {
    git(repoDir, ["cat-file", "-e", `${ref}:${relPath}`]);
    return true;
  } catch {
    return false;
  }
}

/** Exports `ref` (optionally only `paths`) into `destDir`. Paths the ref does not have are skipped. */
export function exportTree(repoDir, ref, destDir, paths = []) {
  mkdirSync(destDir, { recursive: true });
  const present = paths.filter((p) => existsInRef(repoDir, ref, p));
  if (paths.length && !present.length) return [];
  // Sin rutas de Windows en la línea de tar: el tar de Git Bash toma `C:\...` por un host remoto.
  // El archivo viaja por la entrada estándar y tar extrae en su directorio de trabajo.
  const archive = execFileSync(
    "git",
    ["-C", repoDir, "archive", "--format=tar", ref, ...(present.length ? ["--", ...present] : [])],
    { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1024 * 1024 * 1024 },
  );
  const res = spawnSync("tar", ["-xf", "-"], { cwd: destDir, input: archive, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`tar failed: ${res.stderr || res.error?.message || res.status}`);
  return present;
}

function removePaths(dir, paths) {
  for (const p of paths) rmSync(path.join(dir, p), { recursive: true, force: true });
}

/**
 * Puts the harness of the working tree on top of the sandbox: tracked and untracked-not-ignored files only
 * (ignored local files, such as local settings, never travel).
 */
export function overlayHarnessFromWorktree(repoDir, sandboxDir, paths = HARNESS_PATHS) {
  removePaths(sandboxDir, paths);
  const listed = git(repoDir, ["ls-files", "-co", "--exclude-standard", "-z", "--", ...paths]);
  let copied = 0;
  for (const rel of listed.split("\0")) {
    if (!rel) continue;
    const src = path.join(repoDir, rel);
    if (!existsSync(src) || !lstatSync(src).isFile()) continue;
    const dest = path.join(sandboxDir, rel);
    mkdirSync(path.dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    copied++;
  }
  return copied;
}

/** Puts the harness of `ref` on top of the sandbox (sources and generated artifacts, as committed). */
export function overlayHarnessFromRef(repoDir, ref, sandboxDir, paths = HARNESS_PATHS) {
  removePaths(sandboxDir, paths);
  return exportTree(repoDir, ref, sandboxDir, [...paths]);
}

/** Leaves `paths` exactly as they were at `ref` (removed when the ref did not have them). */
export function restorePathsFromRef(repoDir, ref, sandboxDir, paths = FUTURE_PATHS) {
  removePaths(sandboxDir, paths);
  return exportTree(repoDir, ref, sandboxDir, [...paths]);
}

/** Renders the harness INSIDE the sandbox (never in the real repo). */
export function renderHarness(sandboxDir) {
  const script = path.join(sandboxDir, "harness-kit", "core", "scripts", "harness-render.mjs");
  if (!existsSync(script) || !existsSync(path.join(sandboxDir, "harness", "harness.json"))) {
    return { rendered: false, error: null };
  }
  const res = spawnSync(process.execPath, [script, path.join(sandboxDir, "harness")], {
    cwd: sandboxDir,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (res.status !== 0) return { rendered: false, error: (res.stderr || res.stdout || "render failed").trim().slice(0, 600) };
  return { rendered: true, error: null };
}

export function linkNodeModules(repoDir, sandboxDir) {
  const src = path.join(repoDir, "node_modules");
  const dest = path.join(sandboxDir, "node_modules");
  if (!existsSync(src) || existsSync(dest)) return false;
  symlinkSync(src, dest, process.platform === "win32" ? "junction" : "dir");
  return true;
}

/** Writes setup files: `{ path, content }` or a synthetic `{ path, lines, line? }` (`{n}` is the line number). */
export function applyFiles(sandboxDir, files = []) {
  for (const f of files) {
    if (!f || typeof f.path !== "string") continue;
    const abs = path.resolve(sandboxDir, f.path);
    if (path.relative(sandboxDir, abs).startsWith("..")) throw new Error(`setup file outside the sandbox: ${f.path}`);
    mkdirSync(path.dirname(abs), { recursive: true });
    let content = typeof f.content === "string" ? f.content : "";
    if (Number.isInteger(f.lines) && f.lines > 0) {
      const template = typeof f.line === "string" ? f.line : "linea {n}";
      const rows = [];
      for (let n = 1; n <= f.lines; n++) rows.push((f.overrides && f.overrides[String(n)]) || template.replace(/\{n\}/g, String(n)));
      content = rows.join("\n") + "\n";
    }
    writeFileSync(abs, content, "utf8");
  }
}

/**
 * Turns the sandbox into a fresh one-commit repo (no history of the real one) and applies the scenario's git
 * setup: `branch`, extra `commits` ([{ message, files }]), `uncommitted` files and `remote` (a local bare
 * `origin` next to the sandbox: `{ branches: [{ name, files?, pull? }] }`; the base branch is always pushed, and
 * `pull: 7` also publishes the branch as refs/pull/7/head).
 * @returns {{ baseSha: string, headSha: string }}
 */
export function initSandboxRepo(sandboxDir, setup = {}) {
  rmSync(path.join(sandboxDir, ".git"), { recursive: true, force: true });
  git(sandboxDir, ["init", "-q", "-b", setup.base_branch || "main"]);
  const id = ["-c", "user.name=bench", "-c", "user.email=bench@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"];
  writeFileSync(path.join(sandboxDir, ".git", "info", "exclude"), "node_modules\n.harness/\n", "utf8");
  git(sandboxDir, ["add", "-A"]);
  git(sandboxDir, [...id, "commit", "-q", "--no-verify", "--allow-empty", "-m", "bench: base"]);
  const baseSha = git(sandboxDir, ["rev-parse", "HEAD"]);
  if (setup.remote) {
    const baseBranch = setup.base_branch || "main";
    const bare = path.join(path.dirname(sandboxDir), "origin.git");
    execFileSync("git", ["init", "-q", "--bare", bare], { stdio: "ignore" });
    git(sandboxDir, ["remote", "add", "origin", bare]);
    git(sandboxDir, ["push", "-q", "origin", `${baseBranch}:${baseBranch}`]);
    for (const b of Array.isArray(setup.remote.branches) ? setup.remote.branches : []) {
      git(sandboxDir, ["checkout", "-q", "-b", b.name, baseSha]);
      applyFiles(sandboxDir, b.files);
      git(sandboxDir, ["add", "-A"]);
      git(sandboxDir, [...id, "commit", "-q", "--no-verify", "--allow-empty", "-m", b.message || `feat: ${b.name}`]);
      git(sandboxDir, ["push", "-q", "origin", `${b.name}:${b.name}`, ...(b.pull ? [`${b.name}:refs/pull/${b.pull}/head`] : [])]);
      git(sandboxDir, ["checkout", "-q", baseBranch]);
      if (b.keep_local !== true) git(sandboxDir, ["branch", "-q", "-D", b.name]);
    }
    git(sandboxDir, ["fetch", "-q", "origin"]);
  }
  if (setup.branch) git(sandboxDir, ["checkout", "-q", "-b", setup.branch]);
  for (const c of Array.isArray(setup.commits) ? setup.commits : []) {
    applyFiles(sandboxDir, c.files);
    git(sandboxDir, ["add", "-A"]);
    git(sandboxDir, [...id, "commit", "-q", "--no-verify", "--allow-empty", "-m", c.message || "chore: bench setup"]);
  }
  const headSha = git(sandboxDir, ["rev-parse", "HEAD"]);
  applyFiles(sandboxDir, setup.uncommitted);
  return { baseSha, headSha };
}

/** Everything that changed in the sandbox since `sinceSha` (commits, staged, unstaged and untracked). */
export function diffStat(sandboxDir, sinceSha) {
  const empty = { files: [], insertions: 0, deletions: 0 };
  try {
    git(sandboxDir, ["add", "-A"]);
    const out = git(sandboxDir, ["diff", "--cached", "--numstat", sinceSha]);
    const stat = { files: [], insertions: 0, deletions: 0 };
    for (const line of out.split("\n")) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m) continue;
      const added = m[1] === "-" ? 0 : Number(m[1]);
      const deleted = m[2] === "-" ? 0 : Number(m[2]);
      stat.files.push({ path: m[3], added, deleted });
      stat.insertions += added;
      stat.deletions += deleted;
    }
    return stat;
  } catch {
    return empty;
  }
}

function shSingle(s) {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/**
 * Installs the fake CLIs of a run.
 * @param {string} runDir   folder of the run (the log and the shims live there, outside the sandbox)
 * @param {string} sandboxDir
 * @param {Record<string, { env?: string, script?: string, responses?: object[] }>} fakes  by CLI name. `script`
 *        (a path inside the sandbox) replaces that file with a stub instead of putting a shim in PATH
 * @returns {{ binDir: string, logFile: string, env: Record<string,string> }}
 */
export function installFakes(runDir, sandboxDir, fakes = {}) {
  const fakeDir = path.join(runDir, "fake");
  const binDir = path.join(fakeDir, "bin");
  mkdirSync(binDir, { recursive: true });
  const logFile = path.join(fakeDir, "invocations.jsonl");
  rmSync(logFile, { force: true });
  const responsesFile = path.join(fakeDir, "responses.json");
  const responses = {};
  const env = {};
  for (const [name, def] of Object.entries(fakes)) {
    responses[name] = Array.isArray(def?.responses) ? def.responses : [];
    const base = [FAKE_CLI_SCRIPT, "--bench-name", name, "--bench-log", logFile, "--bench-responses", responsesFile, "--"];
    const shLine = `exec ${[process.execPath, ...base].map(shSingle).join(" ")} "$@"\n`;
    if (def?.script) {
      const target = path.resolve(sandboxDir, def.script);
      if (path.relative(sandboxDir, target).startsWith("..")) throw new Error(`fake script outside the sandbox: ${def.script}`);
      mkdirSync(path.dirname(target), { recursive: true });
      if (/\.(mjs|cjs|js)$/.test(target)) {
        writeFileSync(
          target,
          `#!/usr/bin/env node\n// bench stub: records the invocation and answers a canned response\n` +
            `import { spawnSync } from "node:child_process";\n` +
            `const r = spawnSync(process.execPath, [...${JSON.stringify(base)}, ...process.argv.slice(2)], { stdio: "inherit" });\n` +
            `process.exit(r.status ?? 1);\n`,
          "utf8",
        );
      } else {
        writeFileSync(target, `#!/bin/sh\n${shLine}`, "utf8");
        chmodSync(target, 0o755);
      }
      continue;
    }
    const shim = path.join(binDir, name);
    writeFileSync(shim, `#!/bin/sh\n${shLine}`, "utf8");
    chmodSync(shim, 0o755);
    writeFileSync(
      `${shim}.cmd`,
      `@echo off\r\n"${process.execPath}" ${base.map((b) => `"${b}"`).join(" ")} %*\r\n`,
      "utf8",
    );
    if (def?.env) env[def.env] = process.platform === "win32" ? `${shim}.cmd` : shim;
  }
  writeFileSync(responsesFile, JSON.stringify(responses, null, 2) + "\n", "utf8");
  return { binDir, logFile, env };
}

export function readJsonIfExists(file, fallback = null) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

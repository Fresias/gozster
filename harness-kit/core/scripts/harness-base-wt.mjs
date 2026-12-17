#!/usr/bin/env node
// Runs a command against the base branch in a throwaway read-only worktree that cleans itself up (no `git worktree add` by hand).
//
// Usage:
//   node harness-kit/core/scripts/harness-base-wt.mjs [--base <ref>] [--copy <path>]... [--timeout <s>] [--no-modules] [--no-fetch] -- <command>
//
//   --base <ref>     main | develop | origin/<branch> | <sha>. Default: origin/<default_base_branch of harness/project.json>.
//   --copy <path>    copy a file or directory of your checkout into the worktree at the same relative path
//                    (repeatable). Typical: the new spec, to prove it fails on the base.
//   --timeout <s>    kill the command after <s> seconds (default 540: it has to end before the agent's own timeout).
//   --no-modules     do not link node_modules from your checkout.
//   --no-fetch       do not `git fetch` the base first.
//
// Example (does my new spec fail on the base?):
//   node harness-kit/core/scripts/harness-base-wt.mjs --base main --copy src/__tests__/x.spec.ts -- npx vitest run src/__tests__/x.spec.ts
//
// The worktree is detached (no branch is created or moved), lives next to the repo as `.tmp-wt-<pid>` and is always
// removed, also on failure, timeout or Ctrl-C. Exit code: the command's (124 on timeout, 1 if the worktree failed).

import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, rmdirSync, symlinkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBash } from "../guard/guard-core.mjs";

export const DEFAULT_TIMEOUT_S = 540;
export const EXIT_TIMEOUT = 124;

export function parseArgs(argv) {
  const opts = { base: "", copy: [], timeoutS: DEFAULT_TIMEOUT_S, modules: true, fetch: true, command: "", error: "" };
  const sep = argv.indexOf("--");
  const own = sep === -1 ? argv : argv.slice(0, sep);
  const rest = sep === -1 ? [] : argv.slice(sep + 1);
  for (let i = 0; i < own.length; i++) {
    const a = own[i];
    if (a === "--base") opts.base = own[++i] || "";
    else if (a === "--copy") opts.copy.push(own[++i] || "");
    else if (a === "--timeout") opts.timeoutS = Number(own[++i]);
    else if (a === "--no-modules") opts.modules = false;
    else if (a === "--no-fetch") opts.fetch = false;
    else if (a === "--help" || a === "-h") opts.help = true;
    else opts.error = `argumento desconocido: ${a} (el comando va después de \`--\`)`;
  }
  if (!Number.isFinite(opts.timeoutS) || opts.timeoutS < 0) opts.error = "--timeout espera segundos (0 = sin límite)";
  if (opts.copy.some((c) => !c)) opts.error = "--copy espera una ruta";
  // One argument after `--` is taken as a shell line; several are joined quoted.
  opts.command =
    rest.length === 1 ? rest[0] : rest.map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`)).join(" ");
  if (!opts.help && !opts.error && !opts.command.trim()) opts.error = "falta el comando: ... -- <comando>";
  return opts;
}

function git(cwd, args, options = {}) {
  return spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, ...options });
}

/** `main` -> `origin/main` when that remote branch exists; anything else resolvable is used as given. */
export function resolveBase(repoRoot, wanted) {
  let ref = wanted;
  if (!ref) {
    let def = "main";
    try {
      def = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8")).default_base_branch || "main";
    } catch {
      // no project.json: main
    }
    ref = def;
  }
  const candidates = /^origin\//.test(ref) ? [ref] : [`origin/${ref}`, ref];
  for (const c of candidates) {
    const res = git(repoRoot, ["rev-parse", "--verify", "--quiet", `${c}^{commit}`]);
    if (res.status === 0 && res.stdout.trim()) return { ref: c, sha: res.stdout.trim() };
  }
  return null;
}

function removeLink(p) {
  try {
    unlinkSync(p);
  } catch (err) {
    if (err?.code === "EPERM" || err?.code === "EISDIR" || err?.code === "EACCES") rmdirSync(p); // NTFS junction
    else throw err;
  }
}

/**
 * Remove the worktree. The node_modules link goes first, as a link: if it cannot be removed, the worktree is
 * left in place rather than risk a recursive delete walking into the real node_modules.
 * @returns {string} "" when clean, else what was left and why
 */
export function cleanupWorktree(repoRoot, dir) {
  const link = path.join(dir, "node_modules");
  try {
    const st = lstatSync(link);
    if (st.isSymbolicLink()) removeLink(link);
  } catch (err) {
    if (err?.code !== "ENOENT") return `no pude quitar el enlace ${link} (${err?.code || err}); dejé el worktree en ${dir}`;
  }
  try {
    if (lstatSync(link).isSymbolicLink()) return `el enlace ${link} sigue ahí; dejé el worktree en ${dir}`;
  } catch {
    // gone, as expected
  }
  const res = git(repoRoot, ["worktree", "remove", "--force", dir]);
  git(repoRoot, ["worktree", "prune"]);
  if (res.status !== 0 && existsSync(dir)) return `git worktree remove falló (${(res.stderr || "").trim().slice(0, 200)}); quedó ${dir}`;
  return "";
}

function killTree(child) {
  try {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // already gone
    }
  }
}

const USAGE =
  "Uso: node harness-kit/core/scripts/harness-base-wt.mjs [--base <ref>] [--copy <ruta>]... [--timeout <s>] [--no-modules] [--no-fetch] -- <comando>";

export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stderr.write(`[harness-base-wt] ${s}\n`));
  const opts = parseArgs(argv);
  if (opts.help) {
    process.stdout.write(USAGE + "\n");
    return 0;
  }
  if (opts.error) {
    log(`${opts.error}\n${USAGE}`);
    return 1;
  }
  const cwd = deps.cwd || process.cwd();
  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) {
    log("no estoy dentro de un repo git");
    return 1;
  }
  const repoRoot = path.resolve(top.stdout.trim());

  if (opts.fetch) {
    const branch = (opts.base || "").replace(/^origin\//, "");
    const fetched = git(repoRoot, branch && !/^[0-9a-f]{7,40}$/i.test(branch) ? ["fetch", "-q", "origin", branch] : ["fetch", "-q", "origin"], {
      timeout: 60_000,
    });
    if (fetched.status !== 0) log("no pude hacer fetch; uso la base tal como está en este clon");
  }
  const base = resolveBase(repoRoot, opts.base);
  if (!base) {
    log(`no encuentro la base \`${opts.base || "(default)"}\` (probé origin/<rama> y el nombre tal cual)`);
    return 1;
  }

  const dir = path.join(path.dirname(repoRoot), `.tmp-wt-${process.pid}`);
  const added = git(repoRoot, ["worktree", "add", "--quiet", "--detach", dir, base.sha]);
  if (added.status !== 0) {
    log(`git worktree add falló: ${(added.stderr || "").trim().slice(0, 300)}`);
    return 1;
  }

  let child = null;
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    const left = cleanupWorktree(repoRoot, dir);
    if (left) log(`ATENCIÓN: ${left}`);
  };
  const onSignal = () => {
    if (child) killTree(child);
    cleanup();
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    for (const item of opts.copy) {
      const from = path.resolve(cwd, item);
      const rel = path.relative(repoRoot, from);
      if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
        log(`--copy ${item}: tiene que ser una ruta dentro del repo`);
        return 1;
      }
      if (!existsSync(from)) {
        log(`--copy ${item}: no existe`);
        return 1;
      }
      const to = path.join(dir, rel);
      mkdirSync(path.dirname(to), { recursive: true });
      cpSync(from, to, { recursive: true });
    }
    const modules = path.join(repoRoot, "node_modules");
    if (opts.modules && existsSync(modules) && !existsSync(path.join(dir, "node_modules"))) {
      try {
        symlinkSync(modules, path.join(dir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
      } catch (err) {
        log(`no pude enlazar node_modules (${err?.code || err}); el comando corre sin él`);
      }
    }

    log(`base ${base.ref} @ ${base.sha.slice(0, 8)} en ${path.basename(dir)}${opts.copy.length ? ` (+${opts.copy.length} copiado/s)` : ""}`);
    const code = await new Promise((resolve) => {
      child = spawn(resolveBash(), ["-c", opts.command], {
        cwd: dir,
        stdio: "inherit",
        detached: process.platform !== "win32",
        windowsHide: true,
        env: { ...process.env, HARNESS_BASE_WT: dir, HARNESS_BASE_REF: base.ref },
      });
      let timer = null;
      let timedOut = false;
      if (opts.timeoutS > 0) {
        timer = setTimeout(() => {
          timedOut = true;
          killTree(child);
        }, opts.timeoutS * 1000);
      }
      child.on("error", (err) => {
        if (timer) clearTimeout(timer);
        log(`no pude lanzar el comando: ${err?.message || err}`);
        resolve(1);
      });
      child.on("close", (status, signal) => {
        if (timer) clearTimeout(timer);
        if (timedOut) {
          log(`el comando pasó los ${opts.timeoutS} s y lo corté`);
          resolve(EXIT_TIMEOUT);
        } else resolve(status ?? (signal ? 1 : 0));
      });
    });
    log(`exit=${code} sobre ${base.ref} @ ${base.sha.slice(0, 8)}`);
    return code;
  } finally {
    cleanup();
    process.removeListener("SIGINT", onSignal);
    process.removeListener("SIGTERM", onSignal);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}

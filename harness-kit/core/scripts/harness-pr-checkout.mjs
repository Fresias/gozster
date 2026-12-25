#!/usr/bin/env node
// Check out a pull request's head as a detached HEAD: the manual equivalent of `gh pr checkout <n>` that
// never fails because the PR branch is taken by another worktree (no local branch is created or moved).
//
// Usage:
//   node harness-kit/core/scripts/harness-pr-checkout.mjs <n> [--remote origin]
//
// Runs `git fetch <remote> pull/<n>/head` and `git checkout --detach FETCH_HEAD`, and prints one line:
//   PR #<n> @ <sha> (HEAD separado): <título>
// The title is added when `gh` answers; without `gh` or network the line just omits it.
// Exit code: 0 ok | 1 usage, not a repo, fetch or checkout failed (the reason goes to stderr).

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ghSpawnOptions, resolveGhInvocation } from "../lib/gh-exec.mjs";

const USAGE = "Uso: node harness-kit/core/scripts/harness-pr-checkout.mjs <n> [--remote origin]";

export function parseArgs(argv) {
  const opts = { pr: "", remote: "origin", help: false, error: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--remote") opts.remote = argv[++i] || "";
    else if (a.startsWith("-")) opts.error = `opción desconocida: ${a}`;
    else if (!opts.pr) opts.pr = a.replace(/^#/, "");
    else opts.error = `argumento de más: ${a}`;
  }
  if (!opts.help && !opts.error) {
    if (!/^[1-9]\d*$/.test(opts.pr)) opts.error = `falta el número de PR (recibí \`${opts.pr || "nada"}\`)`;
    else if (!/^[\w.-]+$/.test(opts.remote)) opts.error = "--remote espera el nombre de un remoto";
  }
  return opts;
}

function firstLine(text) {
  return String(text || "").trim().split(/\r?\n/).filter(Boolean).pop() || "";
}

/** PR title through `gh`; "" when gh is missing, not authenticated, offline or slow. */
function prTitle(pr, cwd, deps) {
  if (typeof deps.titleFn === "function") return deps.titleFn(pr);
  try {
    // En Windows `gh` se resuelve a la ruta de gh.exe; el resolvedor es inyectable (deps.resolveGh) para los specs.
    const inv = (deps.resolveGh ?? resolveGhInvocation)(["api", `repos/{owner}/{repo}/pulls/${pr}`, "--jq", ".title"]);
    const res = spawnSync(inv.command, inv.args, ghSpawnOptions(inv, {
      cwd,
      encoding: "utf8",
      timeout: 15_000,
      windowsHide: true,
      shell: inv.shell === true,
    }));
    return res.status === 0 ? String(res.stdout || "").trim().split(/\r?\n/)[0] : "";
  } catch {
    return "";
  }
}

export function main(argv, deps = {}) {
  const out = deps.stdout || ((s) => process.stdout.write(s));
  const err = deps.stderr || ((s) => process.stderr.write(s));
  const cwd = deps.cwd || process.cwd();
  const git = (args) => spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });

  const opts = parseArgs(argv);
  if (opts.help) {
    out(USAGE + "\n");
    return 0;
  }
  if (opts.error) {
    err(`[harness-pr-checkout] ${opts.error}\n${USAGE}\n`);
    return 1;
  }
  if (git(["rev-parse", "--show-toplevel"]).status !== 0) {
    err("[harness-pr-checkout] no estoy dentro de un repo git: entrá al repo y repetí el comando\n");
    return 1;
  }

  const fetched = git(["fetch", "--quiet", opts.remote, `pull/${opts.pr}/head`]);
  if (fetched.status !== 0) {
    err(
      `[harness-pr-checkout] no pude traer la PR #${opts.pr} de ${opts.remote}: ${firstLine(fetched.stderr) || "git fetch falló"}. ` +
        "Revisá el número y la red; no cambié nada en tu checkout.\n",
    );
    return 1;
  }
  const checked = git(["checkout", "--quiet", "--detach", "FETCH_HEAD"]);
  if (checked.status !== 0) {
    err(
      `[harness-pr-checkout] traje la PR #${opts.pr} pero no pude pasar a ella: ${firstLine(checked.stderr) || "git checkout falló"}. ` +
        "Si tenés cambios sin guardar, hacé commit o `git stash` y repetí el comando.\n",
    );
    return 1;
  }

  const sha = git(["rev-parse", "--short=8", "HEAD"]).stdout.trim();
  const title = prTitle(opts.pr, cwd, deps);
  out(`PR #${opts.pr} @ ${sha} (HEAD separado)${title ? `: ${title}` : ""}\n`);
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}

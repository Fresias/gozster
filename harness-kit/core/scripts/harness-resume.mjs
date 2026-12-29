#!/usr/bin/env node
// Prints where the work on this checkout stands (branch, commits, tree, progress notes, last gate, last actions) so a fresh session or another runtime can pick it up in one call.
//
// Usage:
//   node harness-kit/core/scripts/harness-resume.mjs [--base <rama>] [--check-pr] [--json] [--max-chars <n>] [--runtime <nombre>] [--session <id>]
//
// Reads only local state (git + `.harness/`): no network unless --check-pr, no model tokens. Output is Markdown
// bounded to 3,600 characters (about 900 tokens). Sources, all optional:
//   .harness/progress.md        written by the agent: at most 20 lines (done, pending, next command, blockers)
//   .harness/last-gate.json     written by harness-gate-runner.mjs
//   .harness/last-actions.jsonl written by the guard telemetry (last 20 finished writes and shell calls)
// Each run leaves one `phase: "resume"` event in the telemetry. Exit code is always 0 (1 only outside a git repo).

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recordResume, redactSecrets } from "../guard/telemetry.mjs";
import { ghSpawnOptions, resolveGhInvocation } from "../lib/gh-exec.mjs";

export const DEFAULT_MAX_CHARS = 3600;
export const PROGRESS_MAX_LINES = 20;
export const PROGRESS_FILE = ".harness/progress.md";
const COMMITS_MAX = 10;
const TREE_MAX = 30;
const ACTIONS_MAX = 10;
const EXCERPT_MAX_LINES = 12;
const LINE_MAX = 200;

export function parseArgs(argv) {
  const opts = { base: "", checkPr: false, json: false, maxChars: DEFAULT_MAX_CHARS, runtime: "", session: "", help: false, error: "" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--base") opts.base = argv[++i] || "";
    else if (a === "--check-pr") opts.checkPr = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--max-chars") opts.maxChars = Number(argv[++i]);
    else if (a === "--runtime") opts.runtime = argv[++i] || "";
    else if (a === "--session") opts.session = argv[++i] || "";
    else if (a === "--help" || a === "-h") opts.help = true;
    else opts.error = `argumento desconocido: ${a}`;
  }
  if (!Number.isFinite(opts.maxChars) || opts.maxChars < 400) opts.error = "--max-chars espera un número (mínimo 400)";
  return opts;
}

const clip = (line, max = LINE_MAX) => (line.length > max ? `${line.slice(0, max - 1)}…` : line);

function capList(lines, max, more) {
  if (lines.length <= max) return lines.map((l) => clip(l));
  return [...lines.slice(0, max).map((l) => clip(l)), `… (${lines.length - max} más: ${more})`];
}

/** How long ago, in words an agent can act on. */
export function ago(ts, now = Date.now()) {
  const t = typeof ts === "number" ? ts : Date.parse(String(ts || ""));
  if (!Number.isFinite(t)) return "fecha desconocida";
  const min = Math.max(0, Math.round((now - t) / 60000));
  if (min < 1) return "hace menos de 1 min";
  if (min < 90) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 36) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

/** The runtime that is asking, when it says so (flag first, then well-known environment marks). */
export function detectRuntime(explicit, env = process.env) {
  if (explicit) return String(explicit).slice(0, 40);
  if (env.HARNESS_RUNTIME) return String(env.HARNESS_RUNTIME).slice(0, 40);
  if (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT) return "claude-code";
  if (env.ANTIGRAVITY_AGENT || env.ANTIGRAVITY_CLI_ALIAS) return "antigravity";
  return "unknown";
}

function defaultGit(cwd) {
  return (args) => {
    const res = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    return { status: res.status ?? 1, stdout: String(res.stdout || "").replace(/\s+$/, "") };
  };
}

/** Base declared by the project (`default_base_branch` of harness/project.json), without `origin/`. */
function declaredBase(project) {
  return typeof project?.default_base_branch === "string" ? project.default_base_branch.replace(/^origin\//, "") : "";
}

function resolveBase(git, wanted, project) {
  const declared = declaredBase(project);
  const names = [wanted, declared, "main", "develop"].filter(Boolean);
  let best = null;
  for (const name of [...new Set(names)]) {
    const ref = name.startsWith("origin/") ? name : `origin/${name}`;
    if (git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status !== 0) continue;
    if (wanted) return ref;
    // Without an explicit base, the closest one is the one this branch was cut from: fewest own commits (a harness
    // branch cut from main carries main's commits when measured against develop). On a tie the project's declared
    // base wins: after a promotion both hold the same commits and "fewest behind" used to pick the wrong one.
    // Only without a declared base does "fewest commits behind" break the tie.
    const count = Number(git(["rev-list", "--count", `${ref}..HEAD`]).stdout || "NaN");
    const behind = Number(git(["rev-list", "--count", `HEAD..${ref}`]).stdout || "NaN");
    if (!Number.isFinite(count) || !Number.isFinite(behind)) continue;
    const isDeclared = ref === `origin/${declared}`;
    if (!best || count < best.count || (count === best.count && !best.isDeclared && (isDeclared || behind < best.behind))) best = { ref, count, behind, isDeclared };
  }
  return best ? best.ref : "";
}

/** `.harness/progress.md`: bounded, and flagged when it talks about another branch. */
export function readProgress(repoRoot, branch, { now = Date.now() } = {}) {
  const file = path.join(repoRoot, PROGRESS_FILE);
  if (!existsSync(file)) return { exists: false, lines: [], stale: false, age: "" };
  let text = "";
  try {
    text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  } catch {
    return { exists: false, lines: [], stale: false, age: "" };
  }
  const all = text.replace(/\r\n/g, "\n").split("\n").map((l) => l.replace(/\s+$/, ""));
  while (all.length && !all[all.length - 1]) all.pop();
  const lines = capList(all.filter((l, i) => l || (i > 0 && all[i - 1])), PROGRESS_MAX_LINES, `el archivo pasa las ${PROGRESS_MAX_LINES} líneas; recortalo`).map((l) => redactSecrets(l));
  // The first line names the branch (`# <ISSUE> — <rama>`): notes of another branch are not this work's notes.
  const header = all.find((l) => l.trim()) || "";
  const named = header.match(/[a-z]+\/[\w.-]+(?:\/[\w.-]+)*/g) || [];
  const stale = Boolean(branch) && named.length > 0 && !named.includes(branch);
  let age = "";
  try {
    age = ago(statSync(file).mtimeMs, now);
  } catch {
    // no mtime: no age
  }
  return { exists: true, lines, stale, age };
}

export function readLastGate(repoRoot, head) {
  try {
    const g = JSON.parse(readFileSync(path.join(repoRoot, ".harness", "last-gate.json"), "utf8"));
    if (!g || typeof g !== "object") return null;
    return {
      ok: g.ok === true,
      ts: g.ts || g.started_at || "",
      head: String(g.head || ""),
      sameHead: Boolean(head) && String(g.head || "") === head,
      failedStage: g.failed_stage || "",
      exitCode: g.exit_code ?? null,
      totalMs: Number(g.total_ms) || 0,
      lockWaitMs: Number(g.lock_wait_ms) || 0,
      logPath: g.log_path || "",
      excerpt: String(g.error_excerpt || ""),
    };
  } catch {
    return null;
  }
}

export function readLastActions(repoRoot, max = ACTIONS_MAX) {
  try {
    return readFileSync(path.join(repoRoot, ".harness", "last-actions.jsonl"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => {
        try {
          return JSON.parse(l);
        } catch {
          return null;
        }
      })
      .filter((a) => a && typeof a === "object")
      .slice(-max);
  } catch {
    return [];
  }
}

function defaultFindPr(repoRoot, branch) {
  try {
    const inv = resolveGhInvocation(["pr", "list", "--head", branch, "--state", "open", "--json", "number,url,title,isDraft", "--limit", "5"]);
    const res = spawnSync(inv.command, inv.args, ghSpawnOptions(inv, { cwd: repoRoot, encoding: "utf8", timeout: 20_000, windowsHide: true }));
    if (res.status !== 0) return { error: String(res.stderr || res.error?.message || "gh falló").split("\n")[0].slice(0, 160) };
    return { prs: JSON.parse(res.stdout || "[]") };
  } catch (err) {
    return { error: String(err?.message || err).slice(0, 160) };
  }
}

/** What to do first, decided from the state alone (no judgement calls). */
export function nextStep(state) {
  if (!state.branch || state.branch === "HEAD") return "Estás en HEAD suelto: volvé a la rama de trabajo (`git switch <rama>`) antes de seguir.";
  if (state.gate && !state.gate.ok && state.gate.sameHead && state.gate.failedStage === "lock") {
    return "El último gate no corrió por falta de turno (no es un fallo del código): repetí `harness-ship.mjs` una vez.";
  }
  if (state.gate && !state.gate.ok && state.gate.sameHead) {
    return `El último gate falló en \`${state.gate.failedStage || "?"}\` sobre este mismo commit: arreglá eso primero (el extracto está abajo; el log completo se lee por rangos).`;
  }
  if (state.dirty > 0) return "Hay cambios sin commitear: revisalos contra las notas de avance, commiteá lo que esté terminado y seguí con lo pendiente.";
  if (state.ahead > 0 && state.gate?.ok && state.gate.sameHead) return "El gate ya pasó para este commit: si no hay PR abierta, corré `harness-ship.mjs`; si la hay, atendé lo que pida la revisión.";
  if (state.ahead > 0) return "Hay commits sin entregar: seguí con lo pendiente de las notas de avance y cerrá con `harness-ship.mjs`.";
  return "No hay trabajo previo en esta rama: arrancá por el issue.";
}

/**
 * Collect the state and render it. deps (tests): git(args) -> {status, stdout}, repoRoot, project, now, findPr.
 * @returns {{ state: object, text: string }}
 */
export function buildResume(opts, deps = {}) {
  const repoRoot = deps.repoRoot;
  const git = deps.git || defaultGit(repoRoot);
  const now = deps.now ?? Date.now();
  let project = deps.project;
  if (!project) {
    try {
      project = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    } catch {
      project = {};
    }
  }
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"]).stdout || "";
  const head = git(["rev-parse", "HEAD"]).stdout || "";
  const base = resolveBase(git, opts.base, project);
  // The project's base is not in this checkout: say so instead of silently measuring against another one.
  const declared = declaredBase(project);
  const missingBase = !opts.base && declared && git(["rev-parse", "--verify", "--quiet", `origin/${declared}^{commit}`]).status !== 0 ? declared : "";
  const commits = base ? (git(["log", "--oneline", "--no-decorate", `${base}..HEAD`]).stdout || "").split("\n").filter(Boolean) : [];
  const behind = base ? Number(git(["rev-list", "--count", `HEAD..${base}`]).stdout || "0") || 0 : 0;
  const status = (git(["status", "--short"]).stdout || "").split("\n").filter(Boolean);
  const stat = (git(["diff", "--stat", "HEAD"]).stdout || "").split("\n").filter(Boolean);
  const progress = readProgress(repoRoot, branch, { now });
  const gate = readLastGate(repoRoot, head);
  const actions = readLastActions(repoRoot);
  const pr = opts.checkPr && branch && branch !== "HEAD" ? (deps.findPr || defaultFindPr)(repoRoot, branch) : null;

  const state = {
    branch,
    head: head.slice(0, 12),
    base,
    ahead: commits.length,
    behind,
    dirty: status.length,
    progress: { exists: progress.exists, stale: progress.stale },
    gate: gate ? { ok: gate.ok, sameHead: gate.sameHead, failedStage: gate.failedStage, exitCode: gate.exitCode, logPath: gate.logPath } : null,
    actions: actions.length,
    pr: pr?.prs?.[0] ? { number: pr.prs[0].number, url: pr.prs[0].url } : null,
  };
  state.next = nextStep({ ...state, gate });

  const out = [];
  out.push(`# Relevo: ${branch || "(sin rama)"}`);
  out.push(`- HEAD \`${state.head || "?"}\` | base \`${base || "sin origin/<base>"}\`${missingBase ? ` (la base del proyecto, \`origin/${missingBase}\`, no está en este checkout: \`git fetch origin ${missingBase}\`)` : ""} | ${commits.length} commit(s) propios, ${behind} atrás | ${status.length} archivo(s) sin commitear`);
  out.push(`- **Primero:** ${state.next}`);
  if (pr) {
    if (pr.error) out.push(`- PR: no pude consultar (${pr.error})`);
    else if (pr.prs.length === 0) out.push("- PR: no hay PR abierta para esta rama");
    else out.push(...pr.prs.slice(0, 2).map((p) => `- PR abierta: #${p.number}${p.isDraft ? " (borrador)" : ""} ${clip(String(p.title || ""), 90)} ${p.url || ""}`));
  }

  out.push("", "## Notas de avance (`.harness/progress.md`)");
  if (!progress.exists) {
    out.push("No hay notas: la sesión anterior no las dejó. Guiate por los commits, el árbol y las últimas acciones.");
  } else {
    if (progress.stale) out.push("**Ojo: estas notas nombran otra rama. Son de un trabajo anterior: no las sigas y reemplazalas.**");
    out.push(`(${progress.age || "sin fecha"})`, ...progress.lines);
  }

  out.push("", "## Commits propios");
  out.push(...(commits.length ? capList(commits, COMMITS_MAX, `git log --oneline ${base}..HEAD`) : ["(ninguno)"]));

  out.push("", "## Árbol");
  if (status.length === 0) out.push("(limpio)");
  else {
    const half = Math.floor(TREE_MAX / 2);
    out.push(...capList(status, half, "git status --short"));
    if (stat.length) out.push(...capList(stat.slice(-Math.min(stat.length, half)), half, "git diff --stat HEAD"));
  }

  out.push("", "## Último gate");
  if (!gate) out.push("(no corrió en este checkout)");
  else {
    const where = gate.sameHead ? "sobre este commit" : `sobre otro commit (\`${gate.head.slice(0, 8) || "?"}\`): hay que volver a correrlo`;
    if (gate.ok) out.push(`OK ${ago(gate.ts, now)}, ${where}. Duró ${Math.round(gate.totalMs / 1000)} s (espera de turno ${Math.round(gate.lockWaitMs / 1000)} s).`);
    else {
      out.push(`FALLÓ en \`${gate.failedStage || "?"}\` (exit ${gate.exitCode ?? "?"}) ${ago(gate.ts, now)}, ${where}.`);
      if (gate.logPath) out.push(`Log completo: \`${gate.logPath}\` (leelo por rangos, no entero).`);
      const excerpt = gate.excerpt.split("\n").filter((l) => l.trim());
      if (excerpt.length) out.push("```", ...capList(excerpt, EXCERPT_MAX_LINES, "ver el log").map((l) => redactSecrets(l)), "```");
    }
  }

  out.push("", "## Últimas acciones");
  if (actions.length === 0) out.push("(sin registro)");
  else {
    for (const a of actions) {
      const time = String(a.ts || "").slice(11, 16);
      out.push(clip(`- ${time} ${a.runtime || "?"} ${a.tool || "?"}${a.ok === false ? " [falló]" : ""}: ${a.cmd_short || ""}`, 190));
    }
  }

  let text = out.join("\n") + "\n";
  if (text.length > opts.maxChars) text = `${text.slice(0, opts.maxChars - 40).replace(/\n[^\n]*$/, "")}\n… (recortado a ${opts.maxChars} caracteres)\n`;
  return { state, text };
}

const USAGE =
  "Uso: node harness-kit/core/scripts/harness-resume.mjs [--base <rama>] [--check-pr] [--json] [--max-chars <n>] [--runtime <nombre>] [--session <id>]";

export function main(argv, deps = {}) {
  const out = deps.stdout || ((s) => process.stdout.write(s));
  const err = deps.stderr || ((s) => process.stderr.write(s));
  const opts = parseArgs(argv);
  if (opts.help) {
    out(USAGE + "\n");
    return 0;
  }
  if (opts.error) {
    err(`[harness-resume] ${opts.error}\n${USAGE}\n`);
    return 1;
  }
  let repoRoot = deps.repoRoot;
  if (!repoRoot) {
    const top = defaultGit(deps.cwd || process.cwd())(["rev-parse", "--show-toplevel"]);
    if (top.status !== 0 || !top.stdout) {
      err("[harness-resume] no estoy dentro de un repo git\n");
      return 1;
    }
    repoRoot = path.resolve(top.stdout);
  }
  const { state, text } = buildResume(opts, { ...deps, repoRoot });
  out(opts.json ? JSON.stringify({ ...state, text }, null, 2) + "\n" : text);
  (deps.record || recordResume)(repoRoot, {
    runtime: detectRuntime(opts.runtime, deps.env || process.env),
    session: opts.session || (deps.env || process.env).CLAUDE_SESSION_ID || "",
    chars: text.length,
    progress: state.progress.exists && !state.progress.stale,
    gate: state.gate ? (state.gate.ok ? "ok" : "failed") : "none",
    ahead: state.ahead,
    dirty: state.dirty,
  });
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}

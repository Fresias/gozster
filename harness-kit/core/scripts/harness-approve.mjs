#!/usr/bin/env node
// Publishes the QA verdict on a PR in the exact form harness-merge-check counts (first line APPROVED or CHANGES_REQUESTED, pinned to the reviewed commit).
//
// Usage:
//   node harness-kit/core/scripts/harness-approve.mjs <pr> --verdict APPROVED|CHANGES_REQUESTED --body-file <ruta> --head <sha> [--dry-run]
//   (--head is mandatory with APPROVED, optional with CHANGES_REQUESTED)
//
// Why a script: the agents share one GitHub account, so `gh pr review --approve` on a PR opened by another
// agent answers "Can not approve your own pull request", and a body that starts with `## APPROVED` or
// `**APPROVED**` does not count for merge-check (it wants the first line to be the bare word).
// What it does:
//   1. Builds the body: line 1 is exactly the verdict; a heading that repeats it is dropped; a first line with
//      the opposite verdict is an error (the review contradicts itself).
//   2. Reads the PR: it must be open, and its head must still be the commit given in --head (full sha or a
//      prefix of 7+). With APPROVED, --head is mandatory (auditoría L-004): without it the approval was pinned
//      to whatever the head was at publish time, so a push made after the review got approved unreviewed.
//   3. Publishes a review of type COMMENT pinned to that commit (`commit_id`). merge-check counts agent reviews
//      by their body, never by the GitHub state, and only when they are on the current head.
// It never approves with the owner's authority, never merges, never labels.
// Exit: 0 published (or --dry-run) · 2 usage or body error · 3 PR closed or head moved · 1 gh failed.

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ghSpawnOptions, resolveGhInvocation } from "../lib/gh-exec.mjs";

export const VERDICTS = Object.freeze(["APPROVED", "CHANGES_REQUESTED"]);
export const EXIT_USAGE = 2;
export const EXIT_STALE = 3;
export const BODY_MAX = 60_000;

export function parseArgs(argv) {
  const opts = { pr: "", verdict: "", bodyFile: "", head: "", dryRun: false, help: false, error: "" };
  const valued = { "--verdict": "verdict", "--body-file": "bodyFile", "--head": "head" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf("=");
    const flag = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (valued[flag]) {
      const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (!value) {
        opts.error = `Falta el valor de ${flag}.`;
        return opts;
      }
      opts[valued[flag]] = value;
    } else if (!a.startsWith("-") && !opts.pr) opts.pr = a.replace(/^#/, "");
    else {
      opts.error = `Argumento desconocido: ${a}`;
      return opts;
    }
  }
  if (opts.help) return opts;
  opts.verdict = opts.verdict.toUpperCase().replace(/[\s-]+/g, "_");
  if (!/^\d+$/.test(opts.pr)) opts.error = "Falta el número de PR (ej. 1100).";
  else if (!VERDICTS.includes(opts.verdict)) opts.error = `--verdict tiene que ser ${VERDICTS.join(" o ")}.`;
  else if (!opts.bodyFile) opts.error = "Falta --body-file <ruta> (el detalle de la revisión, en un archivo fuera del repo).";
  else if (!opts.head && opts.verdict === "APPROVED")
    opts.error = "Falta --head <sha>: para aprobar hay que decir qué commit revisaste (el que probaste o leíste; `git rev-parse HEAD` en ese checkout).";
  else if (opts.head && !/^[0-9a-f]{7,40}$/i.test(opts.head)) opts.error = "--head espera un sha (7 a 40 hex).";
  return opts;
}

/** The verdict a line states once Markdown decoration is removed (`## APPROVED`, `**Approved:**`, `✅ APPROVED`), or "". */
export function verdictOfLine(line) {
  const bare = String(line || "")
    .replace(/[`*_#>~]/g, " ")
    .replace(/^[^A-Za-z]+/, "")
    .replace(/[\s.:!—–-]+$/, "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (bare === "APPROVED" || bare === "APROBADO" || bare === "APPROVE") return "APPROVED";
  if (bare === "CHANGES_REQUESTED" || bare === "REQUEST_CHANGES" || bare === "CAMBIOS_SOLICITADOS") return "CHANGES_REQUESTED";
  return "";
}

/**
 * Body as merge-check wants it: line 1 = verdict, blank line, then the review.
 * @returns {{ ok: true, body: string } | { ok: false, error: string }}
 */
export function buildReviewBody(verdict, raw) {
  let text = String(raw ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (text.includes("\uFFFD")) return { ok: false, error: "el archivo tiene caracteres rotos (U+FFFD): guardalo en UTF-8 y volvé a correr." };
  const lines = text.split("\n");
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length) {
    const stated = verdictOfLine(lines[0]);
    if (stated && stated !== verdict) {
      return { ok: false, error: `la primera línea del archivo dice ${stated} y pediste --verdict ${verdict}: corregí una de las dos.` };
    }
    if (stated) lines.shift();
    while (lines.length && !lines[0].trim()) lines.shift();
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  if (verdict === "CHANGES_REQUESTED" && lines.length === 0) {
    return { ok: false, error: "CHANGES_REQUESTED necesita el detalle: qué falla, dónde y cómo reproducirlo." };
  }
  // A later line that is only the opposite verdict would reset or fake the count for whoever reads the body.
  const other = verdict === "APPROVED" ? "CHANGES_REQUESTED" : "APPROVED";
  const clash = lines.find((l) => verdictOfLine(l) === other);
  if (clash) return { ok: false, error: `el detalle tiene una línea que dice solo "${clash.trim()}": una revisión lleva un único veredicto.` };
  const body = `${verdict}\n${lines.length ? `\n${lines.join("\n")}\n` : ""}`;
  if (body.length > BODY_MAX) return { ok: false, error: `la revisión pasa los ${BODY_MAX} caracteres: resumila (el detalle largo va en un comentario aparte).` };
  return { ok: true, body };
}

function defaultRunGh(args, opts = {}) {
  const inv = resolveGhInvocation(args);
  const res = spawnSync(inv.command, inv.args, ghSpawnOptions(inv, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024, timeout: 60_000, windowsHide: true, ...opts }));
  return { status: res.status ?? 1, stdout: res.stdout || "", stderr: res.stderr || (res.error ? String(res.error.message) : "") };
}

const USAGE = `Uso: node harness-kit/core/scripts/harness-approve.mjs <pr> --verdict APPROVED|CHANGES_REQUESTED --body-file <ruta> --head <sha> [--dry-run]
  Publica la revisión de QA con el veredicto en la primera línea, fijada al commit revisado.
  --head <sha>   el commit que revisaste: si la PR avanzó, no publica (exit 3). Obligatorio con APPROVED
  --dry-run      muestra lo que publicaría y no publica`;

/**
 * deps (tests): runGh(args, {cwd}) -> {status, stdout, stderr}, readFile, exists, writeTemp(text) -> path, removeTemp(path), cwd, log, err.
 * @returns {{ exitCode: number, url?: string, head?: string, body?: string }}
 */
export function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const opts = parseArgs(argv);
  if (opts.help) {
    log(USAGE);
    return { exitCode: 0 };
  }
  if (opts.error) {
    err(`ERROR: ${opts.error}\n\n${USAGE}`);
    return { exitCode: EXIT_USAGE };
  }
  const cwd = deps.cwd || process.cwd();
  const runGh = deps.runGh || defaultRunGh;
  const exists = deps.exists || existsSync;
  const readFile = deps.readFile || ((f) => readFileSync(f, "utf8"));
  const bodyPath = path.resolve(cwd, opts.bodyFile);
  if (!exists(bodyPath)) {
    err(`ERROR: no existe ${opts.bodyFile}.`);
    return { exitCode: EXIT_USAGE };
  }
  const built = buildReviewBody(opts.verdict, readFile(bodyPath));
  if (!built.ok) {
    err(`ERROR: ${built.error}`);
    return { exitCode: EXIT_USAGE };
  }

  const view = runGh(["pr", "view", opts.pr, "--json", "number,state,headRefOid,url,isDraft"], { cwd });
  if (view.status !== 0) {
    err(`ERROR: gh pr view ${opts.pr} falló: ${String(view.stderr).trim().split("\n").slice(-3).join(" | ")}`);
    return { exitCode: 1 };
  }
  let pr = null;
  try {
    pr = JSON.parse(view.stdout);
  } catch {
    err("ERROR: gh pr view no devolvió JSON.");
    return { exitCode: 1 };
  }
  const head = String(pr.headRefOid || "");
  if (String(pr.state || "").toUpperCase() !== "OPEN") {
    err(`ERROR: la PR #${opts.pr} está ${pr.state || "en un estado desconocido"}: no se revisa una PR que no está abierta. No se publicó nada.`);
    return { exitCode: EXIT_STALE, head };
  }
  if (!/^[0-9a-f]{40}$/i.test(head)) {
    err("ERROR: no pude leer el commit actual de la PR. No se publicó nada.");
    return { exitCode: 1 };
  }
  if (opts.head && !head.toLowerCase().startsWith(opts.head.toLowerCase())) {
    err(
      `ERROR: revisaste ${opts.head.slice(0, 12)} pero la PR #${opts.pr} ya está en ${head.slice(0, 12)}. ` +
        "No se publicó nada: una revisión de un commit viejo no cuenta. Revisá lo que cambió " +
        `(\`git fetch origin && git diff ${opts.head.slice(0, 12)}..${head.slice(0, 12)}\`) y volvé a correr con --head ${head.slice(0, 12)}.`,
    );
    return { exitCode: EXIT_STALE, head };
  }

  if (opts.dryRun) {
    log(`[harness-approve] --dry-run: publicaría en la PR #${opts.pr} sobre ${head.slice(0, 12)}:\n${built.body}`);
    return { exitCode: 0, head, body: built.body };
  }

  const writeTemp =
    deps.writeTemp ||
    ((text) => {
      const file = path.join(os.tmpdir(), `harness-approve-${process.pid}-${Date.now()}.md`);
      writeFileSync(file, text, "utf8");
      return file;
    });
  const removeTemp = deps.removeTemp || ((file) => rmSync(file, { force: true }));
  const tmp = writeTemp(built.body);
  let post;
  try {
    // REST with commit_id: the review stays on the commit that was checked even if a push lands meanwhile.
    post = runGh(
      ["api", "-X", "POST", `repos/{owner}/{repo}/pulls/${opts.pr}/reviews`, "-f", `commit_id=${head}`, "-f", "event=COMMENT", "-F", `body=@${tmp}`],
      { cwd },
    );
  } finally {
    removeTemp(tmp);
  }
  if (post.status !== 0) {
    err(`ERROR: no se pudo publicar la revisión: ${String(post.stderr).trim().split("\n").slice(-3).join(" | ")}`);
    return { exitCode: 1, head };
  }
  let url = "";
  try {
    url = JSON.parse(post.stdout).html_url || "";
  } catch {
    // gh printed something else: the review is published all the same
  }
  log(`[harness-approve] ${opts.verdict} publicado en la PR #${opts.pr} sobre ${head.slice(0, 12)}.${url ? ` ${url}` : ""}`);
  if (opts.verdict === "APPROVED") {
    log("[harness-approve] Un push posterior a la PR anula esta revisión: si el autor vuelve a subir cambios, hay que revisar de nuevo.");
  } else {
    log("[harness-approve] Avisale al autor una sola vez, con el link de la revisión. No repitas el detalle en el issue.");
  }
  return { exitCode: 0, url, head, body: built.body };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)).exitCode);
}

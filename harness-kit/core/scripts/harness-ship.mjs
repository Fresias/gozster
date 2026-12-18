#!/usr/bin/env node
// Opens or updates the PR in one call: lesson -> commit -> gate (seal) -> --pr-block in body -> push -> gh pr create/edit.
//
// Usage:
//   node harness-kit/core/scripts/harness-ship.mjs --lesson "<texto>" --title "<título>" --body-file <ruta>
//       [--base <rama>] [--draft] [--issue GOZS-n] [--allow-second-pr]
//
// Never force-pushes, never uses --no-verify, never merges. Idempotent: a second run does not duplicate
// the lesson or the seal block, and skips the gate when the seal is already valid for HEAD.
// Refuses to open a second PR for an issue that already has an open PR on another branch (--allow-second-pr
// only when the issue really ships in two PRs). When the gate fails it prints where the full log is.

import { spawnSync } from "node:child_process";
import { ghShellCommand, ghSpawnOptions, resolveGhInvocation } from "../lib/gh-exec.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveBash } from "../guard/guard-core.mjs";
import { EXIT_DEADLINE, EXIT_QUEUE_FULL, MSG_DEADLINE, MSG_QUEUE_FULL } from "../lib/gate-lock.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
export const TAIL_LINES = 40;
const BRANCH_RE = /^[a-z]+\/(\d+)-[\w.-]+$/;
const HARNESS_PATH_RE = /^(harness|harness-kit|\.github)\//;

/**
 * `<tipo>/<n>-<slug>` for a Multica `agent/*` checkout shipped with `--issue PREFIX-n`: `<tipo>` and `<slug>`
 * come from the conventional title (`fix(guard): falsos positivos` -> `fix/1129-falsos-positivos`);
 * `harness-` is prefixed to the slug when the branch changes harness paths (merge-check requires it).
 */
export function shipBranchName(issue, title, touchesHarness = false) {
  const n = String(issue || "").match(/-(\d+)$/)?.[1];
  if (!n) return "";
  const m = String(title || "").match(/^([a-z]+)(?:\([^)]*\))?!?:\s*(.+)$/);
  const type = m ? m[1] : "chore";
  let slug = (m ? m[2] : String(title || ""))
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  if (!slug) slug = "cambio";
  if (touchesHarness && !slug.startsWith("harness-")) slug = `harness-${slug}`.slice(0, 48).replace(/-+$/g, "");
  return `${type}/${n}-${slug}`;
}

const USAGE = `harness-ship — lección → gate → sello → PR en una sola llamada

Uso:
  node harness-kit/core/scripts/harness-ship.mjs --lesson "<texto>" --title "<título>" --body-file <ruta>
      [--base <rama>] [--draft] [--issue GOZS-n]

  --lesson     Lección para harness/experience/<ISSUE>.jsonl (opcional si ya está registrada)
  --title      Título de la PR (se usa solo al crearla)
  --body-file  Cuerpo de la PR; el bloque del sello se agrega o reemplaza solo. Ponelo fuera del repo.
  --base       Rama base (por defecto: default_base_branch de project.json o main)
  --draft      Crea la PR como borrador
  --issue      Id del issue (por defecto: se deriva de la rama <tipo>/<n>-slug + issue_prefix). Desde un
               checkout agent/* crea <tipo>/<n>-<slug> con git checkout -b (tipo y slug del --title)
  --allow-second-pr  el issue ya tiene una PR abierta en otra rama y esta es otra entrega distinta (no un duplicado)
`;

/** Parse CLI arguments. */
export function parseArgs(argv) {
  const opts = { lesson: "", title: "", bodyFile: "", base: "", draft: false, issue: "", allowSecondPr: false, help: false, error: "" };
  const valued = { "--lesson": "lesson", "--title": "title", "--body-file": "bodyFile", "--base": "base", "--issue": "issue" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const eq = a.indexOf("=");
    const flag = a.startsWith("--") && eq > 0 ? a.slice(0, eq) : a;
    if (a === "-h" || a === "--help") opts.help = true;
    else if (a === "--draft") opts.draft = true;
    else if (a === "--allow-second-pr") opts.allowSecondPr = true;
    else if (valued[flag]) {
      const value = eq > 0 && flag !== a ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "") {
        opts.error = `Falta el valor de ${flag}.`;
        return opts;
      }
      opts[valued[flag]] = value;
    } else {
      opts.error = `Argumento desconocido: ${a}`;
      return opts;
    }
  }
  if (!opts.help && !opts.title) opts.error = "Falta --title.";
  else if (!opts.help && !opts.bodyFile) opts.error = "Falta --body-file.";
  return opts;
}

/** Remove any previous seal block and append the new one (idempotent). */
export function upsertSealBlock(body, block) {
  const kept = String(body || "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter((l) => !/^<!-- harness-seal: .* -->$/.test(l) && !/^Harness seal: `[^`]+` on `/.test(l));
  while (kept.length && kept[kept.length - 1].trim() === "") kept.pop();
  const head = kept.join("\n");
  return `${head}${head ? "\n\n" : ""}${block.trim()}\n`;
}

/** Last n lines of a command's combined output. */
export function tail(text, n = TAIL_LINES) {
  return String(text || "").replace(/\s+$/, "").split(/\r?\n/).slice(-n).join("\n");
}

/**
 * Open PRs that ship the same issue from another branch: the issue id is in the title as a whole word, or the
 * branch carries the same issue number (`<tipo>/<n>-...`, or an `agent/...` branch that names the issue).
 * @param {Array<{ number: number, headRefName?: string, url?: string, title?: string }>} prs
 */
export function duplicatePrs(prs, issue, branch) {
  const n = String(issue).split("-").pop();
  const idRe = new RegExp(`(^|[^A-Za-z0-9])${String(issue).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![0-9A-Za-z])`, "i");
  const branchRe = new RegExp(`^[a-z]+/${n}-`);
  return (Array.isArray(prs) ? prs : []).filter((pr) => {
    const head = String(pr?.headRefName || "");
    if (!head || head === branch) return false;
    return idRe.test(String(pr?.title || "")) || branchRe.test(head) || idRe.test(head);
  });
}

/** Where the last gate left its full log (written by harness-gate-runner.mjs), or "". */
function lastGateLog(repoRoot, readFile) {
  try {
    const last = JSON.parse(readFile(path.join(repoRoot, ".harness", "last-gate.json")));
    return { log: typeof last.log_path === "string" ? last.log_path : "", stage: String(last.failed_stage || "") };
  } catch {
    return { log: "", stage: "" };
  }
}

export { ghShellCommand };

function defaultRun(cmd, args, opts = {}) {
  const base = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...opts };
  let res;
  if (cmd === "gh") {
    const inv = resolveGhInvocation(args);
    res = spawnSync(inv.command, inv.args, ghSpawnOptions(inv, base));
  } else {
    res = spawnSync(cmd, args, base);
  }
  return { status: res.status ?? 1, stdout: res.stdout || "", stderr: res.stderr || (res.error ? String(res.error.message) : "") };
}

function loadProject(repoRoot) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
  } catch {
    return {};
  }
}

/**
 * Run the ship flow. deps (for tests): run(cmd, args, {cwd}) -> {status, stdout, stderr}, repoRoot, project,
 * bash, readFile, writeFile, exists, log, err.
 * Returns { exitCode, url, fingerprint }.
 */
export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const opts = parseArgs(argv);
  if (opts.help) {
    log(USAGE);
    return { exitCode: 0 };
  }
  if (opts.error) {
    err(`ERROR: ${opts.error}\n\n${USAGE}`);
    return { exitCode: 2 };
  }

  const run = deps.run || defaultRun;
  const readFile = deps.readFile || ((f) => readFileSync(f, "utf8"));
  const writeFile = deps.writeFile || ((f, s) => writeFileSync(f, s, "utf8"));
  const exists = deps.exists || existsSync;
  const fail = (msg, code = 1) => {
    err(`ERROR: ${msg}`);
    return { exitCode: code };
  };

  let repoRoot = deps.repoRoot;
  if (!repoRoot) {
    const top = run("git", ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0) return fail("no es un repositorio git.");
    repoRoot = top.stdout.trim();
  }
  const git = (...args) => run("git", args, { cwd: repoRoot });
  const project = deps.project || loadProject(repoRoot);
  const baseBranch =
    opts.base ||
    (typeof project.default_base_branch === "string" ? project.default_base_branch.trim() : "") ||
    "main";
  const bash = deps.bash || resolveBash();
  const scripts = (deps.scriptsDir || here).replace(/\\/g, "/");
  // The gate records who asked for it (gate-runs.jsonl `trigger`): this is the ship flow.
  const shEnv = { ...process.env, HARNESS_GATE_TRIGGER: "ship" };
  const sh = (script, ...args) => run(bash, [`${scripts}/${script}`, ...args], { cwd: repoRoot, env: shEnv });

  // 1. Branch <type>/<n>-slug and clean tree (only the lesson file may be pending)
  let branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim();
  let m = branch.match(BRANCH_RE);
  if (!m && /^agent\//.test(branch) && opts.issue) {
    // Multica checkout (agent/*) + --issue: create the right branch from HEAD (git checkout -b, never a rename).
    const changed = git("diff", "--name-only", `origin/${baseBranch}...HEAD`).stdout.split("\n").map((l) => l.trim());
    const target = shipBranchName(opts.issue, opts.title, changed.some((f) => HARNESS_PATH_RE.test(f)));
    const co = target ? git("checkout", "-b", target) : { status: 1, stdout: "", stderr: "" };
    if (co.status !== 0) return fail(`no se pudo crear la rama "${target}" desde "${branch}":\n${tail(co.stdout + co.stderr, 10)}`);
    log(`[harness-ship] Rama ${branch} -> ${target} (git checkout -b; la rama agent/* queda intacta).`);
    branch = target;
    m = branch.match(BRANCH_RE);
  }
  if (!m) {
    return fail(
      `la rama "${branch}" no cumple <tipo>/<n>-<slug> (ej. chore/781-harness-ship). ` +
        `Creá la rama correcta con \`git checkout -b <tipo>/<n>-<slug>\` (nunca \`git branch -m\`: git.repo-rewire) ` +
        `o, desde un checkout agent/*, pasá --issue <PREFIJO-N> y harness-ship la crea.`,
    );
  }
  const branchIssue = project.issue_prefix ? `${project.issue_prefix}-${m[1]}` : "";
  if (opts.issue && branchIssue && opts.issue !== branchIssue) {
    return fail(
      `--issue "${opts.issue}" no coincide con la rama "${branch}" (harness-merge-check exigirá "${branchIssue}" en harness/experience/${branchIssue}.jsonl). ` +
        `Usá el número de Multica en la rama: \`git checkout -b <tipo>/<n>-<slug>\` (nunca \`git branch -m\`: git.repo-rewire; nunca el # de GitHub).`,
    );
  }
  const issue = opts.issue || branchIssue;
  if (!/^[A-Z][A-Z0-9]*-\d+$/.test(issue)) return fail(`no se pudo resolver el issue (obtuve "${issue}"). Usá --issue <PREFIJO-N>.`);
  // gate-runs.jsonl `issue` when the branch does not carry it (GOZS-1628).
  shEnv.HARNESS_ISSUE = issue;
  const lessonRel = `harness/experience/${issue}.jsonl`;
  const dirty = git("status", "--porcelain").stdout.split("\n").filter((l) => l.trim());
  const dirtyPaths = dirty.map((l) => l.slice(3).trim().replace(/^"|"$/g, ""));
  const otherLessons = dirtyPaths.filter((p) => /^harness\/experience\/[^/]+\.jsonl$/.test(p) && p !== lessonRel);
  if (!opts.lesson && otherLessons.length && !dirtyPaths.includes(lessonRel) && !exists(path.join(repoRoot, lessonRel))) {
    return fail(
      `hay lección modificada/untracked de otro issue (${otherLessons.join(", ")}) pero falta ${lessonRel}, que exigirá harness-merge-check para la rama "${branch}". ` +
        `Usá el número de Multica en la rama (<tipo>/<n>-<slug>, nunca el # de GitHub) o registrá la lección en ${lessonRel}.`,
    );
  }
  const foreign = dirty.filter((l) => l.slice(3).trim().replace(/^"|"$/g, "") !== lessonRel);
  if (foreign.length) {
    return fail(`hay cambios sin commitear fuera de la lección:\n${foreign.slice(0, 10).join("\n")}\nCommitealos (o mové el --body-file fuera del repo) y volvé a correr.`);
  }

  // 2. Behind origin/<base>? Stop before committing the lesson.
  const fetch = git("fetch", "--quiet", "origin", baseBranch);
  if (fetch.status !== 0) return fail(`git fetch origin ${baseBranch} falló:\n${tail(fetch.stderr, 10)}`);
  const behind = Number(git("rev-list", "--count", `HEAD..origin/${baseBranch}`).stdout.trim() || "0");
  if (behind > 0) {
    return fail(
      `la rama está ${behind} commit(s) atrás de origin/${baseBranch}. Actualizala antes de sellar:\n` +
        `  git merge origin/${baseBranch}   (resolvé conflictos y commiteá)\n` +
        `y volvé a correr harness-ship.mjs. No se commiteó la lección ni se corrió el gate.`,
    );
  }

  // 2b. Another open PR for the same issue on another branch? Stop before spending a gate on a duplicate.
  // Auditoría L-004: when NEITHER lookup answers, stop. Going on "because the push needs gh anyway" opened a
  // duplicate whenever gh failed here and answered a moment later; with one answer, that one decides.
  if (!opts.allowSecondPr) {
    const search = run("gh", ["pr", "list", "--state", "open", "--search", `${issue} in:title`, "--json", "number,headRefName,url,title", "--limit", "20"], {
      cwd: repoRoot,
    });
    const byHead = run("gh", ["pr", "list", "--state", "open", "--json", "number,headRefName,url,title", "--limit", "100"], { cwd: repoRoot });
    const found = new Map();
    let answered = 0;
    for (const res of [search, byHead]) {
      if (res.status !== 0) continue;
      try {
        for (const pr of duplicatePrs(JSON.parse(res.stdout || "[]"), issue, branch)) found.set(pr.number, pr);
        answered += 1;
      } catch {}
    }
    if (answered === 0) {
      return fail(
        `no pude consultar las PRs abiertas para saber si ${issue} ya tiene una (gh: ${tail(search.stderr || byHead.stderr || "sin respuesta", 2)}). ` +
          "No se commiteó la lección ni se corrió el gate. Revisá `gh auth status` y la red y volvé a correr; sin gh tampoco se puede abrir la PR. " +
          "Si ya comprobaste a mano que no hay otra PR abierta para el issue, repetí con --allow-second-pr.",
      );
    }
    if (found.size) {
      const list = [...found.values()].map((pr) => `  #${pr.number} (${pr.headRefName}) ${pr.url || ""}`).join("\n");
      return fail(
        `ya hay una PR abierta para ${issue} en otra rama:\n${list}\n` +
          `No abro un duplicado. Si es el mismo trabajo, seguí en esa rama (\`git switch <rama>\`, traé tus commits con \`git cherry-pick\` si hace falta) y corré harness-ship ahí. ` +
          `Solo si ${issue} de verdad se entrega en dos PRs distintas, repetí con --allow-second-pr. No se commiteó la lección ni se corrió el gate.`,
        3,
      );
    }
  }

  // 3-4. Lesson, then its own commit (never --no-verify)
  if (opts.lesson) {
    const learn = sh("harness-learn.sh", "--lesson", opts.lesson, "--issue", issue);
    if (learn.status !== 0) return fail(`harness-learn.sh falló:\n${tail(learn.stdout + learn.stderr)}`);
  }
  if (git("status", "--porcelain", "--", lessonRel).stdout.trim()) {
    const add = git("add", "--", lessonRel);
    const commit = add.status === 0 ? git("commit", "-m", `docs(learn): lección ${issue}`) : add;
    if (commit.status !== 0) return fail(`no se pudo commitear la lección:\n${tail(commit.stdout + commit.stderr)}`);
    log(`[harness-ship] Lección commiteada (${lessonRel}).`);
  }

  // 5. Gate (skipped when the seal is already valid for HEAD + clean tree)
  if (sh("harness-gate.sh", "--verify").status === 0) {
    log("[harness-ship] Sello vigente para HEAD: no se vuelve a correr el gate.");
  } else {
    log("[harness-ship] Corriendo harness-gate.sh…");
    const gate = sh("harness-gate.sh", "--base", `origin/${baseBranch}`);
    if (gate.status !== 0) {
      if (gate.status === EXIT_QUEUE_FULL) {
        // The gate did not run: the queue was full. Nothing to fix in the code.
        err(
          `[harness-ship] Código 75, el gate no corrió: ${MSG_QUEUE_FULL}.\n${tail(gate.stdout + gate.stderr, 6)}\n` +
            "Repetí este mismo comando una vez; si vuelve a pasar, dejá el estado en .harness/progress.md, avisá en el issue y cerrá la sesión. No hubo push ni PR.",
        );
        return { exitCode: EXIT_QUEUE_FULL };
      }
      if (gate.status === EXIT_DEADLINE) {
        // The gate was cut by its deadline: no verdict either way, so it is not a code failure.
        err(
          `[harness-ship] Código 124: ${MSG_DEADLINE}.\n${tail(gate.stdout + gate.stderr, 6)}\n` +
            "Repetí este mismo comando una vez; si vuelve a pasar, dejá el estado en .harness/progress.md, avisá en el issue y cerrá la sesión. No hubo push ni PR.",
        );
        return { exitCode: EXIT_DEADLINE };
      }
      err(`[harness-ship] El gate falló (código ${gate.status}). Últimas ${TAIL_LINES} líneas:\n${tail(gate.stdout + gate.stderr)}`);
      const last = lastGateLog(repoRoot, readFile);
      if (last.log) {
        err(
          `[harness-ship] Log completo del gate${last.stage ? ` (falló en ${last.stage})` : ""}: ${last.log}\n` +
            "Leelo por rangos (Read con offset y limit, o rg sobre el archivo); no hace falta volver a correr el gate para ver el error.",
        );
      }
      return { exitCode: gate.status || 1 };
    }
  }

  // 6. Seal block into --body-file
  const block = sh("harness-gate.sh", "--pr-block");
  if (block.status !== 0) return fail(`harness-gate.sh --pr-block falló:\n${tail(block.stdout + block.stderr)}`);
  const bodyPath = path.resolve(opts.bodyFile);
  writeFile(bodyPath, upsertSealBlock(exists(bodyPath) ? readFile(bodyPath) : "", block.stdout));

  // 7. Push (never forced)
  const push = git("push", "-u", "origin", branch);
  if (push.status !== 0) return fail(`git push falló:\n${tail(push.stdout + push.stderr, 15)}`);

  // 8. Re-verify (the pre-hook does not see this script's gh call), then edit or create
  if (sh("harness-gate.sh", "--verify").status !== 0) {
    return fail("el sello dejó de ser válido después del push (¿cambió el árbol?). Volvé a correr harness-ship.mjs.");
  }
  const list = run("gh", ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"], { cwd: repoRoot });
  if (list.status !== 0) return fail(`gh pr list falló:\n${tail(list.stderr, 10)}`);
  let existing = null;
  try {
    existing = JSON.parse(list.stdout || "[]")[0] || null;
  } catch {}
  let url = "";
  if (existing) {
    // REST instead of `gh pr edit`: the latter also queries org/project fields and fails without read:org.
    const patch = ["api", "-X", "PATCH", `repos/{owner}/{repo}/pulls/${existing.number}`, "-F", `body=@${bodyPath}`, "--silent"];
    const edit = run("gh", patch, { cwd: repoRoot });
    if (edit.status !== 0) return fail(`gh api PATCH pulls/${existing.number} falló:\n${tail(edit.stderr, 10)}`);
    url = existing.url;
    log(`[harness-ship] PR #${existing.number} actualizada (cuerpo con el sello nuevo).`);
  } else {
    const args = ["pr", "create", "--title", opts.title, "--body-file", bodyPath, "--base", baseBranch];
    if (opts.draft) args.push("--draft");
    const create = run("gh", args, { cwd: repoRoot });
    if (create.status !== 0) return fail(`gh pr create falló:\n${tail(create.stderr, 10)}`);
    url = create.stdout.trim().split(/\s+/).pop() || "";
    log("[harness-ship] PR creada.");
  }

  // 9. URL + fingerprint
  let fingerprint = "";
  try {
    fingerprint = JSON.parse(readFile(path.join(repoRoot, ".harness", "complete.json"))).fingerprint || "";
  } catch {}
  log(`PR: ${url}`);
  log(`Sello: ${fingerprint}`);
  return { exitCode: 0, url, fingerprint };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main(process.argv.slice(2)).then(({ exitCode }) => process.exit(exitCode));
}

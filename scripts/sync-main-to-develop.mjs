#!/usr/bin/env node
// Opens or updates a `main -> develop` sync PR after a merge to `main`.
// When conflicts are detected via `git merge-tree --write-tree`, keeps the PR open
// and notifies @PM-GOZster (PR comment + optional Multica webhook).
//
// Usage:
//   node scripts/sync-main-to-develop.mjs [--workdir <dir>] [--base develop] [--head main] [--json]

import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const SYNC_PR_TITLE = "chore: sync main into develop";
export const CONFLICT_MARKER_PREFIX = "<!-- sync-conflict-notified:";
const MAX_COMMITS_LISTED = 20;
const MAX_CONFLICTS_LISTED = 30;
const GH_MAX_BUFFER = 64 * 1024 * 1024;
const OK_WEBHOOK_STATUSES = new Set(["accepted", "duplicate", "ignored", "skipped"]);

function defaultRunGit(args, cwd) {
  return execFileSync("git", ["-c", "core.quotepath=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: GH_MAX_BUFFER,
  });
}

function defaultRunGh(args, cwd) {
  return execFileSync("gh", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: GH_MAX_BUFFER,
  });
}

export function sanitizeSecret(text, secret) {
  const str = String(text ?? "");
  if (!secret) return str;
  return str.split(secret).join("[REDACTED]");
}

export function getGitHubRunUrl(env = process.env) {
  const server = env.GITHUB_SERVER_URL?.trim();
  const repo = env.GITHUB_REPOSITORY?.trim();
  const runId = env.GITHUB_RUN_ID?.trim();
  if (server && repo && runId) {
    return `${server}/${repo}/actions/runs/${runId}`;
  }
  return "";
}

/**
 * Parses paginated JSON arrays (`[...][...]`) returned by `gh api --paginate`.
 */
export function parseJsonArrays(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    const items = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === "\"") inString = false;
        continue;
      }
      if (ch === "\"") inString = true;
      else if (ch === "[") {
        if (depth === 0) start = i;
        depth++;
      } else if (ch === "]") {
        depth--;
        if (depth === 0 && start >= 0) {
          const chunk = JSON.parse(trimmed.slice(start, i + 1));
          if (Array.isArray(chunk)) items.push(...chunk);
          start = -1;
        }
      }
    }
    if (depth !== 0 || start >= 0) throw new SyntaxError("Malformed paginated JSON array");
    return items;
  }
}

/**
 * Parses `git merge-tree --write-tree --name-only <base> <head>` output on conflict.
 */
export function parseMergeTreeConflicts(stdout) {
  const lines = String(stdout || "").replace(/\r\n/g, "\n").split("\n");
  const files = new Set();

  // Line 0 is the merged tree OID; lines 1..blank are conflicted paths when --name-only is set.
  let idx = 1;
  while (idx < lines.length && lines[idx].trim() !== "") {
    const line = lines[idx].trim();
    if (!line.startsWith("CONFLICT ") && !line.startsWith("Auto-merging ")) {
      files.add(line);
    }
    idx++;
  }

  for (const line of lines) {
    const m = line.match(/^CONFLICT \([^)]+\): Merge conflict in (.+)$/);
    if (m && m[1]) {
      files.add(m[1].trim());
    }
  }

  return [...files];
}

/**
 * Checks whether `baseRef` already contains `headRef` and whether merging `headRef` into `baseRef` has conflicts.
 */
export function checkSyncState({
  cwd = process.cwd(),
  baseRef = "origin/develop",
  headRef = "origin/main",
  runGit = defaultRunGit,
} = {}) {
  let developSha = "";
  try {
    developSha = runGit(["rev-parse", "--verify", `${baseRef}^{commit}`], cwd).trim();
  } catch {
    return { status: "missing_base", mainSha: "", developSha: "", hasConflicts: false, conflictingFiles: [], commits: [] };
  }

  const mainSha = runGit(["rev-parse", "--verify", `${headRef}^{commit}`], cwd).trim();

  try {
    runGit(["merge-base", "--is-ancestor", mainSha, developSha], cwd);
    return { status: "up_to_date", mainSha, developSha, hasConflicts: false, conflictingFiles: [], commits: [] };
  } catch {
    // `develop` does not contain `main` yet.
  }

  let commits = [];
  try {
    const logOut = runGit(["log", "--format=%h %s", "-n", String(MAX_COMMITS_LISTED), `${developSha}..${mainSha}`], cwd);
    commits = logOut
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
  } catch {
    commits = [];
  }

  let hasConflicts = false;
  let conflictingFiles = [];
  try {
    runGit(["merge-tree", "--write-tree", "--name-only", developSha, mainSha], cwd);
  } catch (err) {
    hasConflicts = true;
    const stdout = err?.stdout ? err.stdout.toString("utf8") : "";
    conflictingFiles = parseMergeTreeConflicts(stdout);
  }

  return {
    status: "needs_sync",
    mainSha,
    developSha,
    hasConflicts,
    conflictingFiles,
    commits,
  };
}

export function buildSyncPrBody({
  mainSha,
  developSha,
  commits = [],
  hasConflicts = false,
  conflictingFiles = [],
  runUrl = "",
}) {
  const shortMain = String(mainSha || "").slice(0, 8);
  const shortDevelop = String(developSha || "").slice(0, 8);
  const lines = [
    "Sincronización automática `main` → `develop` disparada tras un merge a `main`.",
    "",
    `- **Head (\`main\`):** \`${shortMain}\``,
    `- **Base (\`develop\`):** \`${shortDevelop}\``,
  ];
  if (runUrl) {
    lines.push(`- **Workflow run:** ${runUrl}`);
  }

  if (commits.length > 0) {
    lines.push("", "### Commits pendientes en `develop`", ...commits.map((c) => `- \`${c}\``));
  }

  if (hasConflicts) {
    const listed = conflictingFiles.slice(0, MAX_CONFLICTS_LISTED);
    const remaining = conflictingFiles.length - listed.length;
    lines.push(
      "",
      "### ⚠️ Conflictos detectados — requiere resolución manual",
      "",
      "Notificado a **@PM-GOZster** para resolver manualmente y mantener el PR abierto hasta completar el merge.",
      ""
    );
    if (listed.length > 0) {
      lines.push("**Archivos en conflicto:**", ...listed.map((f) => `- \`${f}\``));
      if (remaining > 0) {
        lines.push(`- … y ${remaining} archivo(s) más.`);
      }
      lines.push("");
    }
    lines.push(
      "**Pasos sugeridos:**",
      "```bash",
      "git fetch origin main develop",
      "git checkout develop && git pull --ff-only origin develop",
      "git merge origin/main",
      "# resolver conflictos, correr npm test && npm run typecheck && npm run build y pushear",
      "```"
    );
  } else {
    lines.push(
      "",
      "### Estado del merge",
      "",
      "Sin conflictos detectados (`git merge-tree --write-tree` limpio). `harness-merge-check` reconoce este PR como sync `main` → `develop` sin exigir lección propia."
    );
  }

  return lines.join("\n") + "\n";
}

export function buildConflictComment({
  mainSha,
  developSha,
  prNumber,
  prUrl = "",
  conflictingFiles = [],
  runUrl = "",
}) {
  const shortMain = String(mainSha || "").slice(0, 8);
  const shortDevelop = String(developSha || "").slice(0, 8);
  const listed = conflictingFiles.slice(0, MAX_CONFLICTS_LISTED);
  const remaining = conflictingFiles.length - listed.length;
  const lines = [
    `${CONFLICT_MARKER_PREFIX}${mainSha} -->`,
    `⚠️ **Conflicto al sincronizar \`main\` (\`${shortMain}\`) → \`develop\` (\`${shortDevelop}\`)**`,
    "",
    "@PM-GOZster: este PR de sync tiene conflictos y queda abierto para resolución manual.",
  ];
  if (prUrl) lines.push(`- **PR:** #${prNumber} (${prUrl})`);
  if (runUrl) lines.push(`- **Run:** ${runUrl}`);
  if (listed.length > 0) {
    lines.push("", "**Archivos en conflicto:**", ...listed.map((f) => `- \`${f}\``));
    if (remaining > 0) lines.push(`- … y ${remaining} archivo(s) más.`);
  }
  lines.push(
    "",
    "**Resolución manual:**",
    "```bash",
    "git fetch origin main develop",
    "git checkout develop && git pull --ff-only origin develop",
    "git merge origin/main",
    "```"
  );
  return lines.join("\n") + "\n";
}

export async function notifySyncConflictWebhook({
  webhookUrl = process.env.MULTICA_SYNC_CONFLICT_WEBHOOK_URL,
  mainSha,
  developSha,
  prNumber,
  prUrl = "",
  conflictingFiles = [],
  runUrl = "",
  fetchImpl = globalThis.fetch,
  log = (msg) => process.stdout.write(msg),
  warn = (msg) => process.stdout.write(msg),
}) {
  const trimmedUrl = typeof webhookUrl === "string" ? webhookUrl.trim() : "";
  if (!trimmedUrl) {
    warn("::warning title=Sync conflict::MULTICA_SYNC_CONFLICT_WEBHOOK_URL no configurado; @PM-GOZster notificado solo en el PR de GitHub.\n");
    return { notified: false, reason: "missing_secret", httpStatus: null, deliveryStatus: null };
  }

  const payload = {
    event: "git.sync_main_develop.conflict",
    assignee: "PM-GOZster",
    pr_number: prNumber,
    pr_url: prUrl,
    main_sha: mainSha,
    develop_sha: developSha,
    conflicting_files: conflictingFiles,
    run_url: runUrl,
  };

  let res;
  try {
    res = await fetchImpl(trimmedUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": `sync-conflict-${mainSha}-${developSha}`,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    const safeErr = sanitizeSecret(err?.message || String(err), trimmedUrl);
    warn(`::warning title=Sync conflict::Error al enviar webhook a Multica (${safeErr})\n`);
    return { notified: false, reason: "network_error", httpStatus: null, deliveryStatus: null };
  }

  let parsed = null;
  try {
    const text = await res.text();
    if (text && text.trim()) parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  if (res.status === 200) {
    const rawStatus = typeof parsed?.status === "string" ? parsed.status.trim() : "";
    if (rawStatus && !OK_WEBHOOK_STATUSES.has(rawStatus)) {
      warn(`::warning title=Sync conflict::Respuesta inesperada del webhook (HTTP 200, status=${sanitizeSecret(rawStatus, trimmedUrl)})\n`);
      return { notified: true, reason: "unexpected_status", httpStatus: 200, deliveryStatus: rawStatus };
    }
    const deliveryStatus = rawStatus || "accepted";
    log(`[sync-main-to-develop] Webhook de conflicto enviado a @PM-GOZster (HTTP 200, ${deliveryStatus}).\n`);
    return { notified: true, reason: "ok", httpStatus: 200, deliveryStatus };
  }

  warn(`::warning title=Sync conflict::Webhook respondió HTTP ${res.status} al notificar conflicto de PR #${prNumber}\n`);
  return { notified: false, reason: "http_error", httpStatus: res.status, deliveryStatus: null };
}

export async function syncMainToDevelop({
  cwd = process.cwd(),
  baseBranch = "develop",
  headBranch = "main",
  baseRef = `origin/${baseBranch}`,
  headRef = `origin/${headBranch}`,
  runGit = defaultRunGit,
  runGh = defaultRunGh,
  webhookUrl = process.env.MULTICA_SYNC_CONFLICT_WEBHOOK_URL,
  runUrl = getGitHubRunUrl(process.env),
  fetchImpl = globalThis.fetch,
  log = (msg) => process.stdout.write(msg),
  warn = (msg) => process.stdout.write(msg),
} = {}) {
  const state = checkSyncState({ cwd, baseRef, headRef, runGit });
  if (state.status !== "needs_sync") {
    log(`[sync-main-to-develop] Sin cambios pendientes (${state.status}).\n`);
    return {
      action: "noop",
      reason: state.status,
      prNumber: null,
      prUrl: "",
      hasConflicts: false,
      conflictingFiles: [],
      mainSha: state.mainSha,
      developSha: state.developSha,
      commented: false,
      webhook: null,
    };
  }

  const listRaw = runGh(
    ["pr", "list", "--base", baseBranch, "--head", headBranch, "--state", "open", "--json", "number,url,title,headRefName"],
    cwd
  );
  const openPrs = JSON.parse(listRaw || "[]");
  const existing = Array.isArray(openPrs)
    ? openPrs.find((p) => !p.headRefName || p.headRefName === headBranch) || openPrs[0] || null
    : null;

  const body = buildSyncPrBody({
    mainSha: state.mainSha,
    developSha: state.developSha,
    commits: state.commits,
    hasConflicts: state.hasConflicts,
    conflictingFiles: state.conflictingFiles,
    runUrl,
  });

  let action;
  let prNumber;
  let prUrl;

  if (existing && existing.number) {
    const patchRaw = runGh(
      ["api", "-X", "PATCH", `repos/{owner}/{repo}/pulls/${existing.number}`, "-f", `title=${SYNC_PR_TITLE}`, "-f", `body=${body}`],
      cwd
    );
    const patched = patchRaw ? JSON.parse(patchRaw) : {};
    action = "updated";
    prNumber = existing.number;
    prUrl = patched.html_url || existing.url || "";
    log(`[sync-main-to-develop] PR #${prNumber} actualizado (${prUrl}).\n`);
  } else {
    const createRaw = runGh(
      [
        "api",
        "-X",
        "POST",
        "repos/{owner}/{repo}/pulls",
        "-f",
        `title=${SYNC_PR_TITLE}`,
        "-f",
        `head=${headBranch}`,
        "-f",
        `base=${baseBranch}`,
        "-f",
        `body=${body}`,
      ],
      cwd
    );
    const created = JSON.parse(createRaw || "{}");
    action = "created";
    prNumber = created.number;
    prUrl = created.html_url || created.url || "";
    log(`[sync-main-to-develop] PR #${prNumber} creado (${prUrl}).\n`);
  }

  let commented = false;
  let webhook = null;

  if (state.hasConflicts) {
    const marker = `${CONFLICT_MARKER_PREFIX}${state.mainSha} -->`;
    let alreadyNotified = false;
    try {
      const commentsRaw = runGh(["api", "--paginate", `repos/{owner}/{repo}/issues/${prNumber}/comments?per_page=100`], cwd);
      const comments = parseJsonArrays(commentsRaw);
      alreadyNotified = comments.some((c) => typeof c?.body === "string" && c.body.includes(marker));
    } catch {
      alreadyNotified = false;
    }

    if (!alreadyNotified) {
      const commentBody = buildConflictComment({
        mainSha: state.mainSha,
        developSha: state.developSha,
        prNumber,
        prUrl,
        conflictingFiles: state.conflictingFiles,
        runUrl,
      });
      runGh(["api", "-X", "POST", `repos/{owner}/{repo}/issues/${prNumber}/comments`, "-f", `body=${commentBody}`], cwd);
      commented = true;
    }

    webhook = await notifySyncConflictWebhook({
      webhookUrl,
      mainSha: state.mainSha,
      developSha: state.developSha,
      prNumber,
      prUrl,
      conflictingFiles: state.conflictingFiles,
      runUrl,
      fetchImpl,
      log,
      warn,
    });

    warn(
      `::warning title=Sync main → develop conflict::PR #${prNumber} abierto con conflictos (${state.conflictingFiles.length} archivo(s)); @PM-GOZster notificado (${prUrl})\n`
    );
  }

  return {
    action,
    prNumber,
    prUrl,
    hasConflicts: state.hasConflicts,
    conflictingFiles: state.conflictingFiles,
    mainSha: state.mainSha,
    developSha: state.developSha,
    commented,
    webhook,
  };
}

function parseArgs(argv) {
  const opts = {
    workdir: process.cwd(),
    baseBranch: "develop",
    headBranch: "main",
    json: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--workdir" || a === "-w") opts.workdir = path.resolve(argv[++i]);
    else if (a === "--base") opts.baseBranch = argv[++i];
    else if (a === "--head") opts.headBranch = argv[++i];
    else if (a === "--json") opts.json = true;
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const result = await syncMainToDevelop({
    cwd: opts.workdir,
    baseBranch: opts.baseBranch,
    headBranch: opts.headBranch,
    log: opts.json ? () => {} : (msg) => process.stdout.write(msg),
    warn: (msg) => process.stderr.write(msg),
  });
  if (opts.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((err) => {
    const msg = String(err?.stderr || err?.message || err);
    if (msg.includes("not permitted to create or approve pull requests")) {
      process.stderr.write(
        "[sync-main-to-develop] ERROR: habilita 'Allow GitHub Actions to create and approve pull requests' en Settings -> Actions -> General -> Workflow permissions.\n"
      );
    } else {
      process.stderr.write(`[sync-main-to-develop] ERROR: ${msg.split("\n")[0]}\n`);
    }
    process.exit(1);
  });
}

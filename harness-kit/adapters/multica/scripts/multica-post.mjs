#!/usr/bin/env node
// Validate UTF-8 (no BOM, no U+FFFD), post a Multica issue comment via --content-file, optionally update status, and clean up.
//
// The one way to comment (L-005): it takes a file from anywhere (a copy is staged inside the working directory,
// which is the only place the CLI accepts), turns `@name` into the canonical mention link from the cached
// agents and members lists, refuses to publish a mention it cannot resolve, and reports a comment that
// triggered no agent according to the `trigger_outcomes` of the CLI's JSON (an error with --expect-handoff).
//
// Switches (environment, to turn a behaviour off without reverting code):
//   HARNESS_MULTICA_POST_MENTIONS=off  do not resolve or check mentions (the file is posted as written)
//   HARNESS_MULTICA_POST_STAGE=off     do not stage files that live outside the working directory
//   HARNESS_MULTICA_POST_HANDOFF=off   --expect-handoff only warns

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AGENTS_CACHE_TTL_MS, getAgentsCachePath, loadAgents } from "./multica-ctx.mjs";

export const MAX_CLI_ATTEMPTS = 2;
export const EXIT_UNRESOLVED_MENTION = 3;
export const EXIT_NO_HANDOFF = 4;

const isOff = (value) => /^(off|0|false|no)$/i.test(String(value ?? "").trim());

export function printHelp() {
  return [
    "multica-post — Validate UTF-8 (no BOM / no U+FFFD), post comment, optionally change status, and delete temp file",
    "",
    "Usage:",
    "  node harness-kit/adapters/multica/scripts/multica-post.mjs <ISSUE> --file <path> [--parent <id>] [--status <status>] [--attachment <path>]... [--expect-handoff] [--allow-plain-mentions] [--keep] [--json]",
    "",
    "Options:",
    "  --file <path>          UTF-8 file (without BOM or U+FFFD) containing the comment body (required).",
    "                         It may live outside the current directory: a copy is staged here and removed afterwards",
    "  --parent <id>          Parent comment ID when replying inside an existing thread",
    "  --status <status>      Optional issue status to set after posting (e.g. in_review, in_progress, blocked)",
    "  --attachment <path>    File to attach to the comment (repeatable; forwarded to multica issue comment add)",
    "  --expect-handoff       This comment hands the work to someone: exit 4 unless the CLI's trigger_outcomes shows a queued run",
    "  --allow-plain-mentions Publish even if an @name cannot be resolved (it stays plain text and notifies nobody)",
    "  --no-mentions          Post the file as written: @name is neither resolved nor checked",
    "  --mentions             Accepted for compatibility: @name -> mention link is now the default",
    "  --keep                 Keep the comment file on disk after a successful post (default: delete on success)",
    "  --allow-external-file  Forward --allow-external-file to multica issue comment add",
    "  --json                 Print compact JSON summary to stdout",
    "  -h, --help             Show this help message",
    "",
    "Mentions: every @name outside code and links becomes [@Name](mention://agent/<id>) or",
    "[@Name](mention://member/<id>) from the 24h caches (agents and workspace members). A name that cannot",
    "be resolved stops the post (exit 3) and nothing is published.",
    "Exit codes: 0 ok | 1 error | 3 unresolved mention (not published) | 4 --expect-handoff and no agent was triggered (published).",
    "Switches: HARNESS_MULTICA_POST_MENTIONS=off | HARNESS_MULTICA_POST_STAGE=off | HARNESS_MULTICA_POST_HANDOFF=off",
  ].join("\n");
}

export function resolveMulticaCli(env = process.env) {
  const configured = typeof env.MULTICA_CLI_PATH === "string" ? env.MULTICA_CLI_PATH.trim() : "";
  return configured || "multica";
}

export function parseArgs(argv) {
  const opts = {
    help: false,
    issue: null,
    file: null,
    parent: null,
    status: null,
    keep: false,
    mentions: true,
    allowPlainMentions: false,
    expectHandoff: false,
    allowExternalFile: false,
    attachments: [],
    json: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--mentions") {
      opts.mentions = true;
    } else if (arg === "--no-mentions") {
      opts.mentions = false;
    } else if (arg === "--allow-plain-mentions") {
      opts.allowPlainMentions = true;
    } else if (arg === "--expect-handoff") {
      opts.expectHandoff = true;
    } else if (arg === "--keep") {
      opts.keep = true;
    } else if (arg === "--allow-external-file") {
      opts.allowExternalFile = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--file") {
      opts.file = argv[++i] ?? null;
    } else if (arg.startsWith("--file=")) {
      opts.file = arg.slice("--file=".length);
    } else if (arg === "--parent") {
      opts.parent = argv[++i] ?? null;
    } else if (arg.startsWith("--parent=")) {
      opts.parent = arg.slice("--parent=".length);
    } else if (arg === "--attachment") {
      const value = argv[++i];
      if (value) opts.attachments.push(value);
    } else if (arg.startsWith("--attachment=")) {
      opts.attachments.push(arg.slice("--attachment=".length));
    } else if (arg === "--status") {
      opts.status = argv[++i] ?? null;
    } else if (arg.startsWith("--status=")) {
      opts.status = arg.slice("--status=".length);
    } else if (arg.startsWith("-")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.issue) {
      opts.issue = arg;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  return opts;
}

export function validateCommentFile(filePath) {
  if (!filePath || !existsSync(filePath)) {
    throw new Error(`Comment file does not exist: ${filePath || "(empty)"}`);
  }
  const stat = statSync(filePath);
  if (!stat.isFile()) {
    throw new Error(`Comment path is not a regular file: ${filePath}`);
  }

  const buf = readFileSync(filePath);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    throw new Error(`File "${filePath}" contains a UTF-8 BOM (EF BB BF). Re-save as UTF-8 without BOM before posting.`);
  }
  if (
    buf.length >= 2 &&
    ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))
  ) {
    throw new Error(`File "${filePath}" contains a UTF-16 BOM. Re-save as UTF-8 without BOM before posting.`);
  }

  let decoded;
  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    throw new Error(`File "${filePath}" is not valid UTF-8. Re-save as UTF-8 without BOM before posting.`);
  }

  if (decoded.includes("\uFFFD")) {
    throw new Error(`File "${filePath}" contains Unicode replacement character (U+FFFD), indicating encoding corruption.`);
  }

  if (decoded.trim().length === 0) {
    throw new Error(`File "${filePath}" is empty.`);
  }

  return decoded;
}

const escapeRe = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Names a directory entry answers to: its full name and, when it has several words, the name without spaces.
 * The first word is added later, only when no other entry claims it.
 */
function buildMentionIndex(entries) {
  const index = new Map();
  const firstWords = new Map();
  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e?.id || !e?.name) continue;
    const entry = { id: String(e.id), name: String(e.name).trim(), type: e.type === "member" ? "member" : "agent" };
    if (!entry.name) continue;
    const full = entry.name.toLowerCase();
    if (!index.has(full)) index.set(full, entry);
    const words = full.split(/\s+/);
    if (words.length > 1) {
      const glued = words.join("");
      if (!index.has(glued)) index.set(glued, entry);
      firstWords.set(words[0], firstWords.has(words[0]) ? null : entry);
    }
  }
  for (const [word, entry] of firstWords) if (entry && !index.has(word)) index.set(word, entry);
  // Longest first: "@UI/UX & Art Director" has to win over a shorter name that is its prefix.
  return [...index.entries()].sort((x, y) => y[0].length - x[0].length);
}

/**
 * Replace bare `@name` with the canonical link `[@Name](mention://agent|member/<id>)` when `name` is a known
 * agent or member (case-insensitive; `type: "member"` on the entry selects the member link).
 * Left untouched: fenced and inline code, existing markdown links (already-linked mentions included), emails,
 * and npm scopes (`@scope/pkg`). A name that is not in the directory is reported in `unknown`.
 */
export function resolveMentions(text, entries) {
  const index = buildMentionIndex(entries);
  const resolved = [];
  const unknown = [];
  const parts = String(text).split(/(```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\))/);
  const out = parts.map((part, i) => {
    if (i % 2 === 1) return part;
    let result = "";
    let pos = 0;
    const at = /(^|[^\w[/@.`-])@(?=[A-Za-z])/g;
    let m;
    while ((m = at.exec(part)) !== null) {
      const start = m.index + m[1].length; // position of "@"
      const rest = part.slice(start + 1);
      const lower = rest.toLowerCase();
      const hit = index.find(([key]) => lower.startsWith(key) && !/^[\w-]/.test(rest.slice(key.length)));
      if (hit) {
        const [key, entry] = hit;
        if (!resolved.includes(entry.name)) resolved.push(entry.name);
        result += `${part.slice(pos, start)}[@${entry.name}](mention://${entry.type}/${entry.id})`;
        pos = start + 1 + key.length;
        at.lastIndex = pos;
        continue;
      }
      const token = /^[A-Za-z](?:[\w.-]*\w)?/.exec(rest)?.[0] ?? "";
      if (!token || rest[token.length] === "/") continue; // "@scope/pkg" is a package, not a person
      if (!unknown.includes(token)) unknown.push(token);
    }
    return result + part.slice(pos);
  });
  return { text: out.join(""), resolved, unknown };
}

export function getMembersCachePath(deps = {}) {
  return path.join(path.dirname(getAgentsCachePath(deps)), "multica-members.json");
}

function normalizeMembers(raw) {
  const list = Array.isArray(raw) ? raw : Array.isArray(raw?.members) ? raw.members : [];
  return list
    .map((m) => ({
      // A member is mentioned by its user id; the membership row id is only a fallback.
      id: String(m?.user_id ?? m?.user?.id ?? m?.id ?? ""),
      name: String(m?.name ?? m?.user?.name ?? m?.display_name ?? "").trim(),
    }))
    .filter((m) => m.id && m.name);
}

/** Workspace members (id, name), cached 24h next to the agents cache. */
export function loadMembers(deps = {}) {
  const nowMs = typeof deps.nowFn === "function" ? deps.nowFn() : Date.now();
  const cachePath = getMembersCachePath(deps);
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8"));
    const age = nowMs - Date.parse(parsed?.cached_at ?? "");
    if (Array.isArray(parsed?.members) && age >= 0 && age < AGENTS_CACHE_TTL_MS) return { cached: true, members: parsed.members };
  } catch {
    // Missing or corrupt cache: refresh.
  }
  const raw = runCli(["workspace", "member", "list", "--output", "json"], deps).stdout.trim();
  const members = normalizeMembers(raw ? JSON.parse(raw) : []);
  mkdirSync(path.dirname(cachePath), { recursive: true });
  writeFileSync(cachePath, JSON.stringify({ cached_at: new Date(nowMs).toISOString(), members }, null, 2) + "\n", "utf8");
  return { cached: false, members };
}

/**
 * Agents and members that can be mentioned. A list that cannot be loaded (no CLI, no network, a CLI
 * without `workspace member list`) is reported in `missing` instead of failing: the post only stops if a mention
 * then stays unresolved.
 */
export function loadMentionDirectory(deps = {}) {
  const entries = [];
  const missing = [];
  try {
    for (const a of loadAgents({ refresh: false }, deps).agents) entries.push({ ...a, type: "agent" });
  } catch {
    missing.push("agentes");
  }
  try {
    for (const m of loadMembers(deps).members) entries.push({ ...m, type: "member" });
  } catch {
    missing.push("miembros");
  }
  return { entries, missing };
}

function summarizeError(err) {
  const stderr = typeof err?.stderr === "string"
    ? err.stderr
    : Buffer.isBuffer(err?.stderr)
      ? err.stderr.toString("utf8")
      : "";
  const raw = stderr.trim() || (typeof err?.message === "string" ? err.message.trim() : String(err));
  const firstLines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 4).join(" | ");
  return firstLines.slice(0, 320) || "unknown CLI error";
}

function invokeBinary(execFileSyncFn, cliPath, args, cwd, env) {
  const lower = cliPath.toLowerCase();
  const baseOpts = {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 10 * 1024 * 1024,
  };
  const isScript = lower.endsWith(".mjs") || lower.endsWith(".cjs") || lower.endsWith(".js");
  const file = isScript ? process.execPath : cliPath;
  const argv = isScript ? [cliPath, ...args] : args;
  const shell = process.platform === "win32" && (lower.endsWith(".cmd") || lower.endsWith(".bat"));
  if (execFileSyncFn) {
    // Injected runner (tests): only stdout comes back.
    return { stdout: String(execFileSyncFn(file, argv, shell ? { ...baseOpts, shell: true } : baseOpts) ?? ""), stderr: "" };
  }
  // spawnSync keeps stderr on success too: the CLI prints its mention and routing notices there.
  const res = spawnSync(file, argv, { ...baseOpts, windowsHide: true, ...(shell ? { shell: true } : {}) });
  if (res.error || res.status !== 0) {
    const err = res.error ?? new Error(`exit ${res.status}`);
    err.status = res.status;
    err.stderr = res.stderr ?? "";
    throw err;
  }
  return { stdout: String(res.stdout ?? ""), stderr: String(res.stderr ?? "") };
}

/** Runs the Multica CLI (at most MAX_CLI_ATTEMPTS). @returns {{ stdout: string, stderr: string }} */
export function runCli(args, deps = {}) {
  const env = deps.env ?? process.env;
  const cwd = deps.cwd ?? process.cwd();
  const cliPath = deps.cliPath ?? resolveMulticaCli(env);
  const maxAttempts = Math.min(MAX_CLI_ATTEMPTS, Number(deps.maxAttempts) || MAX_CLI_ATTEMPTS);

  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return invokeBinary(deps.execFileSyncFn, cliPath, args, cwd, env);
    } catch (err) {
      lastErr = err;
    }
  }

  const exitCode = typeof lastErr?.status === "number" && lastErr.status !== 0 ? lastErr.status : 1;
  const wrapped = new Error(`multica ${args.slice(0, 3).join(" ")} failed after ${maxAttempts} attempts: ${summarizeError(lastErr)}`);
  wrapped.exitCode = exitCode;
  throw wrapped;
}

/** What the CLI says on stderr about mentions it left as plain text. */
export function parseCliNotices(output) {
  const text = String(output ?? "");
  const plain = [];
  for (const m of text.matchAll(/"@([^"\n]+)" is plain text and did not mention anyone/g)) {
    if (!plain.includes(m[1])) plain.push(m[1]);
  }
  return { plainMentions: plain };
}

/** Statuses of a `trigger_outcomes` entry that mean a run was arranged (or the input reached a running one). */
export const DELIVERED_TRIGGER_STATUSES = ["queued", "coalesced", "deferred", "steered"];

/**
 * Did the comment trigger an agent? Read from the JSON of `issue comment add --output json`, never from the
 * stderr wording (GOZS-1801: "triggered no agent" showed up although the mentioned agent was queued).
 * Each `trigger_outcomes` entry is `{ target_type, target_id, status, reason_code }`; `no_agent_route: true`
 * says the comment reached no agent. `triggered` is true only when some entry was delivered.
 * @returns {{ triggered: boolean, delivered: Array<object>, blocked: Array<object>, noAgentRoute: boolean, reported: boolean }}
 */
export function readTriggerOutcomes(rawStdout) {
  let parsed = null;
  try {
    parsed = JSON.parse(String(rawStdout ?? "").trim());
  } catch {
    parsed = null;
  }
  const source = parsed && typeof parsed === "object" ? parsed : {};
  const list = [source.trigger_outcomes, source.comment?.trigger_outcomes, source.data?.trigger_outcomes].find(Array.isArray);
  const outcomes = (list ?? [])
    .filter((o) => o && typeof o === "object")
    .map((o) => ({
      target_type: String(o.target_type ?? ""),
      target_id: String(o.target_id ?? ""),
      status: String(o.status ?? o.outcome ?? "").toLowerCase(),
      reason_code: String(o.reason_code ?? ""),
    }));
  const delivered = outcomes.filter((o) => DELIVERED_TRIGGER_STATUSES.includes(o.status));
  const blocked = outcomes.filter((o) => o.status === "blocked");
  const noAgentRoute = source.no_agent_route === true;
  return {
    triggered: delivered.length > 0,
    delivered,
    blocked,
    noAgentRoute,
    reported: Array.isArray(list) || noAgentRoute,
  };
}

function extractCommentId(rawStdout) {
  const trimmed = String(rawStdout ?? "").trim();
  if (!trimmed) return "";
  try {
    const parsed = JSON.parse(trimmed);
    const id = parsed?.id ?? parsed?.comment?.id ?? parsed?.data?.id;
    if (id) return String(id);
  } catch {
    const match = trimmed.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (match) return match[0];
  }
  return "";
}

export function main(argv = process.argv.slice(2), deps = {}) {
  const opts = parseArgs(argv);
  if (opts.help) {
    return { code: 0, stdout: printHelp(), stderr: "" };
  }

  if (!opts.issue) {
    return { code: 1, stdout: "", stderr: "Error: missing <ISSUE> argument. Run with --help." };
  }
  if (!opts.file) {
    return { code: 1, stdout: "", stderr: "Error: missing required --file <path> option. Run with --help." };
  }

  const cwd = deps.cwd ?? process.cwd();
  const env = deps.env ?? process.env;
  const resolvedFile = path.isAbsolute(opts.file) ? opts.file : path.resolve(cwd, opts.file);

  // Step 1: validate UTF-8 without BOM or U+FFFD before invoking the CLI.
  const body = validateCommentFile(resolvedFile);
  const warnings = [];

  // Step 1b: @name -> canonical mention link (agents and members, 24h caches). Nothing is published while a
  // mention stays unresolved: plain text notifies nobody and the handoff is lost without a trace.
  let text = body;
  let mentions = null;
  if (opts.mentions && !isOff(env.HARNESS_MULTICA_POST_MENTIONS) && /@[A-Za-z]/.test(body)) {
    const directory = loadMentionDirectory(deps);
    mentions = resolveMentions(body, directory.entries);
    text = mentions.text;
    if (mentions.unknown.length) {
      const names = mentions.unknown.map((n) => `@${n}`).join(", ");
      const known = directory.entries.map((e) => `@${e.name}`).join(", ") || "(ninguno)";
      const lacking = directory.missing.length
        ? ` No pude cargar la lista de ${directory.missing.join(" ni la de ")} (CLI de Multica ausente o sin red).`
        : "";
      if (!opts.allowPlainMentions) {
        const err = new Error(
          `no publiqué nada: ${names} no es un agente ni un miembro conocido, así que quedaría como texto y no avisaría a nadie.${lacking}\n` +
            `Nombres que puedo enlazar: ${known}.\n` +
            `Qué hacer: corregí el nombre en ${opts.file}; si no es una mención (un decorador, un paquete), ponelo entre \`comillas invertidas\`; ` +
            "si la lista está vieja, `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --agents --refresh`; " +
            "y si de verdad querés publicarlo como texto, repetí el comando con --allow-plain-mentions.",
        );
        err.exitCode = EXIT_UNRESOLVED_MENTION;
        throw err;
      }
      warnings.push(`aviso: ${names} se publica como texto (--allow-plain-mentions) y no notifica a nadie.${lacking}`);
    }
  }

  // Step 1c: the CLI only takes --content-file from inside the working directory. A file from elsewhere
  // (`../reply.md`, the workdir, a scratch dir) and a body with resolved mentions go through a staged copy here.
  const rel = path.relative(cwd, resolvedFile);
  const isExternal = rel.startsWith("..") || path.isAbsolute(rel);
  const stageExternal = isExternal && !opts.allowExternalFile && !isOff(env.HARNESS_MULTICA_POST_STAGE);
  let postFile = opts.file;
  let stagedFile = null;
  if (stageExternal) {
    postFile = `.multica-post-${process.pid}-${path.basename(resolvedFile)}`;
  } else if (text !== body) {
    postFile = opts.file.replace(/(\.[^./\\]+)?$/, ".mentions$1");
  }
  if (postFile !== opts.file) {
    stagedFile = path.isAbsolute(postFile) ? postFile : path.resolve(cwd, postFile);
    writeFileSync(stagedFile, text, "utf8");
  }

  // Step 2: post comment with --content-file.
  const commentArgs = ["issue", "comment", "add", opts.issue, "--content-file", postFile, "--output", "json"];
  if (opts.parent) commentArgs.push("--parent", opts.parent);
  if (opts.allowExternalFile) commentArgs.push("--allow-external-file");
  for (const attachment of opts.attachments) commentArgs.push("--attachment", attachment);

  let commentOut;
  try {
    commentOut = runCli(commentArgs, deps);
  } finally {
    if (stagedFile && existsSync(stagedFile)) unlinkSync(stagedFile);
  }
  const commentId = extractCommentId(commentOut.stdout);
  if (!commentId) {
    const err = new Error("Comment post succeeded without returning a comment ID; keeping local file.");
    err.exitCode = 1;
    throw err;
  }
  const notices = parseCliNotices(`${commentOut.stdout}\n${commentOut.stderr}`);
  const handoff = readTriggerOutcomes(commentOut.stdout);

  // Step 3: optionally update issue status in the same invocation.
  if (opts.status) {
    runCli(["issue", "status", opts.issue, opts.status], deps);
  }

  // Step 4: delete temp file only when all steps succeeded (unless --keep).
  let fileDeleted = false;
  if (!opts.keep) {
    unlinkSync(resolvedFile);
    fileDeleted = true;
  }

  // Step 5: what the CLI said about mentions and routing. A handoff nobody received is an error when it was expected.
  if (notices.plainMentions.length) {
    warnings.push(
      `aviso: la CLI dejó como texto ${notices.plainMentions.map((n) => `@${n}`).join(", ")} (no notificó a nadie). ` +
        "El enlace canónico es [@Nombre](mention://agent/<id>) o [@Nombre](mention://member/<id>).",
    );
  }
  let code = 0;
  if (!handoff.triggered) {
    const why = handoff.blocked.length
      ? `La CLI devolvió la mención bloqueada: ${handoff.blocked.map((o) => `${o.target_type || "agente"} ${o.target_id} (${o.reason_code || "sin motivo"})`).join(", ")}. ` +
        "Un destino bloqueado por sí mismo (archivado, sin runtime, no invocable) no se vuelve a mencionar: reportá el motivo; " +
        "si es `invocation_not_allowed`, revisá primero que el id sea del roster. "
      : handoff.reported
        ? ""
        : "La CLI no devolvió `trigger_outcomes`, así que no pude confirmar que se encolara una corrida. ";
    const fix =
      `${why}El comentario ${commentId} ya está publicado: no lo repitas. Para entregar el trabajo, respondé en ese hilo con una línea que mencione al agente que sigue: ` +
      `escribí \`@nombre-del-agente: <qué tiene que hacer>\` en ./handoff.md y corré ` +
      `\`node harness-kit/adapters/multica/scripts/multica-post.mjs ${opts.issue} --file ./handoff.md --parent ${commentId} --expect-handoff\` ` +
      "(nombres: `node harness-kit/adapters/multica/scripts/multica-ctx.mjs --agents`).";
    if (opts.expectHandoff && !isOff(env.HARNESS_MULTICA_POST_HANDOFF)) {
      code = EXIT_NO_HANDOFF;
      warnings.push(`error: esperabas un handoff (--expect-handoff) y el comentario no disparó a ningún agente. ${fix}`);
    } else if (opts.expectHandoff || handoff.blocked.length || handoff.noAgentRoute) {
      // Without --expect-handoff a plain note stays silent: only a blocked mention or no_agent_route is worth a warning.
      warnings.push(
        "aviso: el comentario no disparó a ningún agente. Si era un cierre o una nota, está bien. " +
          `Si era un handoff, se perdió. ${fix}`,
      );
    }
  }
  const stderr = warnings.join("\n");

  if (opts.json) {
    return {
      code,
      stdout: JSON.stringify({
        ok: code === 0,
        issue: opts.issue,
        comment_id: commentId,
        status: opts.status ?? null,
        file_deleted: fileDeleted,
        triggered_agent: handoff.triggered,
        ...(handoff.delivered.length ? { triggered: handoff.delivered.map((o) => ({ target_id: o.target_id, status: o.status })) } : {}),
        ...(handoff.blocked.length ? { blocked: handoff.blocked.map((o) => ({ target_id: o.target_id, reason_code: o.reason_code })) } : {}),
        ...(mentions ? { mentions: mentions.resolved, unknown_mentions: mentions.unknown } : {}),
        ...(notices.plainMentions.length ? { plain_mentions: notices.plainMentions } : {}),
      }),
      stderr,
    };
  }

  const parts = [`comment_id: ${commentId}`];
  if (opts.status) parts.push(`status: ${opts.status}`);
  parts.push(`file: ${fileDeleted ? "deleted" : "kept"}`);
  if (mentions) parts.push(`mentions: ${mentions.resolved.join(", ") || "none"}${mentions.unknown.length ? ` (unknown: ${mentions.unknown.join(", ")})` : ""}`);
  if (!handoff.triggered) parts.push("handoff: none");
  return { code, stdout: parts.join(" | "), stderr };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  try {
    const res = main(process.argv.slice(2));
    if (res.stdout) process.stdout.write(res.stdout + "\n");
    if (res.stderr) process.stderr.write(res.stderr + "\n");
    process.exit(res.code);
  } catch (err) {
    const code = typeof err?.exitCode === "number" && err.exitCode !== 0 ? err.exitCode : 1;
    process.stderr.write(`Error: ${err?.message ?? String(err)}\n`);
    process.exit(code);
  }
}

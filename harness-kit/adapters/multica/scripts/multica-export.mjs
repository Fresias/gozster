#!/usr/bin/env node
// Read-only Multica collector for harness-export: agent runs, transcripts, wakeups, issues and human-message counts of a window.
//
// Loaded by harness-kit/core/scripts/harness-export.mjs through `exportCollector` (see the contract there).
// Each section fails on its own; the CLI is only invoked with the read commands of COMMANDS below.

import { spawnSync } from "node:child_process";
import { PART_MAX_BYTES, clip, fenced, partName, redactDeep, redactText, splitParts, toCsv } from "../../../core/lib/export-utils.mjs";

// ---------------------------------------------------------------------------------------------------------------------
// Command table: the ONLY place where Multica CLI commands are defined.
// `verificado: false` = never run against the real CLI from this code (no CLI in the container that wrote it):
// the PM must try it on the host. Do not add flags here without seeing them work.
// ---------------------------------------------------------------------------------------------------------------------
/** `issue list` acepta --limit de 1 a 100: más issues se piden por páginas con --offset mientras `has_more`. */
export const ISSUE_LIST_PAGE = 100;
/** Tope de páginas: 5000 issues; si se alcanza, la exportación lo avisa en vez de seguir. */
export const ISSUE_LIST_MAX_PAGES = 50;
export const COMMANDS = {
  issueList: { args: (offset = 0) => ["issue", "list", "--output", "json", "--limit", String(ISSUE_LIST_PAGE), "--offset", String(offset)], verificado: true, nota: "la CLI acepta --limit de 1 a 100 y pagina con --offset mientras has_more" },
  issueGet: { args: (id) => ["issue", "get", id, "--output", "json"], verificado: true },
  issueComments: { args: (id) => ["issue", "comment", "list", id, "--output", "json"], verificado: false, nota: "visto solo con --roots-only --summary --compact, que recortan respuestas y menciones; acá va sin esos flags" },
  issueRuns: { args: (id) => ["issue", "runs", id, "--output", "json"], verificado: true },
  issueWakeups: { args: (id) => ["issue", "wakeup", "list", id, "--output", "json"], verificado: true },
  agentList: { args: () => ["agent", "list", "--output", "json"], verificado: true },
  agentTasks: { args: (agentId) => ["agent", "tasks", agentId, "--output", "json"], verificado: false, nota: "`multica agent tasks` visto en uso, pero no su forma exacta (¿id posicional?, ¿--output json?)" },
  runMessages: { args: (runId) => ["issue", "run-messages", runId, "--output", "json"], verificado: false, nota: "no visto en uso en este repo; es la fuente de las transcripciones" },
};
/**
 * `multica chat wakeup list` lista solo los wakeups de la conversación en curso y fuera de un chat sale con código 5
 * («this task is not a chat turn»). La exportación no es un turno de chat: no se llama y la parte de chats se omite.
 */
export const CHAT_WAKEUPS_OMITIDOS = "`multica chat wakeup list` solo lista los wakeups de la conversación en curso y fuera de un chat sale con código 5 (this task is not a chat turn); la exportación no corre en un chat, así que no se llama";
/** Read-only allowlist: anything else is refused before reaching the CLI. */
const READ_PREFIXES = ["issue list", "issue get", "issue comment list", "issue runs", "issue run-messages", "issue wakeup list", "agent list", "agent tasks"];

export const OUTPUT_MAX = 3000;
export const FAILED_OUTPUT_MAX = 20000;
const ERROR_MAX = 2000;
const ARCHIVOS = ["multica-corridas.csv", "agentes-transcripciones-parteNN.md", "multica-wakeups.json", "multica-issues.json", "multica-mensajes-humanos.json"];
const RUN_COLUMNS = [
  "id", "agente", "agente_id", "tipo", "estado", "issue", "creada", "inicio", "fin", "intento", "error", "modelo",
  "tokens_input", "tokens_output", "tokens_cache_read", "tokens_cache_write", "disparador", "disparador_id", "fuente",
];
const HUMAN_TYPES = new Set(["member", "user", "human", "person"]);

export function resolveCli(env = process.env) {
  const configured = typeof env.MULTICA_CLI_PATH === "string" ? env.MULTICA_CLI_PATH.trim() : "";
  return configured || "multica";
}

function defaultExec(command, args, options = {}) {
  const res = spawnSync(command, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 120_000, ...options });
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "", error: res.error || null };
}

function oneLine(text, max = 300) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

/** First non-empty value among dotted paths. */
export function pick(obj, ...paths) {
  for (const p of paths) {
    let v = obj;
    for (const key of p.split(".")) v = v && typeof v === "object" ? v[key] : undefined;
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
}

/** A CLI list may come bare or wrapped (`{ items: [...] }`, `{ runs: [...] }`, …). */
export function asList(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") {
    for (const key of ["items", "data", "results", "issues", "runs", "tasks", "comments", "wakeups", "messages", "agents"]) {
      if (Array.isArray(raw[key])) return raw[key];
    }
    const first = Object.values(raw).find(Array.isArray);
    if (first) return first;
  }
  return [];
}

function scalar(v) {
  if (v === null || v === undefined) return null;
  return typeof v === "object" ? (pick(v, "name", "identifier", "id") ?? JSON.stringify(v)) : v;
}

function ms(v) {
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function byDate(key) {
  return (a, b) => String(a[key] ?? "").localeCompare(String(b[key] ?? "")) || String(a.id ?? "").localeCompare(String(b.id ?? ""));
}

function createClient(ctx) {
  const env = ctx.env ?? process.env;
  const exec = ctx.exec ?? defaultExec;
  const cli = resolveCli(env);
  const cache = new Map();
  const comandos = [];
  return {
    comandos,
    /** Runs one read command (memoized, errors included) and returns the parsed JSON. */
    json(args) {
      const key = args.join("\u0000");
      if (!cache.has(key)) {
        let entry;
        try {
          entry = { value: run(args) };
        } catch (err) {
          entry = { error: err };
        }
        cache.set(key, entry);
      }
      const entry = cache.get(key);
      if (entry.error) throw entry.error;
      return entry.value;
    },
  };

  function run(args) {
    const line = args.join(" ");
    if (!READ_PREFIXES.some((p) => line === p || line.startsWith(`${p} `))) throw new Error(`comando no permitido (solo lectura): multica ${line}`);
    comandos.push(`multica ${line}`);
    const isScript = /\.(mjs|cjs|js)$/i.test(cli);
    const isCmdShim = process.platform === "win32" && /\.(cmd|bat)$/i.test(cli);
    const res = isScript
      ? exec(process.execPath, [cli, ...args], { cwd: ctx.repoRoot, env })
      : exec(cli, args, { cwd: ctx.repoRoot, env, ...(isCmdShim ? { shell: true } : {}) });
    if (res.error) throw new Error(`la CLI de Multica no se pudo ejecutar (${res.error.code || res.error.message}); MULTICA_CLI_PATH apunta al binario`);
    if (res.status !== 0) throw new Error(`multica ${args.slice(0, 3).join(" ")} terminó con código ${res.status}: ${oneLine(res.stderr || res.stdout)}`);
    const raw = String(res.stdout || "").trim();
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (err) {
      throw new Error(`multica ${args.slice(0, 3).join(" ")} no devolvió JSON: ${err.message}`);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Discovery: issues with activity, agents, runs
// ---------------------------------------------------------------------------------------------------------------------

function issueKey(issue) {
  return String(pick(issue, "identifier", "key", "id") ?? "");
}

/** Every issue `issue list` returns, page by page: --offset advances by the size of each page while `has_more`. */
function listIssues(client, warn) {
  const issues = [];
  let offset = 0;
  for (let page = 0; page < ISSUE_LIST_MAX_PAGES; page++) {
    const raw = client.json(COMMANDS.issueList.args(offset));
    const batch = asList(raw);
    issues.push(...batch);
    // Sin has_more (respuesta en array), una página llena puede tener más detrás.
    const more = raw && !Array.isArray(raw) && typeof raw.has_more === "boolean" ? raw.has_more : batch.length >= ISSUE_LIST_PAGE;
    if (!more || batch.length === 0) return issues;
    offset += batch.length;
  }
  warn(`issue list: se cortó en ${ISSUE_LIST_MAX_PAGES} páginas (${issues.length} issues) y la CLI decía que había más: puede haber issues con actividad que no entraron.`);
  return issues;
}

/** Issues touched since `since` that already existed before `until`, plus the ones the local telemetry names. */
function discoverIssues(client, ctx, warn) {
  const ids = new Set();
  for (const issue of listIssues(client, warn)) {
    const updated = ms(pick(issue, "updated_at", "updatedAt"));
    const created = ms(pick(issue, "created_at", "createdAt"));
    if ((updated === null || updated >= ctx.sinceMs) && (created === null || created < ctx.untilMs) && issueKey(issue)) ids.add(issueKey(issue));
  }
  for (const row of [...(ctx.gateRuns || []), ...(ctx.eventos || [])]) {
    if (typeof row?.issue === "string" && /^[A-Z][A-Z0-9]*-\d+$/.test(row.issue)) ids.add(row.issue);
  }
  return [...ids].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}

function runInWindow(run, ctx) {
  const created = ms(run.creada) ?? ms(run.inicio);
  const last = ms(run.fin) ?? ms(run.inicio) ?? ms(run.creada);
  if (created === null || last === null) return true;
  return created < ctx.untilMs && last >= ctx.sinceMs;
}

function triggerOf(raw) {
  const explicit = pick(raw, "trigger_type", "trigger.type", "trigger", "triggered_by", "trigger_source", "source");
  const idFields = [
    ["trigger_id", null], ["trigger.id", null], ["trigger_comment_id", "comentario"], ["comment_id", "comentario"], ["wakeup_id", "wakeup"],
    ["chat_message_id", "mensaje"], ["message_id", "mensaje"], ["source_id", null],
  ];
  let id = null;
  let inferred = null;
  for (const [field, kind] of idFields) {
    const v = pick(raw, field);
    if (v !== null) {
      id = v;
      inferred = kind;
      break;
    }
  }
  return { disparador: typeof explicit === "string" ? explicit : explicit !== null ? JSON.stringify(explicit) : (inferred ?? ""), disparador_id: id === null ? "" : String(scalar(id)) };
}

function normalizeRun(raw, { issue, agents, fuente, ctx }) {
  const agentId = pick(raw, "agent_id", "agent.id", "assignee_id");
  const error = pick(raw, "error", "error_message", "failure_reason");
  return {
    id: String(pick(raw, "id", "task_id", "run_id") ?? ""),
    agente: scalar(pick(raw, "agent_name", "agent.name")) ?? agents.get(String(agentId)) ?? "",
    agente_id: agentId === null ? "" : String(agentId),
    tipo: scalar(pick(raw, "type", "kind", "task_type")) ?? "",
    estado: scalar(pick(raw, "status", "state")) ?? "",
    issue: String(scalar(pick(raw, "issue_identifier", "issue.identifier", "issue_key")) ?? issue ?? scalar(pick(raw, "issue_id")) ?? ""),
    creada: pick(raw, "created_at", "createdAt") ?? "",
    inicio: pick(raw, "started_at", "startedAt", "dispatched_at") ?? "",
    fin: pick(raw, "completed_at", "finished_at", "ended_at", "completedAt") ?? "",
    intento: pick(raw, "attempt", "attempts", "retry_count") ?? "",
    error: error === null ? "" : clip(redactText(typeof error === "string" ? error : JSON.stringify(error), ctx.repoRoot), ERROR_MAX),
    modelo: scalar(pick(raw, "model", "usage.model")) ?? "",
    tokens_input: pick(raw, "usage.input_tokens", "input_tokens", "tokens.input") ?? "",
    tokens_output: pick(raw, "usage.output_tokens", "output_tokens", "tokens.output") ?? "",
    tokens_cache_read: pick(raw, "usage.cache_read_tokens", "usage.cache_read_input_tokens", "cache_read_tokens", "tokens.cache_read") ?? "",
    tokens_cache_write: pick(raw, "usage.cache_write_tokens", "usage.cache_creation_input_tokens", "cache_write_tokens", "tokens.cache_write") ?? "",
    ...triggerOf(raw),
    fuente,
  };
}

/** Runs of the window from `issue runs` (per issue) and `agent tasks` (per agent), merged by id. */
function collectRuns(client, ctx, issueIds, warn) {
  const agents = new Map();
  let agentRows = [];
  try {
    agentRows = asList(client.json(COMMANDS.agentList.args()));
    for (const a of agentRows) agents.set(String(pick(a, "id")), String(pick(a, "name") ?? ""));
  } catch (err) {
    warn(`agent list: ${oneLine(redactText(err.message, ctx.repoRoot))} (las corridas salen sin nombre de agente y sin las de chat).`);
  }
  const byId = new Map();
  const rawKeys = new Set();
  let failures = 0;
  let sources = 0;
  const add = (items, meta) => {
    for (const raw of items) {
      if (!raw || typeof raw !== "object") continue;
      for (const k of Object.keys(raw)) rawKeys.add(k);
      const run = normalizeRun(raw, { ...meta, agents, ctx });
      if (!run.id) continue;
      const prev = byId.get(run.id);
      if (!prev) byId.set(run.id, run);
      else for (const [k, v] of Object.entries(run)) if (prev[k] === "" && v !== "") prev[k] = v;
    }
  };
  const attempt = (label, fn) => {
    sources++;
    try {
      fn();
    } catch (err) {
      failures++;
      warn(`${label}: ${oneLine(redactText(err.message, ctx.repoRoot))}`);
    }
  };
  for (const id of issueIds) attempt(`issue runs ${id}`, () => add(asList(client.json(COMMANDS.issueRuns.args(id))), { issue: id, fuente: "issue-runs" }));
  for (const a of agentRows) {
    const agentId = String(pick(a, "id") ?? "");
    if (agentId) attempt(`agent tasks ${agentId}`, () => add(asList(client.json(COMMANDS.agentTasks.args(agentId))), { issue: null, fuente: "agent-tasks" }));
  }
  if (sources > 0 && failures === sources) throw new Error("ninguna fuente de corridas respondió (issue runs / agent tasks)");
  const runs = [...byId.values()].filter((r) => runInWindow(r, ctx)).sort(byDate("creada"));
  return { runs, rawKeys: [...rawKeys].sort(), parcial: failures > 0 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------------------------------------------------

function messageFailed(m) {
  if (m.is_error === true || m.error === true || m.failed === true) return true;
  if (typeof m.exit_code === "number" && m.exit_code !== 0) return true;
  return /error|fail/i.test(String(pick(m, "status", "state") ?? "")) || /error/i.test(String(pick(m, "type", "kind") ?? ""));
}

function textOf(v) {
  if (v === null || v === undefined) return "";
  return typeof v === "string" ? v : JSON.stringify(v, null, 2);
}

/** Markdown chunks of one run: a header and one block per message (tool called and its output). */
export function transcriptChunks(run, messages, repoRoot = "") {
  const head = [`## Corrida ${run.id} — ${run.agente || "(agente desconocido)"} — ${run.issue || "sin issue"}`, "", `Estado \`${run.estado}\` · tipo \`${run.tipo}\` · creada \`${run.creada}\` · ${messages.length} mensaje(s)`, "", ""].join("\n");
  const chunks = [head];
  messages.forEach((m, i) => {
    const failed = messageFailed(m);
    const tool = scalar(pick(m, "tool", "tool_name", "name"));
    const tipo = scalar(pick(m, "type", "kind", "role")) ?? "mensaje";
    const input = textOf(pick(m, "input", "tool_input", "arguments", "args"));
    const output = textOf(pick(m, "output", "result", "content", "text", "message"));
    const lines = [`### ${run.id} · ${pick(m, "seq", "sequence", "index") ?? i + 1} · ${tipo}${tool ? ` · \`${tool}\`` : ""}${failed ? " · FALLÓ" : ""}`, ""];
    if (input) lines.push("Entrada:", "", fenced(clip(redactText(input, repoRoot), OUTPUT_MAX), "text"));
    if (output) lines.push("Salida:", "", fenced(clip(redactText(output, repoRoot), failed ? FAILED_OUTPUT_MAX : OUTPUT_MAX), "text"));
    chunks.push(`${lines.join("\n")}\n`);
  });
  return chunks;
}

function transcriptsSection(client, ctx, runs, out) {
  const chunks = [];
  const errors = [];
  let withMessages = 0;
  for (const run of runs) {
    try {
      const messages = asList(client.json(COMMANDS.runMessages.args(run.id)));
      withMessages++;
      chunks.push(...transcriptChunks(run, messages, ctx.repoRoot));
    } catch (err) {
      errors.push(`${run.id}: ${oneLine(redactText(err.message, ctx.repoRoot))}`);
    }
  }
  if (!runs.length) return out.omit("agentes-transcripciones", "no hay corridas de agente en la ventana");
  if (!withMessages) return out.omit("agentes-transcripciones", `ninguna corrida devolvió mensajes: ${errors[0]}`);
  const title = `# Transcripciones de agentes\n\nVentana: \`${ctx.since}\` → \`${ctx.until}\` · salidas recortadas a ${OUTPUT_MAX} caracteres (${FAILED_OUTPUT_MAX} en pasos fallidos).\n\n`;
  const parts = splitParts(chunks, PART_MAX_BYTES - Buffer.byteLength(title, "utf8"));
  const names = parts.map((part, i) =>
    out.file(partName("agentes-transcripciones", i, "md"), title + part.content, part.count, "Por corrida de agente: herramienta llamada y salida, recortada (registros = cabeceras de corrida + mensajes)."),
  );
  out.section("agentes-transcripciones", errors.length ? "parcial" : "generada", names, errors.length ? `${errors.length} corrida(s) sin transcripción: ${errors.slice(0, 5).join(" · ")}` : undefined);
}

function normalizeWakeup(raw, origen, issue, repoRoot) {
  const status = scalar(pick(raw, "status", "state"));
  const flag = pick(raw, "active", "enabled", "is_active");
  return {
    origen,
    issue: issue ?? scalar(pick(raw, "issue_identifier", "issue_id")),
    chat: origen === "chat" ? scalar(pick(raw, "chat_session_id", "chat_id", "session_id")) : null,
    id: String(pick(raw, "id") ?? ""),
    modo: scalar(pick(raw, "mode", "kind", "type", "condition")),
    creado_por: scalar(pick(raw, "created_by.name", "created_by_name", "creator.name", "created_by", "creator_id")),
    creado_por_tipo: scalar(pick(raw, "created_by.type", "created_by_type", "creator_type")),
    creado: pick(raw, "created_at", "createdAt"),
    proximo_disparo: pick(raw, "next_fire_at", "next_run_at", "next_trigger_at", "fire_at", "scheduled_at"),
    ultimo_disparo: pick(raw, "last_fired_at", "last_run_at", "last_triggered_at", "fired_at"),
    estado: status,
    activo: typeof flag === "boolean" ? flag : status === null ? null : !/cancel|disabled|done|fired|expired|complete/i.test(String(status)),
    crudo: redactDeep(raw, repoRoot),
  };
}

function wakeupsSection(client, ctx, issueIds, out) {
  const wakeups = [];
  const errors = [];
  let ok = 0;
  for (const id of issueIds) {
    try {
      for (const w of asList(client.json(COMMANDS.issueWakeups.args(id)))) wakeups.push(normalizeWakeup(w, "issue", id, ctx.repoRoot));
      ok++;
    } catch (err) {
      errors.push(`issue ${id}: ${oneLine(redactText(err.message, ctx.repoRoot))}`);
    }
  }
  const chats = { estado: "omitida", motivo: CHAT_WAKEUPS_OMITIDOS };
  if (issueIds.length && !ok) throw new Error(errors[0]);
  wakeups.sort((a, b) => String(a.creado ?? "").localeCompare(String(b.creado ?? "")) || a.id.localeCompare(b.id));
  const body = { ventana: { since: ctx.since, until: ctx.until }, alcance: "todos los wakeups que la CLI lista para las issues con actividad (no se filtran por fecha); los de chat no", chats, wakeups };
  const name = out.file("multica-wakeups.json", `${JSON.stringify(body, null, 2)}\n`, wakeups.length, "Wakeups de las issues de la ventana: modo, creador, disparos y si está activo.");
  out.section("multica-wakeups", errors.length ? "parcial" : "generada", [name], errors.length ? errors.slice(0, 5).join(" · ") : undefined);
}

/** Mentions of a comment: `[@name](mention://<type>/<id>)` links plus a `mentions` array when the CLI gives one. */
export function mentionsOf(comment) {
  const found = [];
  const text = String(pick(comment, "content", "body", "text") ?? "");
  for (const m of text.matchAll(/\[@?([^\]]*)\]\(mention:\/\/([a-z_]+)\/([^)\s]+)\)/gi)) found.push({ tipo: m[2], id: m[3], nombre: m[1] });
  for (const m of Array.isArray(comment.mentions) ? comment.mentions : []) {
    const entry = typeof m === "object" && m ? { tipo: scalar(pick(m, "type", "kind")), id: String(pick(m, "id") ?? ""), nombre: scalar(pick(m, "name")) } : { tipo: null, id: String(m), nombre: null };
    if (!found.some((f) => f.id === entry.id)) found.push(entry);
  }
  return found;
}

function authorType(comment) {
  const t = scalar(pick(comment, "author_type", "author.type", "actor_type", "user_type"));
  return t === null ? null : String(t).toLowerCase();
}

/** Status changes agents made through the CLI, as recorded by the guard (`multica issue status <ID> <estado>`). */
function statusChangesFromTelemetry(ctx) {
  const changes = [];
  for (const ev of ctx.eventos || []) {
    if (ev?.phase !== "pre" || ev.decision === "block" || typeof ev.cmd !== "string") continue;
    for (const m of ev.cmd.matchAll(/\bmultica(?:\.exe)?["']?\s+issue\s+status\s+["']?([\w-]+)["']?\s+["']?([\w-]+)/g)) {
      changes.push({ issue: m[1], fecha: ev.ts, tipo: "estado", a: m[2], autor: ev.session ?? null, autor_tipo: "agent", runtime: ev.runtime ?? null, modelo: ev.model ?? null, fuente: "telemetria-guard" });
    }
  }
  return changes;
}

function commentEntries(client, id, repoRoot) {
  return asList(client.json(COMMANDS.issueComments.args(id))).map((c) => ({
    fecha: pick(c, "created_at", "createdAt"),
    tipo: "comentario",
    id: String(pick(c, "id") ?? ""),
    padre: scalar(pick(c, "parent_id", "parent")),
    autor: redactText(String(scalar(pick(c, "author_name", "author.name", "author", "author_id")) ?? ""), repoRoot) || null,
    autor_tipo: authorType(c),
    menciona: mentionsOf(c),
    largo: String(pick(c, "content", "body", "text") ?? "").length,
  }));
}

function issuesSection(client, ctx, issueIds, out) {
  const telemetry = statusChangesFromTelemetry(ctx);
  const issues = [];
  const errors = [];
  for (const id of issueIds) {
    let raw;
    try {
      raw = client.json(COMMANDS.issueGet.args(id)) ?? {};
    } catch (err) {
      errors.push(`${id}: ${oneLine(redactText(err.message, ctx.repoRoot))}`);
      continue;
    }
    const uuid = String(pick(raw, "id") ?? "");
    const timeline = [];
    for (const key of ["timeline", "activities", "history", "status_history", "events"]) {
      for (const e of Array.isArray(raw[key]) ? raw[key] : []) {
        const to = scalar(pick(e, "to", "to_status", "new_status", "status"));
        if (to === null) continue;
        timeline.push({ fecha: pick(e, "created_at", "at", "ts", "changed_at"), tipo: "estado", de: scalar(pick(e, "from", "from_status", "old_status")), a: to, autor: scalar(pick(e, "actor_name", "actor.name", "actor", "actor_id")), autor_tipo: scalar(pick(e, "actor_type", "actor.type")), fuente: `issue-get:${key}` });
      }
    }
    for (const { issue, ...change } of telemetry) if (issue === id || (uuid && issue === uuid)) timeline.push(change);
    let comentarios = { estado: "generada" };
    try {
      timeline.push(...commentEntries(client, id, ctx.repoRoot));
    } catch (err) {
      comentarios = { estado: "omitida", motivo: oneLine(redactText(err.message, ctx.repoRoot)) };
      errors.push(`${id} (comentarios): ${comentarios.motivo}`);
    }
    timeline.sort((a, b) => String(a.fecha ?? "").localeCompare(String(b.fecha ?? "")));
    issues.push({
      id,
      uuid: uuid || null,
      titulo: redactText(String(pick(raw, "title") ?? ""), ctx.repoRoot),
      estado: scalar(pick(raw, "status", "state")),
      prioridad: scalar(pick(raw, "priority")),
      asignado: scalar(pick(raw, "assignee_name", "assignee.name", "assignee", "assignee_id")),
      asignado_tipo: scalar(pick(raw, "assignee_type", "assignee.type")),
      creador: scalar(pick(raw, "creator_name", "creator.name", "creator", "creator_id")),
      creador_tipo: scalar(pick(raw, "creator_type", "creator.type")),
      padre: scalar(pick(raw, "parent_identifier", "parent_issue_id", "parent_id")),
      creada: pick(raw, "created_at", "createdAt"),
      actualizada: pick(raw, "updated_at", "updatedAt"),
      descripcion: redactText(String(pick(raw, "description") ?? ""), ctx.repoRoot),
      comentarios,
      linea_de_tiempo: timeline,
    });
  }
  if (issueIds.length && !issues.length) throw new Error(errors[0]);
  const body = {
    ventana: { since: ctx.since, until: ctx.until },
    cambios_de_estado: "los que trae `issue get` (si trae historial) y los que los agentes hicieron por CLI según la telemetría del guard; los hechos desde la interfaz no quedan registrados acá",
    issues,
  };
  const name = out.file("multica-issues.json", `${JSON.stringify(body, null, 2)}\n`, issues.length, "Por issue con actividad: descripción completa y línea de tiempo de estados y comentarios (sin texto de comentarios).");
  out.section("multica-issues", errors.length ? "parcial" : "generada", [name], errors.length ? errors.slice(0, 5).join(" · ") : undefined);
}

function humanMessagesSection(client, ctx, issueIds, out) {
  const rows = [];
  const errors = [];
  let total = 0;
  let unknownAuthor = 0;
  for (const id of issueIds) {
    try {
      const entries = commentEntries(client, id, ctx.repoRoot);
      unknownAuthor += entries.filter((e) => e.autor_tipo === null).length;
      const fechas = entries.filter((e) => HUMAN_TYPES.has(e.autor_tipo)).map((e) => e.fecha).filter((f) => {
        const t = ms(f);
        return t !== null && t >= ctx.sinceMs && t < ctx.untilMs;
      }).sort();
      total += fechas.length;
      if (fechas.length) rows.push({ issue: id, cantidad: fechas.length, fechas });
    } catch (err) {
      errors.push(`${id}: ${oneLine(redactText(err.message, ctx.repoRoot))}`);
    }
  }
  if (issueIds.length && errors.length === issueIds.length) throw new Error(errors[0]);
  const body = {
    ventana: { since: ctx.since, until: ctx.until },
    total,
    issues: rows,
    comentarios_sin_tipo_de_autor: unknownAuthor,
    chats: { estado: "omitida", motivo: "no hay un comando conocido de la CLI para listar mensajes de chat; solo se cuentan comentarios de personas en issues" },
  };
  const name = out.file("multica-mensajes-humanos.json", `${JSON.stringify(body, null, 2)}\n`, total, "Cantidad y fecha de los mensajes de personas en issues (sin texto).");
  out.section("multica-mensajes-humanos", "parcial", [name], ["mensajes de chat no cubiertos (sin comando conocido)", ...errors.slice(0, 5)].join(" · "));
}

// ---------------------------------------------------------------------------------------------------------------------
// Collector
// ---------------------------------------------------------------------------------------------------------------------

function plan() {
  const each = { issueGet: "<ISSUE>", issueComments: "<ISSUE>", issueRuns: "<ISSUE>", issueWakeups: "<ISSUE>", agentTasks: "<AGENTE>", runMessages: "<CORRIDA>" };
  const scope = { "<ISSUE>": "una vez por issue con actividad", "<AGENTE>": "una vez por agente", "<CORRIDA>": "una vez por corrida de la ventana" };
  const order = ["issueList", "agentList", "issueGet", "issueComments", "issueRuns", "agentTasks", "runMessages", "issueWakeups"];
  return order.map((key) => {
    const cmd = COMMANDS[key];
    const paginado = key === "issueList" && `páginas de ${ISSUE_LIST_PAGE}: --offset avanza mientras has_more`;
    const tags = [paginado, each[key] && scope[each[key]], !cmd.verificado && "SIN VERIFICAR contra la CLI real"].filter(Boolean).join("; ");
    return `multica ${cmd.args(each[key]).join(" ")}${tags ? `   # ${tags}` : ""}`;
  });
}

function collect(ctx) {
  const client = createClient(ctx);
  const archivos = [];
  const secciones = [];
  const notas = [];
  const out = {
    file(nombre, contenido, registros, descripcion) {
      archivos.push({ nombre, contenido, registros, descripcion });
      return nombre;
    },
    section(id, estado, files = [], motivo) {
      secciones.push({ id, estado, archivos: files, ...(motivo ? { motivo } : {}) });
    },
    omit(id, motivo) {
      out.section(id, "omitida", [], motivo);
    },
  };
  const guarded = (id, fn) => {
    try {
      return fn();
    } catch (err) {
      out.omit(id, oneLine(redactText(err?.message || String(err), ctx.repoRoot), 400));
      return null;
    }
  };

  let issueIds = [];
  try {
    issueIds = discoverIssues(client, ctx, (w) => notas.push(`multica: ${w}`));
  } catch (err) {
    const motivo = oneLine(redactText(err.message, ctx.repoRoot), 400);
    for (const id of ["multica-corridas", "agentes-transcripciones", "multica-wakeups", "multica-issues", "multica-mensajes-humanos"]) out.omit(id, `no se pudo listar las issues de la ventana: ${motivo}`);
    return { archivos, secciones, comandos: client.comandos, notas, redaccion: REDACCION };
  }

  const runs = guarded("multica-corridas", () => {
    const warnings = [];
    const res = collectRuns(client, ctx, issueIds, (w) => warnings.push(w));
    const sinDisparador = res.runs.filter((r) => !r.disparador && !r.disparador_id).length;
    const name = out.file("multica-corridas.csv", toCsv(RUN_COLUMNS, res.runs), res.runs.length, "Una fila por corrida de agente en la ventana, con tokens y qué la disparó (si la CLI lo expone).");
    out.section("multica-corridas", res.parcial ? "parcial" : "generada", [name], res.parcial ? warnings.slice(0, 5).join(" · ") : undefined);
    notas.push(`multica-corridas: campos crudos vistos en las corridas de la CLI: ${res.rawKeys.join(", ") || "(ninguno)"}.`);
    if (sinDisparador) notas.push(`multica-corridas: ${sinDisparador} de ${res.runs.length} corrida(s) sin disparador: la CLI no lo expuso en ningún campo conocido (revisar los campos crudos de la nota anterior).`);
    return res.runs;
  });
  if (runs) guarded("agentes-transcripciones", () => transcriptsSection(client, ctx, runs, out));
  else out.omit("agentes-transcripciones", "depende de multica-corridas, que no se generó");
  guarded("multica-wakeups", () => wakeupsSection(client, ctx, issueIds, out));
  notas.push(`multica-wakeups: sin wakeups de chat: ${CHAT_WAKEUPS_OMITIDOS}.`);
  guarded("multica-issues", () => issuesSection(client, ctx, issueIds, out));
  guarded("multica-mensajes-humanos", () => humanMessagesSection(client, ctx, issueIds, out));

  const sinVerificar = Object.values(COMMANDS).filter((c) => !c.verificado).map((c) => `\`multica ${c.args("<ID>").join(" ")}\``);
  notas.push(`multica: comandos sin verificar contra la CLI real: ${sinVerificar.join(", ")}.`);
  return { archivos, secciones, comandos: client.comandos, notas, redaccion: REDACCION };
}

const REDACCION = [
  "Orquestador (Multica): descripciones de issues, errores de corridas y entradas y salidas de las transcripciones pasan por los mismos redactores (tokens, claves, rutas locales, contraseñas → `[REDACTADO]`). Las salidas se recortan a 3000 caracteres (20000 en pasos fallidos).",
  "Orquestador (Multica): los comentarios y mensajes de personas van sin texto (solo autor, tipo de autor, fecha, menciones y largo). Quedan nombres de agentes y de miembros, y el texto completo de las descripciones de las issues.",
];

export const exportCollector = { id: "multica", titulo: "Multica", archivos: ARCHIVOS, plan, collect };

// Replay corpus for harness-bench (level 0: deterministic, no tokens). Pure functions, no I/O.
//
// A corpus is JSONL, one tool call per line:
//   { id, src, tool, kind, runtime, cmd | path, session, agent?, ts, cwd?, decision?, rule?, observed?, rewrite?,
//     cut?, cut_reason?, start?, limit?, bounded? }
//   id         stable key of the call (sha1 of session|ts|tool|cmd-or-path, 12 hex; `#n` on repeats): replay results
//              of two trees are joined by it
//   src        "events" (guard telemetry) | "transcripts" (harness-export package)
//   kind       "shell" (`cmd`) | "read" | "write" (`path`): the kinds the guard evaluates and a corpus can rebuild.
//              Searches are left out (their telemetry `cmd` joins pattern and path and cannot be split back)
//   decision   what really happened: "block" | "observe" | "allow"; absent when unknown
//   rule       rule of the real block / observe hit / rewrite (null when none); absent when unknown
//   cut        true when the command did not arrive whole: cut to the telemetry limit ("length"), a data heredoc
//              compacted to a placeholder ("heredoc"), or a transcript input clipped by the exporter ("clipped")
import { createHash } from "node:crypto";

export const CORPUS_KINDS = Object.freeze(["shell", "read", "write"]);
/** Same bound the guard applies to `cmd` (telemetry.mjs CMD_MAX): used only when an event has no `cmdLen`. */
const EVENT_CMD_MAX = 1000;
const HEREDOC_MARK = "‹heredoc:";
const CLIP_MARK_RE = /\n?\[… recortado: \d+ caracteres omitidos\]\s*$/;
/** What the guard prints on a block (guard-cli.mjs): `Blocked by <hook>: [<rule>] <reason>`. */
export const BLOCK_RE = /Blocked by \S*guard\S*: \[([A-Za-z0-9][\w.-]*)\]/;

const TOOL_TABLE = Object.freeze({
  Bash: ["shell", "claude-code"],
  PowerShell: ["shell", "claude-code"],
  Read: ["read", "claude-code"],
  Write: ["write", "claude-code"],
  Edit: ["write", "claude-code"],
  NotebookEdit: ["write", "claude-code"],
  run_command: ["shell", "antigravity"],
  view_file: ["read", "antigravity"],
  write_to_file: ["write", "antigravity"],
  replace_file_content: ["write", "antigravity"],
  multi_replace_file_content: ["write", "antigravity"],
  bash: ["shell", "opencode"],
  read: ["read", "opencode"],
  write: ["write", "opencode"],
  edit: ["write", "opencode"],
  apply_patch: ["write", "opencode"],
  run_shell_command: ["shell", "gemini-cli"],
  read_file: ["read", "gemini-cli"],
  write_file: ["write", "gemini-cli"],
  replace: ["write", "gemini-cli"],
});

/** `{ kind, runtime }` of a tool name, or null when the guard does not evaluate that tool. */
export function toolInfo(tool) {
  const hit = TOOL_TABLE[String(tool || "")];
  return hit ? { kind: hit[0], runtime: hit[1] } : null;
}

function callKey(call) {
  return createHash("sha1")
    .update([call.session || "", call.ts || "", call.tool || "", call.kind === "shell" ? call.cmd || "" : call.path || ""].join("|"))
    .digest("hex")
    .slice(0, 12);
}

/** Assigns `id` to every call (in place): the key, with `#n` from the second identical call on. */
export function assignIds(calls) {
  const seen = new Map();
  for (const call of calls) {
    const key = callKey(call);
    const n = (seen.get(key) || 0) + 1;
    seen.set(key, n);
    call.id = n === 1 ? key : `${key}#${n}`;
  }
  return calls;
}

function windowOf(options = {}) {
  const since = options.since ? Date.parse(options.since) : null;
  const until = options.until ? Date.parse(options.until) : null;
  if (options.since && !Number.isFinite(since)) throw new Error(`--since no es una fecha: ${options.since}`);
  if (options.until && !Number.isFinite(until)) throw new Error(`--until no es una fecha: ${options.until}`);
  return (ts) => {
    if (since === null && until === null) return true;
    const t = Date.parse(ts);
    if (!Number.isFinite(t)) return false;
    return (since === null || t >= since) && (until === null || t < until);
  };
}

function parseJsonl(text) {
  const rows = [];
  let malformed = 0;
  for (const line of String(text || "").split("\n")) {
    const raw = line.trim();
    if (!raw) continue;
    try {
      rows.push(JSON.parse(raw));
    } catch {
      malformed++;
    }
  }
  return { rows, malformed };
}

/**
 * Corpus from guard telemetry (`events.jsonl`): the `phase: "pre"` events of the guarded kinds.
 * `cmd` is already sanitized by the guard (paths relativized, secrets redacted) and cut to 1000 characters.
 * @param {string} text
 * @param {{ since?: string, until?: string }} [options]
 * @returns {{ calls: object[], skipped: Record<string, number> }}
 */
export function corpusFromEvents(text, options = {}) {
  const inWindow = windowOf(options);
  const { rows, malformed } = parseJsonl(text);
  const skipped = { malformed, not_pre: 0, kind: 0, empty: 0, window: 0 };
  const calls = [];
  for (const e of rows) {
    if (!e || typeof e !== "object" || e.phase !== "pre") {
      skipped.not_pre++;
      continue;
    }
    if (!CORPUS_KINDS.includes(e.kind)) {
      skipped.kind++;
      continue;
    }
    const body = typeof e.cmd === "string" ? e.cmd : "";
    if (!body || e.norepo === true) {
      skipped.empty++;
      continue;
    }
    if (!inWindow(e.ts)) {
      skipped.window++;
      continue;
    }
    const call = { src: "events", tool: String(e.tool || ""), kind: e.kind, runtime: String(e.runtime || "claude-code") };
    if (e.kind === "shell") call.cmd = body;
    else call.path = body;
    call.session = String(e.session || "unknown");
    if (e.agent) call.agent = String(e.agent);
    call.ts = String(e.ts || "");
    if (e.cwd) call.cwd = String(e.cwd);
    if (e.decision === "block" || e.decision === "observe" || e.decision === "allow") {
      call.decision = e.decision;
      call.rule = e.rule || null;
    }
    if (Array.isArray(e.observed) && e.observed.length) call.observed = e.observed.map(String);
    if (e.rewrite === true) call.rewrite = true;
    if (e.kind === "shell") {
      const tooLong = typeof e.cmdLen === "number" ? e.cmdLen > body.length : body.length >= EVENT_CMD_MAX;
      if (tooLong) Object.assign(call, { cut: true, cut_reason: "length" });
      else if (body.includes(HEREDOC_MARK)) Object.assign(call, { cut: true, cut_reason: "heredoc" });
    }
    if (e.kind === "read") {
      if (typeof e.start === "number") call.start = e.start;
      if (typeof e.limit === "number") call.limit = e.limit;
      if (typeof e.bounded === "boolean") call.bounded = e.bounded;
    }
    calls.push(call);
  }
  return { calls, skipped };
}

/** Recovers a JSON string field from a clipped (unparseable) JSON text. */
function fieldFromClippedJson(text, names) {
  for (const name of names) {
    const m = new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`).exec(text);
    if (!m) continue;
    let body = m[1];
    for (let i = 0; i < 6; i++) {
      try {
        return JSON.parse(`"${body}"`);
      } catch {
        body = body.slice(0, -1);
      }
    }
    return m[1];
  }
  return "";
}

function inputOf(tool, kind, rawInput) {
  let text = String(rawInput || "");
  let cut = false;
  if (CLIP_MARK_RE.test(text)) {
    text = text.replace(CLIP_MARK_RE, "");
    cut = true;
  }
  let obj = null;
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object") obj = parsed;
  } catch {}
  const cmdNames = ["command", "CommandLine", "cmd"];
  const pathNames = ["file_path", "filePath", "absolute_path", "AbsolutePath", "TargetFile", "notebook_path", "Path", "path"];
  const names = kind === "shell" ? cmdNames : pathNames;
  let value = "";
  if (obj) value = String(names.map((n) => obj[n]).find((v) => typeof v === "string" && v) || "");
  else if (/^\s*\{/.test(text)) value = fieldFromClippedJson(text, names);
  else if (kind === "shell") value = text.trim();
  const out = { value, cut };
  if (obj && kind === "read") {
    const start = obj.offset ?? obj.StartLine ?? obj.start_line;
    const end = obj.EndLine ?? obj.end_line;
    let limit = obj.limit;
    if (limit === undefined && Number.isFinite(Number(end))) limit = Number.isFinite(Number(start)) ? Number(end) - Number(start) + 1 : Number(end);
    if (Number.isFinite(Number(start))) out.start = Number(start);
    if (Number.isFinite(Number(limit))) out.limit = Number(limit);
  }
  return out;
}

/**
 * Parses one `agentes-transcripciones-parteNN.md` of a harness-export package into messages.
 * Format (written by the export collector): `## Corrida <run> — <agente> — <issue>`, a line with
 * `creada \`<ts>\``, and per message `### <run> · <seq> · <tipo>[ · \`<tool>\`][ · FALLÓ]` followed by optional
 * `Entrada:` / `Salida:` fenced blocks (the fence is longer than any backtick run of its body).
 */
export function parseTranscriptMarkdown(text) {
  const lines = String(text || "").split("\n");
  const messages = [];
  let run = null;
  let msg = null;
  let section = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(/\r$/, "");
    const runHead = /^## Corrida (\S+) — (.*?) — (.*)$/.exec(line);
    if (runHead) {
      run = { id: runHead[1], agent: runHead[2].trim(), issue: runHead[3].trim(), ts: "" };
      msg = null;
      continue;
    }
    if (run && !msg && !run.ts) {
      const created = /creada `([^`]+)`/.exec(line);
      if (created) run.ts = created[1];
    }
    const msgHead = /^### (\S+) · (\S+) · ([^·`]+?)(?: · `([^`]+)`)?( · FALLÓ)?\s*$/.exec(line);
    if (msgHead && run) {
      msg = { run, seq: msgHead[2], type: msgHead[3].trim(), tool: msgHead[4] || "", failed: Boolean(msgHead[5]), input: "", output: "" };
      messages.push(msg);
      section = "";
      continue;
    }
    if (!msg) continue;
    if (line === "Entrada:") section = "input";
    else if (line === "Salida:") section = "output";
    else if (section) {
      const fence = /^(`{3,})\w*$/.exec(line);
      if (!fence) continue;
      const body = [];
      for (i++; i < lines.length && lines[i].replace(/\r$/, "") !== fence[1]; i++) body.push(lines[i].replace(/\r$/, ""));
      msg[section] = body.join("\n");
      section = "";
    }
  }
  return messages;
}

/**
 * Corpus from the transcripts of a harness-export package. A call is a message with a guarded tool and an input;
 * its real decision comes from the next result of the same run: `Blocked by …guard…: [<rule>]` is a block, any
 * other result an allow, no result leaves it unknown. `session` is the run id and `ts` the run's creation time
 * (messages carry no time of their own).
 * @param {string[]} texts contents of the `agentes-transcripciones-parteNN.md` files, in order
 * @param {{ since?: string, until?: string }} [options]
 * @returns {{ calls: object[], skipped: Record<string, number> }}
 */
export function corpusFromTranscripts(texts, options = {}) {
  const inWindow = windowOf(options);
  const skipped = { kind: 0, empty: 0, window: 0 };
  const calls = [];
  const pending = new Map();
  // A call that is not kept still waits for its result, so that result is not given to another call.
  const settle = (call, output) => {
    if (call.placeholder) return;
    const block = BLOCK_RE.exec(output);
    call.decision = block ? "block" : "allow";
    call.rule = block ? block[1] : null;
  };
  for (const text of texts) {
    for (const m of parseTranscriptMarkdown(text)) {
      const isResult = /result/i.test(m.type) || (!m.input && Boolean(m.output));
      const queue = pending.get(m.run.id) || [];
      pending.set(m.run.id, queue);
      const skip = (reason) => {
        skipped[reason]++;
        if (!m.output) queue.push({ tool: m.tool, placeholder: true });
      };
      if (isResult) {
        let idx = queue.findIndex((c) => m.tool && c.tool === m.tool);
        if (idx < 0) idx = 0;
        const [call] = queue.splice(idx, 1);
        if (call) settle(call, m.output);
        continue;
      }
      if (!m.tool || !m.input) continue;
      const info = toolInfo(m.tool);
      if (!info) {
        skip("kind");
        continue;
      }
      const input = inputOf(m.tool, info.kind, m.input);
      if (!input.value) {
        skip("empty");
        continue;
      }
      if (!inWindow(m.run.ts)) {
        skip("window");
        continue;
      }
      const call = { src: "transcripts", tool: m.tool, kind: info.kind, runtime: info.runtime };
      if (info.kind === "shell") call.cmd = input.value;
      else call.path = input.value;
      call.session = m.run.id;
      if (m.run.agent && !/^\(.*\)$/.test(m.run.agent)) call.agent = m.run.agent;
      call.ts = m.run.ts;
      if (input.cut) Object.assign(call, { cut: true, cut_reason: "clipped" });
      if (typeof input.start === "number") call.start = input.start;
      if (typeof input.limit === "number") call.limit = input.limit;
      calls.push(call);
      if (m.output) settle(call, m.output);
      else queue.push(call);
    }
  }
  return { calls, skipped };
}

/** Orders by `ts` (stable) and assigns ids: the form a corpus is written in. */
export function finalizeCorpus(calls) {
  const sorted = calls
    .map((call, i) => ({ call, i, t: Date.parse(call.ts) }))
    .sort((a, b) => (Number.isFinite(a.t) ? a.t : Infinity) - (Number.isFinite(b.t) ? b.t : Infinity) || a.i - b.i)
    .map((x) => x.call);
  return assignIds(sorted);
}

export function serializeCorpus(calls) {
  return calls.map((c) => JSON.stringify(c)).join("\n") + (calls.length ? "\n" : "");
}

/** Reads a corpus back; lines that are not a call of a guarded kind are counted as malformed. */
export function parseCorpus(text) {
  const { rows, malformed } = parseJsonl(text);
  const calls = rows.filter((c) => c && typeof c === "object" && CORPUS_KINDS.includes(c.kind) && (c.cmd || c.path));
  if (calls.some((c) => !c.id)) assignIds(calls);
  return { calls, malformed: malformed + rows.length - calls.length };
}

function countBy(calls, keyOf) {
  const out = {};
  for (const c of calls) {
    const k = keyOf(c);
    out[k] = (out[k] || 0) + 1;
  }
  return out;
}

export function corpusSummary(calls) {
  return {
    calls: calls.length,
    sessions: new Set(calls.map((c) => c.session)).size,
    by_kind: countBy(calls, (c) => c.kind),
    by_source: countBy(calls, (c) => c.src || "unknown"),
    by_decision: countBy(calls, (c) => c.decision || "unknown"),
    by_agent: countBy(calls, (c) => c.agent || "(desconocido)"),
    cut: calls.filter((c) => c.cut).length,
  };
}

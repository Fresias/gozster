// Cumulative token usage of a session, read incrementally from its transcript (Claude Code JSONL).
//
// Each call reads only the bytes appended since the previous one (offset kept in `usage-<session>.json`
// next to the telemetry), so the cost per hook call stays flat however long the transcript gets.
// The totals are per SESSION and cumulative: consumers take the last snapshot of a session, never a sum of
// snapshots. No imports from guard-core/telemetry (both import this module).
//
// v5: `ctx` is the context of the latest API call seen (input + cache_read + cache_creation of that message) and
// `ctx0` the same for the first API call of the session. Sidechain (subagent) lines never move them. A state file
// written before v5 has no `first`: `ctx0` is then left out rather than re-reading the whole transcript.
import { closeSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const USAGE_STATE_SCHEMA = 1;
/** Bytes read per call at most: a first call on a long transcript catches up over a few calls. */
export const USAGE_MAX_BYTES = 8 * 1024 * 1024;

const ZERO = () => ({ in: 0, out: 0, cr: 0, cw: 0 });

function sanitizeSession(session) {
  return String(session || "").replace(/[^\w.-]/g, "_").slice(0, 120);
}

function usageOf(message) {
  const u = message?.usage;
  if (!u || typeof u !== "object") return null;
  const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
  return {
    in: n(u.input_tokens),
    out: n(u.output_tokens),
    cr: n(u.cache_read_input_tokens),
    cw: n(u.cache_creation_input_tokens),
  };
}

function add(a, b) {
  a.in += b.in;
  a.out += b.out;
  a.cr += b.cr;
  a.cw += b.cw;
}

function freshState(transcriptPath) {
  return { v: USAGE_STATE_SCHEMA, path: transcriptPath, offset: 0, totals: { ...ZERO(), api: 0, tools: 0 }, pendId: "", pend: ZERO(), lastTool: "", first: null, ctx: 0 };
}

/**
 * Fold one transcript line into the state. The transcript repeats the same `message.id` on several lines
 * (one per content block) with the same usage, so usage is committed once per id (field-wise max).
 */
export function foldTranscriptLine(state, line) {
  if (!line.includes('"assistant"')) return;
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return;
  }
  if (obj?.type !== "assistant" || !obj.message || typeof obj.message !== "object") return;
  const message = obj.message;
  for (const block of Array.isArray(message.content) ? message.content : []) {
    if (block?.type !== "tool_use") continue;
    const id = String(block.id || "");
    if (id && id === state.lastTool) continue;
    state.lastTool = id;
    state.totals.tools += 1;
  }
  const usage = usageOf(message);
  if (!usage) return;
  const id = String(message.id || obj.requestId || obj.uuid || "");
  const main = obj.isSidechain !== true;
  const ctx = usage.in + usage.cr + usage.cw;
  if (id && id === state.pendId) {
    for (const k of ["in", "out", "cr", "cw"]) state.pend[k] = Math.max(state.pend[k], usage[k]);
    if (main && ctx > 0) {
      state.ctx = Math.max(Number(state.ctx) || 0, ctx);
      if (state.firstId === id) state.first = Math.max(Number(state.first) || 0, ctx);
    }
    return;
  }
  if (main && ctx > 0) {
    // `first` stays undefined on a state file older than v5 that is already past its first call.
    if (state.first === null || (state.first === undefined && state.totals.api === 0 && !state.pendId)) {
      state.first = ctx;
      state.firstId = id;
    }
    state.ctx = ctx;
  }
  if (state.pendId) {
    add(state.totals, state.pend);
    state.totals.api += 1;
  }
  state.pendId = id || `anon-${state.totals.api}`;
  state.pend = usage;
}

/**
 * @param {{ transcriptPath?: string, stateDir?: string, session?: string, maxBytes?: number, persist?: boolean }} options
 * @returns {{ in: number, out: number, cr: number, cw: number, api: number, tools: number, ctx?: number, ctx0?: number } | null}
 *   null when there is no readable transcript (other runtimes, placeholder paths): callers skip the feature.
 */
export function readSessionUsage(options = {}) {
  const transcriptPath = typeof options.transcriptPath === "string" ? options.transcriptPath : "";
  const session = sanitizeSession(options.session);
  if (!transcriptPath || !/\.jsonl$/i.test(transcriptPath) || !session || session === "unknown") return null;
  try {
    const size = statSync(transcriptPath).size;
    const stateFile = options.stateDir ? path.join(options.stateDir, `usage-${session}.json`) : "";
    let state = null;
    if (stateFile) {
      try {
        const saved = JSON.parse(readFileSync(stateFile, "utf8"));
        if (saved?.v === USAGE_STATE_SCHEMA && saved.path === transcriptPath && saved.offset <= size) state = saved;
      } catch {
        // first call, or a state file cut mid-write: start over
      }
    }
    if (!state) state = freshState(transcriptPath);

    const from = state.offset;
    const length = Math.min(size - from, Math.max(1024, options.maxBytes ?? USAGE_MAX_BYTES));
    if (length > 0) {
      const buf = Buffer.allocUnsafe(length);
      const fd = openSync(transcriptPath, "r");
      let read = 0;
      try {
        read = readSync(fd, buf, 0, length, from);
      } finally {
        closeSync(fd);
      }
      // Only whole lines are consumed; a line being written right now waits for the next call.
      const lastNewline = buf.lastIndexOf(0x0a, read - 1);
      if (lastNewline >= 0) {
        for (const line of buf.toString("utf8", 0, lastNewline).split("\n")) foldTranscriptLine(state, line);
        state.offset = from + lastNewline + 1;
      } else if (read === length && length < size - from) {
        state.offset = from + read; // a single line longer than the window: skip it rather than stall
      }
      if (stateFile && options.persist !== false && state.offset !== from) {
        try {
          const tmp = `${stateFile}.${process.pid}.tmp`;
          writeFileSync(tmp, JSON.stringify(state), "utf8");
          renameSync(tmp, stateFile);
        } catch {
          // read-only dir: the next call re-reads from the old offset
        }
      }
    }
    const totals = { ...state.totals };
    if (state.pendId) {
      add(totals, state.pend);
      totals.api += 1;
    }
    if (Number(state.ctx) > 0) totals.ctx = Number(state.ctx);
    if (Number(state.first) > 0) totals.ctx0 = Number(state.first);
    return totals;
  } catch {
    return null;
  }
}

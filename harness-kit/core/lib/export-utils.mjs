// Shared helpers for harness-export and its adapter collectors: redaction, CSV, size-bounded parts, hashing.
// Pure functions, no I/O: the export package leaves the machine, so every external text goes through here.
import { createHash } from "node:crypto";
import { sanitizePreview } from "../guard/telemetry.mjs";

/** Upper bound of each `-parteNN` file: 1.5 MB. */
export const PART_MAX_BYTES = 1_500_000;
/** Marker that replaces password-like values (same one the hand-made L-004 package used). */
export const PASSWORD_MARK = "[REDACTADO]";

const SECRET_KEY = "(?:pass(?:word|wd)?|pwd|contrase[ñn]a|secret|api[_-]?key)";
const KEYED_QUOTED = new RegExp(`([\\w.-]*${SECRET_KEY}[\\w.-]*\\\\?["']?\\s*[:=]\\s*)(\\\\?["'])((?:(?!\\2).)*)\\2`, "gi");
const KEYED_BARE = new RegExp(`([\\w.-]*${SECRET_KEY}[\\w.-]*\\s*[:=]\\s*)(?!\\\\?["']|\\[REDACTADO\\])([^\\s"',;&)]+)`, "gi");
const FLAG_VALUE = /(--?(?:password|passwd|pass|pwd)\s+)(?!\[REDACTADO\])(\S+)/gi;
const SECRET_KEY_NAME = new RegExp(`${SECRET_KEY}`, "i");

/** Replaces the value of password-like assignments (`PASSWORD=x`, `"password": "x"`, `--password x`). */
export function redactPasswords(raw) {
  let s = String(raw ?? "");
  s = s.replace(KEYED_QUOTED, (_m, head, quote) => `${head}${quote}${PASSWORD_MARK}${quote}`);
  s = s.replace(KEYED_BARE, (_m, head) => `${head}${PASSWORD_MARK}`);
  s = s.replace(FLAG_VALUE, (_m, head) => `${head}${PASSWORD_MARK}`);
  return s;
}

/** Full redaction of a text that leaves the machine: ANSI, tokens/keys, local paths and password values. */
export function redactText(raw, repoRoot = "") {
  return redactPasswords(sanitizePreview(String(raw ?? ""), repoRoot));
}

/** Applies `redactText` to every string of a JSON-like value; values under password-like keys are replaced whole. */
export function redactDeep(value, repoRoot = "") {
  if (typeof value === "string") return redactText(value, repoRoot);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, repoRoot));
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY_NAME.test(k) && (typeof v === "string" || typeof v === "number") ? PASSWORD_MARK : redactDeep(v, repoRoot);
    }
    return out;
  }
  return value;
}

export function sha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

function csvCell(value) {
  if (value === null || value === undefined) return "";
  const s = typeof value === "object" ? JSON.stringify(value) : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** RFC 4180 CSV with `\n` line endings. Objects and arrays are serialized as JSON inside the cell. */
export function toCsv(columns, rows) {
  const lines = [columns.map(csvCell).join(",")];
  for (const row of rows) lines.push(columns.map((c) => csvCell(row[c])).join(","));
  return lines.join("\n") + "\n";
}

/** Every key present in the rows: `preferred` first (when present), the rest in alphabetical order. */
export function unionColumns(rows, preferred = []) {
  const seen = new Set();
  for (const row of rows) for (const k of Object.keys(row || {})) seen.add(k);
  const head = preferred.filter((k) => seen.has(k));
  const rest = [...seen].filter((k) => !head.includes(k)).sort();
  return [...head, ...rest];
}

/**
 * Packs chunks (in order, never split) into parts of at most `maxBytes`.
 * A single chunk larger than the limit gets a part of its own.
 * @param {string[]} chunks
 * @returns {{ content: string, count: number }[]}
 */
export function splitParts(chunks, maxBytes = PART_MAX_BYTES) {
  const parts = [];
  let current = [];
  let size = 0;
  for (const chunk of chunks) {
    const bytes = Buffer.byteLength(chunk, "utf8");
    if (current.length && size + bytes > maxBytes) {
      parts.push({ content: current.join(""), count: current.length });
      current = [];
      size = 0;
    }
    current.push(chunk);
    size += bytes;
  }
  if (current.length) parts.push({ content: current.join(""), count: current.length });
  return parts;
}

export function partName(prefix, index, ext) {
  return `${prefix}-parte${String(index + 1).padStart(2, "0")}.${ext}`;
}

/** Cuts a text to `max` characters and says how much was left out. */
export function clip(text, max) {
  const s = String(text ?? "");
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n[… recortado: ${s.length - max} caracteres omitidos]`;
}

/** Fenced markdown block whose fence is longer than any backtick run inside the body. */
export function fenced(body, lang = "") {
  const s = String(body ?? "");
  const longest = Math.max(2, ...(s.match(/`+/g) || []).map((m) => m.length));
  const fence = "`".repeat(longest + 1);
  return `${fence}${lang}\n${s.replace(/\n+$/, "")}\n${fence}\n`;
}

/** Parses JSONL keeping each raw line: `[{ raw, obj }]`; malformed lines are counted, not thrown. */
export function parseJsonlRaw(text) {
  const rows = [];
  let malformed = 0;
  for (const line of String(text || "").split("\n")) {
    const raw = line.replace(/\r$/, "");
    if (!raw.trim()) continue;
    try {
      rows.push({ raw, obj: JSON.parse(raw) });
    } catch {
      malformed++;
    }
  }
  return { rows, malformed };
}

/** Rows whose `ts` falls in [sinceMs, untilMs), in chronological order (stable for equal timestamps). */
export function inWindow(rows, sinceMs, untilMs, tsOf = (r) => r.obj?.ts) {
  return rows
    .map((row, i) => ({ row, i, t: Date.parse(tsOf(row)) }))
    .filter((x) => Number.isFinite(x.t) && x.t >= sinceMs && x.t < untilMs)
    .sort((a, b) => a.t - b.t || a.i - b.i)
    .map((x) => x.row);
}

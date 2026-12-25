// L-005: context compaction without losing the thread (Claude Code).
//
// The orchestrator resumes the SAME session for an agent + issue, so the relay happens inside the session:
//   PreCompact            -> fixed instructions for the summary (stdout of the hook) + a machine-made state photo
//   SessionStart(compact) -> the relay (harness-resume, bounded) instead of the startup context
//
// Every entry point here is fail-open: an internal error means "" / null, never a throw the caller has to handle
// and never text for the agent. Cost is flat: one bounded read of local state (git + `.harness/`), no network.
//
// Switches (no code to revert):
//   HARNESS_COMPACT=0                                  everything off
//   HARNESS_COMPACT_INSTRUCTIONS=0 | _SNAPSHOT=0 | _RELAY=0   one feature off
//   harness/project.json  "compact": false   or   "compact": { "instructions": false, "snapshot": false, "relay": false }
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export const COMPACT_FEATURES = Object.freeze(["instructions", "snapshot", "relay"]);
/** Machine-made photo of the checkout taken before compacting. Never `.harness/progress.md` (the agent's notes). */
export const SNAPSHOT_FILE = ".harness/compact-state.md";
export const SNAPSHOT_MAX_CHARS = 6000;
/** Relay injected after compacting: under 1,000 tokens even at 3 characters per token. */
export const RELAY_MAX_CHARS = 2900;

/** Fixed text: PreCompact stdout is used by Claude Code as instructions for the compaction summary. */
export const COMPACT_INSTRUCTIONS = [
  "[harness PreCompact] Al resumir esta conversación conservá, breve y literal:",
  "1. Issue y rama de trabajo (IDs exactos) y la PR, si existe.",
  "2. Criterios de aceptación pendientes (los ya cumplidos, en una sola línea).",
  "3. Archivos tocados (rutas) y qué falta en cada uno.",
  "4. Decisiones tomadas con su motivo, y lo descartado, para no reintentarlo.",
  "5. Último resultado del gate o de los tests: pasó o falló, y en qué.",
  "6. El próximo paso concreto (comando o archivo).",
  "No copies secretos, tokens ni valores de variables de entorno, ni salidas largas de comandos: alcanza con su conclusión.",
].join("\n");

function readProject(repoRoot) {
  try {
    return JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
  } catch {
    return {};
  }
}

/** True unless the feature ("instructions" | "snapshot" | "relay") is switched off by environment or project. */
export function compactEnabled(repoRoot, feature, env = process.env) {
  try {
    if (!COMPACT_FEATURES.includes(feature)) return false;
    if (env.HARNESS_COMPACT === "0") return false;
    if (env[`HARNESS_COMPACT_${feature.toUpperCase()}`] === "0") return false;
    const cfg = readProject(repoRoot).compact;
    if (cfg === false) return false;
    if (cfg && typeof cfg === "object" && cfg[feature] === false) return false;
    return true;
  } catch {
    return false;
  }
}

/** Instructions for the summary, or "" when switched off. */
export function compactInstructions(repoRoot, env = process.env) {
  return compactEnabled(repoRoot, "instructions", env) ? COMPACT_INSTRUCTIONS : "";
}

async function loadResume() {
  return import("../scripts/harness-resume.mjs");
}

async function resumeOf(repoRoot, maxChars, deps) {
  const { buildResume } = deps.resume || (await loadResume());
  return buildResume({ base: "", checkPr: false, json: false, maxChars, runtime: "", session: "" }, { repoRoot, git: deps.git, project: deps.project, now: deps.now });
}

/**
 * Photo of the checkout before compacting (branch, own commits over the base, dirty tree, last gate, last
 * actions): what harness-resume reads, frozen in `.harness/compact-state.md`. Written whole (temp + rename).
 * @returns {Promise<{ file: string, chars: number } | null>} null when off, outside a git checkout or on any error
 */
export async function writeSnapshot(repoRoot, { trigger = "", now = Date.now(), env = process.env, ...deps } = {}) {
  try {
    if (!repoRoot || !compactEnabled(repoRoot, "snapshot", env)) return null;
    const { state, text } = await resumeOf(repoRoot, SNAPSHOT_MAX_CHARS, { ...deps, now });
    if (!state.head) return null;
    const stamp = new Date(now).toISOString();
    const kind = trigger === "auto" || trigger === "manual" ? `, ${trigger}` : "";
    const body =
      `<!-- Foto del arnés antes de compactar (${stamp}${kind}). La genera el hook PreCompact y se pisa en cada compactación: ` +
      "no la edites. Tus notas van en .harness/progress.md. -->\n" +
      text;
    const file = path.join(repoRoot, SNAPSHOT_FILE);
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, body, "utf8");
    renameSync(tmp, file);
    return { file, chars: body.length };
  } catch {
    return null;
  }
}

/** Keeps a single "Primero:" (the one harness-resume decides); notes or commands that repeat the word are reworded. */
function singleFirst(text) {
  let seen = false;
  return text.replace(/Primero:/g, (m) => {
    if (!seen) {
      seen = true;
      return m;
    }
    return "Primero -";
  });
}

function clipTo(text, max) {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 40).replace(/\n[^\n]*$/, "")}\n… (recortado a ${max} caracteres)\n`;
}

/**
 * Relay for SessionStart with source `compact`: the live state of the checkout (harness-resume), bounded to
 * RELAY_MAX_CHARS, with exactly one "Primero:". Falls back to the photo taken before compacting.
 * @returns {Promise<{ text: string, state: object | null }>} text "" when there is nothing to say or on error
 */
export async function buildRelay(repoRoot, { cwd = "", now = Date.now(), maxChars = RELAY_MAX_CHARS, ...deps } = {}) {
  try {
    if (!repoRoot) return { text: "", state: null };
    const here = cwd || repoRoot;
    const sameDir = path.resolve(here) === path.resolve(repoRoot);
    const hasPhoto = existsSync(path.join(repoRoot, SNAPSHOT_FILE));
    const head =
      "[harness SessionStart: compact] El contexto se acaba de compactar: seguís en la MISMA sesión y la misma tarea. " +
      "No reinicies el trabajo ni releas lo ya resuelto. El resumen dice qué y por qué; esto es el estado real del checkout " +
      "(si difieren, manda el checkout)." +
      (sameDir ? "" : ` cwd: ${here} | repo: ${repoRoot}.`) +
      (hasPhoto ? ` Foto previa a compactar: \`${SNAPSHOT_FILE}\`.` : "") +
      "\n";
    const room = maxChars - head.length;
    if (room < 200) return { text: "", state: null };
    let state = null;
    let body = "";
    try {
      const resume = await resumeOf(repoRoot, room, { ...deps, now });
      if (resume.state.head) {
        state = resume.state;
        body = resume.text;
      }
    } catch {
      body = "";
    }
    if (!body && hasPhoto) body = readFileSync(path.join(repoRoot, SNAPSHOT_FILE), "utf8").replace(/^<!--[\s\S]*?-->\n?/, "");
    if (!body.trim()) return { text: "", state: null };
    return { text: singleFirst(clipTo(head + clipTo(body, room), maxChars)), state };
  } catch {
    return { text: "", state: null };
  }
}

/**
 * Relay text plus its telemetry: the `session-start` event SessionStart always leaves (chars = injected size) and
 * a `resume` event of its own (chars, notes, gate, commits, tree). "" when off or on error (the caller then falls
 * back to the startup context).
 */
export async function deliverRelay(repoRoot, { runtime = "claude-code", session = "", cwd = "", model = "", transcriptPath = "", env = process.env, ...deps } = {}) {
  try {
    if (!compactEnabled(repoRoot, "relay", env)) return "";
    const { text, state } = await buildRelay(repoRoot, { cwd, ...deps });
    if (!text) return "";
    try {
      const telemetry = deps.telemetry || (await import("./telemetry.mjs"));
      let m = model;
      if (!m && transcriptPath) m = telemetry.readTranscriptModel(transcriptPath);
      telemetry.recordSessionStart(repoRoot, { runtime, session, repoResolved: true, deferred: false, chars: text.length, model: m });
      telemetry.recordResume(repoRoot, {
        runtime,
        session,
        chars: text.length,
        progress: Boolean(state?.progress?.exists && !state.progress.stale),
        gate: state?.gate ? (state.gate.ok ? "ok" : "failed") : "none",
        ahead: state?.ahead || 0,
        dirty: state?.dirty || 0,
      });
    } catch {
      // Telemetry never breaks the relay.
    }
    return text;
  } catch {
    return "";
  }
}

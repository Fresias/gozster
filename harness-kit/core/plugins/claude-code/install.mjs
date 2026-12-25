#!/usr/bin/env node
// Installs the user-level guard dispatcher for Claude Code (idempotent).
//
// Usage: node harness-kit/core/plugins/claude-code/install.mjs [--home <dir>] [--check]
//          [--compact-window <tokens> [--compact-models <id>[,<id>...]]]
//   - copies dispatch.mjs to <home>/.claude/hooks/harness-dispatch.mjs and the kit (core + adapters) to
//     <home>/.claude/hooks/harness-kit/: the dispatcher runs THAT guard and then keeps it equal to origin/main
//     on its own (shared/kit.mjs syncKit), so run install.mjs from main once
//   - adds PreToolUse/PostToolUse/PostToolUseFailure hooks for every tool (".*": the guarded ones are evaluated, the
//     rest only recorded: telemetry v5), SessionStart (startup|clear|compact: harness-context as additionalContext,
//     L-003 #6), Stop/TaskCompleted (related specs, exit 2 blocks: GOZS-1162) and the record-only session phases
//     UserPromptSubmit/PreCompact/PostCompact (telemetry v5) to <home>/.claude/settings.json
//   - --check: exit 1 if not installed or out of date (no writes)
//   - L-005, auto-compaction window (settings keys per https://code.claude.com/docs/en/model-config.md: top-level
//     `autoCompactWindow` and `modelSettings["<model id>"].autoCompactWindow`, tokens, the per-model one wins):
//     --check and a plain install WARN (never fail, never write) when a model in use has no window or one above
//     250000, with the exact line to change. Only --compact-window writes it: for the models of --compact-models, or
//     without that list the top-level default plus every per-model value already there (they would override it).
//     HARNESS_COMPACT=0 silences the warning.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { installLocal, isInstalled } from "../shared/kit.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const home = args.includes("--home") ? args[args.indexOf("--home") + 1] : os.homedir();
const check = args.includes("--check");

const hooksDir = path.join(home, ".claude", "hooks");
const target = path.join(hooksDir, "harness-dispatch.mjs");
const settingsPath = path.join(home, ".claude", "settings.json");
const command = `node "${target.replace(/\\/g, "/")}"`;
// Every tool (core/runtimes/claude-code.json hooks.log_only): the regex form, which the specs can compile.
const ALL_TOOLS = ".*";
const MATCHERS = {
  PreToolUse: ALL_TOOLS,
  PostToolUse: ALL_TOOLS,
  PostToolUseFailure: ALL_TOOLS,
  SessionStart: "startup|clear|compact",
  // GOZS-1162: related specs before ending (matcher ignored by these events).
  Stop: "",
  TaskCompleted: "",
  // Telemetry v5, record only (no matcher support, or "" = manual and auto for the compact pair).
  UserPromptSubmit: "",
  PreCompact: "",
  PostCompact: "",
};
// SessionStart runs harness-context (git/Multica/gh): its own timeout, above the dispatcher's internal 20 s.
const TIMEOUTS = { SessionStart: 30, Stop: 300, TaskCompleted: 300, UserPromptSubmit: 10, PreCompact: 10, PostCompact: 10 };

const settings = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, "utf8")) : {};
const kitDir = path.resolve(here, "..", "..", "..");

// L-005: above this window the context is re-read (cache read) for far too long before compacting.
const COMPACT_WINDOW_WARN = 250000;
const COMPACT_WINDOW_MIN = 100000;
const COMPACT_WINDOW_SUGGESTED = 200000;
const SELF = "node harness-kit/core/plugins/claude-code/install.mjs";

/** A window as written in settings: tokens, "200k" / "1M", or "auto". undefined when absent or unreadable. */
function readWindow(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  if (value.trim().toLowerCase() === "auto") return "auto";
  const m = value.trim().match(/^(\d+(?:\.\d+)?)\s*([kKmM]?)$/);
  if (!m) return undefined;
  return Math.round(Number(m[1]) * (m[2] ? (m[2].toLowerCase() === "k" ? 1e3 : 1e6) : 1));
}

function listArg(flag) {
  const i = args.indexOf(flag);
  return i < 0 ? [] : String(args[i + 1] || "").split(",").map((x) => x.trim()).filter(Boolean);
}

const objectOr = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

/** Warnings (lines, in Spanish) about the auto-compaction window of the models in use. Reads only, never throws. */
function compactWarnings(extraModels = []) {
  try {
    if (process.env.HARNESS_COMPACT === "0") return [];
    const file = settingsPath.replace(/\\/g, "/");
    const envWindow = readWindow(objectOr(settings.env).CLAUDE_CODE_AUTO_COMPACT_WINDOW);
    // The environment variable beats every setting.
    if (typeof envWindow === "number") {
      if (envWindow <= COMPACT_WINDOW_WARN) return [];
      return [
        `AVISO env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = ${envWindow} (> ${COMPACT_WINDOW_WARN}) manda sobre autoCompactWindow. ` +
          `En ${file} cambiá: "CLAUDE_CODE_AUTO_COMPACT_WINDOW": "${COMPACT_WINDOW_SUGGESTED}"`,
      ];
    }
    const perModel = objectOr(settings.modelSettings);
    const top = readWindow(settings.autoCompactWindow);
    const inUse = [settings.model, objectOr(settings.env).ANTHROPIC_MODEL, ...Object.keys(perModel), ...extraModels];
    const models = [...new Set(inUse.filter((m) => typeof m === "string" && m))];
    const say = (w) => (w === undefined ? "ausente" : w === "auto" ? `= "auto" (puede pasar ${COMPACT_WINDOW_WARN})` : `= ${w} (> ${COMPACT_WINDOW_WARN})`);
    const bad = (w) => w === undefined || w === "auto" || w > COMPACT_WINDOW_WARN;
    const out = [];
    const inherit = [];
    for (const model of models) {
      const own = readWindow(objectOr(perModel[model]).autoCompactWindow);
      if (own === undefined) inherit.push(model);
      else if (bad(own)) {
        out.push(
          `AVISO autoCompactWindow ${say(own)} para ${model}. En ${file} cambiá: "modelSettings": { "${model}": { "autoCompactWindow": ${COMPACT_WINDOW_SUGGESTED} } }` +
            ` (o: ${SELF} --compact-window ${COMPACT_WINDOW_SUGGESTED} --compact-models ${model})`,
        );
      }
    }
    // Models without an entry of their own (and any model not listed) follow the top-level value.
    if (bad(top) && (inherit.length > 0 || models.length === 0)) {
      const who = inherit.length ? inherit.join(", ") : "los modelos sin entrada propia";
      out.push(
        `AVISO autoCompactWindow ${say(top)} para ${who}. En ${file} ${top === undefined ? "agregá" : "cambiá"} en la raíz: "autoCompactWindow": ${COMPACT_WINDOW_SUGGESTED}` +
          ` (o: ${SELF} --compact-window ${COMPACT_WINDOW_SUGGESTED})`,
      );
    }
    return out;
  } catch {
    return [];
  }
}
const printCompactWarnings = () => {
  for (const line of compactWarnings(listArg("--compact-models"))) process.stdout.write(`claude-code compact: ${line}\n`);
};

let compactWindow = null;
if (args.includes("--compact-window")) {
  const raw = String(args[args.indexOf("--compact-window") + 1] || "");
  compactWindow = /^\d/.test(raw) ? readWindow(raw) : undefined;
  if (typeof compactWindow !== "number" || compactWindow < COMPACT_WINDOW_MIN) {
    process.stderr.write(`claude-code compact: --compact-window espera tokens (mínimo ${COMPACT_WINDOW_MIN}; por ejemplo ${COMPACT_WINDOW_SUGGESTED}). No se cambió nada.\n`);
    process.exit(1);
  }
} else if (args.includes("--compact-models") && !check) {
  process.stderr.write("claude-code compact: --compact-models va junto con --compact-window <tokens>. No se cambió nada.\n");
  process.exit(1);
}

function installed(event) {
  return (settings.hooks?.[event] || []).some(
    (h) => h.matcher === MATCHERS[event] && (h.hooks || []).some((x) => x.command === command),
  );
}

if (check) {
  const ok =
    isInstalled(hooksDir, kitDir, "harness-dispatch.mjs") &&
    Object.keys(MATCHERS).every((event) => installed(event));
  process.stdout.write(
    ok ? "claude-code user guard: installed\n" : "claude-code user guard: MISSING or differs from this checkout (run install.mjs from main)\n",
  );
  printCompactWarnings();
  process.exit(ok ? 0 : 1);
}

mkdirSync(hooksDir, { recursive: true });
const kitChanged = installLocal(hooksDir, kitDir, "harness-dispatch.mjs");

let changed = false;
settings.hooks = settings.hooks || {};
for (const event of Object.keys(MATCHERS)) {
  const list = (settings.hooks[event] = settings.hooks[event] || []);
  // Drop stale dispatcher entries (old matcher), keep every unrelated hook.
  const kept = list.filter((h) => !(h.hooks || []).some((x) => String(x.command).includes("harness-dispatch.mjs")) || h.matcher === MATCHERS[event]);
  if (kept.length !== list.length) changed = true;
  settings.hooks[event] = kept;
  if (!installed(event)) {
    const hook = { type: "command", command, ...(TIMEOUTS[event] ? { timeout: TIMEOUTS[event] } : {}) };
    kept.push({ matcher: MATCHERS[event], hooks: [hook] });
    changed = true;
  }
}
// L-005: only on request. Per-model for --compact-models; otherwise the default and the per-model values that override it.
const compactNotes = [];
if (compactWindow !== null) {
  const models = listArg("--compact-models");
  const setModel = (model) => {
    settings.modelSettings = objectOr(settings.modelSettings);
    const entry = objectOr(settings.modelSettings[model]);
    if (entry.autoCompactWindow === compactWindow) return;
    compactNotes.push(`modelSettings["${model}"].autoCompactWindow: ${entry.autoCompactWindow ?? "ausente"} -> ${compactWindow}`);
    settings.modelSettings[model] = { ...entry, autoCompactWindow: compactWindow };
  };
  if (models.length) models.forEach(setModel);
  else {
    if (settings.autoCompactWindow !== compactWindow) {
      compactNotes.push(`autoCompactWindow: ${settings.autoCompactWindow ?? "ausente"} -> ${compactWindow}`);
      settings.autoCompactWindow = compactWindow;
    }
    for (const [model, entry] of Object.entries(objectOr(settings.modelSettings))) {
      if (objectOr(entry).autoCompactWindow !== undefined) setModel(model);
    }
  }
  if (compactNotes.length) changed = true;
}
if (changed) {
  if (existsSync(settingsPath)) copyFileSync(settingsPath, `${settingsPath}.bak-harness`);
  writeFileSync(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
}
process.stdout.write(`claude-code user guard: ${changed || kitChanged ? "installed" : "already installed"} (${target})\n`);
for (const note of compactNotes) process.stdout.write(`claude-code compact: ${note}\n`);
printCompactWarnings();

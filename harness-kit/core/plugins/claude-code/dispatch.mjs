#!/usr/bin/env node
// Claude Code user-level hook: runs the guard of the harness repo a tool call touches, also when the
// session starts outside the repo (Multica: <workdir>/<repo>/), where .claude/settings.json is never loaded.
// Installed by install.mjs into ~/.claude/hooks/ next to the kit it runs, which it keeps equal to origin/main.
// SessionStart: injects bounded harness-context (agents included) as additionalContext, fail-open (L-003 #6).
// No repo yet (Multica checks it out during the session): the first PostToolUse inside the repo delivers it once,
// as PostToolUse additionalContext (GOZS-1130).
// L-005: SessionStart with source `compact` injects the relay (guard/compact.mjs: harness-resume, bounded) instead of
// the startup context; with the relay off or failing it gets the startup context, as before. PreCompact forwards the
// guard's stdout (instructions for the summary). HARNESS_COMPACT=0 turns it all off.
// Fail-open only on its own internal errors.
// Telemetry v5 (record only, never a decision, never stdout):
// - UserPromptSubmit / PreCompact / PostCompact go to the repo's guard unless the project settings already hook them.
// - No harness repo at all: an orchestrated session (HARNESS_AGENT / HARNESS_RUN_ID or a cwd matching an adapter's
//   run pattern; HARNESS_TELEMETRY_NOREPO=1 forces it) is recorded in the user telemetry dir, without `cmd`.
//   Any other session outside a repo leaves nothing, as before.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const STOP_TESTS = path.join("harness-kit", "core", "scripts", "harness-stop-tests.mjs");
// Installed: ~/.claude/hooks/harness-dispatch.mjs + ~/.claude/hooks/harness-kit/. In a checkout: the kit's own copy.
const repoShared = path.join(here, "..", "shared", "kit.mjs");
const installedKit = existsSync(repoShared) ? "" : path.join(here, "harness-kit");
// A concurrent sync swaps the installed kit with two renames: wait out that instant.
for (let i = 0; installedKit && i < 50 && !existsSync(installedKit); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
const { GUARD, claimSessionPending, deliverSessionStart, markSessionPending, resolveRepo, syncKit } = await import(
  pathToFileURL(installedKit ? path.join(installedKit, "core", "plugins", "shared", "kit.mjs") : repoShared).href
);

function sessionArgs(payload, repo) {
  return {
    runtime: "claude-code",
    session: payload?.session_id || "",
    transcriptPath: payload?.transcript_path || "",
    kitRoot: installedKit,
    cwd: payload?.cwd || repo,
    persistentCwd: true,
  };
}

/** Guard post output (JSON or empty) with the deferred SessionStart text appended to additionalContext. */
function withDeferred(stdout, event, text) {
  if (!text) return stdout;
  let out = {};
  try {
    out = stdout && stdout.trim() ? JSON.parse(stdout) : {};
  } catch {
    out = {};
  }
  const prev = out?.hookSpecificOutput?.additionalContext;
  out.hookSpecificOutput = {
    ...(out.hookSpecificOutput || {}),
    hookEventName: event,
    additionalContext: prev ? `${prev}\n\n${text}` : text,
  };
  return JSON.stringify(out) + "\n";
}

const SESSION_HOOKS = new Set(["UserPromptSubmit", "PreCompact", "PostCompact"]);

/** True when the repo's own .claude/settings.json hooks `event` (then the project hook records it, not this one). */
function projectHooks(repo, event) {
  try {
    const list = JSON.parse(readFileSync(path.join(repo, ".claude", "settings.json"), "utf8")).hooks?.[event];
    return Array.isArray(list) && list.length > 0;
  } catch {
    return false;
  }
}

/** Session outside any harness repo: record only (in-process, no guard spawned, nothing evaluated). Never throws. */
async function recordOutsideRepo(payload) {
  try {
    const guardDir = installedKit ? path.join(installedKit, "core", "guard") : path.join(here, "..", "..", "guard");
    const telemetry = await import(pathToFileURL(path.join(guardDir, "telemetry.mjs")).href);
    if (!telemetry.shouldRecordOutsideRepo?.(payload?.cwd)) return;
    const where = { dir: telemetry.resolveUserTelemetryDir(), norepo: true };
    if (telemetry.recordSessionHook("", payload, where)) return;
    if (!payload?.tool_name) return;
    const { normalize } = await import(pathToFileURL(path.join(guardDir, "normalize.mjs")).href);
    telemetry.recordEvent(normalize(payload, { runtime: "claude-code" }), { allowed: true }, { repoRoot: "", ...where });
  } catch {
    // Telemetry never breaks the session.
  }
}

/** L-005: relay after a compaction ("" when off or on any error: the caller falls back to the startup context). */
async function compactRelay(repo, payload) {
  try {
    const guardDir = installedKit ? path.join(installedKit, "core", "guard") : path.join(here, "..", "..", "guard");
    const compact = await import(pathToFileURL(path.join(guardDir, "compact.mjs")).href);
    const { runtime, session, transcriptPath, cwd } = sessionArgs(payload, repo);
    return (await compact.deliverRelay(repo, { runtime, session, transcriptPath, cwd })) || "";
  } catch {
    return "";
  }
}

function same(a, b) {
  try {
    return realpathSync(a).toLowerCase() === realpathSync(b).toLowerCase();
  } catch {
    return false;
  }
}

let raw = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", async () => {
  let payload = null;
  try {
    payload = JSON.parse(raw);
  } catch {
    process.exit(0);
  }
  if (payload?.hook_event_name === "SessionStart") {
    try {
      const repo = resolveRepo(payload?.cwd);
      if (repo) {
        if (installedKit) syncKit(repo, here);
        let additionalContext = payload?.source === "compact" ? await compactRelay(repo, payload) : "";
        if (!additionalContext) additionalContext = deliverSessionStart(repo, { ...sessionArgs(payload, repo), deferred: false });
        if (additionalContext) {
          process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } }) + "\n");
        }
      } else {
        markSessionPending("claude-code", payload?.session_id);
      }
    } catch {
      // Fail-open: the session starts without the injected context.
    }
    process.exit(0);
  }
  // v5: session phases that are not tool calls. Record only: no stdout (it would reach the model), always exit 0.
  // L-005: the one exception is PreCompact, whose guard stdout (instructions for the summary) is forwarded.
  if (SESSION_HOOKS.has(payload?.hook_event_name)) {
    try {
      const repo = resolveRepo(payload?.cwd);
      if (!repo) await recordOutsideRepo(payload);
      else {
        const projectDir = process.env.CLAUDE_PROJECT_DIR || "";
        if (!(projectDir && same(projectDir, repo) && projectHooks(repo, payload.hook_event_name))) {
          const installed = installedKit ? path.join(here, GUARD) : "";
          const guard = installed && existsSync(installed) ? installed : path.join(repo, GUARD);
          if (existsSync(guard)) {
            const res = spawnSync(process.execPath, [guard, "--runtime", "claude-code"], { cwd: repo, input: raw, encoding: "utf8", timeout: 8000 });
            if (payload.hook_event_name === "PreCompact" && res.status === 0 && res.stdout) process.stdout.write(res.stdout);
          }
        }
      }
    } catch {
      // Fail-open.
    }
    process.exit(0);
  }
  // GOZS-1162: Stop/TaskCompleted run the repo's related specs (exit 2 blocks), unless the project hook already does.
  if (payload?.hook_event_name === "Stop" || payload?.hook_event_name === "TaskCompleted") {
    const repo = resolveRepo(payload?.cwd);
    if (!repo) await recordOutsideRepo(payload);
    // Installed copy (origin/main) first: an edited script on the agent's branch must not skip the check.
    const installed = installedKit && path.join(here, STOP_TESTS);
    const script = repo && (installed && existsSync(installed) ? installed : path.join(repo, STOP_TESTS));
    const projectDir = process.env.CLAUDE_PROJECT_DIR || "";
    if (!script || !existsSync(script) || (projectDir && same(projectDir, repo))) process.exit(0);
    const res = spawnSync(process.execPath, [script], { cwd: repo, input: raw, encoding: "utf8" });
    if (res.status === 2) process.stderr.write(res.stderr || "");
    process.exit(res.status === 2 ? 2 : 0);
  }
  const input = payload?.tool_input || {};
  const repo = resolveRepo(payload?.cwd, [input.file_path, input.notebook_path, input.path]);
  if (!repo) {
    await recordOutsideRepo(payload);
    process.exit(0);
  }
  // Prefer the installed kit, synced from origin/main (never from the working branch): a stale or edited guard
  // on the agent's branch must not weaken the rules.
  if (installedKit) syncKit(repo, here);
  const installed = installedKit ? path.join(here, GUARD) : "";
  const guard = installed && existsSync(installed) ? installed : path.join(repo, GUARD);
  // When the session was opened inside the repo, .claude/settings.json already runs the project hook.
  // Without an installed kit, exit only when CLAUDE_PROJECT_DIR confirms the session started in repo;
  // with an installed kit, enforce origin/main rules without double-recording telemetry.
  const projectDir = process.env.CLAUDE_PROJECT_DIR || "";
  const hasProjectSettings = existsSync(path.join(repo, ".claude", "settings.json"));
  if (guard !== installed && projectDir && same(projectDir, repo) && hasProjectSettings) process.exit(0);
  const sessionDir = projectDir || payload?.cwd || "";
  const suppressTelemetry = Boolean(guard === installed && sessionDir && same(sessionDir, repo) && hasProjectSettings);

  const isPost =
    payload?.hook_event_name === "PostToolUse" ||
    payload?.hook_event_name === "PostToolUseFailure";
  const res = spawnSync(process.execPath, [guard, "--runtime", "claude-code"], {
    cwd: repo,
    input: raw,
    encoding: "utf8",
    env: suppressTelemetry ? { ...process.env, HARNESS_TELEMETRY: "0" } : process.env,
  });
  // GOZS-1130: SessionStart ran before the repo existed -> deliver it now, once per session.
  let deferred = "";
  if (payload?.hook_event_name === "PostToolUse" && claimSessionPending("claude-code", payload?.session_id)) {
    try {
      deferred = deliverSessionStart(repo, { ...sessionArgs(payload, repo), deferred: true });
    } catch {
      // Fail-open: the session goes on without the context.
    }
  }
  if (res.error || res.status === null || (isPost && res.status !== 0)) {
    if (isPost) process.stdout.write(withDeferred("{}\n", payload.hook_event_name, deferred));
    process.exit(0);
  }
  const stdout = isPost ? withDeferred(res.stdout || "", payload.hook_event_name, deferred) : res.stdout;
  if (stdout) process.stdout.write(stdout);
  if (res.stderr && !isPost) process.stderr.write(res.stderr);
  process.exit(res.status);
});

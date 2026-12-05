#!/usr/bin/env node
// Claude Code user-level hook: runs the guard of the harness repo a tool call touches, also when the
// session starts outside the repo (Multica: <workdir>/<repo>/), where .claude/settings.json is never loaded.
// Installed by install.mjs into ~/.claude/hooks/ next to the kit it runs, which it keeps equal to origin/main.
// SessionStart: injects bounded harness-context (agents included) as additionalContext, fail-open (L-003 #6).
// No repo yet (Multica checks it out during the session): the first PostToolUse inside the repo delivers it once,
// as PostToolUse additionalContext (GOZS-1130).
// Fail-open only on its own internal errors.
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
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
process.stdin.on("end", () => {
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
        const additionalContext = deliverSessionStart(repo, { ...sessionArgs(payload, repo), deferred: false });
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
  // GOZS-1162: Stop/TaskCompleted run the repo's related specs (exit 2 blocks), unless the project hook already does.
  if (payload?.hook_event_name === "Stop" || payload?.hook_event_name === "TaskCompleted") {
    const repo = resolveRepo(payload?.cwd);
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
  if (!repo) process.exit(0);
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

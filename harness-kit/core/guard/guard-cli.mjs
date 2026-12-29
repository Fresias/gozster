#!/usr/bin/env node
/**
 * guard-cli.mjs
 * CLI entry point for harness guard. Reads hook payload from stdin,
 * evaluates rules via guard-core.mjs, and prints the runtime-specific response.
 *
 * Telemetry v5 (record only, never a decision):
 * - Stop / UserPromptSubmit / PreCompact / PostCompact payloads are session phases: one event, NO stdout (stdout
 *   of UserPromptSubmit would reach the model) and exit 0.
 * - L-005: PreCompact also prints the fixed instructions for the summary (its stdout IS used for that) and leaves
 *   the state photo in `.harness/` (compact.mjs; HARNESS_COMPACT=0 turns both off). Any failure: exit 0, no text.
 * - Claude Code tools outside the guarded kinds (kind "other": `mcp__*`, Agent, WebFetch, …) are recorded and
 *   allowed without evaluating any rule.
 */

import { evaluateRules, findRepoRoot } from "./guard-core.mjs";
import { normalize } from "./normalize.mjs";
import { recordEvent, recordSessionHook, SESSION_HOOK_PHASES } from "./telemetry.mjs";

let runtime = "";
let phase = "";
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--runtime" && i + 1 < args.length) {
    runtime = args[++i];
  } else if (args[i].startsWith("--runtime=")) {
    runtime = args[i].slice("--runtime=".length);
  } else if (args[i] === "--phase" && i + 1 < args.length) {
    phase = args[++i];
  } else if (args[i].startsWith("--phase=")) {
    phase = args[i].slice("--phase=".length);
  }
}

let input = "";
process.stdin.setEncoding("utf8");

process.stdin.on("data", (chunk) => {
  input += chunk;
});

process.stdin.on("end", () => {
  let payload = null;
  const trimmed = input.trim();
  if (trimmed) {
    try {
      payload = JSON.parse(trimmed);
    } catch {
      // Invalid JSON input, allow or fail safe
      payload = null;
    }
  }

  // v5: session phases are record-only; whatever happens, they answer nothing and exit 0.
  if ((!runtime || runtime === "claude-code") && Object.prototype.hasOwnProperty.call(SESSION_HOOK_PHASES, String(payload?.hook_event_name || ""))) {
    try {
      recordSessionHook(findRepoRoot(), payload);
    } catch {
      // Telemetry never breaks the agent.
    }
    if (payload.hook_event_name !== "PreCompact") process.exit(0);
    // L-005: instructions first (a slow photo must not cost them), then the photo. Loaded on demand so a broken
    // module can never take the guard down.
    import("./compact.mjs")
      .then(async (compact) => {
        const repoRoot = findRepoRoot();
        const text = compact.compactInstructions(repoRoot);
        if (text) process.stdout.write(text + "\n");
        await compact.writeSnapshot(repoRoot, { trigger: payload.trigger });
      })
      .catch(() => {})
      .finally(() => process.exit(0));
    return;
  }

  const isExplicitPost = phase === "post" || phase === "result";
  let normalized;
  let repoRoot = "";
  let result;
  try {
    normalized = normalize(payload, { runtime, phase });
    repoRoot = findRepoRoot();
    // v5: Claude Code tools outside the guarded kinds are only recorded (always allowed, no rule evaluated).
    const logOnly = normalized.runtime === "claude-code" && normalized.kind === "other" && Boolean(normalized.tool);
    result = logOnly ? { allowed: true } : evaluateRules(normalized, { repoRoot, runtime: normalized.runtime });
    recordEvent(normalized, result, { repoRoot });
  } catch (err) {
    // Post hooks must never fail or disrupt the agent tool call.
    if (isExplicitPost || normalized?.phase === "post" || normalized?.phase === "result") {
      process.stdout.write("{}\n");
      process.exit(0);
    }
    throw err;
  }

  const effectiveRuntime = normalized.runtime;

  if (normalized.phase === "post" || normalized.phase === "result") {
    if (effectiveRuntime === "antigravity") {
      // Antigravity does not support post-hook injection (stdout must be {})
      process.stdout.write("{}\n");
      process.exit(0);
    } else if (effectiveRuntime === "gemini-cli") {
      if (result.inject && result.context) {
        const out = {
          hookSpecificOutput: {
            hookEventName: "AfterTool",
            additionalContext: result.context,
          },
        };
        process.stdout.write(JSON.stringify(out) + "\n");
      } else {
        process.stdout.write("{}\n");
      }
      process.exit(0);
    } else if (effectiveRuntime === "opencode") {
      if (result.inject && result.context) {
        const out = {
          output: {
            output: result.context,
          },
          hookSpecificOutput: {
            additionalContext: result.context,
          },
        };
        process.stdout.write(JSON.stringify(out) + "\n");
      } else {
        process.stdout.write("{}\n");
      }
      process.exit(0);
    } else {
      // Claude Code default
      if (result.inject && result.context) {
        const out = {
          hookSpecificOutput: {
            hookEventName: "PostToolUse",
            additionalContext: result.context,
          },
        };
        process.stdout.write(JSON.stringify(out) + "\n");
      } else {
        process.stdout.write("{}\n");
      }
      process.exit(0);
    }
  }

  const ruleTag = result.ruleId ? `[${result.ruleId}] ` : "";
  const rewrite = result.allowed && typeof result.rewrite?.command === "string" ? result.rewrite.command : null;

  // shell.redundant-cd (L-003 #7): the only command rewrite, 0 extra calls.
  if (rewrite !== null && effectiveRuntime === "antigravity") {
    process.stdout.write(JSON.stringify({ decision: "allow", overwrite: { CommandLine: rewrite } }) + "\n");
    process.exit(0);
  }
  if (rewrite !== null && effectiveRuntime === "claude-code") {
    const out = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "allow",
        permissionDecisionReason: `${ruleTag}${result.reason || ""}`.trim(),
        updatedInput: { ...(payload?.tool_input || {}), command: rewrite },
      },
    };
    process.stdout.write(JSON.stringify(out) + "\n");
    process.exit(0);
  }

  if (effectiveRuntime === "antigravity") {
    if (result.allowed) {
      process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
      process.exit(0);
    } else {
      const reason = `Blocked by .claude/hooks/guard.sh: ${ruleTag}${result.reason}`;
      process.stdout.write(JSON.stringify({ decision: "deny", reason }) + "\n");
      process.exit(0);
    }
  } else {
    if (result.allowed) {
      process.stdout.write("{}\n");
      process.exit(0);
    } else {
      const reason = `Blocked by .claude/hooks/guard.sh: ${ruleTag}${result.reason}`;
      process.stderr.write(reason + "\n");
      process.exit(2);
    }
  }
});

/**
 * normalize.mjs
 * Normalizes tool call payloads from Claude Code, Gemini CLI, OpenCode, and Antigravity
 * into a canonical shape. Single source of truth: harness-kit/core/runtimes/*.json.
 */

function parseOptionalInt(val) {
  if (val === undefined || val === null || val === "") return undefined;
  const n = Number(val);
  return Number.isInteger(n) ? n : undefined;
}

/** v5: head and tail kept of a tool result for the telemetry `signals` scan (never stored). */
export const SIGNAL_SCAN_BYTES = 64 * 1024;

const utf8Bytes = (v) => (typeof v === "string" && v ? Buffer.byteLength(v, "utf8") : 0);

function jsonText(v) {
  try {
    return JSON.stringify(v) || "";
  } catch {
    return "";
  }
}

const PATH_ARG = /^(?:file_?path|notebook_path|absolute_?path|path|targetfile|cwd)$/i;

/**
 * v5 `inBytes`: UTF-8 bytes of the tool input that enters the context. Shell: the command; search: the pattern;
 * write: every text argument but the path (content, or old + new); anything else: the arguments as JSON.
 */
function inputBytes(kind, command, pattern, args) {
  if (kind === "shell") return utf8Bytes(command);
  if (kind === "search") return utf8Bytes(pattern);
  if (!args || typeof args !== "object") return undefined;
  if (kind === "write") {
    let n = 0;
    for (const [k, v] of Object.entries(args)) if (typeof v === "string" && !PATH_ARG.test(k)) n += utf8Bytes(v);
    return n;
  }
  return utf8Bytes(jsonText(args));
}

/** Text of a tool result of any shape (string, content blocks, `{ content }`, `{ file: { content } }`, else JSON). */
function responseText(resp) {
  if (typeof resp === "string") return resp;
  if (!resp || typeof resp !== "object") return "";
  const blocks = Array.isArray(resp) ? resp : Array.isArray(resp.content) ? resp.content : null;
  if (blocks) {
    const texts = blocks.map((b) => (typeof b === "string" ? b : typeof b?.text === "string" ? b.text : "")).filter(Boolean);
    if (texts.length) return texts.join("\n");
  }
  if (typeof resp.content === "string") return resp.content;
  if (typeof resp.file?.content === "string") return resp.file.content;
  return jsonText(resp);
}

function boundedForScan(text) {
  if (!text) return "";
  return text.length > 2 * SIGNAL_SCAN_BYTES ? `${text.slice(0, SIGNAL_SCAN_BYTES)}\n${text.slice(-SIGNAL_SCAN_BYTES)}` : text;
}

export function detectRuntime(payload, hint) {
  if (hint) return hint;
  if (!payload || typeof payload !== "object") return "claude-code";
  if (payload.toolCall && typeof payload.toolCall === "object") return "antigravity";
  if (payload.input && typeof payload.input === "object" && payload.input.tool) return "opencode";
  if (typeof payload.tool_name === "string") {
    const geminiTools = ["run_shell_command", "read_file", "read_many_files", "write_file", "replace"];
    if (geminiTools.includes(payload.tool_name)) return "gemini-cli";
    return "claude-code";
  }
  return "claude-code";
}

/**
 * Model that drives the session, when the runtime says so (L-003 #6 provenance). Antigravity sends `modelName`;
 * the Claude Code hook payload has none, so it comes from ANTHROPIC_MODEL / HARNESS_MODEL (telemetry.mjs falls back
 * to the transcript head). Empty string when unknown.
 */
export function resolveModel(payload, runtime, env = process.env) {
  const pick = (v) => (typeof v === "string" ? v : typeof v?.id === "string" ? v.id : "").trim();
  const own = runtime === "antigravity" ? pick(payload?.modelName) : pick(payload?.model);
  return (own || String(env?.ANTHROPIC_MODEL || env?.HARNESS_MODEL || "").trim()).slice(0, 100);
}

export function normalize(payload, options = {}) {
  const runtime = detectRuntime(payload, options.runtime);
  let kind = "other";
  let tool = "";
  let command = "";
  let filePath = "";
  let pattern = "";
  let startLine;
  let endLine;
  let limit;
  let paths = [];
  let targetPath = "";
  let isEdit = false;
  let cwd = "";
  let skill = "";

  if (runtime === "antigravity") {
    const tc = payload?.toolCall || {};
    tool = String(tc.name || "");
    const args = tc.args || {};
    cwd = String(
      (Array.isArray(payload?.workspacePaths) && payload.workspacePaths[0]) ||
        payload?.cwd ||
        "",
    );

    if (tool === "run_command") {
      kind = "shell";
      command = String(args.CommandLine || args.command || "");
    } else if (tool === "view_file" || tool === "read_file") {
      kind = "read";
      filePath = String(args.AbsolutePath || args.Path || args.file_path || "");
      startLine = parseOptionalInt(args.StartLine ?? args.start_line);
      endLine = parseOptionalInt(args.EndLine ?? args.end_line);
      if (endLine !== undefined) {
        limit = startLine !== undefined ? endLine - startLine + 1 : endLine;
      }
    } else if (
      [
        "write_to_file",
        "replace_file_content",
        "multi_replace_file_content",
        "write_file",
        "edit_file",
      ].includes(tool)
    ) {
      kind = "write";
      targetPath = String(args.TargetFile || args.Path || args.file_path || "");
      isEdit = tool !== "write_to_file" && tool !== "write_file";
    }
  } else if (runtime === "opencode") {
    tool = String(payload?.input?.tool || "");
    const args = payload?.output?.args || payload?.input?.args || {};
    cwd = String(payload?.cwd || payload?.input?.cwd || "");

    if (tool === "bash") {
      kind = "shell";
      command = String(args.command || "");
    } else if (tool === "read") {
      kind = "read";
      filePath = String(args.filePath || args.file_path || "");
      startLine = parseOptionalInt(args.offset);
      limit = parseOptionalInt(args.limit);
    } else if (["write", "edit", "apply_patch"].includes(tool)) {
      kind = "write";
      targetPath = String(args.filePath || args.file_path || "");
      isEdit = tool === "edit" || tool === "apply_patch";
    }
  } else if (runtime === "gemini-cli") {
    tool = String(payload?.tool_name || "");
    const args = payload?.tool_input || {};
    cwd = String(payload?.cwd || "");

    if (tool === "run_shell_command") {
      kind = "shell";
      command = String(args.command || "");
    } else if (tool === "read_file") {
      kind = "read";
      filePath = String(args.file_path || args.absolute_path || "");
      startLine = parseOptionalInt(args.start_line);
      endLine = parseOptionalInt(args.end_line);
      limit = parseOptionalInt(args.limit);
      if (endLine !== undefined && limit === undefined) {
        limit = startLine !== undefined ? endLine - startLine + 1 : endLine;
      }
    } else if (tool === "read_many_files") {
      kind = "read_many";
      if (Array.isArray(args.include)) {
        paths = args.include.map(String);
      } else if (Array.isArray(args.paths)) {
        paths = args.paths.map(String);
      } else if (typeof args.paths === "string") {
        paths = args.paths.split("\n").filter(Boolean);
      }
    } else if (tool === "write_file" || tool === "replace") {
      kind = "write";
      targetPath = String(args.file_path || args.absolute_path || "");
      isEdit = tool === "replace";
    }
  } else {
    // Claude Code default
    tool = String(payload?.tool_name || "");
    const args = payload?.tool_input || {};
    cwd = String(payload?.cwd || "");

    // PowerShell es el shell nativo de Claude Code en Windows: mismo guard que Bash.
    if (tool === "Bash" || tool === "PowerShell") {
      kind = "shell";
      command = String(args.command || "");
    } else if (tool === "Read") {
      kind = "read";
      filePath = String(args.file_path || args.absolute_path || "");
      startLine = parseOptionalInt(args.offset);
      limit = parseOptionalInt(args.limit);
    } else if (tool === "Grep" || tool === "Glob") {
      kind = "search";
      pattern = String(args.pattern || "");
      filePath = String(args.path || "");
    } else if (["Write", "Edit", "NotebookEdit"].includes(tool)) {
      kind = "write";
      targetPath = String(args.file_path || args.notebook_path || "");
      isEdit = tool === "Edit" || tool === "NotebookEdit";
    } else if (tool === "Skill") {
      // Telemetry only (L-003): skill name, never blocked (evaluateOnce default → allow).
      kind = "skill";
      skill = String(args.skill || "").trim();
    }
  }

  const isBounded = typeof limit === "number" && limit > 0 && limit <= 300;

  const toolArgs =
    runtime === "antigravity"
      ? payload?.toolCall?.args
      : runtime === "opencode"
        ? payload?.output?.args || payload?.input?.args
        : payload?.tool_input;
  const inBytes = inputBytes(kind, command, pattern, toolArgs);

  let phase = options.phase || "pre";
  if (!options.phase) {
    const event = payload?.hook_event_name || payload?.hookEventName;
    if (event === "PostToolUse" || event === "PostToolUseFailure" || event === "AfterTool") {
      phase = "post";
    } else if (
      payload?.input?.tool &&
      (payload?.output?.output !== undefined || typeof payload?.output === "string")
    ) {
      phase = "post";
    } else if (payload?.tool_response || payload?.toolResponse) {
      phase = "post";
    } else if (
      runtime === "antigravity" &&
      payload &&
      Object.prototype.hasOwnProperty.call(payload, "error")
    ) {
      phase = "post";
    }
  }

  const toolUseId = String(
    payload?.tool_use_id ||
      payload?.toolCall?.id ||
      payload?.input?.callID ||
      payload?.call_id ||
      "",
  );

  let output = "";
  if (payload?.tool_response) {
    if (typeof payload.tool_response === "string") {
      output = payload.tool_response;
    } else if (typeof payload.tool_response === "object") {
      const parts = [];
      if (payload.tool_response.stdout) parts.push(String(payload.tool_response.stdout));
      if (payload.tool_response.stderr) parts.push(String(payload.tool_response.stderr));
      if (payload.tool_response.llmContent) parts.push(String(payload.tool_response.llmContent));
      if (payload.tool_response.returnDisplay && typeof payload.tool_response.returnDisplay === "string") {
        parts.push(payload.tool_response.returnDisplay);
      }
      output = parts.join("\n");
    }
  } else if (payload?.output) {
    if (typeof payload.output === "string") {
      output = payload.output;
    } else if (payload.output.output) {
      output = String(payload.output.output);
    }
  }

  let error = "";
  let ok;
  if (phase === "post" || phase === "result") {
    const rawError = payload?.error ?? payload?.tool_response?.error ?? payload?.output?.error;
    if (typeof rawError === "string") {
      error = rawError.trim();
    } else if (rawError && typeof rawError === "object") {
      error = String(rawError.message || JSON.stringify(rawError));
    }

    const hookEvent = payload?.hook_event_name || payload?.hookEventName;
    const resp = payload?.tool_response;
    const exitCode =
      typeof resp?.exit_code === "number"
        ? resp.exit_code
        : typeof resp?.exitCode === "number"
          ? resp.exitCode
          : typeof payload?.output?.metadata?.exit === "number"
            ? payload.output.metadata.exit
            : undefined;

    const failed =
      hookEvent === "PostToolUseFailure" ||
      payload?.is_interrupt === true ||
      Boolean(error) ||
      resp?.interrupted === true ||
      resp?.is_error === true ||
      resp?.isError === true ||
      (typeof exitCode === "number" && exitCode !== 0);

    ok = !failed;
  }

  // v5: size of the result for every tool, and a bounded head + tail of its text for the `signals` scan.
  let outBytes;
  let signalText = "";
  if (phase === "post" || phase === "result") {
    const resp = payload?.tool_response ?? payload?.toolResponse;
    let text = output;
    if (!text && kind !== "shell" && resp !== undefined && resp !== null) text = responseText(resp);
    if (!text && error) text = error;
    if (text || (resp !== undefined && resp !== null) || payload?.output !== undefined) outBytes = utf8Bytes(text);
    signalText = boundedForScan(text);
  }

  return {
    runtime,
    kind,
    tool,
    command,
    filePath,
    pattern,
    startLine,
    endLine,
    limit,
    isBounded,
    paths,
    targetPath,
    isEdit,
    cwd,
    skill,
    toolUseId,
    phase,
    output,
    error,
    ok,
    inBytes,
    outBytes,
    signalText,
    model: resolveModel(payload, runtime, options.env),
    raw: payload,
  };
}

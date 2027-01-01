import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { normalize } from "../core/guard/normalize.mjs";
// @ts-expect-error - mjs module
import { buildEvent, countableSignals, detectWake, loadTelemetryExtensions } from "../core/guard/telemetry.mjs";

// L-006 (GOZS-1896): detectWake resuelve alias del CLI (punto 6a) y orch.content-file-outside solo cuenta cuando
// la frase viene de publicar con --content-file/--description-file (punto 3).

const wakeSpec = loadTelemetryExtensions("").wake;
const shellCall = (command: string) =>
  normalize({ session_id: "s-l006", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
const shellPost = (command: string, stderr: string) =>
  normalize({
    session_id: "s-l006",
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: { command },
    tool_response: { stdout: "", stderr, interrupted: false },
  });

describe("detectWake con alias del CLI (6a)", () => {
  it('Git Bash: M="$MULTICA_CLI_PATH" detrás de un heredoc y "$M" chat wakeup create --every 10m', () => {
    const command = [
      'M="$MULTICA_CLI_PATH"',
      "cat > instr.md <<'EOF'",
      "Cuando mergee, avisá.",
      "EOF",
      '"$M" chat wakeup create --every 10m --title PR --instruction-file instr.md',
    ].join("\n");
    expect(detectWake(command, wakeSpec)).toEqual({ scope: "chat", mode: "every" });
    expect(buildEvent(shellCall(command), { allowed: true }).wake).toEqual({ scope: "chat", mode: "every" });
  });

  it("PowerShell: $m = $env:MULTICA_CLI_PATH; & $m chat wakeup create --every 10m", () => {
    expect(detectWake("$m = $env:MULTICA_CLI_PATH; & $m chat wakeup create --every 10m", wakeSpec)).toEqual({ scope: "chat", mode: "every" });
  });

  it("alias sin comillas y con condición", () => {
    expect(detectWake("M=$MULTICA_CLI_PATH; $M issue wakeup create GOZS-1 --until-pr checks", wakeSpec)).toEqual({ scope: "issue", mode: "until", cond: "pr" });
  });

  it("no cuenta variables que no vienen del CLI ni un heredoc cuyo cuerpo menciona el comando", () => {
    expect(detectWake('M="$HOME/bin/tool"; "$M" chat wakeup create --every 10m', wakeSpec)).toBeNull();
    expect(detectWake("\"$M\" chat wakeup create --every 10m", wakeSpec)).toBeNull();
    const heredoc = ["cat > nota.md <<'EOF'", 'M="$MULTICA_CLI_PATH"', '"$M" chat wakeup create --every 10m', "EOF"].join("\n");
    expect(detectWake(heredoc, wakeSpec)).toBeNull();
    const aliasInHeredoc = ["cat > nota.md <<'EOF'", 'M="$MULTICA_CLI_PATH"', "EOF", '"$M" chat wakeup create --every 10m'].join("\n");
    expect(detectWake(aliasInHeredoc, wakeSpec)).toBeNull();
  });
});

describe("orch.content-file-outside solo al publicar con --content-file (3)", () => {
  const OUTSIDE = 'Error: --content-file path "../r.md" resolves outside the current working directory';
  const id = "orch.content-file-outside";

  it("cuenta con issue comment add --content-file fuera de la cwd", () => {
    const ev = buildEvent(shellPost('"$MULTICA_CLI_PATH" issue comment add GOZS-1 --content-file ../r.md', OUTSIDE), { allowed: true });
    expect(ev.signals).toEqual([id]);
    const desc = 'Error: --description-file path "../d.md" resolves outside the current working directory';
    expect(buildEvent(shellPost("multica issue create --title x --description-file ../d.md", desc), { allowed: true }).signals).toEqual([id]);
    expect(buildEvent(shellPost("multica issue update GOZS-1 --description-file=../d.md", desc), { allowed: true }).signals).toEqual([id]);
  });

  it("no cuenta con issue comment list", () => {
    const ev = buildEvent(shellPost("multica issue comment list GOZS-1 --output json", OUTSIDE), { allowed: true });
    expect(ev).not.toHaveProperty("signals");
  });

  it("no cuenta con un error de --attachment", () => {
    const err = 'Error: --attachment path "../shot.png" resolves outside the current working directory';
    const ev = buildEvent(shellPost("multica issue comment add GOZS-1 --content-file ./r.md --attachment ../shot.png", err), { allowed: true });
    expect(ev).not.toHaveProperty("signals");
  });

  it("no cuenta sin --content-file/--description-file en el comando", () => {
    const ev = buildEvent(shellPost('multica issue comment add GOZS-1 --content "hola"', OUTSIDE), { allowed: true });
    expect(ev).not.toHaveProperty("signals");
  });

  it("el informe profundo aplica el mismo filtro con el comando guardado; requires: orch sigue igual", () => {
    const ext = loadTelemetryExtensions("");
    const post = { kind: "shell", orch: ["issue comment add"] };
    expect(countableSignals([id], post, ext, "multica issue comment add GOZS-1 --content-file ../r.md")).toEqual([id]);
    expect(countableSignals([id], post, ext, "multica issue comment add GOZS-1 --attachment ../a.png")).toEqual([]);
    expect(countableSignals([id], { kind: "shell", orch: ["issue comment list"] }, ext, "multica issue comment list GOZS-1")).toEqual([]);
    // Retrocompatibilidad: sin orch no cuenta (requires: "orch"); sin comando conocido no se exige el flag.
    expect(countableSignals(["orch.plain-mention", id], { kind: "shell" }, ext, "grep x")).toEqual([]);
    expect(countableSignals([id], post, ext)).toEqual([id]);
    expect(countableSignals(["orch.plain-mention"], { kind: "shell", orch: ["issue comment list"] }, ext, "x")).toEqual(["orch.plain-mention"]);
    expect(countableSignals([id], { kind: "mcp" }, ext)).toEqual([id]);
  });
});

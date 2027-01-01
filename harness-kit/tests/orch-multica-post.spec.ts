import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, isObserveAllowed, loadRules, mergeRulesById, plainMentions, ruleMode } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { normalize } from "../core/guard/normalize.mjs";
// @ts-expect-error - mjs module
import { buildEvent } from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import { analyzeV5 } from "../core/lib/telemetry-deep.mjs";
// @ts-expect-error - mjs module
import { parseArgs as parsePostArgs } from "../adapters/multica/scripts/multica-post.mjs";

// GOZS-1834 (L-005, parte orch.*): O1 @Fresias en los briefs, O2 guard multica.post-required, O3 detector orch.*.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

const telemetryDir = mkdtempSync(path.join(tmpdir(), "orch-post-telemetry-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
const temps: string[] = [telemetryDir];
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

type Result = Record<string, any>;
const run = (command: string, cwd = repoRoot, rules?: unknown): Result =>
  evaluateRules({ kind: "shell", phase: "pre", runtime: "claude-code", command, cwd }, { repoRoot, ...(rules ? { rules } : {}) });
const CLI = '"$MULTICA_CLI_PATH"';

describe("O1: @Fresias no queda suelto en los briefs generados", () => {
  const briefs = [
    "AGENTS.md",
    "harness/systemprompt.md",
    "harness/guardrails.local.md",
    "harness/bench/briefs/pm-gozster.md",
    "harness/skills/harness-tools/SKILL.md",
    ".claude/skills/harness-tools/SKILL.md",
    ".agents/skills/harness-tools/SKILL.md",
  ];
  it.each(briefs)("%s no tiene @Fresias fuera de código ni enlaces", (file) => {
    const text = readFileSync(path.join(repoRoot, file), "utf8");
    expect(plainMentions(text)).not.toContain("Fresias");
  });
  it("AGENTS.md nombra a Gabriel con el usuario de GitHub entre comillas invertidas", () => {
    const agents = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8");
    expect(agents).toContain("aprobación de Gabriel (`Fresias` en GitHub)");
    expect(agents).toContain("`harness-authorized` de Gabriel (`Fresias`;");
  });
});

describe("O2: multica.post-required (enforce)", () => {
  it("--content-file fuera de la cwd: deniega con el comando multica-post exacto, con --parent y adjuntos", () => {
    const res = run(`${CLI} issue comment add GOZS-7 --parent c-1 --content-file ../x.md --attachment ../shot.png --output table`);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    // L-006: el adjunto fuera de la cwd también lo rechaza el CLI: se copia adentro antes de publicar.
    expect(res.reason).toContain(
      "cp ../shot.png ./shot.png && node harness-kit/adapters/multica/scripts/multica-post.mjs GOZS-7 --file ../x.md --parent c-1 --attachment ./shot.png",
    );
    expect(res.reason).toContain("--status in_review");
  });

  it("desde el workdir (fuera del repo) sugiere la ruta absoluta del script", () => {
    const workdir = path.dirname(repoRoot);
    const res = run(`multica issue comment add GOZS-7 --content-file ${path.join(path.dirname(workdir), "r.md")}`, workdir);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain(`${repoRoot.replace(/\\/g, "/")}/harness-kit/adapters/multica/scripts/multica-post.mjs GOZS-7`);
  });

  it("@nombre suelto en el heredoc del cuerpo, en el archivo o en --content: deniega y nombra la mención", () => {
    const heredoc = `cat > ./r.md <<'EOF'\nListo, @qa-eng: revisá el PR.\nEOF\n${CLI} issue comment add GOZS-7 --content-file ./r.md`;
    expect(run(heredoc)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(run(heredoc).reason).toContain("@qa-eng suelto");

    const dir = mkdtempSync(path.join(tmpdir(), "orch-post-body-"));
    temps.push(dir);
    writeFileSync(path.join(dir, "r.md"), "Pedido a @Fresias para aprobar.\n");
    const fromFile = run(`multica issue comment add GOZS-7 --content-file ./r.md`, dir);
    expect(fromFile).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(fromFile.reason).toContain("`Fresias`");

    expect(run(`multica issue comment add GOZS-7 --content "ping @Gabriel"`)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("CLI guardado en una variable o dentro de $(…) / backticks: deniega igual (ronda 1 de QA)", () => {
    const forms = [
      'M="$MULTICA_CLI_PATH"; "$M" issue comment add X --content-file ../r.md',
      "$m = $env:MULTICA_CLI_PATH; & $m issue comment add X --content-file ..\\r.md",
      'B=$("$MULTICA_CLI_PATH" issue create --title t --description-file ../d.md)',
      "B=`multica issue update X --description-file ../d.md`",
      'M="$MULTICA_CLI_PATH"; "$M" issue comment add X --content "ping @qa-eng"',
    ];
    for (const command of forms) expect(run(command), command).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    // Texto literal entre comillas simples no es una sustitución; un archivo adentro con la variable pasa.
    expect(run("echo '$(multica issue comment add X --content-file ../r.md)'").ruleId).not.toBe("multica.post-required");
    expect(run('M="$MULTICA_CLI_PATH"; "$M" issue comment add X --content-file ./r.md').ruleId).not.toBe("multica.post-required");
  });

  it("issue create / update con --description-file fuera de la cwd: deniega y dice cómo moverlo adentro", () => {
    const res = run("multica issue create --title x --description-file ../d.md");
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("`cp ../d.md ./d.md`");
    expect(run("multica issue update GOZS-7 --description-file ../d.md").ruleId).toBe("multica.post-required");
  });

  it("no deniega: multica-post, handles en código o enlaces, emails, paquetes, archivo adentro y --help", () => {
    const allowed = [
      "node harness-kit/adapters/multica/scripts/multica-post.mjs GOZS-7 --file ../x.md --status in_review",
      `cat > ./r.md <<'EOF'\nAprobación de Gabriel (\`@Fresias\` en GitHub), [@qa-eng](mention://agent/1), a@b.com y @types/node.\n\`\`\`\n@decorador\n\`\`\`\nEOF\n${CLI} issue comment add GOZS-7 --content-file ./r.md`,
      `${CLI} issue comment add GOZS-7 --content-file ./r.md --output table`,
      "multica issue comment add --help",
      'grep -n "resolves outside the current working directory" .claude/skills/harness-tools/SKILL.md',
    ];
    for (const command of allowed) expect(run(command).ruleId, command).not.toBe("multica.post-required");
  });

  it("enforce por defecto y conmutable a observe / off desde rules.local.json", () => {
    expect(isObserveAllowed("multica.post-required")).toBe(true);
    expect(ruleMode("multica.post-required", loadRules({ repoRoot }))).toBe("enforce");
    const withMode = (mode: string) => mergeRulesById(loadRules({ repoRoot }), [{ id: "multica.post-required", mode }]);
    const cmd = "multica issue comment add GOZS-7 --content-file ../x.md";
    expect(run(cmd, repoRoot, withMode("observe"))).toMatchObject({ allowed: true, observe: true, ruleId: "multica.post-required" });
    expect(run(cmd, repoRoot, withMode("off")).allowed).toBe(true);
  });

  it("multica-post acepta --attachment repetible, que el deny sugiere para el comentario final", () => {
    expect(parsePostArgs(["GOZS-7", "--file", "r.md", "--attachment", "a.png", "--attachment=b.png"]).attachments).toEqual(["a.png", "b.png"]);
  });
});

describe("O3: orch.* solo cuenta si el comando corrió el CLI de Multica", () => {
  const OUTSIDE = "error: --content-file ../r.md resolves outside the current working directory";
  const post = (command: string, stdout: string) =>
    normalize({ session_id: "s-o3", hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout, stderr: "", interrupted: false } });

  it("un grep sobre SKILL.md que imprime el texto del CLI no es orch.content-file-outside; el CLI sí", () => {
    const grep = buildEvent(post("grep -n multica-post .claude/skills/harness-tools/SKILL.md", `SKILL.md:30: ${OUTSIDE}`), { allowed: true });
    expect(grep.signals ?? []).not.toContain("orch.content-file-outside");
    const cli = buildEvent(post(`${CLI} issue comment add GOZS-7 --content-file ../r.md`, OUTSIDE), { allowed: true });
    expect(cli.signals).toEqual(["orch.content-file-outside"]);
  });

  it("con el CLI en una variable o en $(…), la señal orch.* se conserva (ronda 1 de QA)", () => {
    const noAgent = "comment added; it triggered no agent through mentions or squad routing";
    const alias = buildEvent(post('M="$MULTICA_CLI_PATH"; "$M" issue comment add GOZS-7 --content-file ./r.md', noAgent), { allowed: true });
    expect(alias.signals).toEqual(["orch.no-agent-triggered"]);
    const sub = buildEvent(post('B=$("$MULTICA_CLI_PATH" issue create --title t --description-file ../d.md)', OUTSIDE), { allowed: true });
    expect(sub.signals).toEqual(["orch.content-file-outside"]);
  });

  it("las señales que no son del orquestador no cambian", () => {
    expect(buildEvent(post("bash harness-gate.sh", "[harness gate] la etapa build se cortó por plazo"), { allowed: true }).signals).toEqual(["gate.exit-124"]);
  });

  it("el reporte profundo aplica el mismo detector a eventos ya guardados (recalcula la base)", () => {
    const base = Date.parse("2026-12-26T00:00:00Z");
    const e = (i: number, extra: Record<string, unknown>) => ({
      v: 5, ts: new Date(base + i * 1000).toISOString(), session: "s1", runtime: "claude-code", phase: "post", kind: "shell", decision: "allow", id: `t${i}`, ...extra,
    });
    const events = [
      e(1, { cmd: "grep -n multica-post SKILL.md", signals: ["orch.content-file-outside"] }),
      e(2, { cmd: "multica issue comment add X --content-file ../r.md", orch: ["issue comment add"], signals: ["orch.content-file-outside"] }),
      e(3, { cmd: "grep plain telemetry.json", signals: ["orch.plain-mention", "gate.exit-75"] }),
      // Evento guardado con el detector anterior (sin `orch`): se deriva del comando y cuenta.
      e(4, { session: "s2", cmd: 'M="$MULTICA_CLI_PATH"; "$M" issue comment add X --content-file ./r.md', signals: ["orch.no-agent-triggered"] }),
    ];
    const json = analyzeV5(events, {}).json;
    expect(json.signals.bySignal).toEqual({
      "orch.content-file-outside": { count: 1, sessions: 1 },
      "gate.exit-75": { count: 1, sessions: 1 },
      "orch.no-agent-triggered": { count: 1, sessions: 1 },
    });
  });
});

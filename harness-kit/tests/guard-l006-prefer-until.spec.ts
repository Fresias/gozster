import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules } from "../core/guard/guard-core.mjs";

// L-006 (GOZS-1896, punto 6b): multica.prefer-until cubre `wakeup update`, `--after` corto y `--mode continuous`.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

const telemetryDir = mkdtempSync(path.join(tmpdir(), "l006-telemetry-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  rmSync(telemetryDir, { recursive: true, force: true });
});

const run = (command: string): Record<string, any> =>
  evaluateRules({ kind: "shell", phase: "pre", runtime: "claude-code", command, cwd: repoRoot }, { repoRoot });

// El caso real del diagnóstico D2: alias `M` detrás de un heredoc con el brief del wakeup.
const HEREDOC_ALIAS = [
  'M="$MULTICA_CLI_PATH"',
  "cat > instr.md <<'EOF'",
  "Revisá si la PR mergeó. multica chat wakeup create --until-pr x",
  "EOF",
  '"$M" chat wakeup create --every 10m --title "PR" --instruction-file instr.md',
].join("\n");

describe("multica.prefer-until (L-006): bloquea", () => {
  it.each([
    ["heredoc + alias \"$M\" con --every 10m", HEREDOC_ALIAS, "chat", "--every 10m"],
    ["--after 10m", "multica issue wakeup create GOZS-1 --after 10m", "issue", "--after 10m"],
    ["--after=30m en chat", "multica chat wakeup create --after=30m --title x --instruction y", "chat", "--after 30m"],
    ["update --every 15m", "multica issue wakeup update GOZS-1 0f3c --every 15m", "issue", "--every 15m"],
    ["chat update --cron", "multica chat wakeup update 0f3c --cron '*/5 * * * *'", "chat", "--cron"],
    ["--mode continuous con --event", "multica issue wakeup create GOZS-1 --event task.completed --mode continuous", "issue", "--mode continuous"],
    ["--mode=continuous en update", '"$MULTICA_CLI_PATH" issue wakeup update GOZS-1 0f3c --event task.completed --mode=continuous', "issue", "--mode continuous"],
    ["PowerShell con alias y --mode continuous", '$m = $env:MULTICA_CLI_PATH; & $m issue wakeup create GOZS-1 --until-pr checks --mode continuous', "issue", "--mode continuous"],
  ] as const)("%s", (_name, command, scope, why) => {
    const res = run(command);
    expect(res, command).toMatchObject({ allowed: false, ruleId: "multica.prefer-until" });
    expect(res.reason).toContain(why);
    expect(res.reason).toContain(`multica ${scope} wakeup`);
    expect(res.reason).toContain(scope === "issue" ? "--until-pr checks|merged|conflicts" : "--until-reply <ISSUE>");
    expect(res.reason).toContain("un wakeup sin novedad termina sin comentar");
  });
});

describe("multica.prefer-until (L-006): pasa", () => {
  it.each([
    "multica issue wakeup create GOZS-1 --after 60m",
    "multica chat wakeup create --after 2h --title x --instruction y",
    "multica issue wakeup update GOZS-1 0f3c --every 60m",
    "multica issue wakeup create GOZS-1 --until-pr checks",
    'M="$MULTICA_CLI_PATH"; "$M" issue wakeup create GOZS-1 --until-pr checks',
    "multica issue wakeup create GOZS-1 --event task.completed --mode once",
    "multica issue wakeup create GOZS-1 --at 2027-01-02T09:00:00Z",
    "multica issue wakeup update --help",
    "multica issue wakeup create --help",
    "cat > nota.md <<'EOF'\nmultica issue wakeup update GOZS-1 0f3c --mode continuous\nEOF",
  ])("%s", (command) => {
    expect(run(command).ruleId, command).not.toBe("multica.prefer-until");
  });
});

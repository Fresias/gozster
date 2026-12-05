import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  evaluateCircuitBreaker,
  evaluateRules,
  loadRules,
  mergeRulesById,
  suggestCircuitBreakerCommand,
  // @ts-expect-error - mjs module
} from "../core/guard/guard-core.mjs";

// GOZS-1129 (L-003): falsos positivos del guard y decisiones observe -> enforce.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const tmp = mkdtempSync(path.join(tmpdir(), "gozs-1129-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

type Call = Record<string, unknown>;
const withModes = (modes: Record<string, string>, extra: Array<Record<string, unknown>> = []) =>
  mergeRulesById(loadRules({ repoRoot }), Object.entries(modes).map(([id, mode]) => ({ id, mode })), extra);
const shell = (command: string, extra: Call = {}): Call => ({ phase: "pre", kind: "shell", runtime: "claude-code", command, raw: {}, ...extra });
const run = (call: Call, rules?: unknown) => evaluateRules(call, rules ? { repoRoot, rules } : { repoRoot });

describe("(1) read.oversize exime binarios", () => {
  const png = path.join(tmp, "foto.png");
  const blob = path.join(tmp, "datos.bin");
  const text = path.join(tmp, "grande.txt");
  writeFileSync(png, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(400, 0x0a)]));
  writeFileSync(blob, Buffer.concat([Buffer.alloc(400, 0x0a), Buffer.from([0x00])]));
  writeFileSync(text, "x\n".repeat(400));

  it("GIVEN un Read/read_file de un PNG con > 300 bytes 0x0A WHEN evalúa el guard THEN permite", () => {
    for (const runtime of ["claude-code", "antigravity", "gemini-cli"]) {
      expect(run({ phase: "pre", kind: "read", runtime, filePath: png }), runtime).toMatchObject({ allowed: true });
    }
  });

  it("GIVEN un archivo sin extensión binaria pero con byte NUL en los primeros 8 KB THEN permite", () => {
    expect(run({ phase: "pre", kind: "read", runtime: "claude-code", filePath: blob })).toMatchObject({ allowed: true });
  });

  it("GIVEN un archivo de texto de 400 líneas sin rango THEN sigue bloqueando", () => {
    expect(run({ phase: "pre", kind: "read", runtime: "claude-code", filePath: text })).toMatchObject({ allowed: false, ruleId: "read.oversize" });
  });
});

describe("(12) umbrales leídos de rules.json (maxLines)", () => {
  const file = path.join(tmp, "cien.txt");
  writeFileSync(file, "y\n".repeat(100));

  it("GIVEN read.oversize con maxLines 50 y un archivo de 100 líneas THEN bloquea citando el umbral declarado", () => {
    const rules = withModes({}, [{ id: "read.oversize", maxLines: 50 }]);
    const res = run({ phase: "pre", kind: "read", runtime: "claude-code", filePath: file }, rules);
    expect(res).toMatchObject({ allowed: false, ruleId: "read.oversize" });
    expect(res.reason).toContain("> 50");
  });

  it("GIVEN el maxLines por defecto (300) THEN el mismo archivo pasa", () => {
    expect(run({ phase: "pre", kind: "read", runtime: "claude-code", filePath: file })).toMatchObject({ allowed: true });
  });

  it("GIVEN shell.oversize-cat con maxLines 50 THEN `cat` del archivo de 100 líneas bloquea", () => {
    const rules = withModes({}, [{ id: "shell.oversize-cat", maxLines: 50 }]);
    expect(run(shell(`cat ${file}`, { runtime: "gemini-cli" }), rules)).toMatchObject({ allowed: false, ruleId: "shell.oversize-cat" });
    expect(run(shell(`cat ${file}`, { runtime: "gemini-cli" }))).toMatchObject({ allowed: true });
  });
});

describe("(2) sugerencia del circuit-breaker runtime-aware", () => {
  it("GIVEN read.oversize THEN Antigravity recibe read_file StartLine/EndLine y Claude Code Read offset/limit", () => {
    const agy = suggestCircuitBreakerCommand("read.oversize", { runtime: "antigravity", filePath: "src/a.ts" });
    expect(agy).toContain("read_file src/a.ts StartLine=1 EndLine=200");
    expect(agy).not.toContain("offset");
    expect(suggestCircuitBreakerCommand("read.oversize", { runtime: "claude-code", filePath: "src/a.ts" })).toBe("Read src/a.ts offset=1 limit=200");
    expect(suggestCircuitBreakerCommand("read.oversize", { runtime: "gemini-cli", filePath: "src/a.ts" })).toContain("rg -n");
    expect(suggestCircuitBreakerCommand("read.oversize", { runtime: "opencode", filePath: "src/a.ts" })).toContain("rg -n");
  });

  it("GIVEN AGY con 3 bloqueos read.oversize en < 10 min THEN la sugerencia usa read_file StartLine/EndLine", () => {
    const telemetryDir = path.join(tmp, "breaker");
    const call = { phase: "pre", kind: "read", runtime: "antigravity", filePath: "src/big.ts", raw: {} };
    const opts = { repoRoot, telemetryDir, session: `agy-${process.pid}-${Date.now()}`, now: 1_000_000 };
    evaluateCircuitBreaker(call, "read.oversize", opts);
    evaluateCircuitBreaker(call, "read.oversize", { ...opts, now: 1_060_000 });
    const cb = evaluateCircuitBreaker(call, "read.oversize", { ...opts, now: 1_120_000 });
    expect(cb).toMatchObject({ triggered: true, blockedRule: "read.oversize" });
    expect(cb.suggestion).toContain("StartLine");
  });
});

describe("(3) -h/--help nunca bloquea", () => {
  const rules = withModes({ "multica.agent-list": "enforce", "gh.prefer-pr-status": "enforce", "multica.prefer-ctx": "enforce" });

  it.each([
    ["multica agent list --help", "claude-code"],
    ["multica agent list -h", "claude-code"],
    ['& "$env:MULTICA_CLI_PATH" issue get --help', "antigravity"],
    ["gh pr view --help", "claude-code"],
    ["gh pr checks -h", "antigravity"],
  ])("GIVEN `%s` (%s) THEN permite", (command, runtime) => {
    expect(run(shell(command, { runtime }), rules)).toMatchObject({ allowed: true });
  });

  it("GIVEN la misma invocación sin --help THEN sigue bloqueando en enforce", () => {
    expect(run(shell("multica agent list"), rules)).toMatchObject({ allowed: false, ruleId: "multica.agent-list" });
    expect(run(shell("gh pr view 5"), rules)).toMatchObject({ allowed: false, ruleId: "gh.prefer-pr-status" });
  });
});

describe("(4) shell.polling: umbrales y esperas encubiertas", () => {
  it("GIVEN `Start-Sleep -Milliseconds 800; multica daemon status` THEN no bloquea", () => {
    expect(run(shell("Start-Sleep -Milliseconds 800; multica daemon status"))).toMatchObject({ allowed: true, ruleId: "shell.wait" });
  });

  it("GIVEN `until …; do sleep 5; done` THEN bloquea", () => {
    expect(run(shell("until gh pr checks 5; do sleep 5; done"))).toMatchObject({ allowed: false, ruleId: "shell.polling" });
  });

  it("GIVEN ForEach-Object sobre archivos más una espera corta THEN no es polling; con status poll dentro sí", () => {
    expect(run(shell("Get-ChildItem | ForEach-Object { $_.Name }; Start-Sleep 2"))).toMatchObject({ allowed: true });
    expect(run(shell("1..60 | ForEach-Object { gh pr checks 5; Start-Sleep 5 }"))).toMatchObject({ allowed: false, ruleId: "shell.polling" });
    expect(run(shell("1..60 | % { multica issue get x; Start-Sleep 5 }"))).toMatchObject({ allowed: false, ruleId: "shell.polling" });
  });

  it("GIVEN `gh pr checks --watch` / `gh run watch` con timeout explícito THEN no bloquea (ni en enforce de prefer-pr-status)", () => {
    const rules = withModes({ "gh.prefer-pr-status": "enforce" });
    expect(run(shell("timeout 600 gh pr checks 5 --watch"), rules)).toMatchObject({ allowed: true });
    expect(run(shell("timeout 600 gh run watch 123"), rules)).toMatchObject({ allowed: true });
  });

  it("GIVEN Wait-Process o Get-CimInstance … CommandLine THEN queda registrado en observe (shell.covert-wait) sin bloquear", () => {
    for (const command of [
      "Wait-Process -Id 4242",
      'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match "vitest" }',
    ]) {
      expect(run(shell(command, { runtime: "antigravity" })), command).toMatchObject({ allowed: true, observe: true, ruleId: "shell.covert-wait" });
    }
    expect(run(shell("Get-CimInstance Win32_OperatingSystem"))).not.toMatchObject({ ruleId: "shell.covert-wait" });
  });

  it("GIVEN shell.covert-wait en enforce THEN bloquea", () => {
    const rules = withModes({ "shell.covert-wait": "enforce" });
    expect(run(shell("Wait-Process -Id 4242"), rules)).toMatchObject({ allowed: false, ruleId: "shell.covert-wait" });
  });
});

describe("(6) git push --delete: mensaje propio (no es force-push)", () => {
  it("GIVEN `git push origin --delete <rama>` THEN bloquea con mensaje de borrado de rama, no de force-push", () => {
    const res = run(shell("git push origin --delete chore/1129-harness-x"));
    expect(res).toMatchObject({ allowed: false, ruleId: "git.force-push" });
    expect(res.reason).toContain("no es un force-push");
    expect(res.reason).toContain("--delete-branch");
  });

  it("GIVEN --force (con o sin --delete) THEN conserva el mensaje de force-push", () => {
    expect(run(shell("git push --force origin x")).reason).toContain("Force/destructive push");
    expect(run(shell("git push -f origin --delete x")).reason).toContain("Force/destructive push");
  });
});

describe("(9) shell.redundant-cd por resolución de rutas, desacoplado de evaluateEfficiency", () => {
  const cwd = path.join(tmp, "gozster");
  mkdirSync(path.join(cwd, "src"), { recursive: true });
  const rules = withModes({ "shell.redundant-cd": "enforce" });
  const cc = (command: string, r: unknown = rules) => run(shell(command, { cwd }), r);

  it("GIVEN cd al propio cwd (absoluto, `.`, -Path, -LiteralPath, comillas) THEN reescribe al resto", () => {
    for (const command of [
      `cd "${cwd}" && git status`,
      `cd ${cwd.replace(/\\/g, "/")} && git status`,
      "cd . && git status",
      `Set-Location -Path "${cwd}"; git status`,
      `Set-Location -LiteralPath '${cwd}'; git status`,
      "cd ../gozster && git status",
    ]) {
      expect(cc(command), command).toMatchObject({ allowed: true, ruleId: "shell.redundant-cd", rewrite: { command: "git status" } });
    }
  });

  it("GIVEN cd a un directorio real distinto THEN no reescribe", () => {
    for (const command of ["cd src && ls", `cd "${tmp}" && ls`, "cd .. && ls", "cd ~ && ls"]) {
      expect(cc(command).rewrite, command).toBeUndefined();
    }
  });

  it("GIVEN `cd <cwd> && gh pr view 5` con gh.prefer-pr-status en enforce THEN la regla de eficiencia evalúa el resto y gana", () => {
    const both = withModes({ "shell.redundant-cd": "enforce", "gh.prefer-pr-status": "enforce" });
    expect(cc(`cd "${cwd}" && gh pr view 5`, both)).toMatchObject({ allowed: false, ruleId: "gh.prefer-pr-status" });
  });

  it("GIVEN gh.prefer-pr-status en observe THEN la reescritura no queda tapada por el cortocircuito", () => {
    const mixed = withModes({ "shell.redundant-cd": "enforce", "gh.prefer-pr-status": "observe" });
    const res = cc(`cd "${cwd}" && gh pr view 5`, mixed);
    expect(res).toMatchObject({ allowed: true, ruleId: "shell.redundant-cd", rewrite: { command: "gh pr view 5" } });
    expect(res.observed).toContain("gh.prefer-pr-status");
  });
});

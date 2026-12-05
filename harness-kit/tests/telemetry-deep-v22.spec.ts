// GOZS-1130: deep-dive v2.2 — PowerShell/bash tokenizer without phantom signatures, embedded ships, metrics by
// runtime and model, SessionStart deliveries, no "posibles literales" for shell, repeatedBlockSessions >= 3.
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { analyzeDeep, isShipCmd, mainOf, VERSION } from "../core/lib/telemetry-deep.mjs";
// @ts-expect-error - mjs module
import { summarize } from "../core/scripts/harness-telemetry.mjs";

describe("GOZS-1130: tokenizador sin firmas fantasma", () => {
  const cases: [string, string][] = [
    // bash alias of the Multica CLI
    ['M="$MULTICA_CLI_PATH"; I=01a2 "$M" issue get $I --output json | grep status', "multica issue get"],
    ['M="$MULTICA_CLI_PATH"; "${M}" issue comment add x --content-file ./r.md', "multica issue comment"],
    // PowerShell alias and assignments: the command on the right is the signature
    ["$m = $env:MULTICA_CLI_PATH; & $m issue status x done", "multica issue status"],
    ['$out = & "$env:MULTICA_CLI_PATH" issue create --title "x" --output json; if ($LASTEXITCODE -ne 0) { exit 1 }', "multica issue create"],
    ["$j = (& \"$env:MULTICA_CLI_PATH\" agent list --output json) | ConvertFrom-Json; $j | ForEach-Object { $_.name }", "multica agent list"],
    // Where-Object / ForEach-Object script blocks are not commands
    ["$p = Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*x*' }; $p | Select-Object ProcessId", "get-ciminstance"],
    // @( … , … ) literals and foreach (…) conditions
    ['$ids = @( @{key="A"; id="1"}, @{key="B"; id="2"} ) foreach ($item in $ids) { $iss = (& "$env:MULTICA_CLI_PATH" issue get $item.id) }', "multica issue get"],
    // break / exit inside loops
    ["for i in $(seq 1 5); do [ -f done.json ] && break; sleep 1; done; tail -5 gate.log", "sleep"],
    // env -u VAR cmd
    ["env -u SUPABASE_SERVICE_ROLE_KEY npm test 2>&1 | tail -3", "npm test"],
    ["(env -u SUPABASE_SERVICE_ROLE_KEY npm test 2>&1 | grep -E FAIL | head)", "npm test"],
    // Set-Location with flattened newlines (cd takes one argument)
    ["Set-Location gozster node harness-kit/core/scripts/harness-ship.mjs --base main", "node harness-ship.mjs"],
    ["Set-Location -Path gozster git status --short", "git status"],
  ];
  it.each(cases)("%s → %s", (cmd, sig) => {
    expect(mainOf(cmd).main).toBe(sig);
  });

  it("ninguna firma fantasma ($m, $_, $j, $lastexitcode, ',', 'break', '-u') sale como principal", () => {
    for (const [cmd] of cases) expect(mainOf(cmd).main).not.toMatch(/^(\$|,|break$|exit$|-u$)/);
  });
});

describe("GOZS-1130: ships embebidos", () => {
  it("isShipCmd detecta invocaciones reales (también embebidas) y excluye --help, lecturas y menciones", () => {
    expect(isShipCmd("node harness-kit/core/scripts/harness-ship.mjs --base main")).toBe(true);
    expect(isShipCmd("git checkout -q -b fix/1-x && node harness-kit/core/scripts/harness-ship.mjs --issue GOZS-1")).toBe(true);
    expect(isShipCmd("Set-Location gozster $env:X = \"\" node harness-kit/core/scripts/harness-ship.mjs --base develop")).toBe(true);
    expect(isShipCmd("cat > ../pr.md <<'EOF' ‹heredoc: 3 líneas› EOF node harness-kit/core/scripts/harness-ship.mjs --lesson x")).toBe(true);
    expect(isShipCmd("env -u K node harness-kit/core/scripts/harness-ship.mjs --base main")).toBe(true);
    expect(isShipCmd("node harness-kit/core/scripts/harness-ship.mjs --help")).toBe(false);
    expect(isShipCmd("sed -n 1,40p harness-kit/core/scripts/harness-ship.mjs")).toBe(false);
    expect(isShipCmd("rg -n seal gozster/harness-kit/core/scripts/harness-ship.mjs")).toBe(false);
    expect(isShipCmd("Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*harness-ship.mjs*' }")).toBe(false);
  });

  const t0 = Date.parse("2026-12-03T10:00:00.000Z");
  const ts = (s: number) => new Date(t0 + s * 1000).toISOString();
  const pre = (id: string, s: number, cmd: string, extra: object = {}) => ({ v: 3, ts: ts(s), session: "s1", runtime: "claude-code", phase: "pre", kind: "shell", tool: "Bash", decision: "allow", rule: null, inject: false, cmd, id, ...extra });
  const post = (id: string, s: number) => ({ v: 3, ts: ts(s), session: "s1", runtime: "claude-code", phase: "post", kind: "shell", tool: "Bash", decision: "allow", rule: null, inject: false, cmd: "", id, ok: true });
  const fixture = [
    pre("a", 0, "node harness-kit/core/scripts/harness-ship.mjs --base main"),
    post("a", 200),
    pre("b", 210, "git checkout -b x && node harness-kit/core/scripts/harness-ship.mjs --base main"),
    post("b", 400),
    pre("c", 410, "node harness-kit/core/scripts/harness-ship.mjs --help"),
    post("c", 411),
    pre("d", 420, "node harness-kit/core/scripts/harness-ship.mjs --base main", { decision: "block", rule: "pr.requires-seal" }),
    { v: 3, ts: ts(1), session: "s1", runtime: "claude-code", phase: "session-start", kind: "session", tool: "SessionStart", decision: "allow", rule: null, inject: true, cmd: "", repoResolved: false, deferred: true, chars: 900, model: "claude-opus-x" },
    { ...pre("e", 430, "ls"), session: "s2", runtime: "antigravity", model: "gemini-x" },
  ];

  it("analyzeDeep cuenta ships como pares pre/post (embebidos incluidos, sin --help ni bloqueados), por runtime/modelo y SessionStart", () => {
    const report = analyzeDeep(fixture, { ledgerPath: null });
    expect(report.json.errors).toBeUndefined();
    expect(report.crossCheck.matches).toBe(true);
    expect(report.json.version).toBe(VERSION);
    expect(VERSION).toBe("2.2.0");
    expect(report.json.gate._ships).toEqual({ attempts: 3, blocked: 1, pairs: 2, embedded: 1, sessions: 1 });
    expect(report.markdown).toContain("**2** pares pre/post");
    // session-start is not a tool call
    expect(report.json.coverage.actions).toBe(5);
    expect(report.json.coverage.sessionStart).toMatchObject({ total: 1, deferred: 1, direct: 0 });
    const rows = report.json.coverage.byRuntimeModel;
    expect(rows).toContainEqual({ runtime: "claude-code", model: "claude-opus-x", sessions: 1, actions: 4, blocks: 1 });
    expect(rows).toContainEqual({ runtime: "antigravity", model: "gemini-x", sessions: 1, actions: 1, blocks: 0 });
    expect(report.markdown).toContain("Por runtime y modelo");
  });

  it("posibles literales: descontinuado para shell (0 aunque el comando principal sea una búsqueda)", () => {
    const blocks = [
      pre("x1", 0, "rg -n 'git push --force' docs", { decision: "block", rule: "git.force-push" }),
      pre("x2", 5, "echo rm -rf /", { decision: "block", rule: "shell.rm-rf" }),
    ];
    const report = analyzeDeep(blocks, { ledgerPath: null });
    expect(report.json.blocks["git.force-push"].possibleLiteral).toBe(0);
    expect(report.json.blocks["shell.rm-rf"].possibleLiteral).toBe(0);
  });
});

describe("GOZS-1130: repeatedBlockSessions >= 3", () => {
  it("3 bloqueos de la misma regla en una sesión cuentan; 2 no", () => {
    const t = (i: number) => new Date(Date.parse("2026-12-03T00:00:00Z") + i * 1000).toISOString();
    const b = (session: string, i: number) => ({ ts: t(i), session, runtime: "claude-code", phase: "pre", kind: "read", decision: "block", rule: "read.oversize", cmd: "big.ts" });
    const s = summarize([b("s3", 0), b("s3", 1), b("s3", 2), b("s2", 3), b("s2", 4)]);
    expect(s.repeatedBlockSessions).toEqual([{ session: "s3", rule: "read.oversize", count: 3 }]);
  });
});

// GOZS-1130: deep-dive v2.2 — PowerShell/bash tokenizer without phantom signatures, embedded ships, metrics by
// runtime and model, SessionStart deliveries, no "posibles literales" for shell, repeatedBlockSessions >= 3.
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { analyzeDeep, isShipCmd, mainOf, summarizeSealLayers, VERSION } from "../core/lib/telemetry-deep.mjs";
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
    // GOZS-1141: redirections after `cd <dir>` are not a program
    ["cd gozster 2>/dev/null; npm ci --no-audit --no-fund 2>&1 | tail -3", "npm ci"],
    ["cd gozster >/dev/null 2>&1 && npm test", "npm test"],
    // GOZS-1141: Push-Location / Pop-Location wrap the real command
    ["Push-Location gozster; npx vitest run src/__tests__/adherencia.spec.ts; Pop-Location", "npx vitest <archivo>"],
  ];
  it.each(cases)("%s → %s", (cmd, sig) => {
    expect(mainOf(cmd).main).toBe(sig);
  });

  it("ninguna firma fantasma ($m, $_, $j, $lastexitcode, ',', 'break', '-u') sale como principal", () => {
    for (const [cmd] of cases) expect(mainOf(cmd).main).not.toMatch(/^(\$|,|break$|exit$|-u$)/);
  });

  it("GOZS-1141: no 'null' signature and Push-Location counts as cd prefix", () => {
    const r = mainOf("cd gozster 2>/dev/null; npm ci --no-audit --no-fund");
    expect(r.main).toBe("npm ci");
    expect(r.sigs).not.toContain("null");
    const ps = mainOf("Push-Location gozster; npx vitest run src/__tests__/adherencia.spec.ts; Pop-Location");
    expect(ps.cdPrefix).toBe(true);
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

describe("GOZS-1130: tiempo por tramo, impacto si se promueve y layers_ms de los sellos", () => {
  const t0 = Date.parse("2026-12-03T12:00:00.000Z");
  const ts = (s: number) => new Date(t0 + s * 1000).toISOString();
  let n = 0;
  const pair = (cmd: string, startS: number, durS: number, session = "s1", extra: object = {}) => {
    const id = `c${n++}`;
    return [
      { v: 3, ts: ts(startS), session, runtime: "claude-code", phase: "pre", kind: "shell", tool: "Bash", decision: "allow", rule: null, inject: false, cmd, id, ...extra },
      { v: 3, ts: ts(startS + durS), session, runtime: "claude-code", phase: "post", kind: "shell", tool: "Bash", decision: "allow", rule: null, inject: false, cmd: "", id, ok: true },
    ];
  };

  it("tiempo por tramo: un compuesto `git status && npm test` reparte su duración según la mediana de cada firma sola (no todo a git status)", () => {
    const evs = [
      ...pair("git status", 0, 1),
      ...pair("npm test", 10, 99),
      ...pair("git status && npm test", 200, 100),
      ...pair("git status | Select-Object -First 3", 400, 1),
    ];
    const report = analyzeDeep(evs, { ledgerPath: null });
    expect(report.json.errors).toBeUndefined();
    const rows = report.json.timing.bySegment as { segment: string; count: number; compound: number; estimatedMs: number }[];
    const npm = rows.find((r) => r.segment === "npm test")!;
    const gst = rows.find((r) => r.segment === "git status")!;
    // 100 s split 99:1 -> npm test gets 99 s of the compound plus its own 99 s.
    expect(npm.estimatedMs).toBe(99000 + 99000);
    expect(gst.estimatedMs).toBe(1000 + 1000 + 1000);
    expect(gst).toMatchObject({ count: 3, compound: 1 });
    // Pipe limiters are not tramos.
    expect(rows.some((r) => r.segment === "select-object")).toBe(false);
    expect(report.markdown).toContain("Tiempo por tramo");
  });

  it("impacto si se promueve: cuenta llamadas pre nuevas por regla, sin las ya bloqueadas por enforce ni los post, una vez por llamada", () => {
    const base = { v: 3, runtime: "claude-code", kind: "shell", tool: "Bash", rule: null, inject: false, cmd: "x" };
    const evs = [
      { ...base, ts: ts(0), session: "a", phase: "pre", decision: "allow", observed: ["shell.native-read"], id: "1" },
      { ...base, ts: ts(1), session: "a", phase: "pre", decision: "observe", rule: "shell.native-read", observed: ["shell.native-read"], id: "2" },
      { ...base, ts: ts(2), session: "b", phase: "pre", decision: "block", rule: "read.oversize", observed: ["shell.native-read"], id: "3" },
      { ...base, ts: ts(3), session: "b", phase: "post", decision: "allow", observed: ["remediate.workdir-abs"], id: "4" },
      { ...base, ts: ts(4), session: "c", phase: "pre", decision: "allow", id: "5" },
    ];
    const report = analyzeDeep(evs, { ledgerPath: null });
    expect(report.json.observe.byRule["shell.native-read"]).toMatchObject({ hits: 3, impactIfPromoted: { blocks: 2, sessions: 1 } });
    expect(report.json.observe.byRule["remediate.workdir-abs"].impactIfPromoted).toEqual({ blocks: 0, sessions: 0 });
    expect(report.markdown).toContain("impacto si se promueve");
    expect(report.json.observe.sample.every((h: object) => !("key" in h))).toBe(true);
  });

  it("layers_ms: p50/total por capa de los sellos de la ventana; fuera de ventana o sin layers_ms no cuentan", () => {
    const seals = [
      { passed_at: "2026-12-03T01:00:00Z", duration_ms: 300000, layers_ms: { gate: 240000, e2e_smoke: 0, drift: 1000 } },
      { passed_at: "2026-12-03T02:00:00Z", duration_ms: 500000, layers_ms: { gate: 260000, e2e_smoke: 200000, drift: 3000 } },
      { passed_at: "2026-11-01T00:00:00Z", duration_ms: 1, layers_ms: { gate: 1 } },
      { passed_at: "2026-12-03T03:00:00Z", duration_ms: 9 },
    ];
    const s = summarizeSealLayers(seals, { since: "2026-12-02T00:00:00Z", until: "2026-12-05T00:00:00Z" });
    expect(s.seals).toBe(2);
    expect(s.layers.gate).toMatchObject({ n: 2, p50: 250000, sum: 500000 });
    expect(s.layers.e2e_smoke.sum).toBe(200000);
    expect(s.total.sum).toBe(800000);
    const evs = pair("ls", 0, 1);
    const report = analyzeDeep(evs, { ledgerPath: null, seals, since: "2026-12-02T00:00:00Z", until: "2026-12-05T00:00:00Z" });
    expect(report.json.gate._sealLayers.seals).toBe(2);
    expect(report.markdown).toContain("Capas del gate según 2 sellos");
    expect(analyzeDeep(evs, { ledgerPath: null, seals: [] }).markdown).toContain("no hay sellos con `layers_ms`");
  });
});

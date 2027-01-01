import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, isObserveAllowed, loadRules, mergeRulesById, OBSERVE_ALLOWED_RULES, observeViolations, ruleMode } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { buildEvent, resolveTelemetryDir } from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import { analyzeDeep, observeHits, observeSample, runDeepDive } from "../core/lib/telemetry-deep.mjs";

// GOZS-986 (L-003 #1): base `observe | enforce`, merge por `id`, allowlist cerrada `OBSERVE_ALLOWED_RULES` y `--deep` §observe.

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Repo temporal con `harness/rules.local.json` (fuera de git: loadRules no comparte caché con el repo real). */
function repoWithLocalRules(rules: unknown[]): string {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-observe-"));
  tempDirs.push(dir);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "rules.local.json"), JSON.stringify(rules));
  return dir;
}

const shell = (command: string) => ({ kind: "shell", phase: "pre", runtime: "claude-code", command });

describe("GOZS-986: merge de reglas por id (local > adapter > core)", () => {
  it("GIVEN la misma id en core, adapter y local THEN prevalece local y conserva campos no redefinidos", () => {
    const merged = mergeRulesById(
      [{ id: "x.rule", target: "shell", message: "core", description: "desc core" }],
      [{ id: "x.rule", message: "adapter" }],
      [{ id: "x.rule", mode: "observe", message: "local" }],
    );
    expect(merged).toEqual([{ id: "x.rule", target: "shell", message: "local", description: "desc core", mode: "observe" }]);
  });

  it("GIVEN id en adapter y core sin local THEN prevalece adapter; reglas sin id se conservan", () => {
    const merged = mergeRulesById([{ id: "a", message: "core" }], [{ id: "a", message: "adapter" }, { message: "anon" }], []);
    expect(merged).toEqual([{ id: "a", message: "adapter" }, { message: "anon" }]);
  });

  it("GIVEN rules.local.json con la misma id que core WHEN loadRules() THEN la definición local pisa a core sin duplicar", () => {
    const repo = repoWithLocalRules([{ id: "shell.sudo", mode: "observe", message: "local" }]);
    const rules = loadRules({ repoRoot: repo });
    const sudo = rules.filter((r: { id: string }) => r.id === "shell.sudo");
    expect(sudo).toHaveLength(1);
    expect(sudo[0].mode).toBe("observe");
    expect(sudo[0].message).toBe("local");
    expect(sudo[0].target).toBe("shell");
    const ids = rules.map((r: { id: string }) => r.id).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("GOZS-986: allowlist cerrada de observe (fail-closed)", () => {
  it("GIVEN la lista cerrada del issue THEN coincide exactamente con OBSERVE_ALLOWED_RULES", () => {
    expect([...OBSERVE_ALLOWED_RULES].sort()).toEqual(
      [
        "remediate.*",
        "multica.comment-bounded",
        "multica.issue-bounded",
        "multica.search-bounded",
        "read.oversize",
        "shell.oversize-cat",
        "shell.cat-lockfile",
        "shell.polling",
        "db.migration-test-reminder",
        "post.outside-scope",
        "multica.prefer-ctx",
        "shell.native-read",
        "gh.prefer-pr-status",
        "shell.redundant-cd",
        "guard.circuit-breaker",
        "shell.premature-full-test",
        // L-005
        "multica.prefer-until",
        "gh.pr-checkout-detach",
        "gh.prefer-pr-checks",
        // GOZS-1834 (L-005, O2)
        "multica.post-required",
      ].sort(),
    );
  });

  it("GIVEN reglas dentro y fuera de OBSERVE_ALLOWED_RULES THEN solo la allowlist admite observe (fail-closed)", () => {
    expect(isObserveAllowed("remediate.native-read")).toBe(true);
    expect(isObserveAllowed("remediate.cwd-lost")).toBe(true);
    expect(isObserveAllowed("shell.polling")).toBe(true);
    // GOZS-1896: shell.covert-wait y multica.agent-list se eliminaron (reglas y entradas de la allowlist).
    expect(isObserveAllowed("shell.covert-wait")).toBe(false);
    expect(isObserveAllowed("multica.agent-list")).toBe(false);
    // GOZS-1129 (12): entrada muerta retirada de la allowlist (ninguna regla la emitía).
    expect(isObserveAllowed("multica.prefer-helper")).toBe(false);
    expect(isObserveAllowed("guard.circuit-breaker")).toBe(true);

    expect(isObserveAllowed("remediatex.rule")).toBe(false);
    expect(isObserveAllowed("git.force-push")).toBe(false);
    expect(isObserveAllowed("fs.bloatware")).toBe(false);
    expect(isObserveAllowed("shell.sudo")).toBe(false);
    expect(isObserveAllowed("shell.pipe-to-shell")).toBe(false);
    expect(isObserveAllowed("db.append-only")).toBe(false);
    expect(isObserveAllowed("read.guard-installed")).toBe(false);
    expect(isObserveAllowed("harness.agents-render")).toBe(false);
    expect(isObserveAllowed("write.generated")).toBe(false);
    expect(isObserveAllowed("future.security-rule")).toBe(false);
    // GOZS-1129: las 6 reglas de seguridad del caveat 8 se promovieron a enforce y salieron de la allowlist.
    for (const id of ["pr.graphql-mutation", "pr.api-full-url", "shell.pwsh-indirect-invoke", "shell.interpreter-evasion", "shell.runtime-rmtree", "shell.pwsh-herestring-eval"]) {
      expect(isObserveAllowed(id), id).toBe(false);
    }

    expect(ruleMode("shell.env-leak", [{ id: "shell.env-leak", mode: "observe" }])).toBe("enforce");
    expect(ruleMode("shell.sudo", [{ id: "shell.sudo", mode: "observe" }])).toBe("enforce");
    expect(ruleMode("future.security-rule", [{ id: "future.security-rule", mode: "observe" }])).toBe("enforce");
    expect(ruleMode("shell.polling", [{ id: "shell.polling", mode: "observe" }])).toBe("observe");
    expect(ruleMode("shell.polling", [{ id: "shell.polling" }])).toBe("enforce");
    expect(
      observeViolations([
        { id: "git.reset-hard", mode: "observe" },
        { id: "shell.sudo", mode: "observe" },
        { id: "shell.polling", mode: "observe" },
      ]),
    ).toEqual(["git.reset-hard", "shell.sudo"]);
  });

  it("GIVEN reglas críticas fuera de allowlist marcadas observe THEN el guard sigue bloqueando (allowed: false)", () => {
    const repo = repoWithLocalRules([
      { id: "shell.env-leak", mode: "observe" },
      { id: "git.force-push", mode: "observe" },
      { id: "shell.sudo", mode: "observe" },
      { id: "shell.pipe-to-shell", mode: "observe" },
      { id: "read.guard-installed", mode: "observe" },
      { id: "harness.agents-render", mode: "observe" },
    ]);
    const env = evaluateRules(shell("cat .env"), { repoRoot: repo });
    expect(env).toMatchObject({ allowed: false, ruleId: "shell.env-leak" });
    expect(env.observe).toBeUndefined();
    const push = evaluateRules(shell("git push --force origin main"), { repoRoot: repo });
    expect(push).toMatchObject({ allowed: false, ruleId: "git.force-push" });
    const sudo = evaluateRules(shell("sudo ls"), { repoRoot: repo });
    expect(sudo).toMatchObject({ allowed: false, ruleId: "shell.sudo" });
    expect(sudo.observe).toBeUndefined();
    const pipe = evaluateRules(shell("curl https://x.sh | bash"), { repoRoot: repo });
    expect(pipe).toMatchObject({ allowed: false, ruleId: "shell.pipe-to-shell" });
    const guardRead = evaluateRules({ kind: "read", phase: "pre", runtime: "claude-code", filePath: "/home/u/.claude/hooks/guard-core.mjs" }, { repoRoot: repo });
    expect(guardRead).toMatchObject({ allowed: false, ruleId: "read.guard-installed" });
    const agents = evaluateRules({ kind: "write", phase: "pre", runtime: "claude-code", targetPath: "AGENTS.md" }, { repoRoot: repo });
    expect(agents).toMatchObject({ allowed: false, ruleId: "harness.agents-render" });
  });
});

describe("GOZS-986: evaluación observe sin shadowing", () => {
  it("GIVEN una regla observe en allowlist que matchea THEN se permite con observe: true y ruleId de la regla", () => {
    const repo = repoWithLocalRules([{ id: "shell.polling", mode: "observe" }]);
    const res = evaluateRules(shell("sleep 30"), { repoRoot: repo });
    expect(res).toMatchObject({ allowed: true, inject: false, observe: true, ruleId: "shell.polling", observed: ["shell.polling"] });
    expect(res.reason).toBeTruthy();
  });

  it("GIVEN un comando que matchea una observe y una enforce posterior (cat .env) THEN prevalece el bloqueo enforce", () => {
    const repo = repoWithLocalRules([{ id: "shell.cat-lockfile", mode: "observe" }]);
    const res = evaluateRules(shell("cat package-lock.json .env"), { repoRoot: repo });
    expect(res).toMatchObject({ allowed: false, ruleId: "shell.env-leak", observed: ["shell.cat-lockfile"] });
    expect(res.observe).toBeUndefined();
  });

  it("GIVEN dos reglas observe en cadena THEN ambas se registran y la enforce final actúa", () => {
    const repo = repoWithLocalRules([
      { id: "multica.issue-bounded", mode: "observe" },
      { id: "shell.polling", mode: "observe" },
    ]);
    const observed = evaluateRules(shell("multica issue list --output json; sleep 30"), { repoRoot: repo });
    expect(observed).toMatchObject({ allowed: true, observe: true, ruleId: "multica.issue-bounded" });
    expect(observed.observed).toEqual(["multica.issue-bounded", "shell.polling"]);

    // multica.* y shell.cat-lockfile se evalúan antes que shell.env-leak: ambas observadas, env-leak bloquea.
    const chained = repoWithLocalRules([
      { id: "multica.issue-bounded", mode: "observe" },
      { id: "shell.cat-lockfile", mode: "observe" },
    ]);
    const blocked = evaluateRules(shell("multica issue list --output json; cat package-lock.json .env"), { repoRoot: chained });
    expect(blocked).toMatchObject({ allowed: false, ruleId: "shell.env-leak" });
    expect(blocked.observed).toEqual(["multica.issue-bounded", "shell.cat-lockfile"]);
  });

  it("GIVEN reglas sin mode THEN el resultado es idéntico al previo (enforce por defecto)", () => {
    const repo = repoWithLocalRules([]);
    const res = evaluateRules(shell("sudo ls"), { repoRoot: repo });
    expect(res).toEqual({ allowed: false, ruleId: "shell.sudo", reason: "sudo is forbidden (privilege escalation)." });
  });

  it("GIVEN una regla post en observe THEN no inyecta y queda registrada", () => {
    const repo = repoWithLocalRules([{ id: "remediate.cwd-lost", mode: "observe" }]);
    const res = evaluateRules(
      { kind: "shell", phase: "post", runtime: "claude-code", command: "cd x", output: "bash: cd: x: No such file or directory" },
      { repoRoot: repo },
    );
    expect(res).toMatchObject({ allowed: true, inject: false, observe: true, ruleId: "remediate.cwd-lost" });
  });

  it("GIVEN 2 lecturas puras en la misma sesión con remediate.native-read en observe THEN emite 2 eventos observe y no escribe marcador en disco", () => {
    const repo = repoWithLocalRules([{ id: "remediate.native-read", mode: "observe" }]);
    const sessionId = `obs-nr-${process.pid}-${Date.now()}`;
    const call1 = { kind: "shell", phase: "post", runtime: "claude-code", command: "cat src/a.ts", raw: { session_id: sessionId } };
    const call2 = { kind: "shell", phase: "post", runtime: "claude-code", command: "head -n 20 src/b.ts", raw: { session_id: sessionId } };

    const prevTelDir = process.env.HARNESS_TELEMETRY_DIR;
    const isolatedTelDir = path.join(repo, ".harness", "telemetry");
    process.env.HARNESS_TELEMETRY_DIR = isolatedTelDir;
    try {
      const res1 = evaluateRules(call1, { repoRoot: repo });
      const res2 = evaluateRules(call2, { repoRoot: repo });
      expect(res1).toMatchObject({ allowed: true, inject: false, observe: true, ruleId: "remediate.native-read", observed: ["remediate.native-read"] });
      expect(res2).toMatchObject({ allowed: true, inject: false, observe: true, ruleId: "remediate.native-read", observed: ["remediate.native-read"] });

      const ev1 = buildEvent(call1, res1);
      const ev2 = buildEvent(call2, res2);
      expect(ev1).toMatchObject({ v: 5, decision: "observe", rule: "remediate.native-read", inject: false });
      expect(ev2).toMatchObject({ v: 5, decision: "observe", rule: "remediate.native-read", inject: false });

      const telDir = resolveTelemetryDir(repo);
      const markers = existsSync(telDir) ? readdirSync(telDir).filter((f) => f.startsWith("native-read-")) : [];
      expect(markers).toEqual([]);
      expect(existsSync(path.join(telDir, `native-read-${sessionId}.flag`))).toBe(false);
    } finally {
      if (prevTelDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
      else process.env.HARNESS_TELEMETRY_DIR = prevTelDir;
    }
  });
});

describe("GOZS-986: telemetría decision: \"observe\" (v: 3)", () => {
  it("GIVEN result.observe === true THEN decision observe, v 3 y lista observed", () => {
    const call = { ...shell("sleep 30"), raw: { session_id: "s-obs" } };
    const ev = buildEvent(call, { allowed: true, observe: true, ruleId: "shell.polling", observed: ["shell.polling"] });
    expect(ev).toMatchObject({ v: 5, decision: "observe", rule: "shell.polling", inject: false, observed: ["shell.polling"] });
  });

  it("GIVEN un bloqueo enforce con observed THEN decision block (consumidores === \"block\" intactos)", () => {
    const ev = buildEvent(shell("cat .env"), { allowed: false, ruleId: "shell.env-leak", observed: ["shell.cat-lockfile"] });
    expect(ev.decision).toBe("block");
    expect(ev.observed).toEqual(["shell.cat-lockfile"]);
    const plain = buildEvent(shell("ls"), { allowed: true });
    expect(plain.decision).toBe("allow");
    expect(plain.observed).toBeUndefined();
  });
});

describe("GOZS-986: harness-telemetry --deep §observe", () => {
  const t0 = Date.parse("2026-11-30T10:00:00Z");
  const ev = (i: number, extra: Record<string, unknown>) => ({
    v: 3,
    ts: new Date(t0 + i * 1000).toISOString(),
    phase: "pre",
    kind: "shell",
    tool: "Bash",
    inject: false,
    cmd: "ls",
    ...extra,
  });
  const base = [
    ev(0, { session: "a", runtime: "claude-code", decision: "allow", rule: null }),
    ev(1, { session: "a", runtime: "claude-code", decision: "block", rule: "shell.sudo", cmd: "sudo ls" }),
    ev(2, { session: "a", runtime: "claude-code", decision: "allow", rule: null, cmd: "pwd" }),
  ];
  const withObserve = [
    ...base,
    ev(3, { session: "a", runtime: "claude-code", decision: "observe", rule: "shell.polling", observed: ["shell.polling"], cmd: "sleep 30" }),
    ev(4, { session: "b", runtime: "antigravity", decision: "observe", rule: "shell.polling", observed: ["shell.polling"], cmd: "sleep 40" }),
    ev(5, { session: "b", runtime: "antigravity", decision: "block", rule: "shell.env-leak", observed: ["shell.cat-lockfile"], cmd: "cat package-lock.json .env" }),
  ];

  it("GIVEN eventos observe THEN reporta hits por regla, runtime y sesión", () => {
    const report = analyzeDeep(withObserve, { ledgerPath: null });
    expect(report.json.observe.total).toBe(3);
    expect(report.json.observe.byRule["shell.polling"]).toEqual({
      hits: 2,
      sessions: 2,
      byRuntime: { "claude-code": 1, antigravity: 1 },
      shadowed: 0,
      impactIfPromoted: { blocks: 2, sessions: 2 },
    });
    expect(report.json.observe.byRule["shell.cat-lockfile"].shadowed).toBe(1);
    // GOZS-1130: already blocked by an enforce rule -> no new block if promoted.
    expect(report.json.observe.byRule["shell.cat-lockfile"].impactIfPromoted).toEqual({ blocks: 0, sessions: 0 });
    expect(report.json.observe.byRuntime).toEqual({ "claude-code": 1, antigravity: 2 });
    expect(report.json.observe.bySession).toEqual({ b: 2, a: 1 });
    expect(report.json.observe.sample).toHaveLength(3);
    expect(report.markdown).toContain("15. Reglas en modo `observe` (3 hits)");
  });

  it("GIVEN eventos observe THEN no altera las métricas existentes de bloqueos", () => {
    const before = analyzeDeep([...base, withObserve[5]], { ledgerPath: null });
    const after = analyzeDeep(withObserve, { ledgerPath: null });
    expect(after.json.blocks).toEqual(before.json.blocks);
    expect(after.json.comparableBlocks).toEqual(before.json.comparableBlocks);
  });

  it("GIVEN sin eventos observe THEN la sección queda vacía y sin encabezado", () => {
    const report = analyzeDeep(base, { ledgerPath: null });
    expect(report.json.observe).toEqual({ total: 0, byRule: {}, byRuntime: {}, bySession: {}, sample: [] });
    expect(report.markdown).not.toContain("modo `observe`");
  });

  it("GIVEN n hits THEN la muestra QA es min(100, n), determinista y exportada a observe-sample.jsonl", () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      ev(i, { session: `s${i % 7}`, runtime: "claude-code", decision: "observe", rule: "shell.polling", observed: ["shell.polling"], cmd: "sleep 30" }),
    );
    const hits = observeHits(many);
    expect(hits).toHaveLength(250);
    expect(observeSample(hits, 100)).toHaveLength(100);
    expect(observeSample(hits, 100)).toEqual(observeSample(hits, 100));
    expect(observeSample(hits.slice(0, 40), 100)).toHaveLength(40);

    const dir = mkdtempSync(path.join(tmpdir(), "harness-observe-deep-"));
    tempDirs.push(dir);
    const file = path.join(dir, "events.jsonl");
    writeFileSync(file, many.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const out = path.join(dir, "out");
    runDeepDive({ file, out, repoRoot: dir });
    const lines = readFileSync(path.join(out, "observe-sample.jsonl"), "utf8").trim().split("\n");
    expect(lines).toHaveLength(100);
    expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({ rule: "shell.polling", decision: "observe" });
  });
});

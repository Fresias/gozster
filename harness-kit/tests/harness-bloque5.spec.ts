import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error - mjs module
import { extractChecklist, formatChecklist, parseArgs as parseChecklistArgs, VALID_PHASES } from "../core/scripts/harness-checklist.mjs";
// @ts-expect-error - mjs module
import { buildAblationCandidate, runProbe } from "../core/scripts/harness-probe.mjs";
// @ts-expect-error - mjs module
import { evaluateProbes, runCompose } from "../core/scripts/harness-compose.mjs";
// @ts-expect-error - mjs module
import { evaluateMerge } from "../core/scripts/harness-merge-check.mjs";
// @ts-expect-error - mjs module
import { hashReport } from "../core/scripts/harness-contrast.mjs";
// @ts-expect-error - mjs module
import { evaluateCircuitBreaker, evaluateRules, isObserveAllowed, loadRules, mergeRulesById, OBSERVE_ALLOWED_RULES, suggestCircuitBreakerCommand } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { buildCircuitBreakerEvent, recordEvent } from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import { observeHits } from "../core/lib/telemetry-deep.mjs";

const execFileAsync = promisify(execFile);

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const kitDir = path.resolve(here, "..");
const checklistScript = path.join(kitDir, "core", "scripts", "harness-checklist.mjs");
const renderScript = path.join(kitDir, "core", "scripts", "harness-render.mjs");
const probeScript = path.join(kitDir, "core", "scripts", "harness-probe.mjs");
const composeScript = path.join(kitDir, "core", "scripts", "harness-compose.mjs");
const oversizeFile = path.join(kitDir, "core", "guard", "guard-core.mjs");

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  }
});

async function runNodeAsync(
  script: string,
  args: string[],
  cwd: string = repoRoot,
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [script, ...args], {
      cwd,
      encoding: "utf8",
    });
    return { code: 0, stdout: stdout ?? "", stderr: stderr ?? "" };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof e.code === "number" ? e.code : 1,
      stdout: e.stdout ?? "",
      stderr: e.stderr ?? "",
    };
  }
}

describe("GOZS-991 #1: harness-checklist.mjs + umbral 6.800 chars LF en harness-render --check", () => {
  it("GIVEN harness-checklist.mjs --phase pre-pr THEN imprime checklist acotado y AGENTS.md no cambia", async () => {
    const agentsBefore = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");

    const res = await runNodeAsync(checklistScript, ["--phase", "pre-pr"]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("Harness Checklist — phase: pre-pr");
    expect(res.stdout).toContain("- [ ]");

    const jsonRes = await runNodeAsync(checklistScript, ["--phase", "pre-pr", "--json"]);
    expect(jsonRes.code).toBe(0);
    const parsed = JSON.parse(jsonRes.stdout);
    expect(parsed.phase).toBe("pre-pr");
    expect(parsed.items.length).toBeGreaterThan(0);

    const agentsAfter = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
    expect(agentsAfter).toBe(agentsBefore);
    expect(agentsAfter.length).toBeLessThanOrEqual(5250);
  });

  it("soporta --phase start|pre-pr|merge, --help y rechaza fases inválidas", async () => {
    expect(VALID_PHASES).toEqual(["start", "pre-pr", "merge"]);
    for (const phase of VALID_PHASES) {
      const parsed = parseChecklistArgs(["--phase", phase]);
      expect(parsed.error).toBe("");
      expect(parsed.phase).toBe(phase);
    }

    const helpRes = await runNodeAsync(checklistScript, ["--help"]);
    expect(helpRes.code).toBe(0);
    expect(helpRes.stdout).toContain("--phase start|pre-pr|merge");

    const badRes = await runNodeAsync(checklistScript, ["--phase", "deploy"]);
    expect(badRes.code).toBe(1);
    expect(badRes.stderr).toContain("Fase inválida");
  });

  it("extrae secciones explícitamente etiquetadas <!-- phase:... --> en harness/*.md", () => {
    const ws = makeTempDir("harness-checklist-tags-");
    const overlay = path.join(ws, "harness");
    mkdirSync(overlay, { recursive: true });
    writeFileSync(
      path.join(overlay, "guardrails.local.md"),
      [
        "# Local",
        "<!-- phase:start -->",
        "## Arranque",
        "- Revisar contexto con harness-context.mjs",
        "<!-- /phase -->",
        "## Antes de PR <!-- phase:pre-pr,merge -->",
        "- Correr el gate completo",
        "- Adjuntar lección del issue",
        "## Otro bloque",
        "- No debe aparecer en pre-pr",
      ].join("\n"),
      "utf8",
    );

    const start = extractChecklist({ phase: "start", overlayDir: overlay, repoRoot: ws });
    expect(start.source).toBe("tagged");
    expect(start.items.map((i: { text: string }) => i.text)).toEqual(["Revisar contexto con harness-context.mjs"]);

    const prePr = extractChecklist({ phase: "pre-pr", overlayDir: overlay, repoRoot: ws });
    expect(prePr.source).toBe("tagged");
    expect(prePr.items.map((i: { text: string }) => i.text)).toEqual([
      "Correr el gate completo",
      "Adjuntar lección del issue",
    ]);
    expect(formatChecklist(prePr)).toContain("- [ ] Correr el gate completo");
  });

  it("GIVEN AGENTS.md > 6.800 chars LF (<= 8.000) WHEN corre harness-render.mjs --check THEN emite warning no bloqueante (exit 0)", async () => {
    const ws = makeTempDir("harness-warn-6800-");
    const overlay = path.join(ws, "harness");
    mkdirSync(overlay, { recursive: true });

    writeFileSync(
      path.join(overlay, "harness.json"),
      JSON.stringify({ kit: "harness-kit", version: "2.0.0", out: ".harness" }, null, 2),
    );
    writeFileSync(
      path.join(overlay, "project.json"),
      JSON.stringify({ name: "warntest", runtimes: ["antigravity"], gate: "npm test" }, null, 2),
    );
    writeFileSync(path.join(overlay, "systemprompt.md"), "# WarnTest\n\nSystem prompt.\n");
    writeFileSync(path.join(overlay, "guardrails.local.md"), `# Local Guardrails\n\n${"a".repeat(5200)}\n`);

    const renderRes = await runNodeAsync(renderScript, [overlay]);
    expect(renderRes.code).toBe(0);

    const agents = readFileSync(path.join(ws, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
    expect(agents.length).toBeGreaterThan(6800);
    expect(agents.length).toBeLessThanOrEqual(8000);

    const checkRes = await runNodeAsync(renderScript, ["--check", overlay]);
    expect(checkRes.code).toBe(0);
    expect(checkRes.stdout).toContain("harness check OK (no drift)");
    expect(checkRes.stderr).toContain("6800");
    expect(checkRes.stderr).toMatch(/warning/i);
  });

  it("GIVEN AGENTS.md <= 6.800 chars LF WHEN corre harness-render.mjs --check THEN no emite warning de umbral", async () => {
    const checkRes = await runNodeAsync(renderScript, ["--check"]);
    expect(checkRes.code).toBe(0);
    expect(checkRes.stdout).toContain("harness check OK (no drift)");
    expect(checkRes.stderr).not.toContain("6800");
  });
});

describe("GOZS-991 #2: --ablate en harness-probe (no promovible) + candado en compose y merge-check", () => {
  function setupProbeRepo(): string {
    const repo = makeTempDir("harness-ablate-repo-");
    execFileSync("git", ["init", "-b", "main"], { cwd: repo });
    execFileSync("git", ["config", "user.name", "Tester"], { cwd: repo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repo });

    const overlay = path.join(repo, "harness");
    mkdirSync(overlay, { recursive: true });
    writeFileSync(
      path.join(overlay, "harness.json"),
      JSON.stringify({ kit: "harness-kit", version: "2.0.0", out: ".harness" }, null, 2) + "\n",
    );
    writeFileSync(
      path.join(overlay, "project.json"),
      JSON.stringify({ name: "ablate-test", runtimes: ["antigravity"], gate: "node -e \"process.exit(0)\"" }, null, 2) + "\n",
    );
    writeFileSync(path.join(overlay, "systemprompt.md"), "# AblateTest\n\nPrompt.\n");
    writeFileSync(path.join(overlay, "guardrails.local.md"), "# Local Guardrails\n\n- Keep safety.\n");
    writeFileSync(path.join(repo, ".gitignore"), ".harness/\n");

    execFileSync("git", ["add", "."], { cwd: repo });
    execFileSync("git", ["commit", "-m", "chore: init"], { cwd: repo });
    return repo;
  }

  it("GIVEN harness-probe.mjs --ablate guardrails THEN desactiva componente en render, marca ablation: true y limpia rama", async () => {
    const repo = setupProbeRepo();
    const cand = buildAblationCandidate("guardrails", repo);
    expect(cand.ablation).toBe(true);
    expect(cand.ablated_component).toBe("guardrails");
    expect(JSON.parse(cand.mutations[0].content).disabled_components).toContain("guardrails");

    // Verificar durante el probe que AGENTS.md se renderizó sin guardrails
    const verifyCmd =
      `node -e "const fs=require('fs'); const c=fs.readFileSync('AGENTS.md','utf8'); if (c.includes('Keep safety.')) process.exit(2);"`;
    const singleReport = runProbe({
      workdir: repo,
      ablate: "guardrails",
      probeCmd: verifyCmd,
    });
    expect(singleReport.passed).toBe(true);
    expect(singleReport.ablation).toBe(true);
    expect(singleReport.ablated_component).toBe("guardrails");

    // Ejecutar vía CLI --ablate guardrails --json
    const cli = await runNodeAsync(probeScript, [
      "--workdir",
      repo,
      "--ablate",
      "guardrails",
      "--probe-cmd",
      "node -e \"process.exit(0)\"",
      "--json",
    ]);
    expect(cli.code).toBe(0);
    const reports = JSON.parse(cli.stdout);
    expect(Array.isArray(reports)).toBe(true);
    const ablated = reports.find((r: { candidate_id: string }) => r.candidate_id === "ablate-guardrails");
    expect(ablated).toBeDefined();
    expect(ablated.ablation).toBe(true);
    expect(ablated.ablated_component).toBe("guardrails");

    // Rama original intacta y sin ramas efímeras
    const branch = execFileSync("git", ["-C", repo, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" }).trim();
    expect(branch).toBe("main");
  });

  it("GIVEN reporte ablation: true (incluso más rápido por duration) WHEN se intenta promover en harness-compose.mjs THEN rechaza explícitamente", async () => {
    const ws = makeTempDir("harness-compose-ablate-");
    const overlay = path.join(ws, "harness");
    mkdirSync(overlay, { recursive: true });
    writeFileSync(
      path.join(overlay, "harness.json"),
      JSON.stringify({ kit: "harness-kit", version: "2.0.0", out: ".harness" }),
    );
    writeFileSync(
      path.join(overlay, "project.json"),
      JSON.stringify({ name: "ablate-compose", runtimes: ["antigravity"], gate: "node -e \"process.exit(0)\"" }),
    );

    const probes = [
      { candidate_id: "baseline", passed: true, duration_ms: 9000, tests: { "t::a": "passed" } },
      {
        candidate_id: "ablate-guardrails",
        ablation: true,
        ablated_component: "guardrails",
        passed: true,
        duration_ms: 1000,
        tests: { "t::a": "passed" },
        files_touched: ["harness/harness.json"],
      },
    ];

    const evalRes = evaluateProbes(probes);
    expect(evalRes.promote).toBe(false);
    expect(evalRes.ablation_rejected).toBe(true);
    expect(evalRes.verdict).toBe("ablation_rejected");
    expect(evalRes.rationale).toContain("ablation: true");

    // Incluso con decisión explícita
    const explicitRes = evaluateProbes(probes, { winner_id: "ablate-guardrails", promote: true });
    expect(explicitRes.promote).toBe(false);
    expect(explicitRes.ablation_rejected).toBe(true);

    const probesFile = path.join(ws, "ablation-probes.json");
    writeFileSync(probesFile, JSON.stringify(probes, null, 2));

    const composeRes = runCompose({ workdir: ws, probes: probesFile, task: "GOZS-991", promote: true });
    expect(composeRes.promoted).toBe(false);
    expect(composeRes.rejected_by).toBe("ablation");
    expect(composeRes.ablation_rejected).toBe(true);
    expect(existsSync(path.join(overlay, "experience", "GOZS-991.jsonl"))).toBe(false);

    // CLI rechaza con exit code 1 y stderr explícito
    const cli = await runNodeAsync(composeScript, [
      "--workdir",
      ws,
      "--probes",
      probesFile,
      "--task",
      "GOZS-991",
      "--json",
    ]);
    expect(cli.code).toBe(1);
    expect(cli.stderr).toContain("ablation: true");
  });

  it("GIVEN registro PPC o reporte con ablation: true WHEN valida harness-merge-check.mjs THEN lo rechaza explícitamente", () => {
    const head = "a".repeat(40);
    const baselineReport = { candidate_id: "baseline", passed: true, duration_ms: 5000, tests: { "t::a": "passed" } };
    const ablateReport = {
      candidate_id: "ablate-guardrails",
      ablation: true,
      ablated_component: "guardrails",
      passed: true,
      duration_ms: 1000,
      tests: { "t::a": "passed" },
    };
    const ppcLesson = {
      id: "exp-ablate-1",
      task: "GOZS-991",
      lesson: "ablate-guardrails vs baseline: tests iguales; duration_ms -4000 (supera el margen)",
      ppc: {
        winner_id: "ablate-guardrails",
        verdict: "duration",
        ablation: true,
        probe_passed: true,
        candidates: 2,
        contrast_version: "2.0.0",
        contrast_matrix: [
          { candidate_id: "ablate-guardrails", passed: true, score: 1000, fixed: 0, ablation: true },
          { candidate_id: "baseline", passed: true, score: 500, fixed: 0 },
        ],
        reports_sha256: {
          baseline: hashReport(baselineReport),
          "ablate-guardrails": hashReport(ablateReport),
        },
        promoted: true,
      },
    };
    const sealBlock = `<!-- harness-seal: ${JSON.stringify({
      head,
      worktree_clean: true,
      gate: "npm test",
      kit_version: "2.1.0",
      claim_check: "passed",
    })} -->`;

    const res = evaluateMerge({
      pr: {
        headRefName: "chore/991-harness-ablate",
        headRefOid: head,
        body: `Body\n\n${sealBlock}`,
        files: [
          { path: "harness/harness.json" },
          { path: "harness/experience/GOZS-991.jsonl" },
          { path: "harness/experience/probes/GOZS-991/baseline.json" },
          { path: "harness/experience/probes/GOZS-991/ablate-guardrails.json" },
        ],
        labels: [{ name: "harness-authorized" }],
      },
      project: {
        issue_prefix: "GOZS",
        gate: "npm test",
        authorizers: { owner: "Fresias", delegates: [] },
      },
      lessonText: JSON.stringify(ppcLesson) + "\n",
      probeReports: [baselineReport, ablateReport],
      events: [{ event: "labeled", label: { name: "harness-authorized" }, actor: { login: "Fresias" }, created_at: "2026-11-30T10:00:00Z" }],
    });

    expect(res.mergeable).toBe(false);
    expect(res.errors.some((e: string) => e.includes("ablation: true"))).toBe(true);
  });
});

describe("GOZS-991 #3: circuit-breaker de sesión en observe (breaker-<session>.json)", () => {
  it("guard.circuit-breaker está registrado en OBSERVE_ALLOWED_RULES", () => {
    expect(OBSERVE_ALLOWED_RULES).toContain("guard.circuit-breaker");
    expect(isObserveAllowed("guard.circuit-breaker")).toBe(true);
  });

  it("GIVEN 3 bloqueos de la misma regla en <10 min en la misma sesión WHEN se evalúa en observe THEN escribe breaker-<session>.json atómicamente y registra decision: 'observe' sin leer events.jsonl", () => {
    const ws = makeTempDir("harness-breaker-observe-");
    const telDir = path.join(ws, ".harness", "telemetry");
    mkdirSync(telDir, { recursive: true });
    // Colocar contenido corrupto en events.jsonl para probar que PreToolUse JAMÁS lo lee
    writeFileSync(path.join(telDir, "events.jsonl"), "NOT_VALID_JSON_SHOULD_NEVER_BE_READ\n", "utf8");

    const sessionId = "sess-breaker-1";
    const call = {
      kind: "read",
      runtime: "claude-code",
      phase: "pre",
      tool: "Read",
      filePath: oversizeFile,
      isBounded: false,
      raw: { session_id: sessionId },
    };
    const t0 = new Date("2026-11-30T12:00:00.000Z");
    const t1 = new Date("2026-11-30T12:02:00.000Z");
    const t2 = new Date("2026-11-30T12:04:00.000Z");

    // GOZS-1129: guard.circuit-breaker pasó a enforce en rules.json; el modo observe se ejercita con override.
    const rules = mergeRulesById(loadRules({ repoRoot }), [{ id: "guard.circuit-breaker", mode: "observe" }]);
    const r1 = evaluateRules(call, { repoRoot, rules, telemetryDir: telDir, now: t0 });
    expect(r1.allowed).toBe(false);
    expect(r1.ruleId).toBe("read.oversize");
    expect(r1.circuitBreaker).toBeUndefined();

    const r2 = evaluateRules(call, { repoRoot, rules, telemetryDir: telDir, now: t1 });
    expect(r2.allowed).toBe(false);
    expect(r2.circuitBreaker).toBeUndefined();

    const r3 = evaluateRules(call, { repoRoot, rules, telemetryDir: telDir, now: t2 });
    expect(r3.allowed).toBe(false);
    expect(r3.ruleId).toBe("read.oversize");
    expect(r3.circuitBreaker).toMatchObject({
      triggered: true,
      ruleId: "guard.circuit-breaker",
      blockedRule: "read.oversize",
      count: 3,
      mode: "observe",
    });
    expect(r3.circuitBreaker.suggestion).toMatch(/^Read .+ offset=1 limit=200$/);
    expect(r3.observed).toContain("guard.circuit-breaker");

    // Verificar archivo atómico breaker-<session>.json sin archivos .tmp residuales
    const files = readdirSync(telDir);
    expect(files).toContain(`breaker-${sessionId}.json`);
    expect(files.filter((f) => f.endsWith(".tmp"))).toEqual([]);
    const state = JSON.parse(readFileSync(path.join(telDir, `breaker-${sessionId}.json`), "utf8"));
    expect(state.rules["read.oversize"]).toHaveLength(3);

    // Registrar en telemetría y validar decision: "observe" + conteo único en observeHits()
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const cleanTelDir = path.join(ws, ".harness", "telemetry-out");
    recordEvent(call, r3, { repoRoot, dir: cleanTelDir, now: t2 });
    const events = readFileSync(path.join(cleanTelDir, "events.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l));
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ decision: "block", rule: "read.oversize" });
    expect(events[1]).toMatchObject({
      decision: "observe",
      rule: "guard.circuit-breaker",
      blockedRule: "read.oversize",
      count: 3,
    });
    expect(events[1].suggestion).toMatch(/^Read .+ offset=1 limit=200$/);

    // Sin doble conteo en telemetry-deep observeHits()
    const hits = observeHits(events);
    expect(hits).toHaveLength(1);
    expect(hits[0].rule).toBe("guard.circuit-breaker");
  });

  it("no dispara si los bloqueos están fuera de la ventana de 10 min, en distintas reglas o distintas sesiones", () => {
    const ws = makeTempDir("harness-breaker-window-");
    const telDir = path.join(ws, ".harness", "telemetry");

    const baseCall = (session: string, overrides: Record<string, unknown> = {}) => ({
      kind: "read",
      filePath: oversizeFile,
      isBounded: false,
      raw: { session_id: session },
      ...overrides,
    });

    // Ventana > 10 min: 2 bloqueos a t=0, 3ro a t=11 min -> expirados
    const t0 = 1_700_000_000_000;
    evaluateRules(baseCall("sess-expired"), { repoRoot, telemetryDir: telDir, now: t0 });
    evaluateRules(baseCall("sess-expired"), { repoRoot, telemetryDir: telDir, now: t0 + 1000 });
    const expiredRes = evaluateRules(baseCall("sess-expired"), {
      repoRoot,
      telemetryDir: telDir,
      now: t0 + 11 * 60 * 1000,
    });
    expect(expiredRes.circuitBreaker).toBeUndefined();

    // Distintas reglas en la misma sesión: 2 read.oversize + 1 shell.polling -> no dispara
    evaluateRules(baseCall("sess-mixed"), { repoRoot, telemetryDir: telDir, now: t0 });
    evaluateRules(baseCall("sess-mixed"), { repoRoot, telemetryDir: telDir, now: t0 + 1000 });
    const mixedRes = evaluateRules(
      { kind: "shell", command: "Start-Sleep 15", raw: { session_id: "sess-mixed" } },
      { repoRoot, telemetryDir: telDir, now: t0 + 2000 },
    );
    expect(mixedRes.circuitBreaker).toBeUndefined();

    // Distintas sesiones: 1 bloqueo en cada sesión -> no dispara
    const s1 = evaluateRules(baseCall("sess-a"), { repoRoot, telemetryDir: telDir, now: t0 });
    const s2 = evaluateRules(baseCall("sess-b"), { repoRoot, telemetryDir: telDir, now: t0 + 1000 });
    const s3 = evaluateRules(baseCall("sess-c"), { repoRoot, telemetryDir: telDir, now: t0 + 2000 });
    expect(s1.circuitBreaker).toBeUndefined();
    expect(s2.circuitBreaker).toBeUndefined();
    expect(s3.circuitBreaker).toBeUndefined();
  });

  it("es fail-open ante breaker-<session>.json corrupto y genera sugerencias concretas por regla", () => {
    const ws = makeTempDir("harness-breaker-corrupt-");
    const telDir = path.join(ws, ".harness", "telemetry");
    mkdirSync(telDir, { recursive: true });
    writeFileSync(path.join(telDir, "breaker-sess-corrupt.json"), "{broken json", "utf8");

    const call = { kind: "read", filePath: oversizeFile, isBounded: false, raw: { session_id: "sess-corrupt" } };
    const r1 = evaluateCircuitBreaker(call, "read.oversize", { repoRoot, telemetryDir: telDir });
    expect(r1).toMatchObject({ triggered: false, count: 1 });

    expect(suggestCircuitBreakerCommand("read.oversize", call, repoRoot)).toBe(
      "Read harness-kit/core/guard/guard-core.mjs offset=1 limit=200",
    );
    expect(suggestCircuitBreakerCommand("multica.comment-bounded", call, repoRoot)).toContain("--roots-only");

    // En modo enforce (default desde GOZS-1129) adjunta la sugerencia a reason
    const enforceRules = loadRules({ repoRoot });
    const t0 = 1_700_000_000_000;
    const c = { kind: "read", filePath: oversizeFile, isBounded: false, raw: { session_id: "sess-enforce" } };
    evaluateRules(c, { repoRoot, telemetryDir: telDir, rules: enforceRules, now: t0 });
    evaluateRules(c, { repoRoot, telemetryDir: telDir, rules: enforceRules, now: t0 + 1000 });
    const rEnforce = evaluateRules(c, { repoRoot, telemetryDir: telDir, rules: enforceRules, now: t0 + 2000 });
    expect(rEnforce.circuitBreaker?.mode).toBe("enforce");
    expect(rEnforce.reason).toContain("[guard.circuit-breaker]");
    expect(rEnforce.reason).toContain("offset=1 limit=200");

    const cbEvt = buildCircuitBreakerEvent(c, { triggered: true, blockedRule: "read.oversize", count: 3, mode: "observe", suggestion: "Read a.ts offset=1 limit=200" });
    expect(cbEvt).toMatchObject({ decision: "observe", rule: "guard.circuit-breaker", blockedRule: "read.oversize", count: 3 });
  });
});

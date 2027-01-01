import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

// H-03 — Compilador harness-render.mjs completo, idempotencia y drift check (--check).
// Decisiones D7 (archivos de runtime generados por contrato) y P5 (JSON sin dependencias).

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const renderScript = path.resolve(here, "..", "core", "scripts", "harness-render.mjs");

function runRender(args: string[] = []): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [renderScript, ...args], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { code: 0, stdout: stdout.trim(), stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return {
      code: e.status ?? 1,
      stdout: (e.stdout ?? "").trim(),
      stderr: (e.stderr ?? "").trim(),
    };
  }
}

let tempWorkspace: string | undefined;

function createTempWorkspace(): { workspace: string; overlay: string } {
  tempWorkspace = mkdtempSync(path.join(tmpdir(), "harness-test-workspace-"));
  const overlay = path.join(tempWorkspace, "harness");
  mkdirSync(overlay, { recursive: true });

  writeFileSync(
    path.join(overlay, "harness.json"),
    JSON.stringify({ kit: "harness-kit", version: "2.0.0", out: ".harness" }, null, 2),
  );

  writeFileSync(
    path.join(overlay, "project.json"),
    JSON.stringify(
      {
        name: "testproject",
        runtimes: ["antigravity", "claude-code", "gemini-cli", "opencode"],
        gate: "npm test && npm run typecheck",
      },
      null,
      2,
    ),
  );

  writeFileSync(
    path.join(overlay, "systemprompt.md"),
    "# TestProject — System Prompt\n\nTest description.\n\n## Verified Commands\n| Task | Command |\n|---|---|\n| Install | `npm ci` |\n| Test | `npm test` |\n",
  );

  writeFileSync(
    path.join(overlay, "guardrails.local.md"),
    "# TestProject Local Guardrails\n\n- Local rule 1.\n",
  );

  return { workspace: tempWorkspace, overlay };
}

afterEach(() => {
  if (tempWorkspace && existsSync(tempWorkspace)) {
    rmSync(tempWorkspace, { recursive: true, force: true });
    tempWorkspace = undefined;
  }
});

describe("harness-render: compilación de artefactos y presupuesto", () => {
  it("el repo pasa la verificación de drift sin modificaciones", () => {
    const res = runRender(["--check"]);
    expect(res.code).toBe(0);
    expect(res.stdout).toContain("harness check OK (no drift)");
  });

  it("AGENTS.md respeta el presupuesto duro (<150 líneas, <=8000 caracteres)", () => {
    const agentsPath = path.join(repoRoot, "AGENTS.md");
    // Mide el contenido normalizado a LF (mismo criterio que `--check`), para
    // que el presupuesto no dependa del EOL del checkout (Windows CRLF).
    const content = readFileSync(agentsPath, "utf8").replace(/\r\n/g, "\n");
    const lines = content.split("\n");

    expect(lines.length).toBeLessThan(150);
    expect(content.length).toBeLessThanOrEqual(8000);
  });

  it("AGENTS.md respeta el orden canónico C1 -> C2 -> C4", () => {
    const agentsPath = path.join(repoRoot, "AGENTS.md");
    const content = readFileSync(agentsPath, "utf8");

    // GOZS-1366: encabezados en español.
    const idxC1 = content.indexOf("## Comandos y gate");
    const idxC2Core = content.indexOf("\n# Límites\n");
    const idxC2Multica = content.indexOf("\n# Multica\n");
    const idxC2Local = content.indexOf("\n## Contratos\n");
    const idxC4Core = content.indexOf("\n# Herramientas\n");
    const idxC4Multica = content.indexOf("\n## CLI de Multica\n");

    expect(idxC1).toBeGreaterThan(-1);
    expect(idxC2Core).toBeGreaterThan(idxC1);
    expect(idxC2Multica).toBeGreaterThan(idxC2Core);
    expect(idxC2Local).toBeGreaterThan(idxC2Multica);
    expect(idxC4Core).toBeGreaterThan(idxC2Local);
    expect(idxC4Multica).toBeGreaterThan(idxC4Core);
  });

  // GOZS-450/GOZS-451: directiva --pr-auto-complete off en tool_guidance y templates de sub-issues
  it("Multica tool_guidance y templates incluyen la regla obligatoria de --pr-auto-complete off para multi-stage (GOZS-450/GOZS-451)", () => {
    const guidancePath = path.join(repoRoot, "harness-kit", "adapters", "multica", "tool_guidance.md");
    const guidance = readFileSync(guidancePath, "utf8");
    expect(guidance).toContain("--pr-auto-complete off");
    expect(guidance).toContain("Varias etapas");

    const agentsPath = path.join(repoRoot, "AGENTS.md");
    const agents = readFileSync(agentsPath, "utf8");
    expect(agents).toContain("--pr-auto-complete off");

    const templatePath = path.join(repoRoot, "harness-kit", "core", "templates", "sub-issue.md.tmpl");
    expect(existsSync(templatePath)).toBe(true);
    const tmpl = readFileSync(templatePath, "utf8");
    expect(tmpl).toContain("--pr-auto-complete off");
  });

  it("GIVEN sub-issue.md.tmpl THEN exige escenario trampa con test en rojo antes de implementar y salida real en el PR (GOZS-1164)", () => {
    const tmpl = readFileSync(path.join(repoRoot, "harness-kit", "core", "templates", "sub-issue.md.tmpl"), "utf8");
    expect(tmpl).toMatch(/### Escenario trampa \(obligatorio en FEATURE\/BUG\)/);
    expect(tmpl).toMatch(/GIVEN \{trap_precondition\} WHEN \{trap_action\} THEN \{trap_outcome\}/);
    expect(tmpl).toContain("{trap_test_path}");
    expect(tmpl).toMatch(/primer commit \(`test:`\).*en rojo, antes de cualquier código de implementación/);
    expect(tmpl).toMatch(/salida real de `npx vitest run \{trap_test_path\}`/);
    expect(tmpl).toMatch(/@qa-eng \(stage 2\).*commit `test:` para confirmar que falla/);

    const guidance = readFileSync(path.join(repoRoot, "harness-kit", "adapters", "multica", "tool_guidance.md"), "utf8");
    expect(guidance).toMatch(/escenario trampa/);
    expect(readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8")).toMatch(/escenario trampa/);
  });

  it("GIVEN tool_guidance de Multica THEN especifica resiliencia de la cola nativa de squads y prohíbe polling de wakeup (GOZS-454)", () => {
    const guidance = readFileSync(path.join(repoRoot, "harness-kit", "adapters", "multica", "tool_guidance.md"), "utf8");
    expect(guidance).toMatch(/cola nativa/i);
    expect(guidance).toMatch(/sin sleeps ni polling, solo wakeups por condición/i);
  });

  // GOZS-83 / GOZS-766 — spec §5: systemprompt → guardrails → autotriggers → memory → tool_guidance
  // El catálogo C7 de scripts vive en la skill `harness-tools` (`.claude/skills/` y `.agents/skills/`).
  it("AGENTS.md compone C6 autotriggers -> C3 memory -> C4 tras los guardrails y delega el catálogo de scripts a harness-tools", () => {
    const content = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
    const order = [
      "\n## Contratos\n",
      "\n## Skills\n",
      "\n# Memoria\n",
      "\n# Herramientas\n",
    ].map((h) => content.indexOf(h));

    expect(order[0]).toBeGreaterThan(-1);
    for (let i = 1; i < order.length; i++) expect(order[i]).toBeGreaterThan(order[i - 1]!);

    expect(content).not.toContain("# Helper scripts (run via bash)");
    expect(content).toMatch(/^- Cuando .+, cargá la skill harness-tools\.$/m);
    // GOZS-781: el flujo de PR en AGENTS.md es harness-ship.mjs; el detalle (learn → gate → --pr-block) vive en harness-tools.
    expect(content).toContain("harness-kit/core/scripts/harness-ship.mjs");
    const tools = readFileSync(path.join(repoRoot, "harness", "skills", "harness-tools", "SKILL.md"), "utf8");
    expect(tools).toContain("harness-learn.sh");
    expect(tools).toContain("harness-gate.sh");
    expect(tools).toContain("--pr-block");

    const neverMatch = content.match(/## Lo hace cumplir el guard\n([\s\S]*?)\n\n#/);
    expect(neverMatch).not.toBeNull();
    const neverLines = neverMatch![1]!.split("\n").filter((l) => l.trim().length > 0);
    expect(neverLines).toHaveLength(1);
  });

  it("AGENTS.md incluye cada hecho [verified … | src: …] de LongTermMEMORY.md", () => {
    const content = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8");
    const facts = readFileSync(path.join(repoRoot, "harness", "LongTermMEMORY.md"), "utf8")
      .split(/\r?\n/)
      .filter((l) => l.startsWith("- [verified "));

    expect(facts.length).toBeGreaterThan(0);
    for (const fact of facts) expect(content).toContain(fact);
  });

  it("la skill harness-tools lista cada script de core/scripts con su docstring y la ruta existe", () => {
    const expectedScripts = [
      "harness-kit/core/scripts/harness-approve.mjs",
      "harness-kit/core/scripts/harness-base-wt.mjs",
      "harness-kit/core/scripts/harness-bench-agent.mjs",
      "harness-kit/core/scripts/harness-bench.mjs",
      "harness-kit/core/scripts/harness-checklist.mjs",
      "harness-kit/core/scripts/harness-claim-check.mjs",
      "harness-kit/core/scripts/harness-clean.mjs",
      "harness-kit/core/scripts/harness-compose.mjs",
      "harness-kit/core/scripts/harness-context.mjs",
      "harness-kit/core/scripts/harness-contrast.mjs",
      "harness-kit/core/scripts/harness-debt-notify.mjs",
      "harness-kit/core/scripts/harness-export.mjs",
      "harness-kit/core/scripts/harness-gate-runner.mjs",
      "harness-kit/core/scripts/harness-gate.sh",
      "harness-kit/core/scripts/harness-init.sh",
      "harness-kit/core/scripts/harness-learn.sh",
      "harness-kit/core/scripts/harness-merge-check.mjs",
      "harness-kit/core/scripts/harness-pr-checkout.mjs",
      "harness-kit/core/scripts/harness-pr-status.mjs",
      "harness-kit/core/scripts/harness-probe.mjs",
      "harness-kit/core/scripts/harness-propose.mjs",
      "harness-kit/core/scripts/harness-render.mjs",
      "harness-kit/core/scripts/harness-resume.mjs",
      "harness-kit/core/scripts/harness-ship.mjs",
      "harness-kit/core/scripts/harness-stop-tests.mjs",
      "harness-kit/core/scripts/harness-telemetry-backup.mjs",
      "harness-kit/core/scripts/harness-telemetry.mjs",
    ];

    const skillPaths = [
      path.join(repoRoot, ".claude", "skills", "harness-tools", "SKILL.md"),
      path.join(repoRoot, ".agents", "skills", "harness-tools", "SKILL.md"),
    ];

    for (const skillPath of skillPaths) {
      expect(existsSync(skillPath), skillPath).toBe(true);
      const content = readFileSync(skillPath, "utf8").replace(/\r\n/g, "\n");
      expect(content).toContain("<!-- BEGIN GENERATED:HELPER_SCRIPTS -->");
      expect(content).toContain("<!-- END GENERATED:HELPER_SCRIPTS -->");
      const headingIdx = content.indexOf("## Helper scripts (run via bash)");
      expect(headingIdx, skillPath).toBeGreaterThan(-1);
      const index = content.slice(headingIdx);
      const listed = [...index.matchAll(/^- `([^`]+)`: \S.*$/gm)].map((m) => m[1]!);

      expect(listed).toEqual(expectedScripts);
      for (const rel of listed) expect(existsSync(path.join(repoRoot, rel)), rel).toBe(true);
    }
  });

  it("AGENTS.md documenta los 6 comandos obligatorios de package.json", () => {
    const agentsPath = path.join(repoRoot, "AGENTS.md");
    const content = readFileSync(agentsPath, "utf8");

    const requiredCommands = [
      "npm ci",
      "npm run dev",
      "npm run build",
      "npm run typecheck",
      "npm test",
      "npx vitest run",
    ];

    for (const cmd of requiredCommands) {
      expect(content, `AGENTS.md debe documentar "${cmd}"`).toContain(cmd);
    }
  });

  it("harness.lock tiene kitVersion 2.1.0, renderedAt null y mapa de artefactos", () => {
    const lockPath = path.join(repoRoot, "harness", "harness.lock");
    const lock = JSON.parse(readFileSync(lockPath, "utf8")) as {
      kitVersion: string;
      renderedAt: unknown;
      artifacts: Record<string, string>;
    };

    expect(lock.kitVersion).toBe("2.1.0");
    expect(lock.renderedAt).toBeNull();
    expect(lock.artifacts).toHaveProperty("AGENTS.md");
    expect(lock.artifacts).toHaveProperty("CLAUDE.md");
    expect(lock.artifacts).toHaveProperty(".claude/settings.json");
    expect(lock.artifacts).toHaveProperty(".gemini/settings.json");
    expect(lock.artifacts).toHaveProperty(".agents/hooks.json");
    expect(lock.artifacts).toHaveProperty(".claude/skills/harness-tools/SKILL.md");
    expect(lock.artifacts).toHaveProperty(".agents/skills/harness-tools/SKILL.md");

    for (const [file, hash] of Object.entries(lock.artifacts)) {
      expect(hash, `El hash de ${file} debe comenzar con sha256:`).toMatch(/^sha256:[a-f0-9]{64}$/);
    }
  });

  it("GIVEN harness/systemprompt.md y AGENTS.md renderizado (GOZS-835) THEN documentan el flujo develop → main dentro del presupuesto", () => {
    const systemPrompt = readFileSync(path.join(repoRoot, "harness", "systemprompt.md"), "utf8").replace(/\r\n/g, "\n");
    const agents = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");

    expect(systemPrompt).toMatch(/develop`?\s*→\s*`?main/);
    expect(agents).toMatch(/develop`?\s*→\s*`?main/);
    expect(agents).toContain("--base main");
    expect(agents.split("\n").length).toBeLessThan(150);
    expect(agents.length).toBeLessThanOrEqual(8000);
  });

  it("GIVEN harness/systemprompt.md, harness/guardrails.local.md y AGENTS.md renderizado (GOZS-1037) THEN documentan convención única de ID Multica sin ambigüedad dentro del presupuesto", () => {
    const systemPrompt = readFileSync(path.join(repoRoot, "harness", "systemprompt.md"), "utf8").replace(/\r\n/g, "\n");
    const guardrails = readFileSync(path.join(repoRoot, "harness", "guardrails.local.md"), "utf8").replace(/\r\n/g, "\n");
    const agents = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");

    expect(systemPrompt).toContain("ID de Multica");
    expect(systemPrompt).toContain("Refs #<gh>");
    expect(guardrails).toContain("ID de Multica");
    expect(guardrails).toContain("Refs #<gh>");
    expect(agents).toContain("ID de Multica");
    expect(agents).toContain("GOZS-<n>");
    expect(agents).toContain("Refs #<gh>");
    expect(agents.split("\n").length).toBeLessThan(150);
    expect(agents.length).toBeLessThanOrEqual(8000);
  });
});

describe("harness-render: idempotencia y detección de drift (--check)", () => {
  it("dos renders sucesivos son 100% idempotentes byte a byte", () => {
    const { workspace, overlay } = createTempWorkspace();

    // Primer render
    const r1 = runRender([overlay]);
    expect(r1.code).toBe(0);

    const snapshot1 = {
      agents: readFileSync(path.join(workspace, "AGENTS.md"), "utf8"),
      claude: readFileSync(path.join(workspace, "CLAUDE.md"), "utf8"),
      claudeSettings: readFileSync(path.join(workspace, ".claude", "settings.json"), "utf8"),
      geminiSettings: readFileSync(path.join(workspace, ".gemini", "settings.json"), "utf8"),
      agHooks: readFileSync(path.join(workspace, ".agents", "hooks.json"), "utf8"),
      lock: readFileSync(path.join(overlay, "harness.lock"), "utf8"),
    };

    // Segundo render
    const r2 = runRender([overlay]);
    expect(r2.code).toBe(0);

    const snapshot2 = {
      agents: readFileSync(path.join(workspace, "AGENTS.md"), "utf8"),
      claude: readFileSync(path.join(workspace, "CLAUDE.md"), "utf8"),
      claudeSettings: readFileSync(path.join(workspace, ".claude", "settings.json"), "utf8"),
      geminiSettings: readFileSync(path.join(workspace, ".gemini", "settings.json"), "utf8"),
      agHooks: readFileSync(path.join(workspace, ".agents", "hooks.json"), "utf8"),
      lock: readFileSync(path.join(overlay, "harness.lock"), "utf8"),
    };

    expect(snapshot2).toEqual(snapshot1);
  });

  it("--check detecta modificación manual en .claude/settings.json con exit 1", () => {
    const { workspace, overlay } = createTempWorkspace();
    runRender([overlay]);

    const settingsPath = path.join(workspace, ".claude", "settings.json");
    const original = readFileSync(settingsPath, "utf8");
    writeFileSync(settingsPath, original.replace("bash .claude/hooks/guard.sh", "echo tampered"));

    const checkRes = runRender(["--check", overlay]);
    expect(checkRes.code).toBe(1);
    expect(checkRes.stderr).toContain(".claude/settings.json");
    expect(checkRes.stderr).toContain("harness drift detected");
  });

  it("--check detecta modificación manual en AGENTS.md con exit 1", () => {
    const { workspace, overlay } = createTempWorkspace();
    runRender([overlay]);

    const agentsPath = path.join(workspace, "AGENTS.md");
    writeFileSync(agentsPath, readFileSync(agentsPath, "utf8") + "\n<!-- manual drift -->\n");

    const checkRes = runRender(["--check", overlay]);
    expect(checkRes.code).toBe(1);
    expect(checkRes.stderr).toContain("AGENTS.md");
  });

  it("--check detecta modificación manual en .opencode/plugins/harness-guard.ts con exit 1", () => {
    const { workspace, overlay } = createTempWorkspace();
    runRender([overlay]);

    const pluginPath = path.join(workspace, ".opencode", "plugins", "harness-guard.ts");
    writeFileSync(pluginPath, readFileSync(pluginPath, "utf8") + "export const Extra = async () => ({});\n");

    const checkRes = runRender(["--check", overlay]);
    expect(checkRes.code).toBe(1);
    expect(checkRes.stderr).toContain(".opencode/plugins/harness-guard.ts");
  });

  it("--check detecta un artefacto faltante con exit 1", () => {
    const { workspace, overlay } = createTempWorkspace();
    runRender([overlay]);

    rmSync(path.join(workspace, ".gemini", "settings.json"));

    const checkRes = runRender(["--check", overlay]);
    expect(checkRes.code).toBe(1);
    expect(checkRes.stderr).toContain(".gemini/settings.json (missing)");
  });

  it("--check detecta alteración manual en harness.lock con exit 1", () => {
    const { overlay } = createTempWorkspace();
    runRender([overlay]);

    const lockPath = path.join(overlay, "harness.lock");
    writeFileSync(lockPath, JSON.stringify({ kitVersion: "1.0.0", renderedAt: null, artifacts: {} }, null, 2) + "\n");

    const checkRes = runRender(["--check", overlay]);
    expect(checkRes.code).toBe(1);
    expect(checkRes.stderr).toContain("harness.lock");
  });

  it("un hecho de LongTermMEMORY.md sin [verified … | src: …] hace fallar el render con exit 1", () => {
    const { overlay } = createTempWorkspace();
    writeFileSync(path.join(overlay, "LongTermMEMORY.md"), "# LongTermMEMORY\n\n- Hecho sin fuente.\n");

    const res = runRender([overlay]);
    expect(res.code).toBe(1);
    expect(res.stderr).toContain("invalid fact in LongTermMEMORY.md");
  });
});

describe("GOZS-986: harness-render valida allowlist cerrada OBSERVE_ALLOWED_RULES", () => {
  it("GIVEN rules.local.json con shell.env-leak y shell.sudo en observe THEN --check falla con exit 1 y render avisa para ambas", () => {
    const { overlay } = createTempWorkspace();
    writeFileSync(
      path.join(overlay, "rules.local.json"),
      JSON.stringify([
        { id: "shell.env-leak", mode: "observe" },
        { id: "shell.sudo", mode: "observe" },
        { id: "shell.polling", mode: "observe" },
      ]),
    );
    // runRender() descarta stderr cuando el exit es 0: el aviso del render se lee con spawnSync.
    const render = spawnSync(process.execPath, [renderScript, overlay], { encoding: "utf8" });
    expect(render.status).toBe(0);
    expect(render.stderr).toContain("harness render warning");
    expect(render.stderr).toContain("harness/rules.local.json: shell.env-leak");
    expect(render.stderr).toContain("harness/rules.local.json: shell.sudo");
    expect(render.stderr).not.toContain("shell.polling");

    const check = runRender(["--check", overlay]);
    expect(check.code).toBe(1);
    expect(check.stderr).toContain("harness check error");
    expect(check.stderr).toContain("shell.env-leak");
    expect(check.stderr).toContain("shell.sudo");
    expect(check.stderr).not.toContain("shell.polling");
  });

  it("GIVEN rules.local.json solo con reglas de OBSERVE_ALLOWED_RULES en observe THEN render sin aviso y --check pasa con exit 0", () => {
    const { overlay } = createTempWorkspace();
    writeFileSync(
      path.join(overlay, "rules.local.json"),
      JSON.stringify([
        { id: "shell.polling", mode: "observe" },
        { id: "remediate.native-read", mode: "observe" },
        { id: "gh.prefer-pr-status", mode: "observe" },
      ]),
    );
    const render = spawnSync(process.execPath, [renderScript, overlay], { encoding: "utf8" });
    expect(render.status).toBe(0);
    expect(render.stderr).not.toContain("harness render warning");

    const check = runRender(["--check", overlay]);
    expect(check.code).toBe(0);
    expect(check.stdout).toContain("harness check OK");
  });
});

import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { buildProbeExecCmd, ensureBaseline } from "../core/scripts/harness-probe.mjs";

const execFileAsync = promisify(execFile);

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const probeScript = path.join(kitDir, "core", "scripts", "harness-probe.mjs");
const proposerDoc = path.join(kitDir, "core", "subagents", "harness-proposer.md");

describe("Harness² Subagente: harness-proposer", () => {
  it("declara frontmatter válido con name y description", () => {
    expect(existsSync(proposerDoc)).toBe(true);
    const content = readFileSync(proposerDoc, "utf8");
    expect(content).toMatch(/^---\r?\nname:\s*harness-proposer\r?\ndescription:/m);
  });

  it("documenta los 8 componentes editables y la inviolabilidad del Hard Core", () => {
    const content = readFileSync(proposerDoc, "utf8");
    expect(content).toContain("system_prompt");
    expect(content).toContain("guardrails");
    expect(content).toContain("memory");
    expect(content).toContain("tool_guidance");
    expect(content).toContain("subagents");
    expect(content).toContain("skills");
    expect(content).toContain("scripts");
    expect(content).toContain("plugins");
    expect(content).toContain("Hard Core");
  });
});

describe("Harness² Runner: harness-probe (aislamiento en ramas efímeras)", () => {
  let tempRepo: string | undefined;

  afterEach(() => {
    if (tempRepo && existsSync(tempRepo)) {
      rmSync(tempRepo, { recursive: true, force: true });
      tempRepo = undefined;
    }
  });

  function setupTestRepo(): string {
    tempRepo = mkdtempSync(path.join(tmpdir(), "harness-probe-repo-"));

    // git init
    execFileSync("git", ["init", "-b", "main"], { cwd: tempRepo });
    execFileSync("git", ["config", "user.name", "Tester"], { cwd: tempRepo });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: tempRepo });

    // Initial harness setup
    const overlay = path.join(tempRepo, "harness");
    mkdirSync(overlay, { recursive: true });

    writeFileSync(
      path.join(overlay, "harness.json"),
      JSON.stringify({ kit: "harness-kit", version: "2.0.0", out: ".harness" }),
    );
    writeFileSync(
      path.join(overlay, "project.json"),
      JSON.stringify({
        name: "probe-test",
        runtimes: ["antigravity"],
        gate: "node -e 'process.exit(0)'",
      }),
    );
    writeFileSync(path.join(overlay, "tool_guidance.local.md"), "# Initial Guidance\n");
    writeFileSync(path.join(tempRepo, ".gitignore"), ".harness/\n");

    execFileSync("git", ["add", "."], { cwd: tempRepo });
    execFileSync("git", ["commit", "-m", "chore: initial commit"], { cwd: tempRepo });

    return tempRepo;
  }

  it("ejecuta un probe exitoso en rama efímera y limpia la rama al finalizar", () => {
    const repo = setupTestRepo();

    const candidate = {
      candidate_id: "test-cand-1",
      mutations: [
        {
          target_component: "tool_guidance",
          file: "harness/tool_guidance.local.md",
          action: "append",
          content: "- probe test guidance added.",
        },
      ],
    };

    const stdout = execFileSync(
      process.execPath,
      [
        probeScript,
        "--workdir",
        repo,
        "--candidate",
        JSON.stringify(candidate),
        "--probe-cmd",
        "node -e 'process.exit(0)'",
        "--json",
      ],
      { encoding: "utf8" },
    );

    const reports = JSON.parse(stdout);
    expect(Array.isArray(reports)).toBe(true);
    expect(reports).toHaveLength(2);
    expect(reports[0].candidate_id).toBe("baseline");
    const report = reports.find((r: any) => r.candidate_id === "test-cand-1");
    expect(report.passed).toBe(true);
    expect(report.exit_code).toBe(0);
    expect(report.branch_kept).toBe(false);

    // Verifica que el repo regresó a la rama main y no dejó ramas efímeras
    const currentBranch = execFileSync("git", ["-C", repo, "rev-parse", "--abbrev-ref", "HEAD"], {
      encoding: "utf8",
    }).trim();
    expect(currentBranch).toBe("main");

    const branches = execFileSync("git", ["-C", repo, "branch"], { encoding: "utf8" });
    expect(branches).not.toContain("probe/");
  });

  it("detecta fallos en el comando de probe y reporta passed=false sin romper el repo", () => {
    const repo = setupTestRepo();

    const candidate = {
      candidate_id: "test-failing-cand",
      mutations: [
        {
          file: "harness/tool_guidance.local.md",
          action: "append",
          content: "- failing rule.",
        },
      ],
    };

    try {
      execFileSync(
        process.execPath,
        [
          probeScript,
          "--workdir",
          repo,
          "--candidate",
          JSON.stringify(candidate),
          "--probe-cmd",
          "node -e 'process.stderr.write(\"intentional probe failure\\n\"); process.exit(1)'",
          "--json",
        ],
        { encoding: "utf8" },
      );
      expect.unreachable("debería lanzar exit code 1");
    } catch (err: any) {
      expect(err.status).toBe(1);
      const reports = JSON.parse(err.stdout);
      expect(Array.isArray(reports)).toBe(true);
      const report = reports.find((r: any) => r.candidate_id === "test-failing-cand");
      expect(report.passed).toBe(false);
      expect(report.exit_code).toBe(1);
      expect(report.stderr_preview).toContain("intentional probe failure");

      // El repo debe haber vuelto a main
      const currentBranch = execFileSync("git", ["-C", repo, "rev-parse", "--abbrev-ref", "HEAD"], {
        encoding: "utf8",
      }).trim();
      expect(currentBranch).toBe("main");
    }
  });

  it("impide mutaciones fuera del directorio harness/ por seguridad", () => {
    const repo = setupTestRepo();

    const maliciousCandidate = {
      candidate_id: "malicious-cand",
      mutations: [
        {
          file: "core/guard/rules.json",
          action: "replace",
          content: "{}",
        },
      ],
    };

    expect(() => {
      execFileSync(
        process.execPath,
        [
          probeScript,
          "--workdir",
          repo,
          "--candidate",
          JSON.stringify(maliciousCandidate),
          "--probe-cmd",
          "node -e 'process.exit(0)'",
        ],
        { stdio: ["ignore", "pipe", "pipe"] },
      );
    }).toThrow();
  });

  it("resuelve el pipeline sintáctico universal con --syntax-only", () => {
    const repo = setupTestRepo();
    const candidateFile = path.join(repo, "candidate.json");
    writeFileSync(
      candidateFile,
      JSON.stringify({
        candidate_id: "cand-syntax",
        target_component: "tool_guidance",
        file: "harness/tool_guidance.local.md",
        action: "append",
        content: "- syntax invariant rule.",
      }),
    );

    const out = execFileSync(
      process.execPath,
      [probeScript, "--workdir", repo, "--candidate", candidateFile, "--syntax-only", "--probe-cmd", "node -e 'process.exit(0)'", "--json"],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(out);
    expect(Array.isArray(parsed)).toBe(true);
    const cand = parsed.find((r: any) => r.candidate_id === "cand-syntax");
    expect(cand.passed).toBe(true);
    expect(cand.candidate_id).toBe("cand-syntax");
  });

  it("ejecuta múltiples candidatos en modo --batch y produce array de resultados", () => {
    const repo = setupTestRepo();
    const batchFile = path.join(repo, "batch.json");
    writeFileSync(
      batchFile,
      JSON.stringify([
        {
          candidate_id: "batch-1",
          mutations: [
            {
              target_component: "tool_guidance",
              file: "harness/tool_guidance.local.md",
              action: "append",
              content: "- rule batch 1",
            },
          ],
        },
        {
          candidate_id: "batch-2",
          mutations: [
            {
              target_component: "tool_guidance",
              file: "harness/tool_guidance.local.md",
              action: "append",
              content: "- rule batch 2",
            },
          ],
        },
      ]),
    );

    const out = execFileSync(
      process.execPath,
      [probeScript, "--workdir", repo, "--batch", batchFile, "--probe-cmd", "node -e 'process.exit(0)'", "--json"],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(out);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].candidate_id).toBe("batch-1");
    expect(parsed[1].candidate_id).toBe("batch-2");
    expect(parsed[0].passed).toBe(true);
    expect(parsed[1].passed).toBe(true);
  });

  describe("sin la lista de git stash compartida", () => {
    const git = (repo: string, ...args: string[]) =>
      execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
    const candidate = JSON.stringify({
      candidate_id: "stash-free",
      mutations: [{ file: "harness/tool_guidance.local.md", action: "append", content: "- probe rule" }],
    });

    function runProbeIn(repo: string, probeCmd: string) {
      const report = path.join(mkdtempSync(path.join(tmpdir(), "harness-probe-report-")), "r.json");
      try {
        execFileSync(
          process.execPath,
          [probeScript, "--workdir", repo, "--candidate", candidate, "--probe-cmd", probeCmd, "--report", report, "--json"],
          { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
        );
      } catch (err: any) {
        expect(err.status).toBe(1);
      } finally {
        rmSync(path.dirname(report), { recursive: true, force: true });
      }
    }

    function snapshot(repo: string) {
      return {
        head: git(repo, "rev-parse", "HEAD"),
        branch: git(repo, "rev-parse", "--abbrev-ref", "HEAD"),
        status: git(repo, "status", "--porcelain", "--untracked-files=all"),
        staged: git(repo, "diff", "--cached"),
        unstaged: git(repo, "diff"),
        guidance: readFileSync(path.join(repo, "harness", "tool_guidance.local.md"), "utf8"),
        untracked: readFileSync(path.join(repo, "notes.txt"), "utf8"),
        stash: git(repo, "stash", "list", "--format=%H"),
      };
    }

    function dirtyRepoWithForeignStash(): string {
      const repo = setupTestRepo();
      writeFileSync(path.join(repo, "harness", "tool_guidance.local.md"), "# Foreign agent WIP\n");
      git(repo, "stash", "push", "-m", "foreign-agent");
      writeFileSync(path.join(repo, "harness", "tool_guidance.local.md"), "# Initial Guidance\n- unstaged edit\n");
      writeFileSync(path.join(repo, "harness", "staged.md"), "staged new file\n");
      git(repo, "add", "harness/staged.md");
      writeFileSync(path.join(repo, "notes.txt"), "untracked\n");
      return repo;
    }

    it.each([
      ["con éxito", "node -e 'process.exit(0)'"],
      ["con error", "node -e 'process.exit(1)'"],
    ])("deja intactos la lista de stash, el índice y el worktree (%s)", (_label, probeCmd) => {
      const repo = dirtyRepoWithForeignStash();
      const before = snapshot(repo);
      expect(before.stash.trim().split("\n")).toHaveLength(1);

      runProbeIn(repo, probeCmd);

      expect(snapshot(repo)).toEqual(before);
      expect(git(repo, "branch", "--list", "probe/*")).toBe("");
    });

    it("con worktree limpio no crea commits ni stash residuales", () => {
      const repo = setupTestRepo();
      const headBefore = git(repo, "rev-parse", "HEAD");

      runProbeIn(repo, "node -e 'process.exit(0)'");

      expect(git(repo, "rev-parse", "HEAD")).toBe(headBefore);
      expect(git(repo, "stash", "list")).toBe("");
      expect(git(repo, "status", "--porcelain", "--untracked-files=all")).toBe("");
      expect(git(repo, "rev-list", "--all").trim().split("\n")).toHaveLength(1);
    });
  });

  describe("ensureBaseline", () => {
    it("si recibe 1 candidato, antepone el baseline para permitir evaluación contrastiva", () => {
      const candidates = [{ candidate_id: "cand-1", target_component: "tool_guidance", mutations: [] }];
      const res = ensureBaseline(candidates);
      expect(res).toHaveLength(2);
      expect(res[0].candidate_id).toBe("baseline");
      expect(res[1].candidate_id).toBe("cand-1");
    });

    it("si recibe múltiples candidatos o ya incluye baseline, no altera la lista", () => {
      const candidates = [
        { candidate_id: "baseline", target_component: "baseline", mutations: [] },
        { candidate_id: "cand-1", target_component: "tool_guidance", mutations: [] },
      ];
      const res = ensureBaseline(candidates);
      expect(res).toHaveLength(2);
      expect(res[0].candidate_id).toBe("baseline");
    });
  });

  describe("GOZS-530: sanitización y redacción de salidas en reportes de sonda", () => {
    it("redacta tokens, credenciales y limpia ANSI y rutas locales en reportes generados en disco", () => {
      const repo = setupTestRepo();

      const fakePat = "github_pat_FAKE1122334455667788_abcdef1234567890";
      const fakeGhp = "ghp_FAKECLASSICPAT12345678901234567890";
      const fakeSecret = "secretPass123";
      const fakeUrl = `https://user:${fakeSecret}@github.com/repo`;

      const candidate = {
        candidate_id: "cand-redact-test",
        mutations: [
          {
            file: "harness/tool_guidance.local.md",
            action: "append",
            content: "- guideline for test.",
          },
        ],
      };

      // Probe cmd that emits ANSI color codes, fake tokens, URL credentials, and local paths, then fails
      const probeCmd = `node -e "console.log('\\x1b[32m[PASS]\\x1b[39m ${fakePat} on ${repo.replace(/\\/g, "/")}'); console.error('\\x1b[31m[FAIL]\\x1b[39m AssertionError in ${repo.replace(/\\/g, "/")}/test.ts: ${fakeGhp} url ${fakeUrl}'); process.exit(1);"`;

      const reportPath = path.join(repo, ".harness", "probes", "probe-cand-redact-test.json");

      try {
        execFileSync(
          process.execPath,
          [
            probeScript,
            "--workdir",
            repo,
            "--candidate",
            JSON.stringify(candidate),
            "--probe-cmd",
            probeCmd,
            "--report",
            reportPath,
            "--json",
          ],
          { encoding: "utf8" },
        );
      } catch {
        // probe fails with exit code 1 as expected
      }

      // Verify the report was written to disk
      expect(existsSync(reportPath)).toBe(true);
      const reportRaw = readFileSync(reportPath, "utf8");
      const reports = JSON.parse(reportRaw);
      const targetReport = Array.isArray(reports)
        ? reports.find((r: any) => r.candidate_id === "cand-redact-test")
        : reports;

      // Verify none of the raw tokens/credentials exist anywhere in the written file
      expect(reportRaw).not.toContain(fakePat);
      expect(reportRaw).not.toContain(fakeGhp);
      expect(reportRaw).not.toContain(fakeSecret);
      expect(reportRaw).not.toContain("user:secretPass123");

      // Verify ANSI codes are removed
      expect(reportRaw).not.toContain("\u001b[31m");
      expect(reportRaw).not.toContain("\u001b[32m");
      expect(reportRaw).not.toContain("\u001b[39m");

      // Verify local path is masked with [repo]
      expect(targetReport.stdout_preview).toContain("[repo]");
      expect(targetReport.stderr_preview).toContain("[repo]");

      // Verify diagnostic error and test info remain visible
      expect(targetReport.stderr_preview).toContain("AssertionError");
      expect(targetReport.stderr_preview).toContain("test.ts");
    });

    it("elimina los reportes temporales vitest-*.json de .harness/probes/ tras la ejecución de la sonda", () => {
      const repo = setupTestRepo();

      const candidate = {
        candidate_id: "cand-vitest-cleanup",
        mutations: [],
      };

      const runnerScript = path.join(tmpdir(), `mock-vitest-${Date.now().toString(36)}.mjs`);
      writeFileSync(
        runnerScript,
        [
          "import fs from 'node:fs';",
          "const outArg = process.argv.find(a => a.startsWith('--outputFile='));",
          "if (outArg) {",
          "  const outPath = outArg.slice('--outputFile='.length).replace(/^\"|\"$/g, '');",
          "  fs.writeFileSync(outPath, JSON.stringify({ testResults: [] }), 'utf8');",
          "}",
          "process.exit(0);",
        ].join("\n"),
        "utf8",
      );

      const probeCmd = `node "${runnerScript.replace(/\\/g, "/")}" vitest`;
      const reportPath = path.join(repo, ".harness", "probes", "probe-cand-vitest-cleanup.json");

      try {
        execFileSync(
          process.execPath,
          [
            probeScript,
            "--workdir",
            repo,
            "--candidate",
            JSON.stringify(candidate),
            "--probe-cmd",
            probeCmd,
            "--report",
            reportPath,
            "--json",
          ],
          { encoding: "utf8" },
        );
      } finally {
        if (existsSync(runnerScript)) {
          rmSync(runnerScript, { force: true });
        }
      }

      expect(existsSync(reportPath)).toBe(true);

      const probeDir = path.join(repo, ".harness", "probes");
      expect(existsSync(probeDir)).toBe(true);
      const remainingVitestFiles = readdirSync(probeDir).filter(
        (f) => f.startsWith("vitest-") && f.endsWith(".json"),
      );
      expect(remainingVitestFiles).toHaveLength(0);
    });
  });

  describe("GOZS-1010: buildProbeExecCmd y soporte de gate encadenado", () => {
    const outPath = "/tmp/probe/vitest-cand.json";
    const expectedFlags = `--reporter=default --reporter=json --outputFile="${outPath}"`;

    it("inyecta flags de reporter en probe_cmd simple con vitest y runners soportados", () => {
      expect(buildProbeExecCmd("npx vitest run harness-kit/tests/harness-probe.spec.ts", outPath)).toBe(
        `npx vitest run harness-kit/tests/harness-probe.spec.ts ${expectedFlags}`,
      );
      expect(buildProbeExecCmd("vitest run", outPath)).toBe(`vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("pnpx vitest run", outPath)).toBe(`pnpx vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("bunx vitest run", outPath)).toBe(`bunx vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("yarn vitest run", outPath)).toBe(`yarn vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("yarn exec vitest run", outPath)).toBe(`yarn exec vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("pnpm vitest run", outPath)).toBe(`pnpm vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("pnpm exec vitest run", outPath)).toBe(`pnpm exec vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("pnpm dlx vitest run", outPath)).toBe(`pnpm dlx vitest run ${expectedFlags}`);
      expect(buildProbeExecCmd("node ./node_modules/vitest/vitest.mjs run", outPath)).toBe(
        `node ./node_modules/vitest/vitest.mjs run ${expectedFlags}`,
      );
      expect(buildProbeExecCmd("CI=true cross-env NODE_ENV=test npx vitest run", outPath)).toBe(
        `CI=true cross-env NODE_ENV=test npx vitest run ${expectedFlags}`,
      );
    });

    it("inyecta flags solo en el segmento npm test dentro de un gate encadenado con &&", () => {
      expect(
        buildProbeExecCmd("npm test && npm run typecheck && npm run lint && npm run build", outPath),
      ).toBe(
        `npm test -- ${expectedFlags} && npm run typecheck && npm run lint && npm run build`,
      );
      expect(buildProbeExecCmd("npm run typecheck && npm test && npm run build", outPath)).toBe(
        `npm run typecheck && npm test -- ${expectedFlags} && npm run build`,
      );
      expect(
        buildProbeExecCmd("npm test -- harness-kit/tests/harness-probe.spec.ts && npm run build", outPath),
      ).toBe(
        `npm test -- harness-kit/tests/harness-probe.spec.ts ${expectedFlags} && npm run build`,
      );
    });

    it("normaliza separadores de Windows en --outputFile para compatibilidad cross-shell", () => {
      const winPath = "C:\\repo\\.harness\\probes\\vitest-cand.json";
      expect(buildProbeExecCmd("npm test && npm run build", winPath)).toBe(
        'npm test -- --reporter=default --reporter=json --outputFile="C:/repo/.harness/probes/vitest-cand.json" && npm run build',
      );
    });

    it("no anexa flags de Vitest a comandos sin Vitest, subshells, comillas ni argumentos literales", () => {
      expect(buildProbeExecCmd("node scripts/foo.mjs", outPath)).toBe("node scripts/foo.mjs");
      expect(buildProbeExecCmd("npm run typecheck && npm run lint && npm run build", outPath)).toBe(
        "npm run typecheck && npm run lint && npm run build",
      );
      expect(buildProbeExecCmd("npm run test:e2e && npm run build", outPath)).toBe(
        "npm run test:e2e && npm run build",
      );
      expect(buildProbeExecCmd("npx eslint vitest.config.ts && npm run build", outPath)).toBe(
        "npx eslint vitest.config.ts && npm run build",
      );
      expect(buildProbeExecCmd(`node -e "console.log('npm test && vitest')"`, outPath)).toBe(
        `node -e "console.log('npm test && vitest')"`,
      );
      expect(buildProbeExecCmd("(npx vitest run)", outPath)).toBe("(npx vitest run)");
      expect(buildProbeExecCmd(`echo "npm test && vitest run" && npm run build`, outPath)).toBe(
        `echo "npm test && vitest run" && npm run build`,
      );
      expect(buildProbeExecCmd("npm run lint && echo vitest passed", outPath)).toBe(
        "npm run lint && echo vitest passed",
      );
    });

    function setupChainedGateRepo(): { repo: string; candidateJson: string } {
      const repo = setupTestRepo();

      writeFileSync(
        path.join(repo, "mock-vitest.mjs"),
        [
          "import fs from 'node:fs';",
          "import path from 'node:path';",
          "const args = process.argv.slice(2);",
          "const outArg = args.find((a) => a.startsWith('--outputFile='));",
          "if (!args.includes('--reporter=json') || !outArg) {",
          "  console.error('missing vitest reporter flags:', args);",
          "  process.exit(2);",
          "}",
          "const outPath = outArg.slice('--outputFile='.length).replace(/^\"|\"$/g, '');",
          "const suiteFile = path.join(process.cwd(), 'tests', 'sample.spec.ts');",
          "fs.writeFileSync(outPath, JSON.stringify({",
          "  testResults: [{",
          "    name: suiteFile,",
          "    assertionResults: [{ fullName: 'chained gate parses vitest', status: 'passed' }],",
          "  }],",
          "}), 'utf8');",
          "process.exit(0);",
        ].join("\n"),
        "utf8",
      );

      writeFileSync(
        path.join(repo, "mock-step.mjs"),
        [
          "const args = process.argv.slice(2);",
          "const step = args[0] || 'unknown';",
          "const badFlag = args.find((a) => a.includes('--reporter') || a.includes('--outputFile'));",
          "if (badFlag) {",
          "  console.error(`step ${step} received unexpected vitest flag: ${badFlag}`);",
          "  process.exit(3);",
          "}",
          "if (process.env.MOCK_FAIL_STEP === step) {",
          "  console.error(`step ${step} failed intentionally`);",
          "  process.exit(1);",
          "}",
          "process.exit(0);",
        ].join("\n"),
        "utf8",
      );

      writeFileSync(
        path.join(repo, "package.json"),
        JSON.stringify({
          name: "probe-chained-gate-test",
          private: true,
          scripts: {
            test: "node mock-vitest.mjs",
            typecheck: "node mock-step.mjs typecheck",
            lint: "node mock-step.mjs lint",
            build: "node mock-step.mjs build",
          },
        }),
        "utf8",
      );

      writeFileSync(
        path.join(repo, "harness", "project.json"),
        JSON.stringify({
          name: "probe-chained-gate-test",
          runtimes: ["antigravity"],
          gate: "npm test && npm run typecheck && npm run lint && npm run build",
        }),
        "utf8",
      );

      execFileSync("git", ["add", "."], { cwd: repo });
      execFileSync("git", ["commit", "-m", "chore: setup chained gate fixture"], { cwd: repo });

      const candidateJson = JSON.stringify({
        candidate_id: "cand-chained-gate",
        mutations: [
          {
            file: "harness/tool_guidance.local.md",
            action: "append",
            content: "- chained gate test.",
          },
        ],
      });

      return { repo, candidateJson };
    }

    it("ejecuta harness-probe sin --probe-cmd usando gate encadenado de project.json y parsea tests + exit code", async () => {
      const { repo, candidateJson } = setupChainedGateRepo();

      const { stdout } = await execFileAsync(
        process.execPath,
        [probeScript, "--workdir", repo, "--candidate", candidateJson, "--json"],
        { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 },
      );
      const reports = JSON.parse(stdout);
      const report = reports.find((r: any) => r.candidate_id === "cand-chained-gate");
      expect(report.passed).toBe(true);
      expect(report.exit_code).toBe(0);
      expect(report.tests["tests/sample.spec.ts::chained gate parses vitest"]).toBe("passed");
    });

    it("propaga exit_code=1 cuando falla un paso posterior (npm run build) preservando los tests parseados de Vitest", async () => {
      const { repo, candidateJson } = setupChainedGateRepo();

      let failedErr: any;
      try {
        await execFileAsync(
          process.execPath,
          [probeScript, "--workdir", repo, "--candidate", candidateJson, "--json"],
          {
            encoding: "utf8",
            maxBuffer: 16 * 1024 * 1024,
            env: { ...process.env, MOCK_FAIL_STEP: "build" },
          },
        );
      } catch (err: any) {
        failedErr = err;
      }

      expect(failedErr).toBeDefined();
      expect(failedErr.code).toBe(1);
      const failReports = JSON.parse(failedErr.stdout);
      const failReport = failReports.find((r: any) => r.candidate_id === "cand-chained-gate");
      expect(failReport.passed).toBe(false);
      expect(failReport.exit_code).toBe(1);
      expect(failReport.stderr_preview).toContain("step build failed intentionally");
      expect(failReport.tests["tests/sample.spec.ts::chained gate parses vitest"]).toBe("passed");
    });
  });
});

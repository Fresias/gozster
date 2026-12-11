import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { inspectAddedEntries, inspectLine, isPureCommentLine, isTargetTestFile, parseArgs } from "../core/scripts/harness-claim-check.mjs";
// @ts-expect-error - mjs module
import { compareSemver, evaluateMerge } from "../core/scripts/harness-merge-check.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const fixturesDir = path.join(here, "fixtures", "claim-check");
const claimCheckScript = path.resolve(here, "..", "core", "scripts", "harness-claim-check.mjs");
const gateScript = path.resolve(here, "..", "core", "scripts", "harness-gate.sh").replace(/\\/g, "/");

const gitBashWin = "C:\\Program Files\\Git\\bin\\bash.exe";
const bashBin = process.platform === "win32" && existsSync(gitBashWin) ? gitBashWin : "bash";
const bashEnv =
  process.platform === "win32" && existsSync(gitBashWin)
    ? {
        ...process.env,
        PATH: `C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\usr\\bin;${process.env.PATH ?? ""}`,
      }
    : process.env;

function loadFixture(name: string): string {
  return readFileSync(path.join(fixturesDir, name), "utf8");
}

function runNode(
  script: string,
  args: string[],
  cwd: string,
): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [script, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number | null; stdout?: Buffer | string; stderr?: Buffer | string };
    return {
      code: typeof e.status === "number" ? e.status : 1,
      stdout: e.stdout ? e.stdout.toString() : "",
      stderr: e.stderr ? e.stderr.toString() : "",
    };
  }
}

function runBash(
  scriptPath: string,
  args: string[],
  cwd: string,
  extraEnv: Record<string, string> = {},
): { code: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(bashBin, [scriptPath, ...args], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...bashEnv, ...extraEnv },
    });
    return { code: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number | null; stdout?: Buffer | string; stderr?: Buffer | string };
    return {
      code: typeof e.status === "number" ? e.status : 1,
      stdout: e.stdout ? e.stdout.toString() : "",
      stderr: e.stderr ? e.stderr.toString() : "",
    };
  }
}

const tempRepos: string[] = [];

function createGitRepo(opts: { defaultBaseBranch?: string } = {}): {
  dir: string;
  git: (args: string[]) => string;
} {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-claim-check-"));
  tempRepos.push(dir);

  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });

  git(["init"]);
  git(["config", "user.name", "Tester"]);
  git(["config", "user.email", "tester@users.noreply.github.com"]);

  writeFileSync(path.join(dir, ".gitignore"), ".harness/\nnode_modules/\n", "utf8");
  mkdirSync(path.join(dir, "harness"), { recursive: true });
  writeFileSync(
    path.join(dir, "harness", "project.json"),
    JSON.stringify(
      {
        name: "testproject",
        runtimes: ["antigravity", "claude-code"],
        ...(opts.defaultBaseBranch ? { default_base_branch: opts.defaultBaseBranch } : {}),
        gate: "node -e 'process.exit(0)'",
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(path.join(dir, "README.md"), "# test\n", "utf8");

  git(["add", "."]);
  git(["commit", "-m", "initial commit"]);
  git(["branch", "-M", "main"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);

  return { dir, git };
}

afterEach(() => {
  for (const dir of tempRepos) {
    if (existsSync(dir)) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {}
    }
  }
  tempRepos.length = 0;
});

describe("GOZS-989: harness-claim-check.mjs (unit & fixtures)", () => {
  it("parseArgs soporta --help, --json, --mode warn|error, --base y rechaza argumentos inválidos", () => {
    expect(parseArgs([])).toMatchObject({ mode: "warn", json: false, help: false, hasExplicitBase: false, error: "" });
    expect(parseArgs(["--mode", "error", "--json", "--base", "origin/develop"])).toMatchObject({
      mode: "error",
      json: true,
      base: "origin/develop",
      hasExplicitBase: true,
      error: "",
    });
    expect(parseArgs(["--mode=warn", "--base=origin/main"])).toMatchObject({
      mode: "warn",
      base: "origin/main",
      hasExplicitBase: true,
      error: "",
    });
    expect(parseArgs(["--help"]).help).toBe(true);
    expect(parseArgs(["--mode", "strict"]).error).toContain("Invalid --mode");
    expect(parseArgs(["--unknown"]).error).toContain("Unknown argument");
  });

  it("isTargetTestFile incluye rutas de test y excluye harness-kit/tests/fixtures/**", () => {
    expect(isTargetTestFile("src/__tests__/helper.ts")).toBe(true);
    expect(isTargetTestFile("tests/e2e/login.ts")).toBe(true);
    expect(isTargetTestFile("harness-kit/tests/claim-check.spec.ts")).toBe(true);
    expect(isTargetTestFile("src/components/Button.test.tsx")).toBe(true);
    expect(isTargetTestFile("e2e/flow.e2e.mjs")).toBe(true);
    expect(isTargetTestFile("harness-kit\\tests\\foo.spec.ts")).toBe(true);

    expect(isTargetTestFile("harness-kit/tests/fixtures/claim-check/violations.spec.ts")).toBe(false);
    expect(isTargetTestFile("harness-kit\\tests\\fixtures\\sample.ts")).toBe(false);
    expect(isTargetTestFile("src/lib/domain.ts")).toBe(false);
    expect(isTargetTestFile("README.md")).toBe(false);
  });

  it("detecta todos los patrones prohibidos del fixture violations.fixture.txt con archivo y línea exactos", () => {
    const lines = loadFixture("violations.fixture.txt").split(/\r?\n/).filter(Boolean);
    const entries = lines.map((text, idx) => ({ file: "src/__tests__/sample.spec.ts", line: idx + 1, text }));
    const res = inspectAddedEntries(entries);

    expect(res.files_scanned).toBe(1);
    expect(res.exceptions).toEqual([]);
    expect(res.violations).toHaveLength(lines.length);
    expect(res.violations.map((v: { line: number }) => v.line)).toEqual(lines.map((_, i) => i + 1));

    const rulesFound = new Set(res.violations.map((v: { rule: string }) => v.rule));
    expect(rulesFound).toEqual(
      new Set([
        "test.modifier",
        "test.x-prefix",
        "sleep.wait-for-timeout",
        "sleep.promise-set-timeout",
        "test.retries",
      ]),
    );
  });

  it("permite excepciones auditables con motivo >= 10 chars (allowed.fixture.txt) y rechaza motivos cortos (short-allow.fixture.txt)", () => {
    const allowedLines = loadFixture("allowed.fixture.txt").split(/\r?\n/).filter(Boolean);
    const allowedRes = inspectAddedEntries(
      allowedLines.map((text, idx) => ({ file: "tests/allowed.spec.ts", line: idx + 1, text })),
    );
    expect(allowedRes.violations).toEqual([]);
    expect(allowedRes.exceptions).toHaveLength(allowedLines.length);
    for (const ex of allowedRes.exceptions) {
      expect(ex.reason).toBe("condicion de plataforma documentada");
    }

    const shortLines = loadFixture("short-allow.fixture.txt").split(/\r?\n/).filter(Boolean);
    const shortRes = inspectAddedEntries(
      shortLines.map((text, idx) => ({ file: "tests/short.spec.ts", line: idx + 1, text })),
    );
    expect(shortRes.exceptions).toEqual([]);
    expect(shortRes.violations).toHaveLength(shortLines.length);
    for (const v of shortRes.violations) {
      expect(v.reason_too_short).toBe(true);
    }
  });

  it("no reporta falsos positivos sobre código limpio ni comentarios puros (clean.fixture.txt)", () => {
    const cleanLines = loadFixture("clean.fixture.txt").split(/\r?\n/);
    const res = inspectAddedEntries(
      cleanLines.map((text, idx) => ({ file: "src/__tests__/clean.spec.ts", line: idx + 1, text })),
    );
    expect(res.violations).toEqual([]);
    expect(res.exceptions).toEqual([]);
    expect(inspectLine("src/__tests__/clean.spec.ts", 1, "  // pure comment").violations).toEqual([]);
  });

  it("regresión QA (GOZS-1012): isPureCommentLine no permite bypass con cierres */ intermedios en comentarios de bloque", () => {
    const bypassLine = `/* a */ ${["it", "skip"].join(".")}("bypass", () => {}); /* b */`;
    expect(isPureCommentLine(bypassLine)).toBe(false);
    const res = inspectLine("src/__tests__/bypass.spec.ts", 12, bypassLine);
    expect(res.exceptions).toEqual([]);
    expect(res.violations).toHaveLength(1);
    expect(res.violations[0]).toMatchObject({
      file: "src/__tests__/bypass.spec.ts",
      line: 12,
      rule: "test.modifier",
    });

    expect(isPureCommentLine("/* single block comment without inner close */")).toBe(true);
    expect(isPureCommentLine("  // single line comment")).toBe(true);
  });
});

describe("GOZS-989: harness-claim-check.mjs (CLI & git integration)", () => {
  it("GIVEN un diff nuevo que añade violaciones (committed, working tree y untracked) WHEN corre --mode error THEN falla en exit 1 listando archivo y línea", () => {
    const { dir, git } = createGitRepo();
    git(["checkout", "-b", "feature/100-check"]);

    const violationLines = loadFixture("violations.fixture.txt").split(/\r?\n/).filter(Boolean);

    // 1. Committed violation (<base>...HEAD)
    mkdirSync(path.join(dir, "src", "__tests__"), { recursive: true });
    writeFileSync(path.join(dir, "src", "__tests__", "committed.spec.ts"), `${violationLines[0]}\n`, "utf8");
    git(["add", "."]);
    git(["commit", "-m", "add committed spec"]);

    // 2. Working tree modification (HEAD)
    writeFileSync(
      path.join(dir, "src", "__tests__", "committed.spec.ts"),
      `${violationLines[0]}\n${violationLines[9]}\n`,
      "utf8",
    );

    // 3. Untracked test file (tests/**)
    mkdirSync(path.join(dir, "tests"), { recursive: true });
    writeFileSync(path.join(dir, "tests", "untracked.e2e.ts"), `${violationLines[10]}\n${violationLines[12]}\n`, "utf8");

    // Excluded fixture should NOT be reported
    mkdirSync(path.join(dir, "harness-kit", "tests", "fixtures", "claim-check"), { recursive: true });
    writeFileSync(
      path.join(dir, "harness-kit", "tests", "fixtures", "claim-check", "ignored.spec.ts"),
      loadFixture("violations.fixture.txt"),
      "utf8",
    );

    const errRes = runNode(claimCheckScript, ["--mode", "error"], dir);
    expect(errRes.code).toBe(1);
    expect(errRes.stderr).toContain("src/__tests__/committed.spec.ts:1");
    expect(errRes.stderr).toContain("src/__tests__/committed.spec.ts:2");
    expect(errRes.stderr).toContain("tests/untracked.e2e.ts:1");
    expect(errRes.stderr).toContain("tests/untracked.e2e.ts:2");
    expect(errRes.stderr).not.toContain("harness-kit/tests/fixtures/");

    // Default warn mode exits 0 with status "warn"
    const warnRes = runNode(claimCheckScript, ["--json"], dir);
    expect(warnRes.code).toBe(0);
    const parsed = JSON.parse(warnRes.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.mode).toBe("warn");
    expect(parsed.status).toBe("warn");
    expect(parsed.violations).toHaveLength(4);
  });

  it("GIVEN las mismas líneas con // harness-allow: condicion de plataforma documentada WHEN corre --mode error THEN pasa exit 0 listando la excepción en stdout para QA", () => {
    const { dir, git } = createGitRepo();
    git(["checkout", "-b", "feature/101-allow"]);

    mkdirSync(path.join(dir, "tests"), { recursive: true });
    writeFileSync(path.join(dir, "tests", "platform.spec.ts"), loadFixture("allowed.fixture.txt"), "utf8");

    const res = runNode(claimCheckScript, ["--mode", "error"], dir);
    expect(res.code).toBe(0);
    expect(res.stderr).toBe("");
    expect(res.stdout).toContain("Auditable exceptions");
    expect(res.stdout).toContain("tests/platform.spec.ts:1");
    expect(res.stdout).toContain("condicion de plataforma documentada");
  });

  it("GIVEN una rama basada en develop con develop por delante de main WHEN corre sin --base THEN usa origin/develop y arroja 0 falsos positivos", () => {
    const { dir, git } = createGitRepo({ defaultBaseBranch: "develop" });

    // Create develop ahead of main with a historical test file containing violations
    git(["checkout", "-b", "develop"]);
    mkdirSync(path.join(dir, "src", "__tests__"), { recursive: true });
    writeFileSync(path.join(dir, "src", "__tests__", "legacy-on-develop.spec.ts"), loadFixture("violations.fixture.txt"), "utf8");
    git(["add", "."]);
    git(["commit", "-m", "develop commit ahead of main"]);
    git(["update-ref", "refs/remotes/origin/develop", "HEAD"]);

    // Feature branch created from develop adding only clean tests
    git(["checkout", "-b", "feature/102-clean-from-develop"]);
    writeFileSync(path.join(dir, "src", "__tests__", "new-clean.spec.ts"), loadFixture("clean.fixture.txt"), "utf8");
    git(["add", "."]);
    git(["commit", "-m", "add clean spec"]);

    // Without --base: uses origin/develop -> 0 false positives
    const defaultRes = runNode(claimCheckScript, ["--mode", "error", "--json"], dir);
    expect(defaultRes.code).toBe(0);
    const parsedDefault = JSON.parse(defaultRes.stdout);
    expect(parsedDefault.base).toBe("origin/develop");
    expect(parsedDefault.status).toBe("passed");
    expect(parsedDefault.violations).toEqual([]);

    // Sanity control: forcing --base origin/main would see develop's historical violations
    const mainRes = runNode(claimCheckScript, ["--mode", "error", "--base", "origin/main", "--json"], dir);
    expect(mainRes.code).toBe(1);
    const parsedMain = JSON.parse(mainRes.stdout);
    expect(parsedMain.base).toBe("origin/main");
    expect(parsedMain.violations.length).toBeGreaterThan(0);
  });

  it("solo escanea líneas añadidas (+): editar otra línea en un archivo con violación previa no genera falso positivo", () => {
    const { dir, git } = createGitRepo();
    mkdirSync(path.join(dir, "src", "__tests__"), { recursive: true });
    const existing = `${loadFixture("violations.fixture.txt").split(/\r?\n/)[0]}\nconst a = 1;\n`;
    writeFileSync(path.join(dir, "src", "__tests__", "existing.spec.ts"), existing, "utf8");
    git(["add", "."]);
    git(["commit", "-m", "pre-existing file on main"]);
    git(["update-ref", "refs/remotes/origin/main", "HEAD"]);

    git(["checkout", "-b", "feature/103-touch-clean-line"]);
    writeFileSync(path.join(dir, "src", "__tests__", "existing.spec.ts"), `${existing}const b = 2;\n`, "utf8");

    const res = runNode(claimCheckScript, ["--mode", "error", "--json"], dir);
    expect(res.code).toBe(0);
    expect(JSON.parse(res.stdout).violations).toEqual([]);
  });
});

describe("GOZS-989: Integración con harness-gate.sh, harness-merge-check.mjs, ci.yml y guardrails.md", () => {
  it("harness-gate.sh paso 2d graba claim_check en .harness/complete.json y --pr-block, respeta origin/develop sin --base y no sella ante una violación (GOZS-1409)", () => {
    const { dir, git } = createGitRepo({ defaultBaseBranch: "develop" });

    // Advance develop ahead of main with a historical violation
    git(["checkout", "-b", "develop"]);
    mkdirSync(path.join(dir, "src", "__tests__"), { recursive: true });
    writeFileSync(path.join(dir, "src", "__tests__", "develop-old.spec.ts"), loadFixture("violations.fixture.txt"), "utf8");
    git(["add", "."]);
    git(["commit", "-m", "develop ahead"]);
    git(["update-ref", "refs/remotes/origin/develop", "HEAD"]);

    // Feature branch from develop with clean spec
    git(["checkout", "-b", "feature/gate-clean"]);
    writeFileSync(path.join(dir, "src", "__tests__", "clean.spec.ts"), loadFixture("clean.fixture.txt"), "utf8");
    git(["add", "."]);
    git(["commit", "-m", "clean spec"]);

    // Gate without --base: step 2d resolves origin/develop -> claim_check: "passed"
    const cleanGate = runBash(gateScript, [], dir);
    expect(cleanGate.code).toBe(0);
    const cleanSeal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(cleanSeal.claim_check).toBe("passed");

    const cleanBlock = runBash(gateScript, ["--pr-block"], dir);
    expect(cleanBlock.code).toBe(0);
    expect(cleanBlock.stdout).toContain('"claim_check":"passed"');
    expect(cleanBlock.stdout).toContain('"kit_version":"2.1.0"');

    // Add a violation on the branch: the gate fails before sealing, as CI does (GOZS-1409)
    writeFileSync(
      path.join(dir, "src", "__tests__", "bad.spec.ts"),
      `${loadFixture("violations.fixture.txt").split(/\r?\n/)[0]}\n`,
      "utf8",
    );
    git(["add", "."]);
    git(["commit", "-m", "add violation"]);

    const errGate = runBash(gateScript, [], dir);
    expect(errGate.code).toBe(1);
    expect(errGate.stderr).toContain("Claim check failed before sealing");
  });

  it("harness-merge-check.mjs mantiene compatibilidad en < 2.1.0, valida claim_check si está presente y lo exige en kit_version >= 2.1.0", () => {
    expect(compareSemver("2.0.0", "2.1.0")).toBe(-1);
    expect(compareSemver("2.1.0", "2.1.0")).toBe(0);
    expect(compareSemver("2.2.0", "2.1.0")).toBe(1);

    const project = { issue_prefix: "GOZS", gate: "npm test" };
    const head = "a".repeat(40);
    const lessonText = `${JSON.stringify({ id: "exp-1", task: "GOZS-989", lesson: "ok" })}\n`;
    const makePr = (sealObj: Record<string, unknown>) => ({
      headRefName: "feature/989-test",
      headRefOid: head,
      body: `<!-- harness-seal: ${JSON.stringify(sealObj)} -->`,
      files: [{ path: "harness/experience/GOZS-989.jsonl" }],
      labels: [],
    });

    // Legacy seal (no kit_version, no claim_check) -> compatible
    expect(
      evaluateMerge({ pr: makePr({ head, worktree_clean: true, gate: "npm test" }), project, lessonText }).mergeable,
    ).toBe(true);

    // kit_version 2.0.0 with valid claim_check -> mergeable
    expect(
      evaluateMerge({
        pr: makePr({ kit_version: "2.0.0", head, worktree_clean: true, gate: "npm test", claim_check: "warn" }),
        project,
        lessonText,
      }).mergeable,
    ).toBe(true);

    // Invalid claim_check on any version -> blocked
    const invalidRes = evaluateMerge({
      pr: makePr({ kit_version: "2.0.0", head, worktree_clean: true, gate: "npm test", claim_check: "failed" }),
      project,
      lessonText,
    });
    expect(invalidRes.mergeable).toBe(false);
    expect(invalidRes.errors.some((e: string) => e.includes("invalid claim_check"))).toBe(true);

    // kit_version >= 2.1.0 without claim_check -> blocked
    const missing210 = evaluateMerge({
      pr: makePr({ kit_version: "2.1.0", head, worktree_clean: true, gate: "npm test" }),
      project,
      lessonText,
    });
    expect(missing210.mergeable).toBe(false);
    expect(missing210.errors.some((e: string) => e.includes("missing claim_check"))).toBe(true);

    // kit_version >= 2.1.0 with claim_check: "passed" -> mergeable
    expect(
      evaluateMerge({
        pr: makePr({ kit_version: "2.1.0", head, worktree_clean: true, gate: "npm test", claim_check: "passed" }),
        project,
        lessonText,
      }).mergeable,
    ).toBe(true);
  });

  it("ci.yml ejecuta harness-claim-check.mjs bloqueante (--mode error, GOZS-1161) en Tests (Unit & Harness) con --base origin/${{ github.base_ref || 'develop' }} y guardrails/AGENTS respetan presupuesto", () => {
    const ci = readFileSync(path.join(repoRoot, ".github", "workflows", "ci.yml"), "utf8");
    const testRestBlock = ci.slice(ci.indexOf("test-rest:"), ci.indexOf("verify:"));
    expect(testRestBlock).toContain("fetch-depth: 0");
    expect(testRestBlock).toContain(
      "node harness-kit/core/scripts/harness-claim-check.mjs --mode error --base origin/${{ github.base_ref || 'develop' }}",
    );

    const guardrails = readFileSync(path.join(repoRoot, "harness-kit", "core", "guardrails.md"), "utf8");
    expect(guardrails).toContain("waitForTimeout");
    expect(guardrails).toContain("retries");
    expect(guardrails).toContain("harness-allow");

    const agents = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
    expect(agents.length).toBeLessThanOrEqual(5250);
    expect(agents.split("\n").length).toBeLessThan(150);
  });
});

describe("GOZS-1409: el sello local corre claim-check igual que CI (--mode error, misma base)", () => {
  // The sleep line comes from the fixture, without its harness-allow comment, so this spec adds no violation.
  const allowedSleep = loadFixture("allowed.fixture.txt").split(/\r?\n/)[3] ?? "";
  const bareSleep = allowedSleep.replace(/\s*\/\/\s*harness-allow:.*$/, "");

  function branchFromDevelop() {
    const repo = createGitRepo({ defaultBaseBranch: "develop" });
    repo.git(["checkout", "-b", "develop"]);
    repo.git(["update-ref", "refs/remotes/origin/develop", "HEAD"]);
    repo.git(["checkout", "-b", "feat/1403-carga"]);
    mkdirSync(path.join(repo.dir, "src", "__tests__"), { recursive: true });
    return repo;
  }

  it("trampa: GIVEN la violación ya commiteada en la rama WHEN corre el sello sin --base ni variables THEN falla contra origin/develop y no sella", () => {
    expect(bareSleep).toContain("setTimeout");
    expect(bareSleep).not.toContain("harness-allow");
    const { dir, git } = branchFromDevelop();
    writeFileSync(path.join(dir, "src", "__tests__", "tanda.spec.ts"), `${bareSleep}\n`, "utf8");
    git(["add", "."]);
    git(["commit", "-m", "spec con sleep"]);
    expect(git(["status", "--porcelain"]).trim()).toBe("");

    const gate = runBash(gateScript, [], dir, { HARNESS_CLAIM_CHECK_MODE: "" });
    expect(gate.code).toBe(1);
    expect(gate.stderr).toContain("[harness-claim-check FAIL]");
    expect(gate.stderr).toContain("base: origin/develop, mode: error");
    expect(gate.stderr).toContain("src/__tests__/tanda.spec.ts:1 [sleep.promise-set-timeout]");
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
  });

  it("GIVEN la misma violación WHEN el sello recibe --base origin/develop (harness-ship) o HARNESS_CLAIM_CHECK_MODE=warn THEN igual falla", () => {
    const { dir, git } = branchFromDevelop();
    writeFileSync(path.join(dir, "src", "__tests__", "tanda.spec.ts"), `${bareSleep}\n`, "utf8");
    git(["add", "."]);
    git(["commit", "-m", "spec con sleep"]);

    const withBase = runBash(gateScript, ["--base", "origin/develop"], dir);
    expect(withBase.code).toBe(1);
    expect(withBase.stderr).toContain("base: origin/develop, mode: error");

    const warnEnv = runBash(gateScript, [], dir, { HARNESS_CLAIM_CHECK_MODE: "warn" });
    expect(warnEnv.code).toBe(1);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
  });

  it("GIVEN la línea con // harness-allow: <motivo> WHEN corre el sello THEN pasa y lista la excepción para QA", () => {
    const { dir, git } = branchFromDevelop();
    writeFileSync(path.join(dir, "src", "__tests__", "tanda.spec.ts"), `${allowedSleep}\n`, "utf8");
    git(["add", "."]);
    git(["commit", "-m", "spec con excepción auditable"]);

    const gate = runBash(gateScript, [], dir);
    expect(gate.code).toBe(0);
    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.claim_check).toBe("passed");

    const cli = runNode(claimCheckScript, ["--mode", "error", "--base", "origin/develop", "--json"], dir);
    expect(cli.code).toBe(0);
    const parsed = JSON.parse(cli.stdout);
    expect(parsed.exceptions).toHaveLength(1);
    expect(parsed.exceptions[0]).toMatchObject({ file: "src/__tests__/tanda.spec.ts", line: 1, rule: "sleep.promise-set-timeout" });
  });
});

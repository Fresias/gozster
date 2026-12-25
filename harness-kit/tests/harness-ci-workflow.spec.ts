import { describe, expect, it, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error - mjs module
import { calculateDebt, consolidateLessons, markLessonsProcessed } from "../core/scripts/harness-propose.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const repoRoot = path.resolve(kitDir, "..");
const auditScript = path.join(repoRoot, "scripts", "qa-harness-audit.mjs");
const renderScript = path.join(kitDir, "core", "scripts", "harness-render.mjs");
const ciWorkflowPath = path.join(repoRoot, ".github", "workflows", "ci.yml");
const mergeCheckWorkflowPath = path.join(repoRoot, ".github", "workflows", "harness-merge-check.yml");
const deployWorkflowPath = path.join(repoRoot, ".github", "workflows", "deploy-production.yml");

describe("Harness² CI Workflows & Audit Debt Mode", () => {
  const createdTempDirs: string[] = [];

  afterEach(() => {
    for (const d of createdTempDirs) {
      if (existsSync(d)) {
        try {
          rmSync(d, { recursive: true, force: true });
        } catch {}
      }
    }
    createdTempDirs.length = 0;
  });

  describe("qa-harness-audit --debt-mode warn|error", () => {
    it("GIVEN 14 lecciones sin procesar WHEN --debt-mode error THEN sale con 0; con 15 lecciones WHEN --debt-mode warn THEN sale con 0 e imprime ::warning y con --debt-mode error sale con 1 sin tocar harness/ real", () => {
      const tmpWorkdir = mkdtempSync(path.join(tmpdir(), "qa-harness-audit-"));
      createdTempDirs.push(tmpWorkdir);

      cpSync(path.join(repoRoot, "harness"), path.join(tmpWorkdir, "harness"), { recursive: true });
      execFileSync(process.execPath, [renderScript, path.join(tmpWorkdir, "harness")], {
        cwd: tmpWorkdir,
        stdio: "pipe",
      });

      // 0. Aislar de la deuda viva del repo: partir de 0 lecciones sin procesar en la copia temporal
      consolidateLessons(tmpWorkdir, { write: true });
      markLessonsProcessed(tmpWorkdir);
      expect(calculateDebt(tmpWorkdir).unprocessed).toBe(0);

      // 1. Llevar deuda temporal exactamente a 14 sin procesar: no debe fallar (< 15)
      const initialDebt = calculateDebt(tmpWorkdir).unprocessed;
      const toReach14 = Math.max(0, 14 - initialDebt);
      for (let i = 1; i <= toReach14; i++) {
        const file = path.join(tmpWorkdir, "harness", "experience", `GOZS-99${i}.jsonl`);
        writeFileSync(
          file,
          JSON.stringify({
            id: `exp-temp-audit-${i}`,
            task: `GOZS-99${i}`,
            lesson: `Lección temporal de deuda para prueba de auditoría ${i}`,
            verified: true,
          }) + "\n",
          "utf8"
        );
      }
      expect(calculateDebt(tmpWorkdir).unprocessed).toBe(14);

      const stdoutAt14 = execFileSync(
        process.execPath,
        [auditScript, "--workdir", tmpWorkdir, "--debt-mode", "error"],
        {
          cwd: repoRoot,
          encoding: "utf8",
          stdio: "pipe",
        }
      );
      expect(stdoutAt14).toContain("OK: Deuda de arnés dentro del límite permitido");

      // 2. Agregar una lección más para llegar exactamente a 15: supera umbral rojo (>= 15)
      writeFileSync(
        path.join(tmpWorkdir, "harness", "experience", "GOZS-9999.jsonl"),
        JSON.stringify({
          id: "exp-temp-audit-15",
          task: "GOZS-9999",
          lesson: "Lección temporal de deuda para prueba de auditoría 15",
          verified: true,
        }) + "\n",
        "utf8"
      );
      expect(calculateDebt(tmpWorkdir).unprocessed).toBe(15);

      // 3. En modo warn: sale con 0 e imprime ::warning title=Harness debt::
      const stdoutWarn = execFileSync(
        process.execPath,
        [auditScript, "--workdir", tmpWorkdir, "--debt-mode", "warn"],
        {
          cwd: repoRoot,
          encoding: "utf8",
          stdio: "pipe",
        }
      );
      expect(stdoutWarn).toContain("::warning title=Harness debt::");
      expect(stdoutWarn).toContain("sin procesar");

      // 4. En modo error (o default): sale con código 1
      let errorStatus: number | null = null;
      let errorOut = "";
      try {
        execFileSync(process.execPath, [auditScript, "--workdir", tmpWorkdir, "--debt-mode", "error"], {
          cwd: repoRoot,
          encoding: "utf8",
          stdio: "pipe",
        });
      } catch (err: any) {
        errorStatus = err.status;
        errorOut = (err.stderr || "") + (err.stdout || "");
      }

      expect(errorStatus).toBe(1);
      expect(errorOut).toContain("Deuda de lecciones de arnés excedida");
    });
  });

  describe("Static workflow verification (.github/workflows)", () => {
    it("GIVEN harness-merge-check.yml THEN usa pull_request_target, no hace checkout del head ni npm ci, pasa --event-action y declara issues: write", () => {
      expect(existsSync(mergeCheckWorkflowPath)).toBe(true);
      const content = readFileSync(mergeCheckWorkflowPath, "utf8");

      expect(content).toMatch(/pull_request_target/);
      expect(content).toMatch(/edited/);
      expect(content).toMatch(/labeled/);
      expect(content).not.toMatch(/npm\s+ci/);
      expect(content).not.toContain("github.event.pull_request.head.sha");
      expect(content).not.toMatch(/ref:\s*.*head\.ref/);
      expect(content).toContain("--event-action");
      expect(content).toMatch(/issues:\s*write/);
    });

    it("GIVEN ci.yml THEN no menciona harness-merge-check.mjs, incluye include-hidden-files: true, verify solo tiene contents: read y conserva job name Typecheck, Lint & Test", () => {
      expect(existsSync(ciWorkflowPath)).toBe(true);
      const content = readFileSync(ciWorkflowPath, "utf8");

      expect(content).not.toContain("harness-merge-check.mjs");
      expect(content).not.toMatch(/types:.*edited/);
      expect(content).toContain("name: Typecheck, Lint & Test");
      expect(content).toContain("include-hidden-files: true");
      const verifyBlock = content.slice(content.indexOf("verify:"), content.indexOf("harness-debt:"));
      expect(verifyBlock).toMatch(/permissions:\s*\r?\n\s*contents:\s*read\r?\n\s*\r?\n\s*steps:/);
    });

    it("GIVEN ci.yml THEN contiene npm run build", () => {
      const content = readFileSync(ciWorkflowPath, "utf8");
      expect(content).toMatch(/run:\s*npm\s+run\s+build/);
    });

    it("GIVEN ci.yml (GOZS-1546 / ADR-007 T03) THEN el job build corre npm run build -- --analyze, exige check-bundle-budget.mjs --require-analyze sin continue-on-error (con guardia de existencia) y sube .next/diagnostics/analyze como artefacto", () => {
      const content = readFileSync(ciWorkflowPath, "utf8");
      const buildBlock = content.slice(content.indexOf("\n  build:"), content.indexOf("\n  test-db:"));
      expect(buildBlock).not.toContain("experimental-analyze");

      const buildAnalyzeAt = buildBlock.indexOf("run: npm run build -- --analyze");
      expect(buildAnalyzeAt).toBeGreaterThan(-1);
      const buildStep = buildBlock.slice(buildBlock.lastIndexOf("- name:", buildAnalyzeAt), buildAnalyzeAt);
      expect(buildStep).not.toContain("continue-on-error");

      const budgetCmd = "node scripts/check-bundle-budget.mjs .next --require-analyze";
      const budgetAt = buildBlock.indexOf(budgetCmd);
      expect(budgetAt).toBeGreaterThan(buildAnalyzeAt);
      const budgetStep = buildBlock.slice(buildBlock.lastIndexOf("- name:", budgetAt), budgetAt + budgetCmd.length);
      expect(budgetStep).not.toMatch(/^\s*continue-on-error\s*:/m);
      expect(budgetStep).toContain("[ ! -f scripts/check-bundle-budget.mjs ]");
      expect(budgetStep.indexOf("[ ! -f scripts/check-bundle-budget.mjs ]")).toBeLessThan(budgetStep.indexOf(budgetCmd));

      const uploadAt = buildBlock.indexOf("actions/upload-artifact@v7", budgetAt);
      expect(uploadAt).toBeGreaterThan(budgetAt);
      const uploadStep = buildBlock.slice(uploadAt);
      expect(uploadStep).toMatch(/name:\s*bundle-analyze/);
      expect(uploadStep).toMatch(/path:\s*\.next\/diagnostics\/analyze/);
      expect(uploadStep).toContain("include-hidden-files: true");
      expect(buildBlock).toMatch(/if:\s*always\(\)/);
    });

    it("GIVEN ci.yml (GOZS-1462) THEN el job build corre el spec del armazón estático de Studio sobre su .next, después del build y sin continue-on-error", () => {
      const content = readFileSync(ciWorkflowPath, "utf8");
      const buildBlock = content.slice(content.indexOf("\n  build:"), content.indexOf("\n  test-db:"));
      const specAt = buildBlock.indexOf("src/__tests__/studio-shell-estatico-sin-datos.spec.ts");
      expect(specAt).toBeGreaterThan(buildBlock.indexOf("run: npm run build"));
      expect(specAt).toBeLessThan(buildBlock.indexOf("scripts/check-bundle-budget.mjs"));
      const stepStart = buildBlock.lastIndexOf("- name:", specAt);
      const step = buildBlock.slice(stepStart, buildBlock.indexOf("- name:", specAt));
      expect(step).not.toContain("continue-on-error");
      // Sin build el spec se saltea solo (describe.runIf): el paso exige el manifiesto antes de correrlo.
      expect(step).toContain("test -f .next/prerender-manifest.json");
      expect(step).toMatch(/npx vitest run --project unit "\$SPEC"/);
      expect(step.indexOf("test -f .next/prerender-manifest.json")).toBeLessThan(step.indexOf("npx vitest run"));
    });

    it("GIVEN ci.yml THEN el job principal ejecuta qa-harness-audit con --debt-mode warn y el job harness-debt usa fetch-depth: 2, notifica vía harness-debt-notify y audita con --debt-mode error", () => {
      const content = readFileSync(ciWorkflowPath, "utf8");
      expect(content).toMatch(/node scripts\/qa-harness-audit\.mjs --debt-mode warn/);
      expect(content).toMatch(/name:\s*Harness² lesson debt/);
      expect(content).toMatch(/node scripts\/qa-harness-audit\.mjs --debt-mode error/);

      const debtBlock = content.slice(content.indexOf("harness-debt:"));
      expect(debtBlock).toMatch(/fetch-depth:\s*2/);
      expect(debtBlock).toContain("MULTICA_LESSON_DEBT_WEBHOOK_URL: ${{ secrets.MULTICA_LESSON_DEBT_WEBHOOK_URL }}");
      expect(debtBlock).toContain("node harness-kit/core/scripts/harness-debt-notify.mjs");
      expect(debtBlock).not.toMatch(/set\s+-x|curl\s+-v|echo\s+.*MULTICA_LESSON_DEBT_WEBHOOK_URL/);
    });

    it("GIVEN workflows de GitHub THEN ningún uses apunta a @v4 de checkout o setup-node", () => {
      const ciContent = readFileSync(ciWorkflowPath, "utf8");
      const mergeContent = readFileSync(mergeCheckWorkflowPath, "utf8");

      expect(ciContent).not.toMatch(/uses:\s*actions\/checkout@v4/);
      expect(ciContent).not.toMatch(/uses:\s*actions\/setup-node@v4/);

      expect(mergeContent).not.toMatch(/uses:\s*actions\/checkout@v4/);
      expect(mergeContent).not.toMatch(/uses:\s*actions\/setup-node@v4/);
    });

    it("GIVEN ci.yml paralelizado (GOZS-651) THEN ejecuta typecheck, build, test-db y test-rest en paralelo, agrega en verify con if: always() y consolida post-merge en un solo job", () => {
      const content = readFileSync(ciWorkflowPath, "utf8");

      const jobsSection = content.slice(content.indexOf("jobs:"), content.indexOf("verify:"));
      expect(jobsSection).toMatch(/^\s{2}typecheck:/m);
      expect(jobsSection).toMatch(/^\s{2}build:/m);
      expect(jobsSection).toMatch(/^\s{2}test-db:/m);
      expect(jobsSection).toMatch(/^\s{2}test-rest:/m);
      expect(jobsSection).toContain("npx vitest run --project db");
      expect(jobsSection).toContain("npx vitest run --project unit --project harness");

      const verifyBlock = content.slice(content.indexOf("verify:"), content.indexOf("post-merge:"));
      expect(verifyBlock).toMatch(/needs:\s*\[typecheck,\s*build,\s*test-db,\s*test-rest\]/);
      expect(verifyBlock).toMatch(/if:\s*always\(\)/);
      expect(verifyBlock).toContain("needs.typecheck.result");
      expect(verifyBlock).toContain("needs.build.result");
      expect(verifyBlock).toContain("needs.test-db.result");
      expect(verifyBlock).toContain("needs.test-rest.result");

      const postMergeBlock = content.slice(content.indexOf("post-merge:"), content.indexOf("harness-debt:"));
      expect(postMergeBlock).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");
      expect(postMergeBlock).toContain("node harness-kit/core/scripts/harness-propose.mjs --post-merge");
      expect(postMergeBlock).toContain("uses: actions/upload-artifact@v7");
    });

    it("GIVEN deploy-production.yml (GOZS-1042 / GOZS-731 / GOZS-688) THEN ejecuta check-migrations con CLI v3 fail-closed y sin job ni secretos de Vercel", () => {
      expect(existsSync(deployWorkflowPath)).toBe(true);
      const content = readFileSync(deployWorkflowPath, "utf8");

      expect(content).toContain("uses: actions/checkout@v7");
      expect(content).toContain("uses: actions/setup-node@v7");
      expect(content).toContain("uses: supabase/setup-cli@v3");
      expect(content).not.toMatch(/uses:\s*actions\/(checkout|setup-node)@v4/);
      expect(content).toContain("vars.PRODUCTION_DEPLOY_ENABLED == 'true'");
      expect(content).toContain("node scripts/check-supabase-migrations.mjs --remote");
      expect(content).toContain("supabase db push --remote=");

      const checkMigrationsBlock = content.slice(content.indexOf("  check-migrations:"));
      expect(checkMigrationsBlock).toContain("environment: production");
      expect(checkMigrationsBlock).toMatch(/permissions:\s*\r?\n\s*contents:\s*read/);
      expect(checkMigrationsBlock).toContain("Faltan credenciales de Supabase en el entorno production.");
      expect(checkMigrationsBlock).toMatch(/\bexit\s+1\b/);

      expect(content).not.toMatch(/^\s{2}deploy:/m);
      expect(content).not.toMatch(/VERCEL_TOKEN|VERCEL_ORG_ID|VERCEL_PROJECT_ID|VERCEL_DEPLOY_HOOK_URL/);
      expect(content).not.toMatch(/set\s+-x|echo\s+.*SUPABASE_(DB_URL|ACCESS_TOKEN|DB_PASSWORD)|echo\s+.*VERCEL_TOKEN/);
    });

    it("GIVEN ci.yml (GOZS-835) WHEN se abre un PR o se hace push a develop o main THEN dispara sobre [main, develop] manteniendo post-merge, harness-debt y deploy-production exclusivos de main", () => {
      const ciContent = readFileSync(ciWorkflowPath, "utf8");
      const onSection = ciContent.slice(ciContent.indexOf("on:"), ciContent.indexOf("concurrency:"));

      expect(onSection).toMatch(/push:\s*\r?\n\s*branches:\s*\[main,\s*develop\]/);
      expect(onSection).toMatch(/pull_request:\s*\r?\n\s*branches:\s*\[main,\s*develop\]/);

      const postMergeBlock = ciContent.slice(ciContent.indexOf("post-merge:"), ciContent.indexOf("harness-debt:"));
      expect(postMergeBlock).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");

      const debtBlock = ciContent.slice(ciContent.indexOf("harness-debt:"));
      expect(debtBlock).toContain("github.event_name == 'push' && github.ref == 'refs/heads/main'");

      const deployContent = readFileSync(deployWorkflowPath, "utf8");
      expect(deployContent).toMatch(/push:\s*\r?\n\s*branches:\s*\[main\]/);
      expect(deployContent).not.toMatch(/branches:\s*\[[^\]]*develop/);
    });

    it("GIVEN harness-merge-check.yml (GOZS-835) WHEN se abre o actualiza un PR contra develop o main THEN pull_request_target apunta a [main, develop]", () => {
      const content = readFileSync(mergeCheckWorkflowPath, "utf8");
      const onSection = content.slice(content.indexOf("on:"), content.indexOf("concurrency:"));
      expect(onSection).toMatch(/pull_request_target:\s*\r?\n\s*branches:\s*\[main,\s*develop\]/);
    });

    it("GIVEN harness-merge-check.yml (L-005) WHEN alguien envía o descarta una review THEN se reevalúa por workflow_run desde la señal, nunca por pull_request_review", () => {
      const content = readFileSync(mergeCheckWorkflowPath, "utf8");
      const yaml = content
        .split(/\r?\n/)
        .filter((line) => !/^\s*#/.test(line))
        .join("\n");
      const onSection = yaml.slice(yaml.indexOf("on:"), yaml.indexOf("concurrency:"));

      // The privileged workflow listens to the signal's completion, which always runs the default branch's code.
      expect(onSection).toMatch(/workflow_run:\s*\n\s*workflows:\s*\["Harness² Review Signal"\]\s*\n\s*types:\s*\[completed\]/);
      // pull_request_review / pull_request would run the PR's own workflow and code with a write token.
      expect(yaml).not.toMatch(/^\s*pull_request_review(_comment)?:/m);
      expect(yaml).not.toMatch(/^\s*pull_request:/m);
      expect(onSection).toMatch(/pull_request_target:/);

      // Never the PR's code: no checkout ref at all, no head refs, no install, no downloaded artifacts.
      expect(yaml).not.toMatch(/^\s*ref:/m);
      expect(yaml).not.toMatch(/head_sha|head\.sha|head\.ref|head_branch|head_repository/);
      expect(yaml).not.toMatch(/npm\s+(ci|install)|download-artifact/);

      // Only the PR number is read from the event, through the environment and checked to be an integer.
      const runBlock = yaml.slice(yaml.lastIndexOf("run: |"));
      expect(runBlock).not.toContain("${{");
      expect(runBlock).toContain("''|*[!0-9]*)");
      expect(runBlock).toContain('harness-merge-check.mjs "$PR_NUMBER" --post-status --event-action review');
      // Each event has its own step: the pull_request_target one is the line it always was.
      expect(yaml).toContain("if: github.event_name == 'workflow_run'\n        env:\n          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n          PR_NUMBER: ${{ github.event.workflow_run.pull_requests[0].number }}");
      expect(yaml).toContain(
        "if: github.event_name == 'pull_request_target'\n        env:\n          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}\n" +
          "        run: node harness-kit/core/scripts/harness-merge-check.mjs ${{ github.event.pull_request.number }} --post-status --event-action ${{ github.event.action }}",
      );
      expect(yaml).toContain("github.event.workflow_run.pull_requests[0].number");

      // The review path only runs for the review signal, for a PR of this repo, and can be switched off.
      const ifBlock = yaml.slice(yaml.indexOf("    if: >-"), yaml.indexOf("    runs-on:"));
      expect(ifBlock).toContain("github.event_name == 'pull_request_target'");
      expect(ifBlock).toContain("github.event.workflow_run.event == 'pull_request_review'");
      expect(ifBlock).toContain("github.event.workflow_run.pull_requests[0].number");
      expect(ifBlock).toContain("vars.HARNESS_REVIEW_RECHECK != 'off'");

      // A review run waits for its turn: it must not cancel the `synchronize` run that revokes harness-authorized.
      expect(yaml).toMatch(/cancel-in-progress:\s*\$\{\{\s*github\.event_name == 'pull_request_target'\s*\}\}/);
      expect(yaml).toMatch(/group:\s*harness-merge-check-\$\{\{\s*github\.event\.pull_request\.number \|\| github\.event\.workflow_run\.pull_requests\[0\]\.number/);
      // Same permissions as before: nothing new for the review path.
      expect(yaml.match(/^\s+[a-z-]+:\s*write\s*$/gm)?.map((l) => l.trim()).sort()).toEqual(["issues: write", "pull-requests: write", "statuses: write"]);
    });

    it("GIVEN harness-review-signal.yml (L-005) THEN escucha reviews enviadas o descartadas sin permisos, sin checkout, sin secretos y sin interpolar datos del evento", () => {
      const signalPath = path.join(repoRoot, ".github", "workflows", "harness-review-signal.yml");
      expect(existsSync(signalPath)).toBe(true);
      const yaml = readFileSync(signalPath, "utf8")
        .split(/\r?\n/)
        .filter((line) => !/^\s*#/.test(line))
        .join("\n");

      // The name is the link: harness-merge-check.yml listens to it by name.
      expect(yaml).toMatch(/^name: Harness² Review Signal$/m);
      expect(yaml).toMatch(/pull_request_review:\s*\n\s*types:\s*\[submitted, dismissed\]/);
      expect(yaml).toMatch(/^permissions:\s*\{\}\s*$/m);
      expect(yaml).not.toMatch(/uses:/);
      expect(yaml).not.toContain("${{");
      expect(yaml).not.toMatch(/secrets\.|GH_TOKEN|GITHUB_TOKEN|:\s*write/);
      expect(yaml.match(/^\s+run:.*$/gm)).toEqual(['        run: "true"']);
    });

    it("GIVEN restore-rutinas-production.yml (GOZS-1482) THEN solo se dispara a mano, dry-run por defecto, entrenadores obligatorio sin emails en el YAML y enmascarado antes de cualquier otro paso", () => {
      const content = readFileSync(path.join(repoRoot, ".github", "workflows", "restore-rutinas-production.yml"), "utf8");
      const onSection = content.slice(content.indexOf("on:"), content.indexOf("concurrency:"));
      expect(onSection).toMatch(/^\s*workflow_dispatch:/m);
      expect(onSection).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule):/m);
      expect(onSection).toMatch(/entrenadores:[\s\S]*?required: true/);
      expect(onSection).toMatch(/aplicar:[\s\S]*?default: false/);
      expect(content).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      expect(content).toMatch(/environment: production/);
      const pasos = content.slice(content.indexOf("steps:"));
      expect(pasos.indexOf("::add-mask::")).toBeGreaterThan(-1);
      expect(pasos.indexOf("::add-mask::")).toBeLessThan(pasos.indexOf("actions/checkout"));
      expect(content).toMatch(/if: always\(\)[\s\S]*rm -rf "\$RUNNER_TEMP\/restore"/);
    });

    it("GIVEN limpiar-ejercicios-propios.yml (GOZS-1522) THEN solo se dispara a mano, develop y dry-run por defecto, destino_ref obligatorio y --aplicar solo con aplicar=true", () => {
      const content = readFileSync(path.join(repoRoot, ".github", "workflows", "limpiar-ejercicios-propios.yml"), "utf8");
      const onSection = content.slice(content.indexOf("on:"), content.indexOf("concurrency:"));
      expect(onSection).toMatch(/^\s*workflow_dispatch:/m);
      expect(onSection).not.toMatch(/^\s*(push|pull_request|pull_request_target|schedule):/m);
      expect(onSection).toMatch(/entorno:[\s\S]*?options: \[develop, production\][\s\S]*?default: develop/);
      expect(onSection).toMatch(/destino_ref:[\s\S]*?required: true/);
      expect(onSection).toMatch(/aplicar:[\s\S]*?default: false/);
      expect(content).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
      expect(content).toMatch(/environment: \$\{\{ github\.event\.inputs\.entorno \}\}/);
      expect(content).toMatch(/if \[ "\$APLICAR" = "true" \]; then ARGS\+=\(--aplicar\); fi/);
      expect(content.match(/--aplicar/g)).toHaveLength(1);
    });
  });
});

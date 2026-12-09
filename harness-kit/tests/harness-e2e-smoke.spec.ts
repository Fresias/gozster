import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createPlaywrightConfig, resolveAppEndpoint, resolveStubEndpoint } from "../../playwright.config";
// @ts-expect-error - mjs module
import { resolveBash } from "../core/guard/guard-core.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const repoRoot = path.resolve(kitDir, "..");
const gateScript = path.join(kitDir, "core", "scripts", "harness-gate.sh");
const renderScript = path.join(kitDir, "core", "scripts", "harness-render.mjs");
const ciWorkflowPath = path.join(repoRoot, ".github", "workflows", "ci.yml");

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

function runBash(scriptPath: string, args: string[], cwd: string, envExtra: Record<string, string> = {}) {
  const res = spawnSync(resolveBash(), [scriptPath, ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, HARNESS_TELEMETRY: "0", ...envExtra },
  });
  return {
    code: res.status ?? 1,
    stdout: res.stdout || "",
    stderr: res.stderr || "",
  };
}

function createTempRepoForGate(projectOverrides: Record<string, unknown> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "harness-e2e-smoke-"));
  tempDirs.push(dir);

  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test Bot"], { cwd: dir, stdio: "ignore" });

  mkdirSync(path.join(dir, "harness"), { recursive: true });
  mkdirSync(path.join(dir, "supabase", "migrations"), { recursive: true });
  mkdirSync(path.join(dir, "src", "components"), { recursive: true });

  writeFileSync(
    path.join(dir, "harness", "project.json"),
    JSON.stringify(
      {
        name: "smoke-test-project",
        runtimes: [],
        gate: "node -e \"process.exit(0)\"",
        e2e_smoke_cmd: "node -e \"require('fs').writeFileSync('.smoke-ran', 'ok')\"",
        e2e_paths: ["src/app/", "src/components/", "src/store/", "tests/e2e/"],
        ...projectOverrides,
      },
      null,
      2,
    ),
    "utf8",
  );
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n", "utf8");
  writeFileSync(path.join(dir, "supabase", "migrations", "20260101000000_init.sql"), "-- init\n", "utf8");
  writeFileSync(path.join(dir, "src", "components", "Hello.tsx"), "export const Hello = () => null;\n", "utf8");

  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "initial"], { cwd: dir, stdio: "ignore" });

  return dir;
}

describe("GOZS-995: playwright.config.ts (puerto dinámico + E2E_SERVER=start)", () => {
  it("GIVEN E2E_STUB_URL=http://localhost:54399 WHEN createPlaywrightConfig THEN el stub y NEXT_PUBLIC_SUPABASE_URL usan el puerto 54399", () => {
    const cfg = createPlaywrightConfig({ E2E_STUB_URL: "http://localhost:54399" });
    const servers = Array.isArray(cfg.webServer) ? cfg.webServer : [];
    expect(servers).toHaveLength(2);

    const [stubServer, appServer] = servers;
    expect(stubServer?.url).toBe("http://localhost:54399/health");
    expect(stubServer?.env?.STUB_PORT).toBe("54399");
    expect(appServer?.env?.NEXT_PUBLIC_SUPABASE_URL).toBe("http://localhost:54399");
    expect(appServer?.command).toBe("npx next dev -p 3100");
  });

  it("GIVEN STUB_PORT=54388 sin E2E_STUB_URL WHEN createPlaywrightConfig THEN el stub y NEXT_PUBLIC_SUPABASE_URL usan el puerto 54388", () => {
    const cfg = createPlaywrightConfig({ STUB_PORT: "54388" });
    const [stubServer, appServer] = Array.isArray(cfg.webServer) ? cfg.webServer : [];

    expect(resolveStubEndpoint({ STUB_PORT: "54388" })).toEqual({ port: 54388, origin: "http://localhost:54388" });
    expect(stubServer?.url).toBe("http://localhost:54388/health");
    expect(stubServer?.env?.STUB_PORT).toBe("54388");
    expect(appServer?.env?.NEXT_PUBLIC_SUPABASE_URL).toBe("http://localhost:54388");
  });

  it("GIVEN env vacío WHEN createPlaywrightConfig THEN usa defaults 54321 y 3100 con next dev y cero reintentos", () => {
    const cfg = createPlaywrightConfig({});
    const [stubServer, appServer] = Array.isArray(cfg.webServer) ? cfg.webServer : [];

    expect(cfg.retries).toBe(0);
    expect(cfg.use?.baseURL).toBe("http://localhost:3100");
    expect(stubServer?.url).toBe("http://localhost:54321/health");
    expect(stubServer?.env?.STUB_PORT).toBe("54321");
    expect(appServer?.command).toBe("npx next dev -p 3100");
    expect(appServer?.env?.NEXT_PUBLIC_SUPABASE_URL).toBe("http://localhost:54321");
  });

  it("GIVEN E2E_SERVER=start y E2E_APP_URL=http://localhost:3199 WHEN createPlaywrightConfig THEN usa npx next start -p 3199", () => {
    const cfg = createPlaywrightConfig({
      E2E_SERVER: "start",
      E2E_APP_URL: "http://localhost:3199",
      E2E_STUB_URL: "http://localhost:54399",
    });
    const [, appServer] = Array.isArray(cfg.webServer) ? cfg.webServer : [];

    expect(resolveAppEndpoint({ E2E_APP_URL: "http://localhost:3199" })).toEqual({
      port: 3199,
      origin: "http://localhost:3199",
    });
    expect(cfg.use?.baseURL).toBe("http://localhost:3199");
    expect(appServer?.command).toBe("npx next start -p 3199");
    expect(appServer?.url).toBe("http://localhost:3199/login");
    expect(appServer?.env?.NEXT_PUBLIC_SUPABASE_URL).toBe("http://localhost:54399");
  });
});

describe("GOZS-995: @smoke specs y harness/project.json", () => {
  it("harness/project.json declara e2e_smoke_cmd y e2e_paths exactos", () => {
    const project = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    expect(project.e2e_smoke_cmd).toBe("E2E_SERVER=start npx playwright test --project desktop --grep @smoke");
    expect(project.e2e_paths).toEqual(["src/app/", "src/components/", "src/store/", "tests/e2e/"]);
  });

  it("etiqueta 3-5 specs @smoke desktop deterministas excluyendo los 3 legados de GOZS-947", () => {
    const e2eDir = path.join(repoRoot, "tests", "e2e");
    const legacyExcluded = new Set([
      "coherencia-datos.e2e.ts",
      "qa-constructor-crear-rutina.e2e.ts",
      "qa-constructor-ciclo-vida.e2e.ts",
    ]);

    const files = readdirSync(e2eDir).filter((f) => f.endsWith(".e2e.ts"));
    const smokeSpecs: string[] = [];

    for (const file of files) {
      const src = readFileSync(path.join(e2eDir, file), "utf8");
      if (/@smoke\b/.test(src)) {
        smokeSpecs.push(file);
        expect(legacyExcluded.has(file), `Legacy GOZS-947 spec ${file} no debe llevar @smoke`).toBe(false);
        const describeLines = src.split(/\r?\n/).filter((l) => /test\.describe\(/.test(l) && /@smoke\b/.test(l));
        expect(describeLines.length).toBeGreaterThan(0);
        for (const line of describeLines) {
          expect(line).not.toMatch(/@mobile\b|@demo\b/);
        }
      }
    }

    expect(smokeSpecs.length).toBeGreaterThanOrEqual(3);
    expect(smokeSpecs.length).toBeLessThanOrEqual(5);
  });
});

describe("GOZS-995: gate selectivo e2e-smoke en harness-gate.sh", () => {
  it("GIVEN un PR que solo toca harness/ o supabase/ WHEN corre harness-gate.sh THEN e2e-smoke no se ejecuta (0 s en layers_ms)", () => {
    const dir = createTempRepoForGate();
    execFileSync("git", ["checkout", "-b", "chore/test-no-e2e"], { cwd: dir, stdio: "ignore" });
    writeFileSync(path.join(dir, "supabase", "migrations", "20260102000000_add.sql"), "-- add\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "chore: migration only"], { cwd: dir, stdio: "ignore" });

    const res = runBash(gateScript, ["--base", "main"], dir);
    expect(res.code).toBe(0);
    expect(existsSync(path.join(dir, ".smoke-ran"))).toBe(false);

    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.layers_ms.e2e_smoke).toBe(0);
    expect(seal.verified_layers["e2e-smoke"]).toBe("skipped");
  });

  it("GIVEN un PR que toca src/components/ WHEN corre harness-gate.sh THEN ejecuta e2e-smoke tras el gate y registra passed en complete.json", () => {
    const orderFile = ".exec-order";
    const dir = createTempRepoForGate({
      gate: `node -e "require('fs').appendFileSync('${orderFile}', 'gate\\n')"`,
      e2e_smoke_cmd: `node -e "require('fs').appendFileSync('${orderFile}', 'smoke\\n')"`,
    });
    execFileSync("git", ["checkout", "-b", "feat/test-ui"], { cwd: dir, stdio: "ignore" });
    writeFileSync(path.join(dir, "src", "components", "Hello.tsx"), "export const Hello = () => 'hi';\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat(ui): update Hello"], { cwd: dir, stdio: "ignore" });

    const res = runBash(gateScript, ["--base", "main"], dir);
    expect(res.code).toBe(0);
    expect(readFileSync(path.join(dir, orderFile), "utf8")).toBe("gate\nsmoke\n");

    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.verified_layers["e2e-smoke"]).toBe("passed");
    expect(typeof seal.layers_ms.e2e_smoke).toBe("number");
    expect(seal.layers_ms.e2e_smoke).toBeGreaterThanOrEqual(0);
  });

  it("GIVEN un PR que toca src/components/ y el smoke falla en modo warn WHEN corre harness-gate.sh THEN sella sin bloquear y registra warn-fail", () => {
    const dir = createTempRepoForGate({
      e2e_smoke_cmd: "node -e \"process.exit(1)\"",
    });
    execFileSync("git", ["checkout", "-b", "feat/test-ui-warn"], { cwd: dir, stdio: "ignore" });
    writeFileSync(path.join(dir, "src", "components", "Hello.tsx"), "export const Hello = () => 'warn';\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat(ui): warn smoke"], { cwd: dir, stdio: "ignore" });

    const res = runBash(gateScript, ["--base", "main"], dir);
    expect(res.code).toBe(0);
    expect(res.stderr).toContain("e2e-smoke failed");

    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.verified_layers["e2e-smoke"]).toBe("warn-fail");
    expect(seal.worktree_clean).toBe(true);

    const prBlock = runBash(gateScript, ["--pr-block"], dir);
    expect(prBlock.code).toBe(0);
    expect(prBlock.stdout).toContain('"e2e-smoke":"warn-fail"');
  });

  it("GIVEN HARNESS_E2E_SMOKE_MODE=error y fallo en smoke WHEN corre harness-gate.sh THEN bloquea con exit != 0", () => {
    const dir = createTempRepoForGate({
      e2e_smoke_cmd: "node -e \"process.exit(3)\"",
    });
    execFileSync("git", ["checkout", "-b", "feat/test-ui-err"], { cwd: dir, stdio: "ignore" });
    writeFileSync(path.join(dir, "src", "components", "Hello.tsx"), "export const Hello = () => 'err';\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat(ui): enforce smoke"], { cwd: dir, stdio: "ignore" });

    const res = runBash(gateScript, ["--base", "main"], dir, { HARNESS_E2E_SMOKE_MODE: "error" });
    expect(res.code).toBe(3);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
  });

  it("GOZS-1125: GIVEN e2e_smoke_mode=off y un PR que toca src/components/ WHEN corre harness-gate.sh THEN no ejecuta el smoke y sella con skipped", () => {
    const dir = createTempRepoForGate({
      e2e_smoke_cmd: "node -e \"require('fs').writeFileSync('.smoke-ran','1')\"",
      e2e_smoke_mode: "off",
    });
    execFileSync("git", ["checkout", "-b", "feat/test-ui-off"], { cwd: dir, stdio: "ignore" });
    writeFileSync(path.join(dir, "src", "components", "Hello.tsx"), "export const Hello = () => 'off';\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat(ui): smoke off"], { cwd: dir, stdio: "ignore" });

    const res = runBash(gateScript, ["--base", "main"], dir);
    expect(res.code).toBe(0);
    expect(existsSync(path.join(dir, ".smoke-ran"))).toBe(false);

    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.layers_ms.e2e_smoke).toBe(0);
    expect(seal.verified_layers["e2e-smoke"]).toBe("skipped");
  });

  it("GOZS-1125: GIVEN e2e_smoke_mode=off en config y HARNESS_E2E_SMOKE_MODE=error WHEN el smoke falla THEN el env tiene precedencia y bloquea", () => {
    const dir = createTempRepoForGate({
      e2e_smoke_cmd: "node -e \"process.exit(4)\"",
      e2e_smoke_mode: "off",
    });
    execFileSync("git", ["checkout", "-b", "feat/test-ui-env"], { cwd: dir, stdio: "ignore" });
    writeFileSync(path.join(dir, "src", "components", "Hello.tsx"), "export const Hello = () => 'env';\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "feat(ui): env override"], { cwd: dir, stdio: "ignore" });

    const res = runBash(gateScript, ["--base", "main"], dir, { HARNESS_E2E_SMOKE_MODE: "error" });
    expect(res.code).toBe(4);
  });
});

describe("GOZS-995: CI job condicional e2e-smoke sin acciones de terceros", () => {
  it("filtra e2e_paths con git diff --name-only, usa solo actions/* oficiales, cachea Chromium y corre @smoke con E2E_SERVER=start", () => {
    const ci = readFileSync(ciWorkflowPath, "utf8");
    expect(ci).toMatch(/^\s{2}e2e-smoke:/m);

    const e2eBlock = ci.slice(ci.indexOf("  e2e-smoke:"), ci.indexOf("  verify:"));
    expect(e2eBlock).toContain('"diff", "--name-only"');
    expect(e2eBlock).not.toMatch(/dorny\/paths-filter|tj-actions/i);

    const usesLines = [...e2eBlock.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
    expect(usesLines.length).toBeGreaterThan(0);
    for (const action of usesLines) {
      expect(action, `Acción de terceros no permitida: ${action}`).toMatch(/^actions\/(checkout|setup-node|cache)@v\d+$/);
    }

    expect(e2eBlock).toContain("~/.cache/ms-playwright");
    expect(e2eBlock).toContain("npx playwright install --with-deps chromium");
    expect(e2eBlock).toContain("E2E_SERVER: start");
    expect(e2eBlock).toContain("npx playwright test --project desktop --grep @smoke");
    expect(e2eBlock).toContain("continue-on-error: true");
  });
});

describe("GOZS-995/GOZS-1366: skill agnóstica verify con autotrigger", () => {
  it("GIVEN harness-render.mjs --check THEN .claude y .agents coinciden, está en harness.lock y AGENTS.md la lista dentro del presupuesto", () => {
    const coreSkill = readFileSync(path.join(kitDir, "core", "skills", "verify", "SKILL.md"), "utf8");
    const claudeSkill = readFileSync(path.join(repoRoot, ".claude", "skills", "verify", "SKILL.md"), "utf8");
    const agentsSkill = readFileSync(path.join(repoRoot, ".agents", "skills", "verify", "SKILL.md"), "utf8");
    const lock = JSON.parse(readFileSync(path.join(repoRoot, "harness", "harness.lock"), "utf8"));
    const agentsMd = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");

    expect(coreSkill).toMatch(/^autotrigger: .+$/m);
    expect(coreSkill.toLowerCase()).not.toContain("gozster");
    expect(claudeSkill).toBe(coreSkill);
    expect(agentsSkill).toBe(coreSkill);
    expect(lock.artifacts[".claude/skills/verify/SKILL.md"]).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(lock.artifacts[".agents/skills/verify/SKILL.md"]).toMatch(/^sha256:[a-f0-9]{64}$/);

    expect(agentsMd).toMatch(/^- Cuando .+, cargá la skill verify\.$/m);
    expect(agentsMd.length).toBeLessThanOrEqual(5250);
    expect(agentsMd.split("\n").length).toBeLessThan(150);

    const checkOut = execFileSync(process.execPath, [renderScript, "--check"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(checkOut).toContain("harness check OK");
  });
});

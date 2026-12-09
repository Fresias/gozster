import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, loadRules, mergeRulesById, resolveBash } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { depsWarning, envWarning, main as contextMain } from "../core/scripts/harness-context.mjs";

// GOZS-1131: gate más rápido y `npm ci` temprano.

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const repoRoot = path.resolve(kitDir, "..");
const gateScript = path.join(kitDir, "core", "scripts", "harness-gate.sh");
const project = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));

const tempDirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("GOZS-1131 (1): gate fail-fast typecheck → build → test", () => {
  const steps = String(project.gate).split("&&").map((s: string) => s.trim());

  it("GIVEN harness/project.json THEN el gate es typecheck → build → suite completa, en ese orden", () => {
    expect(steps).toEqual(["npm run typecheck", "npm run build", "npm test"]);
  });

  it("GIVEN AGENTS.md y harness/systemprompt.md THEN documentan el mismo gate que project.json", () => {
    for (const file of ["AGENTS.md", path.join("harness", "systemprompt.md")]) {
      expect(readFileSync(path.join(repoRoot, file), "utf8"), file).toContain(`Gate: \`${project.gate}\``);
    }
  });

  it("GIVEN el template de sub-issues THEN remite el gate a AGENTS.md sin copiarlo (GOZS-1302 F6) ni usar el alias lint", () => {
    const tmpl = readFileSync(path.join(kitDir, "core", "templates", "sub-issue.md.tmpl"), "utf8");
    expect(tmpl).not.toContain(project.gate);
    expect(tmpl).toContain("Rama, gate y límites del arnés: `AGENTS.md`");
    expect(tmpl).not.toContain("npm run lint");
  });
});

describe("GOZS-1131 (2): cachés de tsc y next entre corridas del mismo workdir", () => {
  it("GIVEN tsconfig.json THEN typecheck es incremental y el tsbuildinfo queda fuera de git", () => {
    const tsconfig = JSON.parse(readFileSync(path.join(repoRoot, "tsconfig.json"), "utf8"));
    expect(tsconfig.compilerOptions.incremental).toBe(true);
    const gitignore = readFileSync(path.join(repoRoot, ".gitignore"), "utf8").split(/\r?\n/);
    expect(gitignore).toContain("*.tsbuildinfo");
    expect(gitignore).toContain("/.next/");
  });

  it("GIVEN harness-gate.sh THEN nunca borra .next ni el tsbuildinfo (la caché persiste entre gates)", () => {
    const gate = readFileSync(gateScript, "utf8");
    expect(gate).not.toMatch(/rm\s+-[a-z]*\s+[^\n]*(\.next|tsbuildinfo)/);
  });
});

function gateRepo(projectJson: Record<string, unknown>) {
  const dir = temp("gozs-1131-gate-");
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test Bot"], { cwd: dir, stdio: "ignore" });
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ name: "t", runtimes: [], ...projectJson }));
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n");
  execFileSync("git", ["add", "."], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  return dir;
}

function runGate(dir: string, args: string[]) {
  const res = spawnSync(resolveBash(), [gateScript, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, HARNESS_TELEMETRY: "0" },
  });
  return { code: res.status ?? 1, out: (res.stdout || "") + (res.stderr || "") };
}

describe("GOZS-1131 (3): harness-gate.sh --quick (gate intermedio, sin sello)", () => {
  const write = (file: string) => `node -e "require('fs').writeFileSync('${file}', process.env.HARNESS_BASE || '')"`;

  it("GIVEN project.json THEN gate_quick corre typecheck y solo los tests relacionados con el diff", () => {
    expect(project.gate_quick).toMatch(/^npm run typecheck && npx vitest run --changed "\$HARNESS_BASE"$/);
  });

  it("GIVEN --quick THEN corre gate_quick con HARNESS_BASE resuelto y NO escribe .harness/complete.json", () => {
    const dir = gateRepo({ gate: write(".full-ran"), gate_quick: write(".quick-ran") });
    const res = runGate(dir, ["--quick", "--base", "HEAD"]);
    expect(res.code, res.out).toBe(0);
    expect(readFileSync(path.join(dir, ".quick-ran"), "utf8")).toBe("HEAD");
    expect(existsSync(path.join(dir, ".full-ran"))).toBe(false);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
    expect(res.out).toContain("No es el sello");
  });

  it("GIVEN --quick con gate_quick fallando THEN sale con error y sin sello", () => {
    const dir = gateRepo({ gate: write(".full-ran"), gate_quick: 'node -e "process.exit(3)"' });
    const res = runGate(dir, ["--quick", "--base", "HEAD"]);
    expect(res.code).toBe(3);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
  });

  it("GIVEN --quick sin gate_quick THEN falla con mensaje claro", () => {
    const dir = gateRepo({ gate: write(".full-ran") });
    const res = runGate(dir, ["--quick", "--base", "HEAD"]);
    expect(res.code).toBe(1);
    expect(res.out).toContain('--quick needs "gate_quick"');
  });

  it("GIVEN el gate sin --quick THEN el sello pre-PR sigue corriendo el gate completo", () => {
    const dir = gateRepo({ gate: write(".full-ran"), gate_quick: write(".quick-ran") });
    const res = runGate(dir, ["--base", "main"]);
    expect(res.code, res.out).toBe(0);
    expect(existsSync(path.join(dir, ".full-ran"))).toBe(true);
    expect(existsSync(path.join(dir, ".quick-ran"))).toBe(false);
    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.gate).toBe(write(".full-ran"));
  });
});

describe("GOZS-1131 (4): aviso temprano de node_modules en harness-context", () => {
  const stat = (files: Record<string, number>) => (p: string) => files[p.replace(/\\/g, "/")] ?? null;

  it("GIVEN un workdir sin node_modules THEN avisa que corra npm ci", () => {
    expect(depsWarning(stat({ "package-lock.json": 10 }))).toMatch(/Falta node_modules.*npm ci/);
  });

  it("GIVEN package-lock.json más nuevo que node_modules/.package-lock.json THEN avisa desfase", () => {
    const s = stat({ "package-lock.json": 20, node_modules: 5, "node_modules/.package-lock.json": 10 });
    expect(depsWarning(s)).toMatch(/desfasado.*npm ci/);
    expect(depsWarning(stat({ "package-lock.json": 20, node_modules: 5 }))).toMatch(/desfasado/);
  });

  it("GIVEN node_modules al día o un repo sin package-lock.json THEN no avisa", () => {
    expect(depsWarning(stat({ "package-lock.json": 10, node_modules: 5, "node_modules/.package-lock.json": 11 }))).toBeNull();
    expect(depsWarning(stat({}))).toBeNull();
  });

  it("GIVEN un workdir sin node_modules WHEN arranca la sesión THEN el aviso es la primera línea de la sección Rama", async () => {
    const res = await contextMain(["--json"], {
      repoRoot: repoRoot,
      runGit: (args: string[]) => (args[0] === "rev-parse" ? "chore/1131-x" : ""),
      statMtimeMs: stat({ "package-lock.json": 10 }),
      readTextFile: () => null,
      project: { issue_prefix: "GOZS" },
      fetchIssue: null,
      runPrStatus: null,
      loadAgents: null,
      writeStdout: () => {},
    });
    expect(res.sections.rama.lines[0]).toMatch(/Falta node_modules/);
    expect(res.sections.rama.deps).toMatch(/npm ci/);
  });
});

describe("GOZS-1143 (1): aviso de variables de entorno faltantes en harness-context", () => {
  const required = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"];
  const files = (map: Record<string, string>) => (p: string) => map[p] ?? null;
  const fresh = { "package-lock.json": 10, node_modules: 5, "node_modules/.package-lock.json": 11 };
  const run = (env: Record<string, string>, readTextFile: (p: string) => string | null) =>
    contextMain(["--json"], {
      repoRoot,
      env,
      runGit: (args: string[]) => (args[0] === "rev-parse" ? "chore/1143-x" : ""),
      statMtimeMs: (p: string) => (fresh as Record<string, number>)[p.replace(/\\/g, "/")] ?? null,
      readTextFile,
      project: { issue_prefix: "GOZS", required_env: required },
      fetchIssue: null,
      runPrStatus: null,
      loadAgents: null,
      writeStdout: () => {},
    });

  it("GIVEN un workdir sin las variables (ni entorno ni .env.local) WHEN arranca la sesión THEN la primera línea dice cuáles faltan", async () => {
    const res = await run({}, () => null);
    expect(res.sections.rama.lines[0]).toMatch(/^⚠ Falta NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY .*\.env\.local/);
    expect(res.sections.rama.env).toBe(res.sections.rama.lines[0]);
  });

  it("GIVEN valores en .env.local THEN no avisa y nunca imprime los valores", async () => {
    const secret = "https://secreto-123.supabase.co";
    const env = files({ ".env.local": `NEXT_PUBLIC_SUPABASE_URL=${secret}\nexport NEXT_PUBLIC_SUPABASE_ANON_KEY="ey.abc"\n` });
    const res = await run({}, env);
    expect(res.sections.rama.env).toBeUndefined();
    const partial = await run({}, files({ ".env.local": `NEXT_PUBLIC_SUPABASE_URL=${secret}\nNEXT_PUBLIC_SUPABASE_ANON_KEY=\n` }));
    expect(partial.sections.rama.env).toMatch(/Falta NEXT_PUBLIC_SUPABASE_ANON_KEY \(/);
    expect(JSON.stringify(partial.sections)).not.toContain(secret);
  });

  it("GIVEN las variables en el entorno o un proyecto sin required_env THEN no avisa", async () => {
    const res = await run({ NEXT_PUBLIC_SUPABASE_URL: "u", NEXT_PUBLIC_SUPABASE_ANON_KEY: "k" }, () => null);
    expect(res.sections.rama.env).toBeUndefined();
    expect(envWarning(undefined, {}, () => null)).toBeNull();
    expect(envWarning(required, {}, files({ ".env": "# NEXT_PUBLIC_SUPABASE_URL=x\n" }))).toMatch(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("GIVEN harness/project.json THEN declara las variables que exige npm run build", () => {
    expect(project.required_env).toEqual(required);
  });
});

describe("GOZS-1131 (5): regla observe shell.premature-full-test", () => {
  const root = temp("gozs-1131-premature-");
  let n = 0;
  const session = () => `premature-${process.pid}-${Date.now()}-${n++}`;
  const shell = (command: string, sessionId: string | null) => ({
    kind: "shell",
    phase: "pre",
    runtime: "claude-code",
    command,
    cwd: root,
    raw: sessionId ? { session_id: sessionId } : {},
  });
  const edit = (sessionId: string) => ({
    kind: "write",
    phase: "pre",
    runtime: "claude-code",
    targetPath: "src/x.ts",
    raw: { session_id: sessionId },
  });
  const run = (call: Record<string, unknown>, rules?: unknown) => evaluateRules(call, { repoRoot: root, ...(rules ? { rules } : {}) });

  it("GIVEN la suite completa antes de la 1.ª edición THEN queda registrada en observe sin bloquear", () => {
    for (const cmd of ["npm test", "npm run test", "npx vitest run", "vitest run --project unit", "npm test && npm run typecheck"]) {
      expect(run(shell(cmd, session())), cmd).toMatchObject({ allowed: true, observe: true, ruleId: "shell.premature-full-test" });
    }
  });

  it("GIVEN un spec, un filtro o --changed THEN no aplica", () => {
    for (const cmd of [
      "npx vitest run harness-kit/tests/gate-fast.spec.ts",
      "npm test -- src/x.spec.ts",
      "npx vitest run --changed origin/main",
      "vitest run -t 'GOZS-1131'",
      "npm test --help",
      "npm run typecheck",
    ]) {
      expect(run(shell(cmd, session())), cmd).not.toMatchObject({ ruleId: "shell.premature-full-test" });
    }
  });

  it("GIVEN una edición previa en la misma sesión THEN la suite completa ya no aplica (otras sesiones sí)", () => {
    const s = session();
    run(edit(s));
    expect(run(shell("npm test", s))).not.toMatchObject({ ruleId: "shell.premature-full-test" });
    expect(run(shell("npm test", session()))).toMatchObject({ ruleId: "shell.premature-full-test" });
  });

  it("GIVEN una sesión sin id THEN no se evalúa (el marcador se compartiría)", () => {
    expect(run(shell("npm test", null))).not.toMatchObject({ ruleId: "shell.premature-full-test" });
  });

  it("GIVEN la regla en enforce THEN bloquea con la sugerencia del spec afectado", () => {
    const rules = mergeRulesById(loadRules({ repoRoot: root }), [{ id: "shell.premature-full-test", mode: "enforce" }]);
    const res = run(shell("npm test", session()), rules);
    expect(res).toMatchObject({ allowed: false, ruleId: "shell.premature-full-test" });
    expect(res.reason).toContain("npx vitest run <ruta/al/spec.ts>");
  });
});

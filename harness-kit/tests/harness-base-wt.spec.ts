import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { DEFAULT_TIMEOUT_S, EXIT_TIMEOUT, parseArgs, resolveBase, unsupportedTool } from "../core/scripts/harness-base-wt.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "..", "core", "scripts", "harness-base-wt.mjs");

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

let work = "";
let repo = "";
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), "hbasewt-"));
  tempDirs.push(work);
  repo = path.join(work, "repo");
  mkdirSync(repo);
  git("init", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test Bot");
  // Git for Windows ships core.autocrlf=true in its system config: keep LF so the output checks hold.
  git("config", "core.autocrlf", "false");
  writeFileSync(path.join(repo, "version.txt"), "base\n");
  git("add", ".");
  git("commit", "-m", "init");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "-b", "fix/7-algo");
  writeFileSync(path.join(repo, "version.txt"), "rama\n");
  mkdirSync(path.join(repo, "tests"));
  writeFileSync(path.join(repo, "tests", "nuevo.spec.txt"), "spec nuevo\n");
  git("add", ".");
  git("commit", "-m", "fix: algo");
});

function run(args: string[], cwd = repo) {
  return spawnSync(process.execPath, [script, "--no-fetch", ...args], {
    cwd,
    encoding: "utf8",
    env: { ...process.env, HARNESS_TELEMETRY: "0" },
    timeout: 60_000,
  });
}
const leftovers = () => readdirSync(work).filter((n) => n.startsWith(".tmp-wt-"));
const worktrees = () => git("worktree", "list").split("\n").length;

describe("harness-base-wt: parseArgs", () => {
  it("separa las opciones propias del comando con `--`", () => {
    expect(parseArgs(["--base", "develop", "--copy", "a.ts", "--copy", "b", "--timeout", "30", "--no-modules", "--", "npx vitest run a.ts"])).toMatchObject({
      base: "develop",
      copy: ["a.ts", "b"],
      timeoutS: 30,
      modules: false,
      fetch: true,
      command: "npx vitest run a.ts",
      error: "",
    });
  });

  it("varios argumentos después de `--` se unen con comillas donde hace falta", () => {
    expect(parseArgs(["--", "echo", "hola mundo", "it's"]).command).toBe("echo 'hola mundo' 'it'\\''s'");
    expect(parseArgs(["--", "npx", "vitest", "run", "a/b.spec.ts"]).command).toBe("npx vitest run a/b.spec.ts");
  });

  it("valores por defecto y errores de uso", () => {
    expect(parseArgs(["--", "true"])).toMatchObject({ base: "", timeoutS: DEFAULT_TIMEOUT_S, modules: true, fetch: true });
    expect(DEFAULT_TIMEOUT_S).toBeLessThan(590);
    expect(parseArgs(["--base", "main"]).error).toContain("falta el comando");
    expect(parseArgs(["npx", "vitest"]).error).toContain("después de `--`");
    expect(parseArgs(["--timeout", "x", "--", "true"]).error).toContain("--timeout");
    expect(parseArgs(["--copy", "--", "true"]).error).toBeTruthy();
  });
});

describe("harness-base-wt: resolveBase", () => {
  it("prefiere origin/<rama>, acepta un sha, y usa default_base_branch si no se pide nada", () => {
    const main = git("rev-parse", "origin/main");
    expect(resolveBase(repo, "main")).toEqual({ ref: "origin/main", sha: main });
    expect(resolveBase(repo, "origin/main")).toEqual({ ref: "origin/main", sha: main });
    expect(resolveBase(repo, main.slice(0, 10))).toEqual({ ref: main.slice(0, 10), sha: main });
    expect(resolveBase(repo, "")).toEqual({ ref: "origin/main", sha: main });
    mkdirSync(path.join(repo, "harness"));
    writeFileSync(path.join(repo, "harness", "project.json"), JSON.stringify({ default_base_branch: "develop" }));
    expect(resolveBase(repo, "")).toBeNull();
    git("update-ref", "refs/remotes/origin/develop", "HEAD");
    expect(resolveBase(repo, "")?.ref).toBe("origin/develop");
    expect(resolveBase(repo, "no-existe")).toBeNull();
  });
});

describe("harness-base-wt: corre el comando sobre la base y limpia siempre", () => {
  it("el comando ve el código de la base, no el de la rama", () => {
    const res = run(["--base", "main", "--", "cat version.txt; test ! -e tests/nuevo.spec.txt"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe("base\n");
    expect(res.stderr).toContain("base origin/main @");
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("--copy lleva el spec nuevo a la base (el patrón del spec trampa)", () => {
    const res = run(["--base", "main", "--copy", "tests/nuevo.spec.txt", "--", "cat tests/nuevo.spec.txt version.txt"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe("spec nuevo\nbase\n");
    expect(leftovers()).toEqual([]);
  });

  it("propaga el exit code del comando y limpia igual", () => {
    const res = run(["--", "echo falla >&2; exit 7"]);
    expect(res.status).toBe(7);
    expect(res.stderr).toContain("exit=7");
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("corta por timeout con exit 124 y limpia igual", () => {
    const res = run(["--timeout", "1", "--", "sleep 30"]);
    expect(res.status).toBe(EXIT_TIMEOUT);
    expect(res.stderr).toContain("lo corté");
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("no crea ni mueve ramas, y no toca el checkout del agente", () => {
    const before = { head: git("rev-parse", "HEAD"), branch: git("branch", "--show-current"), branches: git("branch", "--list") };
    writeFileSync(path.join(repo, "sin-commitear.txt"), "wip\n");
    run(["--", "echo cambio > version.txt; git checkout -q -b otra 2>/dev/null; true"]);
    expect(git("rev-parse", "HEAD")).toBe(before.head);
    expect(git("branch", "--show-current")).toBe(before.branch);
    expect(readFileSync(path.join(repo, "version.txt"), "utf8")).toBe("rama\n");
    expect(readFileSync(path.join(repo, "sin-commitear.txt"), "utf8")).toBe("wip\n");
  });

  it("enlaza node_modules del checkout y al limpiar no borra el original", () => {
    mkdirSync(path.join(repo, "node_modules", "dep"), { recursive: true });
    writeFileSync(path.join(repo, "node_modules", "dep", "index.js"), "module.exports = 1;\n");
    const res = run(["--", "cat node_modules/dep/index.js"]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("module.exports = 1;");
    expect(existsSync(path.join(repo, "node_modules", "dep", "index.js"))).toBe(true);
    expect(leftovers()).toEqual([]);
    const without = run(["--no-modules", "--", "test ! -e node_modules"]);
    expect(without.status).toBe(0);
  });

  it("errores de uso y de base: exit 1, sin worktree a medio crear", () => {
    expect(run(["--base", "no-existe", "--", "true"]).status).toBe(1);
    expect(run(["--copy", "no-existe.txt", "--", "true"]).status).toBe(1);
    expect(run(["--copy", "../fuera.txt", "--", "true"]).status).toBe(1);
    expect(run(["--base", "main"]).status).toBe(1);
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("L-005: next build|dev|start y playwright se cortan de inmediato (exit 2), sin worktree, con el límite y la alternativa", () => {
    writeFileSync(
      path.join(repo, "package.json"),
      JSON.stringify({ scripts: { build: "next build", "test:e2e": "E2E_SERVER=start playwright test", test: "vitest run", gate: "npm run typecheck && npm run build" } }),
    );
    for (const cmd of [
      "npx next build",
      "next dev -p 3001",
      "NODE_ENV=production npx next start",
      "npx playwright test --project desktop",
      "npx tsc --noEmit && E2E_SERVER=start npx playwright test",
      "npm run build",
      "npm run test:e2e -- --grep @smoke",
      "npm run gate",
      "./node_modules/.bin/next build",
    ]) {
      const res = run(["--", cmd]);
      expect(res.status, cmd).toBe(2);
      expect(res.stderr, cmd).toContain("Este script sirve para `tsc` y `vitest`");
      expect(res.stderr, cmd).toContain("checkout propio de la base con sus dependencias instaladas");
      expect(res.stderr, cmd).not.toContain("base origin/main @");
    }
    expect(leftovers()).toEqual([]);
    expect(worktrees()).toBe(1);
  });

  it("L-005: tsc, vitest y comandos que solo nombran a next no se cortan; --allow-next y HARNESS_BASE_WT_NEXT_GUARD=off apagan el corte", () => {
    writeFileSync(path.join(repo, "package.json"), JSON.stringify({ scripts: { build: "next build", test: "echo vitest-run" } }));
    for (const cmd of ["npx tsc --noEmit", "npx vitest run a.spec.ts", "npm test", "npx next lint", "next info", "echo next build", "grep -rn playwright src", "cat playwright.config.ts"]) {
      expect(unsupportedTool(cmd, { build: "next build", test: "vitest run" }), cmd).toBe("");
    }
    expect(unsupportedTool("npx next build")).toBe("next build");
    expect(unsupportedTool("next")).toBe("next dev");
    expect(unsupportedTool("pnpm exec playwright test")).toBe("playwright");
    expect(unsupportedTool("yarn build", { build: "next build" })).toBe("next build");

    expect(run(["--", "echo vitest-run"]).stdout).toContain("vitest-run");
    // With the switch the command does run in the worktree (here a fake `next` that only prints).
    const allowed = run(["--allow-next", "--", "next() { echo corrio-next; }; next build"]);
    expect(allowed.status).toBe(0);
    const off = spawnSync(process.execPath, [script, "--no-fetch", "--", "next() { echo corrio-next; }; next build"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, HARNESS_TELEMETRY: "0", HARNESS_BASE_WT_NEXT_GUARD: "off" },
    });
    expect(off.status).toBe(0);
    expect(off.stdout).toContain("corrio-next");
    expect(leftovers()).toEqual([]);
  });

  it("fuera de un repo git no hace nada", () => {
    const bare = mkdtempSync(path.join(tmpdir(), "hbasewt-nogit-"));
    tempDirs.push(bare);
    const res = run(["--", "true"], bare);
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("no estoy dentro de un repo git");
  });
});

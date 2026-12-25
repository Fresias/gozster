import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { main, parseArgs } from "../core/scripts/harness-pr-checkout.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "..", "core", "scripts", "harness-pr-checkout.mjs");

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// Layout: <work>/origin.git (bare, with refs/pull/7/head), <work>/repo (clone on `main`).
let work = "";
let repo = "";
let prSha = "";
const gitIn = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), "hprco-"));
  tempDirs.push(work);
  const seed = path.join(work, "seed");
  mkdirSync(seed);
  gitIn(seed, "init", "-q", "-b", "main");
  gitIn(seed, "config", "user.email", "test@example.com");
  gitIn(seed, "config", "user.name", "Test Bot");
  writeFileSync(path.join(seed, "a.txt"), "base\n");
  gitIn(seed, "add", ".");
  gitIn(seed, "commit", "-q", "-m", "base");
  gitIn(seed, "checkout", "-q", "-b", "feat/7-pr");
  writeFileSync(path.join(seed, "a.txt"), "de la PR\n");
  gitIn(seed, "commit", "-q", "-am", "cambio de la PR");
  prSha = gitIn(seed, "rev-parse", "HEAD");
  gitIn(seed, "checkout", "-q", "main");
  gitIn(work, "clone", "-q", "--bare", seed, "origin.git");
  gitIn(path.join(work, "origin.git"), "update-ref", "refs/pull/7/head", prSha);
  gitIn(work, "clone", "-q", path.join(work, "origin.git"), "repo");
  repo = path.join(work, "repo");
});

function run(args: string[], deps: Record<string, unknown> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, { cwd: repo, titleFn: () => "", stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s), ...deps });
  return { code, out: out.join(""), err: err.join("") };
}

describe("harness-pr-checkout: parseArgs", () => {
  it("acepta <n> y #<n>, y rechaza lo que no es un número de PR", () => {
    expect(parseArgs(["7"])).toMatchObject({ pr: "7", remote: "origin", error: "" });
    expect(parseArgs(["#12", "--remote", "upstream"])).toMatchObject({ pr: "12", remote: "upstream", error: "" });
    for (const bad of [[], ["abc"], ["0"], ["7;rm"], ["7", "8"], ["7", "--force"], ["7", "--remote", "a b"]]) {
      expect(parseArgs(bad).error, bad.join(" ")).not.toBe("");
    }
  });
});

describe("harness-pr-checkout: trae la PR a un HEAD separado", () => {
  it("deja HEAD separado en el commit de la PR, sin crear ramas, e imprime una línea con SHA y título", () => {
    const res = run(["7"], { titleFn: (n: string) => `fix: título de la PR ${n}` });
    expect(res.code).toBe(0);
    expect(res.err).toBe("");
    expect(res.out).toBe(`PR #7 @ ${prSha.slice(0, 8)} (HEAD separado): fix: título de la PR 7\n`);
    expect(gitIn(repo, "rev-parse", "HEAD")).toBe(prSha);
    expect(gitIn(repo, "branch", "--show-current")).toBe("");
    expect(gitIn(repo, "for-each-ref", "refs/heads", "--format=%(refname:short)").split("\n")).toEqual(["main"]);
  });

  it("funciona aunque la rama de la PR esté tomada por otro worktree (el fallo de `gh pr checkout`)", () => {
    gitIn(repo, "fetch", "-q", "origin", "pull/7/head:feat/7-pr");
    gitIn(repo, "worktree", "add", "-q", path.join(work, "otro-wt"), "feat/7-pr");
    const res = run(["7"]);
    expect(res.code).toBe(0);
    expect(res.out).toBe(`PR #7 @ ${prSha.slice(0, 8)} (HEAD separado)\n`);
    expect(gitIn(repo, "rev-parse", "HEAD")).toBe(prSha);
  });

  it("sin gh (o sin red) igual hace el checkout y omite el título", () => {
    const bin = path.join(work, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "gh"), "#!/bin/sh\necho 'gh: not logged in' >&2\nexit 4\n");
    chmodSync(path.join(bin, "gh"), 0o755);
    const res = spawnSync(process.execPath, [script, "7"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toBe(`PR #7 @ ${prSha.slice(0, 8)} (HEAD separado)\n`);
  });

  it("con gh disponible la CLI agrega el título", () => {
    const bin = path.join(work, "bin");
    mkdirSync(bin);
    writeFileSync(path.join(bin, "gh"), "#!/bin/sh\necho 'feat: desde gh falso'\n");
    chmodSync(path.join(bin, "gh"), 0o755);
    const res = spawnSync(process.execPath, [script, "7"], {
      cwd: repo,
      encoding: "utf8",
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` },
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toBe(`PR #7 @ ${prSha.slice(0, 8)} (HEAD separado): feat: desde gh falso\n`);
  });
});

describe("harness-pr-checkout: errores", () => {
  it("una PR que no existe: exit 1, dice por qué y no mueve HEAD", () => {
    const before = gitIn(repo, "rev-parse", "HEAD");
    const res = run(["99"]);
    expect(res.code).toBe(1);
    expect(res.err).toContain("no pude traer la PR #99 de origin");
    expect(res.err).toContain("no cambié nada");
    expect(gitIn(repo, "rev-parse", "HEAD")).toBe(before);
    expect(gitIn(repo, "branch", "--show-current")).toBe("main");
  });

  it("cambios locales que chocan con la PR: exit 1 y dice cómo seguir, sin perder los cambios", () => {
    writeFileSync(path.join(repo, "a.txt"), "mío sin guardar\n");
    const res = run(["7"]);
    expect(res.code).toBe(1);
    expect(res.err).toContain("git stash");
    expect(gitIn(repo, "branch", "--show-current")).toBe("main");
    expect(gitIn(repo, "status", "--porcelain")).toBe("M a.txt");
  });

  it("uso incorrecto o fuera de un repo: exit 1 sin tocar nada", () => {
    expect(run([]).code).toBe(1);
    expect(run(["--help"]).code).toBe(0);
    const outside = run(["7"], { cwd: tmpdir() });
    expect(outside.code).toBe(1);
    expect(outside.err).toContain("no estoy dentro de un repo git");
  });
});

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { resolveBash } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { DEFAULT_DEADLINE_ALL_S, DEFAULT_DEADLINE_S, gateDeadlineS } from "../core/scripts/harness-gate-runner.mjs";

// GOZS-1808: una rama de arnés (`all_on_branch`) corre todos los proyectos y con HARNESS_GATE_SLOTS=2 pasaba de
// 560 s (6 de 20 corridas cortadas con 124 en gate-runs.jsonl). Su plazo escala; el de producto no cambia.

const here = path.dirname(fileURLToPath(import.meta.url));
const gateScript = path.resolve(here, "..", "core", "scripts", "harness-gate.sh").replace(/\\/g, "/");

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const GATE_PROJECTS = {
  always: ["unit"],
  on_paths: { harness: ["harness-kit/"] },
  all_on_branch: "^[a-z]+/\\d+-harness-",
};

function gateRepo(branch: string, gate: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "gozs1808-gate-"));
  tempDirs.push(dir);
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(
    path.join(dir, "harness", "project.json"),
    JSON.stringify({ name: "t", runtimes: [], issue_prefix: "PROJ", gate, gate_projects: GATE_PROJECTS }),
  );
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n.ran-*\n");
  // El gate exige la lección del issue de la rama (PROJ-1808).
  mkdirSync(path.join(dir, "harness", "experience"));
  writeFileSync(path.join(dir, "harness", "experience", "PROJ-1808.jsonl"), JSON.stringify({ task: "PROJ-1808", lesson: "plazo" }) + "\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  git(["checkout", "-b", branch]);
  return dir;
}

function runGate(dir: string, extraEnv: Record<string, string>) {
  const env: Record<string, string | undefined> = { ...process.env };
  // El host puede definir slots, plazos o una cola compartida: este gate solo usa los de su repo temporal.
  for (const k of ["HARNESS_GATE_LOCK_DIR", "HARNESS_GATE_DEADLINE_S", "HARNESS_GATE_DEADLINE_ALL_S", "HARNESS_GATE_ALL"]) delete env[k];
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  const res = spawnSync(resolveBash(), [gateScript], {
    cwd: dir,
    encoding: "utf8",
    env: { ...env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, HARNESS_GATE_SLOTS: "2", ...extraEnv },
  });
  const runs = readFileSync(path.join(telemetryDir, "gate-runs.jsonl"), "utf8").trim().split("\n");
  return { code: res.status ?? 1, out: (res.stdout || "") + (res.stderr || ""), row: JSON.parse(runs[runs.length - 1]) };
}

// Una etapa de 4 s: pasa con un plazo de 8 s y se corta con uno de 2 s.
const SLOW_GATE = `node -e "setTimeout(()=>{},4000)" && node -e "require('fs').writeFileSync('.ran-ok','x')"`;

describe("GOZS-1808: plazo del gate en las ramas que corren todos los proyectos", () => {
  it("GIVEN el entorno sin plazos THEN producto queda en 560 s y una rama de arnés en 900 s", () => {
    expect(DEFAULT_DEADLINE_S).toBe(560);
    expect(DEFAULT_DEADLINE_ALL_S).toBe(900);
    expect(gateDeadlineS({ why: "diff", env: {} })).toBe(560);
    expect(gateDeadlineS({ why: "no-diff", env: {} })).toBe(560);
    expect(gateDeadlineS({ why: "all-flag", env: {} })).toBe(560);
    expect(gateDeadlineS({ why: "all-branch", env: {} })).toBe(900);
  });

  it("GIVEN plazos en el entorno THEN la rama de arnés nunca queda por debajo del plazo base y 0 sigue siendo sin plazo", () => {
    expect(gateDeadlineS({ why: "diff", env: { HARNESS_GATE_DEADLINE_ALL_S: "1200" } })).toBe(560);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_ALL_S: "1200" } })).toBe(1200);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_S: "1000" } })).toBe(1000);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_S: "0" } })).toBe(0);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_ALL_S: "x" } })).toBe(900);
  });

  it("GIVEN una rama *-harness-* con slots 2 y un gate más largo que el plazo base WHEN corre el gate THEN no sale con 124", () => {
    const dir = gateRepo("chore/1808-harness-plazo", SLOW_GATE);
    const res = runGate(dir, { HARNESS_GATE_DEADLINE_S: "2", HARNESS_GATE_DEADLINE_ALL_S: "8" });
    expect(res.code, res.out).toBe(0);
    expect(existsSync(path.join(dir, ".ran-ok"))).toBe(true);
    expect(res.row).toMatchObject({ ok: true, exit_code: 0, slots: 2, projects_why: "all-branch" });
  });

  it("GIVEN una rama de producto con el mismo gate WHEN corre THEN mantiene el plazo base y sale con 124", () => {
    const dir = gateRepo("feat/1808-producto", SLOW_GATE);
    const res = runGate(dir, { HARNESS_GATE_DEADLINE_S: "2", HARNESS_GATE_DEADLINE_ALL_S: "8" });
    expect(res.code).toBe(124);
    expect(res.out).toContain("Plazo de 2 s agotado");
    expect(existsSync(path.join(dir, ".ran-ok"))).toBe(false);
    expect(res.row).toMatchObject({ ok: false, exit_code: 124, slots: 2, infra: "deadline" });
    expect(res.row.projects_why).not.toBe("all-branch");
  });
});

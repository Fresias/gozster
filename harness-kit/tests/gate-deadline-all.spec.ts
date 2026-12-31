import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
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
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  const gateEnv: NodeJS.ProcessEnv = { ...process.env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, HARNESS_GATE_SLOTS: "2" };
  // El host puede definir plazos o una cola compartida: este gate solo usa los de su repo temporal.
  for (const k of ["HARNESS_GATE_LOCK_DIR", "HARNESS_GATE_DEADLINE_S", "HARNESS_GATE_DEADLINE_ALL_S", "HARNESS_GATE_ALL"]) delete gateEnv[k];
  Object.assign(gateEnv, extraEnv);
  const res = spawnSync(resolveBash(), [gateScript], { cwd: dir, encoding: "utf8", env: gateEnv });
  const runs = readFileSync(path.join(telemetryDir, "gate-runs.jsonl"), "utf8").trim().split("\n");
  return { code: res.status ?? 1, out: (res.stdout || "") + (res.stderr || ""), row: JSON.parse(runs.at(-1) ?? "{}") };
}

// Una etapa de 4 s: pasa con un plazo de 8 s y se corta con uno de 2 s.
const SLOW_GATE = `node -e "setTimeout(()=>{},4000)" && node -e "require('fs').writeFileSync('.ran-ok','x')"`;

describe("GOZS-1808: plazo del gate en las ramas que corren todos los proyectos", () => {
  it("GIVEN el entorno sin plazos THEN producto queda en 560 s y una rama de arnés en 1200 s", () => {
    expect(DEFAULT_DEADLINE_S).toBe(560);
    expect(DEFAULT_DEADLINE_ALL_S).toBe(1200);
    expect(gateDeadlineS({ why: "diff", env: {} })).toBe(560);
    expect(gateDeadlineS({ why: "no-diff", env: {} })).toBe(560);
    expect(gateDeadlineS({ why: "all-flag", env: {} })).toBe(560);
    expect(gateDeadlineS({ why: "all-branch", env: {} })).toBe(1200);
  });

  it("GIVEN plazos en el entorno THEN la rama de arnés nunca queda por debajo del plazo base y 0 sigue siendo sin plazo", () => {
    expect(gateDeadlineS({ why: "diff", env: { HARNESS_GATE_DEADLINE_ALL_S: "1500" } })).toBe(560);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_ALL_S: "1500" } })).toBe(1500);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_S: "1600" } })).toBe(1600);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_S: "0" } })).toBe(0);
    expect(gateDeadlineS({ why: "all-branch", env: { HARNESS_GATE_DEADLINE_ALL_S: "x" } })).toBe(1200);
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

// GOZS-1808 (decisión PM tras dos 124 con otro gate en paralelo): la rama de arnés además corre sola.
describe("GOZS-1808: gate exclusivo en las ramas que corren todos los proyectos", () => {
  const FAST_GATE = `node -e "require('fs').writeFileSync('.ran-ok','x')"`;

  /** Cola con el turno 1 tomado por un gate vivo (este proceso, latido fresco). */
  function busyLock() {
    const lock = mkdtempSync(path.join(tmpdir(), "gozs1808-lock-"));
    tempDirs.push(lock);
    const slotDir = path.join(lock, "gate-slot-1");
    mkdirSync(slotDir);
    const now = Date.now();
    const owner = { pid: process.pid, host: hostname(), started: now, heartbeat: now, branch: "feat/9-otro", token: "otro-gate" };
    writeFileSync(path.join(slotDir, "owner.json"), JSON.stringify(owner) + "\n");
    return lock;
  }

  it("GIVEN una rama *-harness-* y otro gate en curso WHEN corre el gate THEN espera a que termine y no corre en paralelo", () => {
    const dir = gateRepo("chore/1808-harness-solo", FAST_GATE);
    const lock = busyLock();
    const res = runGate(dir, { HARNESS_GATE_LOCK_DIR: lock, HARNESS_GATE_WAIT_S: "2" });
    expect(res.code, res.out).toBe(75);
    expect(res.out).toContain("rama de arnés: corre sola");
    expect(res.out).toContain("feat/9-otro");
    expect(existsSync(path.join(dir, ".ran-ok"))).toBe(false);
    expect(res.row).toMatchObject({ exit_code: 75, slots: 2, infra: "lock", projects_why: "all-branch" });
    // Devolvió el turno 0 que retuvo mientras esperaba; el del otro gate sigue.
    expect(existsSync(path.join(lock, "gate-slot-0"))).toBe(false);
    expect(existsSync(path.join(lock, "gate-slot-1"))).toBe(true);
  });

  it("QA GOZS-1808: GIVEN otro gate que libera durante la espera y espera + etapas > plazo WHEN corre la rama de arnés THEN llega a veredicto (0), no 124", () => {
    const dir = gateRepo("chore/1808-harness-espera", SLOW_GATE);
    const lock = busyLock();
    // El "otro gate" termina 5 s después de que la rama de arnés empieza a esperar (marca `waiting-*` de la cola):
    // un proceso aparte borra su turno, porque el gate de prueba bloquea este proceso.
    const lockPath = lock.replace(/\\/g, "/");
    const releaser = spawn(
      process.execPath,
      [
        "-e",
        `const fs=require('fs'),p=require('path'),d=${JSON.stringify(lockPath)},t0=Date.now();` +
          `const look=setInterval(()=>{` +
          `if(fs.readdirSync(d).some(f=>f.startsWith('waiting-'))){clearInterval(look);` +
          `setTimeout(()=>fs.rmSync(p.join(d,'gate-slot-1'),{recursive:true,force:true}),5000);}` +
          `else if(Date.now()-t0>120000)clearInterval(look);},100);`,
      ],
      { stdio: "ignore" },
    );
    try {
      // Plazo all 8 s y etapa de 4 s: ~5 s de espera + 4 s de etapa = ~9 s. Contando la espera, sería 124.
      const res = runGate(dir, { HARNESS_GATE_LOCK_DIR: lock, HARNESS_GATE_WAIT_S: "30", HARNESS_GATE_DEADLINE_S: "2", HARNESS_GATE_DEADLINE_ALL_S: "8" });
      expect(res.code, res.out).toBe(0);
      expect(existsSync(path.join(dir, ".ran-ok"))).toBe(true);
      expect(res.row.lock_wait_ms).toBeGreaterThan(4000);
      expect(res.row).toMatchObject({ ok: true, exit_code: 0, slots: 2, projects_why: "all-branch" });
      expect(res.row.infra ?? null).toBeNull();
    } finally {
      releaser.kill();
    }
  });

  it("GIVEN una rama *-harness-* con la cola libre WHEN corre el gate THEN toma los dos turnos, corre solo y los libera", () => {
    const dir = gateRepo("chore/1808-harness-libre", FAST_GATE);
    const lock = mkdtempSync(path.join(tmpdir(), "gozs1808-lock-"));
    tempDirs.push(lock);
    const res = runGate(dir, { HARNESS_GATE_LOCK_DIR: lock });
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain("tomé los 2 turnos");
    expect(res.row).toMatchObject({ ok: true, slots: 2, holders_at_start: 0, projects_why: "all-branch" });
    expect(readdirSync(lock).filter((f) => f.startsWith("gate-slot-"))).toEqual([]);
  });

  it("GIVEN una rama de producto y otro gate en curso WHEN corre el gate THEN entra en el turno libre, como antes", () => {
    const dir = gateRepo("feat/1808-producto-cola", FAST_GATE);
    const lock = busyLock();
    const res = runGate(dir, { HARNESS_GATE_LOCK_DIR: lock, HARNESS_GATE_WAIT_S: "2" });
    expect(res.code, res.out).toBe(0);
    expect(res.out).not.toContain("corre sola");
    expect(existsSync(path.join(dir, ".ran-ok"))).toBe(true);
    expect(res.row).toMatchObject({ ok: true, slots: 2, holders_at_start: 1 });
    expect(res.row.projects_why).not.toBe("all-branch");
  });
});

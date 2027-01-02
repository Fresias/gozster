import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { resolveBash } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { main as runnerMain } from "../core/scripts/harness-gate-runner.mjs";

// Gate por etapas con sello veraz, log a archivo y cola de K=2 (L-004, PR 1).
// Este spec no importa módulos nuevos: sobre la base falla por aserción (es el spec trampa del probe).

const here = path.dirname(fileURLToPath(import.meta.url));
const gateScript = path.resolve(here, "..", "core", "scripts", "harness-gate.sh").replace(/\\/g, "/");

const tempDirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const touch = (file: string) => `node -e "require('fs').writeFileSync('${file}','x')"`;

function gateRepo(gate: string, extra: Record<string, unknown> = {}) {
  const dir = temp("l004-gate-");
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ name: "t", runtimes: [], issue_prefix: "PROJ", gate, ...extra }));
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n.ran-*\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  git(["checkout", "-b", "feature/test-gate"]);
  return dir;
}

function runGate(dir: string, extraEnv: Record<string, string> = {}) {
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  // Auditoría L-004: la cola de cada gate de prueba es la de su repo temporal. Si HARNESS_GATE_LOCK_DIR viene
  // del entorno (un host que comparte la cola entre checkouts), estos gates competirían con los reales y entre sí.
  const baseEnv = { ...process.env };
  delete baseEnv.HARNESS_GATE_LOCK_DIR;
  // GOZS-1805: el host define HARNESS_GATE_SLOTS=2 (GOZS-1800); los casos que no la pasan miden el valor por defecto.
  delete baseEnv.HARNESS_GATE_SLOTS;
  const gateEnv = { ...baseEnv, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, ...extraEnv };
  const started = Date.now();
  const res = spawnSync(resolveBash(), [gateScript], { cwd: dir, encoding: "utf8", env: gateEnv });
  return { code: res.status ?? 1, out: (res.stdout || "") + (res.stderr || ""), ms: Date.now() - started, telemetryDir };
}

const readRuns = (telemetryDir: string) =>
  readFileSync(path.join(telemetryDir, "gate-runs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

describe("L-004 PR 1: el gate corre por etapas y el sello sigue siendo veraz", () => {
  const gate = `${touch(".ran-a")} && ${touch(".ran-b")}`;

  it("GIVEN un gate `a && b` verde THEN el sello conserva gate === project.gate y suma run_id y tiempos por etapa", () => {
    const dir = gateRepo(gate);
    const res = runGate(dir);
    expect(res.code, res.out).toBe(0);
    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.gate).toBe(gate);
    expect(seal.run_id).toMatch(/^\d{8}T\d{6}Z-[a-f0-9]{8}-\d+$/);
    expect(seal.branch).toBe("feature/test-gate");
    expect(Object.keys(seal.gate_stages_ms)).toHaveLength(2);
    for (const ms of Object.values(seal.gate_stages_ms)) expect(ms).toBeGreaterThanOrEqual(0);
    expect(typeof seal.lock_wait_ms).toBe("number");
    expect(existsSync(path.join(dir, ".ran-a")) && existsSync(path.join(dir, ".ran-b"))).toBe(true);
    // El sello sigue verificando contra HEAD + árbol.
    const verify = spawnSync(resolveBash(), [gateScript, "--verify"], { cwd: dir, encoding: "utf8", env: { ...process.env } });
    expect(verify.status).toBe(0);
  });

  it("GOZS-1833 (G3): GIVEN un diff que no toca las rutas de build THEN el sello dice stages_skipped y sigue verificando", () => {
    const dir = gateRepo("npm run build && " + touch(".ran-b"), {
      gate_stage_paths: { build: { paths: ["src/"] } },
    });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "t", private: true, scripts: { build: touch(".ran-a") } }));
    const res = runGate(dir);
    expect(res.code, res.out).toBe(0);
    expect(existsSync(path.join(dir, ".ran-a"))).toBe(false);
    expect(existsSync(path.join(dir, ".ran-b"))).toBe(true);
    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(seal.stages_skipped).toEqual(["build"]);
    expect(Object.keys(seal.gate_stages_ms)).toHaveLength(1);
    const verify = spawnSync(resolveBash(), [gateScript, "--verify"], { cwd: dir, encoding: "utf8", env: { ...process.env } });
    expect(verify.status).toBe(0);
  });

  it("GIVEN un gate verde THEN queda una fila en gate-runs.jsonl y el log completo en gate-logs/", () => {
    const dir = gateRepo(gate);
    const res = runGate(dir);
    expect(res.code, res.out).toBe(0);
    const [row] = readRuns(res.telemetryDir);
    expect(row).toMatchObject({ v: 1, ok: true, failed_stage: null, exit_code: 0, branch: "feature/test-gate", slots: 1 });
    expect(Object.keys(row.stages_ms)).toHaveLength(2);
    expect(row.log_path).toMatch(/^gate-logs\/.+\.log$/);
    const log = readFileSync(path.join(res.telemetryDir, row.log_path), "utf8");
    expect(log).toContain("===== etapa");
    expect(row.error_excerpt).toBeUndefined();
  });

  it("GIVEN la segunda etapa en rojo THEN corta ahí, muestra un extracto acotado con la ruta del log y no sella", () => {
    const noisy = `node -e "for(let i=0;i<400;i++)console.log('ruido '+i);console.error('FAIL src/x.spec.ts > caso');process.exitCode=3"`;
    const dir = gateRepo(`${touch(".ran-a")} && ${noisy} && ${touch(".ran-c")}`);
    const res = runGate(dir);
    expect(res.code).toBe(3);
    expect(existsSync(path.join(dir, ".ran-a"))).toBe(true);
    expect(existsSync(path.join(dir, ".ran-c"))).toBe(false);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
    expect(res.out).toContain("FALLÓ (exit 3");
    expect(res.out).toContain("FAIL src/x.spec.ts > caso");
    expect(res.out).toMatch(/Salida completa de la etapa: .+gate-logs\/.+\.log/);
    // 400 líneas de ruido no llegan a la terminal: entra en la cola de 40 líneas de harness-ship.
    expect(res.out.split("\n").length).toBeLessThan(40);
    const [row] = readRuns(res.telemetryDir);
    expect(row).toMatchObject({ ok: false, exit_code: 3 });
    expect(Object.keys(row.stages_ms)).toHaveLength(2);
    const log = readFileSync(path.join(res.telemetryDir, row.log_path), "utf8");
    expect(log).toContain("ruido 399");
    const last = JSON.parse(readFileSync(path.join(dir, ".harness", "last-gate.json"), "utf8"));
    expect(last.ok).toBe(false);
    expect(last.error_excerpt).toContain("FAIL src/x.spec.ts > caso");
  });

  it("GIVEN un gate que no se puede partir (usa `;`) THEN corre entero como una sola etapa", () => {
    const dir = gateRepo(`${touch(".ran-a")}; ${touch(".ran-b")}`);
    const res = runGate(dir);
    expect(res.code, res.out).toBe(0);
    const seal = JSON.parse(readFileSync(path.join(dir, ".harness", "complete.json"), "utf8"));
    expect(Object.keys(seal.gate_stages_ms)).toHaveLength(1);
    expect(existsSync(path.join(dir, ".ran-b"))).toBe(true);
  });
});

describe("L-004 PR 1: cola de gates (K=2) con espera acotada y salida limpia", () => {
  const occupy = (lockDir: string, slot: number, pid: number) => {
    const slotDir = path.join(lockDir, `gate-slot-${slot}`);
    mkdirSync(slotDir, { recursive: true });
    const hostname = execFileSync("node", ["-e", "process.stdout.write(require('os').hostname())"], { encoding: "utf8" });
    writeFileSync(
      path.join(slotDir, "owner.json"),
      JSON.stringify({ pid, host: hostname, started: Date.now(), heartbeat: Date.now(), branch: `fix/${slot}-otro`, token: "otro" }),
    );
  };

  it("GIVEN 2 gates vivos WHEN llega un tercero THEN espera lo configurado, sale con 75 sin correr nada y lo deja registrado", () => {
    const dir = gateRepo(touch(".ran-a"));
    const lockDir = path.join(dir, ".git", "harness", "locks");
    occupy(lockDir, 0, process.pid);
    occupy(lockDir, 1, process.pid);
    const res = runGate(dir, { HARNESS_GATE_WAIT_S: "1" });
    expect(res.code).toBe(75);
    expect(res.out).toContain("Sin turno");
    expect(res.out).toContain("no hubo turno: reintentá más tarde, no cambies código");
    expect(res.out).toContain("El gate NO corrió");
    expect(existsSync(path.join(dir, ".ran-a"))).toBe(false);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
    const [row] = readRuns(res.telemetryDir);
    expect(row).toMatchObject({ ok: false, failed_stage: "lock", exit_code: 75 });
    expect(row.lock_wait_ms).toBeGreaterThanOrEqual(900);
    // Los turnos ajenos siguen en su lugar.
    expect(readdirSync(lockDir).filter((f) => f.startsWith("gate-slot-")).sort()).toEqual(["gate-slot-0", "gate-slot-1"]);
  });

  it("GOZS-1624: GIVEN HARNESS_GATE_WAIT_S sin definir WHEN un gate espera turno THEN espera como máximo 90 s en una rama de producto (GOZS-1897; antes 240 s) y sale con 75", async () => {
    const dir = gateRepo(touch(".ran-a"));
    const lockDir = path.join(dir, ".git", "harness", "locks");
    occupy(lockDir, 0, process.pid);
    occupy(lockDir, 1, process.pid);
    const saved = { ...process.env };
    delete process.env.HARNESS_GATE_WAIT_S;
    delete process.env.HARNESS_GATE_SLOTS;
    process.env.HARNESS_GATE_LOCK_DIR = lockDir;
    process.env.HARNESS_TELEMETRY = "0";
    // Reloj falso: cada sleep adelanta el tiempo y los dueños de los turnos siguen latiendo.
    let t = Date.now();
    const beat = () => {
      for (const i of [0, 1]) {
        const file = path.join(lockDir, `gate-slot-${i}`, "owner.json");
        writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), heartbeat: t }));
      }
    };
    const out: string[] = [];
    let code: number;
    try {
      code = await runnerMain(["--repo", dir], {
        now: () => t,
        sleep: async (ms: number) => {
          t += ms;
          beat();
        },
        log: (s: string) => out.push(s),
        err: (s: string) => out.push(s),
      });
    } finally {
      process.env = saved;
    }
    const text = out.join("\n");
    expect(code).toBe(75);
    expect(text).toContain("espero turno hasta 90 s");
    // L-005: el mensaje de espera dice quién tiene el turno.
    expect(text).toContain("El turno lo tiene fix/0-otro (pid ");
    expect(text).toContain("no hubo turno: reintentá más tarde, no cambies código");
    const last = JSON.parse(readFileSync(path.join(dir, ".harness", "last-gate.json"), "utf8"));
    expect(last).toMatchObject({ ok: false, failed_stage: "lock", exit_code: 75 });
    expect(last.lock_wait_ms).toBeGreaterThanOrEqual(90_000);
    expect(last.lock_wait_ms).toBeLessThan(91_000);
    expect(existsSync(path.join(dir, ".ran-a"))).toBe(false);
  });

  it("GIVEN un turno de un proceso muerto THEN lo recupera y corre; al terminar libera su turno", () => {
    const dir = gateRepo(touch(".ran-a"));
    const lockDir = path.join(dir, ".git", "harness", "locks");
    occupy(lockDir, 0, process.pid);
    occupy(lockDir, 1, 2 ** 22 + 12345); // pid que no existe
    // L-005: por defecto hay un solo turno; este caso necesita dos (uno vivo y uno muerto).
    const res = runGate(dir, { HARNESS_GATE_WAIT_S: "5", HARNESS_GATE_SLOTS: "2" });
    expect(res.code, res.out).toBe(0);
    expect(existsSync(path.join(dir, ".ran-a"))).toBe(true);
    expect(readdirSync(lockDir).filter((f) => f.startsWith("gate-slot-"))).toEqual(["gate-slot-0"]);
  });

  it("GIVEN HARNESS_GATE_SLOTS=0 THEN no hay cola: corre aunque los turnos estén tomados", () => {
    const dir = gateRepo(touch(".ran-a"));
    const lockDir = path.join(dir, ".git", "harness", "locks");
    occupy(lockDir, 0, process.pid);
    occupy(lockDir, 1, process.pid);
    const res = runGate(dir, { HARNESS_GATE_SLOTS: "0" });
    expect(res.code, res.out).toBe(0);
    expect(existsSync(path.join(dir, ".ran-a"))).toBe(true);
  });

  it("GIVEN una etapa que excede el plazo THEN la corta, sale con 124, libera el turno y no sella", () => {
    const dir = gateRepo(`node -e "setTimeout(()=>{},15000)" && ${touch(".ran-b")}`);
    const res = runGate(dir, { HARNESS_GATE_DEADLINE_S: "2" });
    expect(res.code).toBe(124);
    expect(res.ms).toBeLessThan(30_000);
    expect(res.out).toContain("Plazo de 2 s agotado");
    expect(res.out).toContain("se cortó por plazo, sin veredicto: reintentá, no cambies código");
    expect(existsSync(path.join(dir, ".ran-b"))).toBe(false);
    expect(existsSync(path.join(dir, ".harness", "complete.json"))).toBe(false);
    const lockDir = path.join(dir, ".git", "harness", "locks");
    expect(readdirSync(lockDir).filter((f) => f.startsWith("gate-slot-"))).toEqual([]);
  });
});

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { resolveBash } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { preflightChecks } from "../core/scripts/harness-gate-runner.mjs";

// L-005 (4): los chequeos rápidos corren antes de commitear la lección y de pedir turno. Uno que falla sale
// rápido, deja su fila preflight:<nombre>, dice que no cuenta como intento y no sella.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const gateScript = path.resolve(here, "..", "core", "scripts", "harness-gate.sh").replace(/\\/g, "/");
const realChecks = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8")).gate_preflight;

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const diffOf = (...files: [string, string][]) => ({ ok: true, files: files.map(([status, file]) => ({ status, path: file })) });

describe("L-005: chequeos rápidos declarados en harness/project.json (gate_preflight)", () => {
  it("el spec de deuda visual corre para diffs que AGREGAN archivos de Studio", () => {
    expect(realChecks).toHaveLength(1);
    expect(realChecks[0]).toMatchObject({ name: "deuda-visual", on: "added" });
    expect(realChecks[0].cmd).toContain("src/__tests__/studio-v3-deuda-visual.spec.ts");
    expect(existsSync(path.join(repoRoot, "src", "__tests__", "studio-v3-deuda-visual.spec.ts"))).toBe(true);
    const added = preflightChecks(realChecks, diffOf(["A", "src/components/coach/studio/PanelNuevo.tsx"], ["M", "src/lib/x.ts"]));
    expect(added).toMatchObject([{ name: "deuda-visual", matched: ["src/components/coach/studio/PanelNuevo.tsx"], timeoutS: 120 }]);
    expect(preflightChecks(realChecks, diffOf(["A", "src/app/(coach)/studio/planes/page.tsx"]))).toHaveLength(1);
  });

  it("no corre si el diff solo modifica archivos de Studio o agrega archivos en otro lado", () => {
    expect(preflightChecks(realChecks, diffOf(["M", "src/components/coach/studio/Panel.tsx"]))).toEqual([]);
    expect(preflightChecks(realChecks, diffOf(["A", "src/components/athlete/Nuevo.tsx"], ["D", "src/components/coach/Viejo.tsx"]))).toEqual([]);
  });

  it("sin diff calculable corre igual (es rápido), y las entradas mal formadas se ignoran", () => {
    expect(preflightChecks(realChecks, { ok: false, files: [] })).toMatchObject([{ name: "deuda-visual", matched: [] }]);
    const bad = [{ name: "Con Espacios", paths: ["a/"], cmd: "x" }, { name: "sin-cmd", paths: ["a/"] }, { name: "sin-rutas", cmd: "x" }, null];
    expect(preflightChecks(bad, { ok: false, files: [] })).toEqual([]);
    expect(preflightChecks([{ name: "todo", paths: ["src/"], cmd: "x" }], diffOf(["M", "src/a.ts"]))).toMatchObject([{ name: "todo", matched: ["src/a.ts"] }]);
  });
});

/** Temp repo with one declared quick check (`chequeo`, for files added under src/nuevo/) and a gate that leaves `.ran`. */
function repo(branch: string, checkCmd: string) {
  const dir = mkdtempSync(path.join(tmpdir(), "preflight-"));
  tempDirs.push(dir);
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(
    path.join(dir, "harness", "project.json"),
    JSON.stringify({
      name: "t",
      runtimes: [],
      issue_prefix: "PROJ",
      gate: `node -e "require('fs').writeFileSync('.ran','x')"`,
      gate_preflight: [{ name: "chequeo", on: "added", paths: ["src/nuevo/"], cmd: checkCmd }],
    }),
  );
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n.ran\n.chequeo\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  git(["checkout", "-b", branch]);
  const commit = (file: string, content = "export const x = 1;\n") => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
    git(["add", "."]);
    git(["commit", "-m", `agrega ${file}`]);
  };
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  const lockDir = path.join(dir, ".git", "harness", "locks");
  const gate = (args: string[] = [], env: Record<string, string> = {}) => {
    // `undefined` quita la variable del proceso hijo: nada de esto se hereda del entorno de quien corre los tests.
    const unset = Object.fromEntries(["HARNESS_GATE_PREFLIGHT", "HARNESS_GATE_PREFLIGHT_DONE", "HARNESS_GATE_LOCK_DIR", "HARNESS_GATE_SLOTS", "HARNESS_BASE_REF"].map((key) => [key, undefined]));
    const started = Date.now();
    const res = spawnSync(resolveBash(), [gateScript, ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, ...unset, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, ...env },
    });
    const file = path.join(telemetryDir, "gate-runs.jsonl");
    const rows = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
    return { code: res.status ?? -1, out: (res.stdout || "") + (res.stderr || ""), rows, ms: Date.now() - started };
  };
  /** Another gate holds the only turn: a pre-flight must not wait for it. */
  const occupyTurn = () => {
    const slotDir = path.join(lockDir, "gate-slot-0");
    mkdirSync(slotDir, { recursive: true });
    writeFileSync(path.join(slotDir, "owner.json"), JSON.stringify({ pid: process.pid, host: hostname(), started: Date.now(), heartbeat: Date.now(), branch: "fix/0-otro", token: "otro" }));
  };
  return { dir, git, commit, gate, occupyTurn };
}

const FAILS = `node -e "console.error('deuda: PanelNuevo.tsx supera su base'); process.exit(3)"`;
const PASSES = `node -e "require('fs').writeFileSync('.chequeo','x')"`;

describe("L-005: harness-gate.sh --preflight (lo que harness-ship corre antes de la lección y del turno)", () => {
  it("GIVEN un chequeo declarado que falla THEN sale rápido con 1, deja preflight:<nombre>, dice que NO cuenta como intento y no pide lección, turno ni sello", () => {
    const r = repo("feat/7-algo", FAILS);
    r.commit("src/nuevo/Panel.tsx");
    r.occupyTurn();
    const res = r.gate(["--preflight", "--base", "origin/main"], { HARNESS_GATE_TRIGGER: "ship", HARNESS_SHIP_ID: "ship-1" });
    expect(res.code, res.out).toBe(1);
    expect(res.out).toContain("deuda: PanelNuevo.tsx supera su base");
    expect(res.out).toContain("PRE-FLIGHT chequeo FALLÓ (exit 3");
    expect(res.out).toContain("NO cuenta como intento de gate");
    expect(res.out).not.toContain("missing lesson");
    expect(res.out).not.toContain("espero turno");
    expect(res.rows).toHaveLength(1);
    expect(res.rows[0]).toMatchObject({ ok: false, failed_stage: "preflight:chequeo", exit_code: 3, branch: "feat/7-algo", issue: "PROJ-7", trigger: "ship", ship_id: "ship-1", stages_ms: {} });
    expect(existsSync(path.join(r.dir, ".ran"))).toBe(false);
    expect(existsSync(path.join(r.dir, ".harness", "complete.json"))).toBe(false);
    expect(existsSync(path.join(r.dir, "harness", "experience"))).toBe(false);
    // Mucho menos que la espera de turno (240 s): no hizo cola.
    expect(res.ms).toBeLessThan(60_000);
  });

  it("GIVEN un chequeo declarado que pasa THEN sale 0 sin sello, sin correr las etapas y sin filas", () => {
    const r = repo("feat/7-algo", PASSES);
    r.commit("src/nuevo/Panel.tsx");
    const res = r.gate(["--preflight", "--base", "origin/main"]);
    expect(res.code, res.out).toBe(0);
    expect(res.out).toContain("Pre-flight chequeo (1 archivo(s): src/nuevo/Panel.tsx)");
    expect(res.out).toContain("Pre-flight OK");
    expect(existsSync(path.join(r.dir, ".chequeo"))).toBe(true);
    expect(existsSync(path.join(r.dir, ".ran"))).toBe(false);
    expect(existsSync(path.join(r.dir, ".harness", "complete.json"))).toBe(false);
    expect(res.rows).toEqual([]);
  });

  it("GIVEN un diff que no agrega archivos en las rutas del chequeo THEN el chequeo no corre", () => {
    const r = repo("feat/7-algo", FAILS);
    r.commit("src/otro/Panel.tsx");
    const res = r.gate(["--preflight", "--base", "origin/main"]);
    expect(res.code, res.out).toBe(0);
    expect(res.out).not.toContain("Pre-flight chequeo");
  });

  it("GIVEN un test saltado con .skip THEN corta en claim-check con su fila y el aviso de que no cuenta como intento", () => {
    const r = repo("feat/7-algo", PASSES);
    r.commit("src/a.spec.ts", 'import { it } from "vitest";\nit.skip("pendiente", () => {});\n');
    const res = r.gate(["--preflight", "--base", "origin/main"]);
    expect(res.code, res.out).toBe(1);
    expect(res.out).toContain("Claim check failed before sealing");
    expect(res.out).toContain("PRE-FLIGHT claim-check FALLÓ");
    expect(res.out).toContain("NO cuenta como intento de gate");
    expect(res.rows.map((row) => row.failed_stage)).toEqual(["preflight:claim-check"]);
    expect(existsSync(path.join(r.dir, ".chequeo"))).toBe(false);
  });
});

describe("L-005: el gate completo también corre los chequeos declarados antes de pedir turno", () => {
  it("GIVEN un chequeo que falla THEN el gate corta antes de las etapas con preflight:<nombre>", () => {
    const r = repo("feature/sin-issue", FAILS);
    r.commit("src/nuevo/Panel.tsx");
    r.occupyTurn();
    const res = r.gate();
    expect(res.code, res.out).toBe(1);
    expect(res.out).toContain("PRE-FLIGHT chequeo FALLÓ");
    expect(res.out).not.toContain("espero turno");
    expect(res.rows.map((row) => row.failed_stage)).toEqual(["preflight:chequeo"]);
    expect(existsSync(path.join(r.dir, ".ran"))).toBe(false);
    expect(existsSync(path.join(r.dir, ".harness", "complete.json"))).toBe(false);
  });

  it("GIVEN HARNESS_GATE_PREFLIGHT_DONE=1 (harness-ship ya los corrió) o HARNESS_GATE_PREFLIGHT=0 (apagado) THEN no se repiten y el gate sella", () => {
    const switches: Record<string, string>[] = [{ HARNESS_GATE_PREFLIGHT_DONE: "1" }, { HARNESS_GATE_PREFLIGHT: "0" }];
    for (const env of switches) {
      const r = repo("feature/sin-issue", FAILS);
      r.commit("src/nuevo/Panel.tsx");
      const res = r.gate([], { ...env, HARNESS_GATE_SLOTS: "0" });
      expect(res.code, res.out).toBe(0);
      expect(res.out).not.toContain("PRE-FLIGHT");
      expect(existsSync(path.join(r.dir, ".ran"))).toBe(true);
      expect(existsSync(path.join(r.dir, ".harness", "complete.json"))).toBe(true);
    }
  });

  it("GIVEN un chequeo que pasa THEN corre una vez antes de las etapas y el gate sella", () => {
    const r = repo("feature/sin-issue", PASSES);
    r.commit("src/nuevo/Panel.tsx");
    const res = r.gate([], { HARNESS_GATE_SLOTS: "0" });
    expect(res.code, res.out).toBe(0);
    expect(res.out.indexOf("pre-flight chequeo: ok")).toBeGreaterThan(-1);
    expect(res.out.indexOf("pre-flight chequeo: ok")).toBeLessThan(res.out.indexOf("Executing project gate"));
    expect(existsSync(path.join(r.dir, ".harness", "complete.json"))).toBe(true);
  });
});

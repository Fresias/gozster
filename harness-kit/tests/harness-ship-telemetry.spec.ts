import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { main } from "../core/scripts/harness-ship.mjs";

// Telemetría v5 (parte 2): una fila en ship-runs.jsonl por cada invocación de harness-ship (también --help y el
// uso incorrecto), con el ordinal de intentos reales por rama y la corrida del gate que produjo.

type Res = { status: number; stdout: string; stderr: string };
const ok = (stdout = ""): Res => ({ status: 0, stdout, stderr: "" });
const BRANCH = "chore/781-harness-ship";
const BODY = "/work/pr-body.md";

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});
function telemetry() {
  const dir = mkdtempSync(path.join(tmpdir(), "ship-tele-"));
  tempDirs.push(dir);
  return dir;
}
const rowsOf = (dir: string) => {
  const file = path.join(dir, "ship-runs.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
};

/** Simulated repo. `gate`: exit code of harness-gate.sh; the simulated gate leaves its gate-runs.jsonl row. */
function fake(telemetryDir: string, over: Partial<{ gate: number; behind: number; dirty: string[]; prs: object[]; otherPrs: object[]; sealed: boolean }> = {}) {
  const st = { sealed: Boolean(over.sealed), prs: over.prs ? [...over.prs] : ([] as object[]), gateRuns: 0 };
  const run = (cmd: string, args: string[], opts: { env?: Record<string, string> } = {}): Res => {
    const script = (args[0] || "").split("/").pop() || "";
    if (cmd === "git") {
      const sub = args[0];
      if (sub === "rev-parse") return ok(`${BRANCH}\n`);
      if (sub === "status") return ok(args.includes("--") ? "" : (over.dirty || []).join("\n"));
      if (sub === "rev-list") return ok(`${over.behind || 0}\n`);
      if (sub === "fetch" || sub === "push") return ok();
    }
    if (script === "harness-gate.sh") {
      if (args.includes("--verify")) return st.sealed ? ok() : { status: 1, stdout: "", stderr: "" };
      if (args.includes("--pr-block")) return ok('<!-- harness-seal: {"head":"a"} -->\nHarness seal: `f` on `a` (gate)\n');
      if (args.includes("--preflight")) return ok("[harness-gate] Pre-flight OK");
      st.gateRuns += 1;
      const code = over.gate || 0;
      appendFileSync(
        path.join(telemetryDir, "gate-runs.jsonl"),
        JSON.stringify({ v: 1, run_id: `run-${st.gateRuns}`, ok: code === 0, exit_code: code, ship_id: opts.env?.HARNESS_SHIP_ID, trigger: opts.env?.HARNESS_GATE_TRIGGER }) + "\n",
      );
      if (code !== 0) return { status: code, stdout: "FAIL x.spec.ts", stderr: "" };
      st.sealed = true;
      return ok("[harness-gate] Sello generado");
    }
    if (cmd === "gh") {
      if (args[1] === "list") return ok(JSON.stringify(args.includes("--head") ? st.prs : over.otherPrs || []));
      if (args[0] === "api") return ok();
      if (args[1] === "create") return ok("https://github.com/acme/app/pull/900\n");
    }
    if (script === "harness-gate-runner.mjs" && args.includes("--record-preflight")) return ok();
    throw new Error(`comando no simulado: ${cmd} ${args.join(" ")}`);
  };
  const files = new Map<string, string>([[BODY, "## Resumen"]]);
  const deps = {
    run,
    repoRoot: "/repo-que-no-existe",
    project: { issue_prefix: "GOZS" },
    bash: "bash",
    scriptsDir: "/kit/scripts",
    readFile: (f: string) => {
      if (!files.has(f)) throw new Error(`ENOENT ${f}`);
      return files.get(f) as string;
    },
    writeFile: (f: string, s: string) => void files.set(f, s),
    exists: (f: string) => files.has(f),
    log: () => {},
    err: () => {},
    telemetryDir,
    env: { HARNESS_SESSION_ID: "sess-ship-1", HARNESS_MODEL: "modelo-x", HARNESS_RUNTIME: "claude-code" },
  };
  return { deps, st };
}
const ARGS = ["--title", "chore(harness): ship", "--body-file", BODY];

describe("telemetría v5: ship-runs.jsonl, una fila por invocación de harness-ship", () => {
  it("--help deja fila `help`, sin contar como intento", async () => {
    const dir = telemetry();
    const res = await main(["--help"], { telemetryDir: dir, repoRoot: "/repo-que-no-existe", log: () => {}, env: {} });
    expect(res.exitCode).toBe(0);
    const rows = rowsOf(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ v: 1, outcome: "help", exit_code: 0, attempt: null, gate_run_id: null, gate: "none", session: "unknown", model: "unknown", branch: "unknown" });
    expect(Date.parse(rows[0].ts)).toBeLessThanOrEqual(Date.now());
    expect(rows[0].total_ms).toBeGreaterThanOrEqual(0);
  });

  it("uso incorrecto (falta --title, argumento desconocido) deja fila `usage` con salida 2", async () => {
    const dir = telemetry();
    const quiet = { telemetryDir: dir, repoRoot: "/repo-que-no-existe", log: () => {}, err: () => {}, env: {} };
    expect((await main(["--body-file", BODY], quiet)).exitCode).toBe(2);
    expect((await main(["--titulo", "x"], quiet)).exitCode).toBe(2);
    expect(rowsOf(dir).map((r) => [r.outcome, r.exit_code, r.attempt])).toEqual([["usage", 2, null], ["usage", 2, null]]);
  });

  it("flujo feliz: `pr-created` con sesión, modelo, rama, issue, intento 1 y la corrida del gate que produjo", async () => {
    const dir = telemetry();
    const { deps } = fake(dir);
    const res = await main(ARGS, deps);
    expect(res).toMatchObject({ exitCode: 0, url: "https://github.com/acme/app/pull/900" });
    const rows = rowsOf(dir);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      outcome: "pr-created",
      exit_code: 0,
      session: "sess-ship-1",
      model: "modelo-x",
      branch: BRANCH,
      issue: "GOZS-781",
      attempt: 1,
      gate: "ran",
      gate_run_id: "run-1",
      step: "pr",
    });
    // El gate recibió el id de esta invocación: así se unen ship-runs y gate-runs.
    const gateRow = JSON.parse(readFileSync(path.join(dir, "gate-runs.jsonl"), "utf8").trim());
    expect(gateRow).toMatchObject({ ship_id: rows[0].ship_id, trigger: "ship" });
  });

  it("`attempt` cuenta los intentos reales de la rama: gate rojo, help en el medio, y después la PR", async () => {
    const dir = telemetry();
    const red = fake(dir, { gate: 1 });
    expect((await main(ARGS, red.deps)).exitCode).toBe(1);
    await main(["--help"], { telemetryDir: dir, repoRoot: "/repo-que-no-existe", log: () => {}, env: {} });
    expect((await main(ARGS, fake(dir).deps)).exitCode).toBe(0);
    expect(rowsOf(dir).map((r) => [r.outcome, r.exit_code, r.attempt, r.gate_run_id])).toEqual([
      ["gate-failed", 1, 1, "run-1"],
      ["help", 0, null, null],
      ["pr-created", 0, 2, "run-1"],
    ]);
  });

  it("cada corte del flujo tiene su outcome y conserva el código de salida de siempre", async () => {
    const cases: [Parameters<typeof fake>[1], string, number, string, (number | null)?][] = [
      [{ gate: 75 }, "no-slot", 75, "ran"],
      [{ gate: 124 }, "deadline", 124, "ran"],
      // L-005: rama atrasada y árbol sucio son pre-flight: no gastaron un gate, no cuentan como intento.
      [{ behind: 3 }, "behind-base", 1, "none", null],
      [{ dirty: [" M src/app.ts"] }, "dirty-tree", 1, "none", null],
      [{ otherPrs: [{ number: 5, headRefName: "feat/781-otra", url: "u", title: "x" }] }, "duplicate-pr", 3, "none"],
      [{ sealed: true, prs: [{ number: 12, url: "https://github.com/acme/app/pull/12" }] }, "pr-updated", 0, "seal-valid"],
    ];
    for (const [over, outcome, code, gate, attempt = 1] of cases) {
      const dir = telemetry();
      const res = await main(ARGS, fake(dir, over).deps);
      expect(res.exitCode, outcome).toBe(code);
      expect(rowsOf(dir), outcome).toHaveLength(1);
      expect(rowsOf(dir)[0], outcome).toMatchObject({ outcome, exit_code: code, gate, attempt });
    }
  });

  it("un corte sin outcome propio (rama mal nombrada) queda como `error` con el paso donde cortó", async () => {
    const dir = telemetry();
    const { deps } = fake(dir);
    const run = (cmd: string, args: string[], opts: object) => (cmd === "git" && args[0] === "rev-parse" ? ok("main\n") : deps.run(cmd, args, opts));
    expect((await main(ARGS, { ...deps, run })).exitCode).toBe(1);
    expect(rowsOf(dir)[0]).toMatchObject({ outcome: "error", exit_code: 1, step: "branch", branch: "main", attempt: 1 });
  });

  it("si no se puede escribir la telemetría, el resultado y el código de salida no cambian", async () => {
    const dir = telemetry();
    mkdirSync(path.join(dir, "ship-runs.jsonl")); // un directorio donde va el archivo: todo append falla
    expect(await main(["--help"], { telemetryDir: dir, log: () => {}, env: {} })).toEqual({ exitCode: 0 });
    // L-005: sin --title el ship mira la rama y .harness/ship.json; el repo simulado evita leer los del repo real.
    expect((await main(["--body-file", BODY], { telemetryDir: dir, repoRoot: "/repo-que-no-existe", err: () => {}, env: {} })).exitCode).toBe(2);
    expect(await main(ARGS, fake(dir).deps)).toMatchObject({ exitCode: 0, url: "https://github.com/acme/app/pull/900" });
    expect((await main(ARGS, fake(dir, { gate: 124 }).deps)).exitCode).toBe(124);
  });

  it("HARNESS_TELEMETRY=0 o una corrida simulada sin telemetryDir: no escribe nada", async () => {
    const dir = telemetry();
    await main(["--help"], { telemetryDir: dir, log: () => {}, env: { HARNESS_TELEMETRY: "0" } });
    expect(rowsOf(dir)).toEqual([]);
    const { deps } = fake(dir);
    const { telemetryDir: _omit, ...withoutDir } = deps;
    expect((await main(ARGS, withoutDir)).exitCode).toBe(0);
    expect(rowsOf(dir)).toEqual([]);
  });
});

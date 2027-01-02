import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { loadShipState, main, retryLine, scheduleRetry, usageError } from "../core/scripts/harness-ship.mjs";
// @ts-expect-error - mjs module
import { parseArgs as retryArgs, retryInstruction, scheduleWakeup, wakeupId } from "../adapters/multica/scripts/multica-retry.mjs";

// L-005 (4, 5 y 6) en harness-ship: pre-flight antes de la lección y del turno, reintento sin argumentos con
// .harness/ship.json y reintento programado por el adaptador del orquestador ante salida 75 o 124.

type Res = { status: number; stdout: string; stderr: string };
const ok = (stdout = ""): Res => ({ status: 0, stdout, stderr: "" });
const BRANCH = "feat/781-panel";
const BODY = "/work/pr-body.md";
const STATE = "/repo/.harness/ship.json";
const SHIP = "node harness-kit/core/scripts/harness-ship.mjs";
const here = path.dirname(fileURLToPath(import.meta.url));
const adaptersDir = path.resolve(here, "..", "adapters");
const retryScript = path.join(adaptersDir, "multica", "scripts", "multica-retry.mjs");

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});
function telemetry() {
  const dir = mkdtempSync(path.join(tmpdir(), "ship-l005-"));
  tempDirs.push(dir);
  return dir;
}
const shipRows = (dir: string) =>
  readFileSync(path.join(dir, "ship-runs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

/** Simulated repo. `gate`: exit codes of the successive gate runs (0 = seals). `retry`: what the adapter answers. */
function fake(
  over: Partial<{
    branch: string;
    gate: number[];
    preflightFails: string;
    prs: { number: number; url: string }[];
    behind: number;
    dirty: string[];
    retry: object | null;
    project: object;
    shipEnv: Record<string, string>;
    telemetryDir: string;
  }> = {},
) {
  const st = {
    head: "aaaaaaa1",
    sealHead: "",
    lessons: [] as string[],
    lessonDirty: false,
    commits: [] as string[],
    prs: over.prs ? [...over.prs] : [],
    gateCodes: [...(over.gate || [0])],
    gateRuns: 0,
    gateEnvs: [] as Record<string, string | undefined>[],
    calls: [] as string[],
    retryCalls: [] as string[][],
    files: new Map<string, string>([[BODY, "## Resumen"]]),
  };
  const run = (cmd: string, args: string[], opts: { env?: Record<string, string | undefined> } = {}): Res => {
    const script = (args[0] || "").split(/[\\/]/).pop() || "";
    st.calls.push(cmd === "git" || cmd === "gh" ? `${cmd} ${args.join(" ")}` : `${script} ${args.slice(1).join(" ")}`.trim());
    if (cmd === "git") {
      const [sub, ...rest] = args;
      if (sub === "rev-parse") return ok(rest.includes("--abbrev-ref") ? `${over.branch || BRANCH}\n` : `${st.head}\n`);
      if (sub === "status") {
        const lesson = st.lessonDirty ? [" M harness/experience/GOZS-781.jsonl"] : [];
        return ok(rest.includes("--") ? lesson.join("\n") : [...(over.dirty || []), ...lesson].join("\n"));
      }
      if (sub === "rev-list") return ok(`${over.behind || 0}\n`);
      if (sub === "fetch" || sub === "push" || sub === "add") return ok();
      if (sub === "commit") {
        st.commits.push(rest[1] ?? "");
        st.lessonDirty = false;
        st.head = `bbbbbb${st.commits.length}`;
        return ok();
      }
    }
    if (script === "harness-learn.sh") {
      const text = args[args.indexOf("--lesson") + 1] ?? "";
      if (!st.lessons.includes(text)) {
        st.lessons.push(text);
        st.lessonDirty = true;
      }
      return ok();
    }
    if (script === "harness-gate.sh") {
      if (args.includes("--verify")) return st.sealHead === st.head && !st.lessonDirty ? ok() : { status: 1, stdout: "", stderr: "" };
      if (args.includes("--pr-block")) return ok('<!-- harness-seal: {"head":"a"} -->\nHarness seal: `f` on `a` (gate)\n');
      if (args.includes("--preflight")) {
        if (!over.preflightFails) return ok("[harness-gate] Pre-flight OK");
        return { status: 1, stdout: "src/a.spec.ts:2 [test.skip] it.skip\n", stderr: `[harness-gate] PRE-FLIGHT ${over.preflightFails} FALLÓ: es un chequeo previo, NO cuenta como intento de gate` };
      }
      st.gateRuns += 1;
      st.gateEnvs.push({ ...(opts.env || {}) });
      const code = (st.gateCodes.length > 1 ? st.gateCodes.shift() : st.gateCodes[0]) ?? 0;
      if (code !== 0) return { status: code, stdout: "[harness-gate] sin veredicto", stderr: "" };
      st.sealHead = st.head;
      return ok("[harness-gate] Sello generado");
    }
    if (script === "harness-gate-runner.mjs" && args.includes("--record-preflight")) return ok();
    if (script === "orq-retry.mjs") {
      st.retryCalls.push(args.slice(1));
      return ok(`ruido\n${JSON.stringify(over.retry)}\n`);
    }
    if (cmd === "gh") {
      if (args[1] === "list") return ok(JSON.stringify(st.prs));
      if (args[0] === "api") return ok();
      if (args[1] === "create") {
        st.prs.push({ number: 900, url: "https://github.com/acme/app/pull/900" });
        return ok("https://github.com/acme/app/pull/900\n");
      }
    }
    throw new Error(`comando no simulado: ${cmd} ${args.join(" ")}`);
  };
  const out: string[] = [];
  const key = (f: string) => f.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "");
  // Switches of the ship under test (deps.env); nothing is spawned by this simulated repo.
  const env = over.shipEnv || {};
  const deps = {
    run,
    repoRoot: "/repo",
    project: { issue_prefix: "GOZS", adapters: ["orq"], ...(over.project || {}) },
    bash: "bash",
    scriptsDir: "/kit/scripts",
    adaptersDir: "/kit/adapters",
    readFile: (f: string) => {
      if (!st.files.has(key(f))) throw new Error(`ENOENT ${f}`);
      return st.files.get(key(f)) as string;
    },
    writeFile: (f: string, s: string) => void st.files.set(key(f), s),
    // The adapter script "exists" only when the test gives it an answer.
    exists: (f: string) => st.files.has(key(f)) || (over.retry !== undefined && key(f) === "/kit/adapters/orq/scripts/orq-retry.mjs"),
    log: (s: string) => out.push(s),
    err: (s: string) => out.push(s),
    env,
    ...(over.telemetryDir ? { telemetryDir: over.telemetryDir } : {}),
  };
  const state = () => JSON.parse(st.files.get(STATE) as string);
  return { st, deps, out, state, text: () => out.join("\n") };
}

const ARGS = ["--lesson", "El panel usa la base nueva", "--title", "feat(studio): panel", "--body-file", BODY];

describe("L-005: .harness/ship.json y el reintento sin argumentos", () => {
  it("GIVEN la primera corrida con argumentos THEN los guarda en .harness/ship.json para la rama", async () => {
    const { deps, state } = fake();
    expect((await main([...ARGS, "--base", "main", "--issue", "GOZS-781"], deps)).exitCode).toBe(0);
    expect(state()).toMatchObject({ v: 1, branch: BRANCH, issue: "GOZS-781", title: "feat(studio): panel", lesson: "El panel usa la base nueva", body_file: path.resolve(BODY), base: "main" });
    expect(state().retry).toBeUndefined();
  });

  it("GIVEN un primer intento sin turno (75) WHEN se reintenta SIN argumentos THEN reutiliza título, lección, cuerpo y base, y crea la PR", async () => {
    const env = fake({ gate: [75, 0], project: { default_base_branch: "develop" } });
    expect((await main([...ARGS, "--base", "main"], env.deps)).exitCode).toBe(75);
    expect(env.st.calls.some((c) => c.startsWith("gh pr create"))).toBe(false);
    env.out.length = 0;
    const res = await main([], env.deps);
    expect(res).toMatchObject({ exitCode: 0, url: "https://github.com/acme/app/pull/900" });
    expect(env.text()).toContain("Reutilizo de .harness/ship.json: --title, --lesson, --body-file, --base, --issue.");
    const create = env.st.calls.find((c) => c.startsWith("gh pr create")) ?? "";
    expect(create).toContain("--title feat(studio): panel");
    expect(create).toContain("--base main");
    expect(env.st.calls.filter((c) => c.startsWith("harness-gate.sh --base origin/main"))).toHaveLength(2);
    // La lección no se duplica ni se vuelve a commitear.
    expect(env.st.lessons).toHaveLength(1);
    expect(env.st.commits).toHaveLength(1);
  });

  it("GIVEN una rama con PR abierta WHEN corre sin --title THEN no lo exige: actualiza el cuerpo de esa PR", async () => {
    const env = fake({ prs: [{ number: 812, url: "https://github.com/acme/app/pull/812" }] });
    const res = await main(["--body-file", BODY], env.deps);
    expect(res).toMatchObject({ exitCode: 0, url: "https://github.com/acme/app/pull/812" });
    expect(env.st.calls.some((c) => c.startsWith("gh pr create"))).toBe(false);
    expect(env.st.calls.some((c) => c.startsWith("gh api -X PATCH repos/{owner}/{repo}/pulls/812"))).toBe(true);
    expect(env.state()).toMatchObject({ branch: BRANCH, title: "", body_file: path.resolve(BODY) });
  });

  it("GIVEN sin --title, sin PR abierta y sin ship.json THEN error de uso (2) con la línea exacta para reintentar, en menos de 10 líneas", async () => {
    const env = fake();
    const res = await main(["--body-file", BODY, "--base", "main"], env.deps);
    expect(res.exitCode).toBe(2);
    const text = env.text();
    expect(text).toContain(`falta --title: la rama ${BRANCH} no tiene una PR abierta`);
    expect(text).toContain(`  ${SHIP} --title "<tipo(ámbito): título de la PR>" --body-file ${BODY} --base main`);
    expect(text.split("\n").length).toBeLessThan(10);
    // Antes de gastar nada: ni lección, ni gate, ni fetch.
    expect(env.st.calls.some((c) => c.startsWith("git fetch") || c.includes("harness-gate.sh") || c.includes("harness-learn.sh"))).toBe(false);
  });

  it("GIVEN una invocación sin argumentos y sin ship.json (o con el de otra rama) THEN error de uso corto, sin volcar la ayuda", async () => {
    const empty = fake();
    expect((await main([], empty.deps)).exitCode).toBe(2);
    expect(empty.text()).toContain("falta --body-file y esta rama no tiene argumentos guardados en .harness/ship.json");
    expect(empty.text()).toContain(`  ${SHIP} --title "<tipo(ámbito): título de la PR>" --body-file <ruta del cuerpo de la PR, fuera del repo>`);
    expect(empty.text().split("\n").length).toBeLessThan(10);
    expect(empty.text()).not.toContain("--allow-second-pr  el issue");

    const other = fake();
    other.st.files.set(STATE, JSON.stringify({ v: 1, branch: "feat/9-otra", title: "feat: otra", body_file: BODY }));
    expect((await main([], other.deps)).exitCode).toBe(2);
    expect(other.st.calls.some((c) => c.startsWith("gh pr create"))).toBe(false);
    expect(loadShipState("/repo", "feat/9-otra", other.deps.readFile)).toMatchObject({ title: "feat: otra" });
    expect(loadShipState("/repo", BRANCH, other.deps.readFile)).toBeNull();
  });

  it("GIVEN un argumento desconocido o sin valor THEN error de uso con la línea para reintentar y lo que sí se entendió", async () => {
    const env = fake();
    expect((await main(["--title", "feat: x", "--body", BODY], env.deps)).exitCode).toBe(2);
    expect(env.text()).toContain("ERROR: Argumento desconocido: --body");
    expect(env.text()).toContain(`  ${SHIP} --title "feat: x" --body-file <ruta del cuerpo de la PR, fuera del repo>`);
    expect(env.text().split("\n").length).toBeLessThan(10);
    expect(env.st.calls).toEqual([]);
  });

  it("GIVEN un ship.json cuyo --body-file ya no existe THEN lo dice y pide solo ese argumento", async () => {
    const env = fake();
    env.st.files.set(STATE, JSON.stringify({ v: 1, branch: BRANCH, title: "feat(studio): panel", body_file: "/tmp/borrado.md" }));
    expect((await main([], env.deps)).exitCode).toBe(2);
    expect(env.text()).toContain("el --body-file guardado (/tmp/borrado.md) ya no existe");
    expect(env.text()).toContain(`  ${SHIP} --title "feat(studio): panel" --body-file <ruta del cuerpo de la PR, fuera del repo>`);
  });

  it("GIVEN HARNESS_SHIP_STATE=0 THEN no guarda ni reutiliza (conducta anterior)", async () => {
    const env = fake({ shipEnv: { HARNESS_SHIP_STATE: "0" } });
    env.st.files.set(STATE, JSON.stringify({ v: 1, branch: BRANCH, title: "feat: guardado", body_file: BODY }));
    expect((await main([], env.deps)).exitCode).toBe(2);
    expect((await main(ARGS, env.deps)).exitCode).toBe(0);
    expect(env.state().title).toBe("feat: guardado");
  });

  it("retryLine y usageError: comillas donde hacen falta y siempre pocas líneas", () => {
    expect(retryLine({ title: "fix: a \"b\" $c", bodyFile: "/tmp/b.md", lesson: "usar x", issue: "GOZS-1" })).toBe(
      `${SHIP} --lesson "usar x" --title "fix: a \\"b\\" \\$c" --body-file /tmp/b.md --issue GOZS-1`,
    );
    expect(usageError("x").split("\n")).toHaveLength(5);
  });
});

describe("L-005: pre-flight de harness-ship antes de la lección y del turno", () => {
  it("GIVEN un pre-flight que falla (claim-check) THEN corta sin escribir ni commitear la lección, sin correr el gate, y dice que no cuenta como intento", async () => {
    const dir = telemetry();
    const env = fake({ preflightFails: "claim-check", telemetryDir: dir });
    const res = await main(ARGS, env.deps);
    expect(res.exitCode).toBe(1);
    expect(env.st.lessons).toEqual([]);
    expect(env.st.commits).toEqual([]);
    expect(env.st.gateRuns).toBe(0);
    expect(env.st.calls.some((c) => c.includes("harness-learn.sh") || c.startsWith("git push") || c.startsWith("gh pr create"))).toBe(false);
    const text = env.text();
    expect(text).toContain("Pre-flight «claim-check» falló (código 1)");
    expect(text).toContain("src/a.spec.ts:2 [test.skip]");
    expect(text).toContain("NO cuenta como intento de gate (no se commiteó la lección ni se pidió turno)");
    expect(text).toContain(`reintentá: ${SHIP}`);
    // Fila de ship-runs: outcome propio, sin número de intento.
    expect(shipRows(dir)).toMatchObject([{ outcome: "preflight", exit_code: 1, attempt: null, preflight: "claim-check", gate: "none", step: "preflight" }]);
    // El intento real que sigue es el 1.
    const next = fake({ telemetryDir: dir });
    expect((await main(ARGS, next.deps)).exitCode).toBe(0);
    expect(shipRows(dir).at(-1)).toMatchObject({ outcome: "pr-created", attempt: 1, preflight: null });
  });

  it("GIVEN un pre-flight que pasa THEN corre antes de la lección y el gate recibe HARNESS_GATE_PREFLIGHT_DONE=1", async () => {
    const env = fake();
    expect((await main(ARGS, env.deps)).exitCode).toBe(0);
    const iPre = env.st.calls.indexOf("harness-gate.sh --preflight --base origin/main");
    const iLearn = env.st.calls.findIndex((c) => c.startsWith("harness-learn.sh"));
    const iGate = env.st.calls.indexOf("harness-gate.sh --base origin/main");
    expect(iPre).toBeGreaterThan(-1);
    expect(iLearn).toBeGreaterThan(iPre);
    expect(iGate).toBeGreaterThan(iLearn);
    expect(env.st.gateEnvs[0]).toMatchObject({ HARNESS_GATE_PREFLIGHT_DONE: "1", HARNESS_GATE_TRIGGER: "ship" });
  });

  it("GIVEN HARNESS_SHIP_PREFLIGHT=0 o un sello ya vigente THEN no corre el pre-flight", async () => {
    const off = fake({ shipEnv: { HARNESS_SHIP_PREFLIGHT: "0" }, preflightFails: "drift" });
    expect((await main(ARGS, off.deps)).exitCode).toBe(0);
    expect(off.st.calls.some((c) => c.includes("--preflight"))).toBe(false);
    expect(off.st.gateEnvs).toHaveLength(1);
    expect(off.st.gateEnvs[0]?.HARNESS_GATE_PREFLIGHT_DONE).toBeUndefined();

    const sealed = fake({ preflightFails: "drift" });
    sealed.st.sealHead = sealed.st.head;
    expect((await main(["--title", "feat: x", "--body-file", BODY], sealed.deps)).exitCode).toBe(0);
    expect(sealed.st.calls.some((c) => c.includes("--preflight"))).toBe(false);
    expect(sealed.st.gateRuns).toBe(0);
  });

  it("GIVEN --all THEN el gate lo recibe", async () => {
    const env = fake();
    expect((await main([...ARGS, "--all"], env.deps)).exitCode).toBe(0);
    expect(env.st.calls).toContain("harness-gate.sh --base origin/main --all");
  });

  it.each([
    [{ behind: 2 }, "behind-base", "2 commit(s) atrás de origin/main"],
    [{ dirty: [" M src/app.ts"] }, "dirty-tree", "src/app.ts"],
  ])("GIVEN %o THEN es un pre-flight: deja preflight:%s, no cuenta como intento y no toca la lección", async (over, name, detail) => {
    const dir = telemetry();
    const env = fake({ ...over, telemetryDir: dir });
    expect((await main(ARGS, env.deps)).exitCode).toBe(1);
    expect(env.text()).toContain(detail);
    expect(env.text()).toContain("NO cuenta como intento de gate");
    expect(env.st.calls.some((c) => c.startsWith(`harness-gate-runner.mjs --repo /repo --record-preflight ${name}`))).toBe(true);
    // GOZS-1897: la fila preflight de ship trae layers_ms (ship_preflight = lo que tardó ship antes del corte).
    expect(env.st.calls.some((c) => c.startsWith(`harness-gate-runner.mjs --repo /repo --record-preflight ${name}`) && /--layers ship_preflight=\d+/.test(c))).toBe(true);
    expect(env.st.lessons).toEqual([]);
    expect(env.st.gateRuns).toBe(0);
    expect(shipRows(dir)).toMatchObject([{ outcome: name, attempt: null, preflight: name }]);
  });
});

describe("L-005: reintento programado ante 75 o 124 (punto de extensión del adaptador)", () => {
  it.each([
    [75, "no-slot"],
    [124, "deadline"],
  ])("GIVEN el gate sale con %i THEN programa UN reintento por el adaptador, lo informa en una línea con el id y conserva el código", async (code, reason) => {
    const dir = telemetry();
    const env = fake({ gate: [code], retry: { scheduled: true, id: "wk-123" }, telemetryDir: dir });
    const res = await main(ARGS, env.deps);
    expect(res.exitCode).toBe(code);
    expect(env.st.retryCalls).toHaveLength(1);
    expect(env.st.retryCalls[0]).toEqual([
      "--issue", "GOZS-781", "--branch", BRANCH, "--after", "10m", "--reason", reason, "--command", SHIP,
      "--fallback", `${SHIP} --lesson "El panel usa la base nueva" --title "feat(studio): panel" --body-file ${BODY}`, "--json",
    ]);
    const line = env.out.join("\n").split("\n").filter((l) => l.includes("Reintento programado"));
    expect(line).toHaveLength(1);
    expect(line[0]).toContain("wakeup wk-123 en 10m (1 de 2)");
    expect(line[0]).toContain("No reintentes ahora ni crees otro wakeup");
    expect(env.state().retry).toMatchObject({ count: 1, id: "wk-123" });
    expect(shipRows(dir).at(-1)).toMatchObject({ exit_code: code, outcome: reason, retry_scheduled: "wk-123" });
    expect(env.st.calls.some((c) => c.startsWith("git push") || c.startsWith("gh pr create"))).toBe(false);
  });

  it("GIVEN el mismo commit sin veredicto por tercera vez THEN no programa otro: máximo 2 y pide dejar el issue en blocked", async () => {
    const env = fake({ gate: [75], retry: { scheduled: true, id: "wk-1" } });
    expect((await main(ARGS, env.deps)).exitCode).toBe(75);
    expect((await main([], env.deps)).exitCode).toBe(75);
    expect(env.st.retryCalls).toHaveLength(2);
    env.out.length = 0;
    expect((await main([], env.deps)).exitCode).toBe(75);
    expect(env.st.retryCalls).toHaveLength(2);
    expect(env.text()).toContain("Ya se programaron 2 reintento(s) para este commit (máximo 2): no programo otro");
    expect(env.text()).toContain("`blocked`");
  });

  it("GIVEN un reintento que termina en PR THEN el contador de reintentos se borra", async () => {
    const env = fake({ gate: [124, 0], retry: { scheduled: true, id: "wk-9" } });
    expect((await main(ARGS, env.deps)).exitCode).toBe(124);
    expect(env.state().retry.count).toBe(1);
    expect((await main([], env.deps)).exitCode).toBe(0);
    expect(env.state().retry).toBeUndefined();
  });

  it("GIVEN un adaptador sin CLI o sin issue THEN lo dice, da la línea para reintentar a mano y sigue con el mismo código", async () => {
    const env = fake({ gate: [75], retry: { scheduled: false, reason: "no hay CLI de Multica en esta sesión (MULTICA_CLI_PATH sin definir)" } });
    expect((await main(ARGS, env.deps)).exitCode).toBe(75);
    expect(env.text()).toContain("Reintento NO programado: no hay CLI de Multica en esta sesión (MULTICA_CLI_PATH sin definir).");
    expect(env.text()).toContain(`sin cambiar código, con: ${SHIP}`);
    expect(env.state().retry).toBeUndefined();
  });

  it("GIVEN un proyecto sin adaptador que sepa reintentar THEN no llama a nada y lo dice", async () => {
    const env = fake({ gate: [124] });
    expect((await main(ARGS, env.deps)).exitCode).toBe(124);
    expect(env.st.retryCalls).toEqual([]);
    expect(env.text()).toContain("Reintento NO programado: ningún adaptador de project.json");
  });

  it.each([
    ["HARNESS_SHIP_RETRY=0", { shipEnv: { HARNESS_SHIP_RETRY: "0" } }],
    ["gate_retry: false en project.json", { project: { gate_retry: false } }],
  ])("GIVEN el interruptor %s THEN no programa nada", async (_name, over) => {
    const env = fake({ gate: [75], retry: { scheduled: true, id: "wk-1" }, ...over });
    // El interruptor de entorno llega por el proceso (como en una sesión real) o por deps.env.
    const saved = process.env.HARNESS_SHIP_RETRY;
    if ("shipEnv" in over) process.env.HARNESS_SHIP_RETRY = "0";
    try {
      expect((await main(ARGS, env.deps)).exitCode).toBe(75);
    } finally {
      if (saved === undefined) delete process.env.HARNESS_SHIP_RETRY;
      else process.env.HARNESS_SHIP_RETRY = saved;
    }
    expect(env.st.retryCalls).toEqual([]);
    expect(env.text()).toContain("el reintento programado está apagado");
  });

  it("GIVEN un gate rojo de verdad (código 1) THEN no se programa ningún reintento", async () => {
    const env = fake({ gate: [1], retry: { scheduled: true, id: "wk-1" } });
    expect((await main(ARGS, env.deps)).exitCode).toBe(1);
    expect(env.st.retryCalls).toEqual([]);
  });

  it("scheduleRetry nunca lanza: un adaptador que explota o no responde JSON queda como no programado", () => {
    const base = { repoRoot: "/repo", project: { adapters: ["orq"] }, adaptersDir: "/kit/adapters", exists: () => true, env: {}, issue: "GOZS-1", branch: BRANCH, reason: "no-slot" };
    const boom = scheduleRetry({ ...base, run: () => { throw new Error("spawn EPERM"); } });
    expect(boom).toMatchObject({ scheduled: false });
    expect(boom.reason).toContain("spawn EPERM");
    const mute = scheduleRetry({ ...base, run: () => ({ status: 3, stdout: "nada", stderr: "falló" }) });
    expect(mute).toMatchObject({ scheduled: false, adapter: "orq" });
    expect(mute.reason).toContain("código 3");
  });
});

/** A fake Multica CLI (a .mjs path, as MULTICA_CLI_PATH): logs its arguments and answers like `--output table`. */
function fakeCli(exit = 0) {
  const dir = mkdtempSync(path.join(tmpdir(), "multica-cli-"));
  tempDirs.push(dir);
  const cli = path.join(dir, "multica-stub.mjs");
  const logFile = path.join(dir, "calls.jsonl");
  writeFileSync(
    cli,
    [
      'import { appendFileSync } from "node:fs";',
      `appendFileSync(${JSON.stringify(logFile)}, JSON.stringify(process.argv.slice(2)) + "\\n");`,
      exit
        ? `process.stderr.write("Error: issue not found\\n"); process.exit(${exit});`
        : 'process.stdout.write("ID                                    KIND  FIRES AT\\n3f2b8c1e-5a7d-4e9f-8b1c-2d3e4f5a6b7c  at    2026-12-25T10:10:00Z\\n");',
    ].join("\n"),
  );
  const calls = () => (existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]) : []);
  return { cli, calls };
}

describe("L-005: adaptador de Multica (multica-retry.mjs) con una CLI falsa", () => {
  const realRun = (cmd: string, args: string[], opts: object) => {
    const res = spawnSync(cmd, args, { encoding: "utf8", ...opts });
    return { status: res.status ?? 1, stdout: res.stdout || "", stderr: res.stderr || "" };
  };
  const call = (env: Record<string, string>, over: object = {}) =>
    scheduleRetry({
      repoRoot: process.cwd(),
      project: { adapters: ["multica", "supabase"], gate_retry: { after: "10m", max: 2 } },
      adaptersDir,
      run: realRun,
      env: { ...process.env, MULTICA_CLI_PATH: "", ...env },
      issue: "GOZS-781",
      branch: BRANCH,
      reason: "no-slot",
      ...over,
    });

  it("GIVEN la CLI disponible THEN crea UN wakeup con la sintaxis real y devuelve su id", () => {
    const stub = fakeCli();
    const res = call({ MULTICA_CLI_PATH: stub.cli }, { fallback: `${SHIP} --title "feat: x" --body-file /tmp/b.md` });
    expect(res).toMatchObject({ scheduled: true, id: "3f2b8c1e-5a7d-4e9f-8b1c-2d3e4f5a6b7c", adapter: "multica", after: "10m" });
    const calls = stub.calls();
    expect(calls).toHaveLength(1);
    const args = calls[0] ?? [];
    expect(args.slice(0, 9)).toEqual(["issue", "wakeup", "create", "GOZS-781", "--kind", "at", "--after", "10m", "--instruction"]);
    expect(args.slice(10)).toEqual(["--output", "table"]);
    expect(args[9]).toContain(`En la rama ${BRANCH} corré: ${SHIP} (SIN argumentos`);
    expect(args[9]).toContain("No cambies código");
    expect(args[9]).toContain("no tuvo turno (código 75)");
    expect(args[9]).toContain(`usá: ${SHIP} --title "feat: x" --body-file /tmp/b.md`);
  });

  it("GIVEN una sesión sin CLI de Multica THEN no programa nada, lo dice y sale bien", () => {
    const res = call({});
    expect(res).toMatchObject({ scheduled: false, adapter: "multica" });
    expect(res.reason).toContain("MULTICA_CLI_PATH sin definir");
    const direct = spawnSync(process.execPath, [retryScript, "--issue", "GOZS-781", "--branch", BRANCH], { encoding: "utf8", env: { ...process.env, MULTICA_CLI_PATH: "" } });
    expect(direct.status).toBe(0);
    expect(direct.stdout).toContain("No se programó el reintento: no hay CLI de Multica");
  });

  it("GIVEN una CLI que rechaza el wakeup o un issue inválido THEN no programado con el motivo, sin romper", () => {
    const stub = fakeCli(4);
    const rejected = call({ MULTICA_CLI_PATH: stub.cli });
    expect(rejected.scheduled).toBe(false);
    expect(rejected.reason).toContain("rechazó el wakeup (código 4): Error: issue not found");
    const noIssue = call({ MULTICA_CLI_PATH: stub.cli }, { issue: "unknown" });
    expect(noIssue.scheduled).toBe(false);
    expect(noIssue.reason).toContain("sin issue de Multica válida");
    expect(stub.calls()).toHaveLength(1);
  });

  it("GIVEN el interruptor apagado THEN ni siquiera se llama al adaptador", () => {
    const stub = fakeCli();
    expect(call({ MULTICA_CLI_PATH: stub.cli, HARNESS_SHIP_RETRY: "0" })).toMatchObject({ scheduled: false, off: true });
    expect(call({ MULTICA_CLI_PATH: stub.cli }, { project: { adapters: ["multica"], gate_retry: { enabled: false } } })).toMatchObject({ scheduled: false, off: true });
    expect(stub.calls()).toEqual([]);
  });

  it("piezas puras: instrucción, id del wakeup y validación de --after", () => {
    expect(retryInstruction({ branch: "fix/1-x", reason: "deadline" })).toContain("se cortó por plazo (código 124)");
    expect(wakeupId("ID    KIND\nwk_8842  at\n")).toBe("wk_8842");
    expect(wakeupId('{"id": "abc-123"}')).toBe("abc-123");
    expect(wakeupId("Wakeup created.")).toBeNull();
    expect(retryArgs(["--issue", "GOZS-1", "--branch", "b", "--after", "pronto"]).error).toContain("--after");
    expect(scheduleWakeup(retryArgs(["--issue", "GOZS-1", "--branch", "b"]), { env: { MULTICA_CLI_PATH: "/no/existe/multica" } })).toMatchObject({ scheduled: false });
  });
});

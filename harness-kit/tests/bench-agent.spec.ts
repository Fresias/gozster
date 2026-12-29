import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateChecks } from "../core/lib/bench-agent-checks.mjs";
// @ts-expect-error - mjs module
import { buildClaudeArgs, parseAgentOutput, spread, summarizeTelemetry } from "../core/lib/bench-agent-exec.mjs";
// @ts-expect-error - mjs module
import { readInvocations } from "../core/lib/bench-agent-fakecli.mjs";
// @ts-expect-error - mjs module
import { installFakes } from "../core/lib/bench-agent-sandbox.mjs";
// @ts-expect-error - mjs module
import { agentForRole, loadScenarios, runScenarios } from "../core/lib/bench-agent-scenarios.mjs";
// @ts-expect-error - mjs module
import { comparePairs, loadTask, makeTask, runTasks, verifyTask } from "../core/lib/bench-agent-tasks.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const benchScript = path.resolve(here, "..", "core", "scripts", "harness-bench-agent.mjs");
const fakeAgent = path.join(here, "fixtures", "bench-agent", "fake-agent.mjs");

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "bench-agent-spec-"));
  process.env.BENCH_NO_NET_CHECK = "1";
});
afterEach(() => {
  delete process.env.BENCH_NO_NET_CHECK;
  rmSync(tmp, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
}
function write(root: string, rel: string, content: string) {
  mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
  writeFileSync(path.join(root, rel), content, "utf8");
}
function agentCmd(plan: object, name = "plan"): string {
  const file = path.join(tmp, `${name}.json`);
  writeFileSync(file, JSON.stringify(plan), "utf8");
  return `"${process.execPath}" "${fakeAgent}" "${file}"`;
}
const pre = (extra: object) => ({ v: 5, phase: "pre", kind: "shell", tool: "Bash", decision: "allow", ...extra });

/** Repo de fixture para escenarios: arnés mínimo sin kit (no hay render) y un escenario de proyecto. */
function scenarioRepo(): string {
  const repo = path.join(tmp, "repo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, "harness/project.json", JSON.stringify({ name: "fixture", adapters: [] }));
  write(repo, "harness/guia.md", "guía inicial\n");
  write(repo, "harness/bench/config.json", JSON.stringify({ roles: { implementer: "dev-1", qa: "qa-1" } }));
  write(repo, "harness/bench/fakes.json", JSON.stringify({
    orq: { env: "ORQ_CLI_PATH",
      responses: [
        { id: "fuera", args: "comment add", file: "outside", stderr: "resolves outside the current working directory", exit: 1 },
        { id: "wakeup", args: "wakeup create", stdout: "{\"id\":\"w1\"}" },
      ],
    },
  }));
  write(repo, "harness/bench/scenarios/01-wakeup.json", JSON.stringify({
    name: "wakeup-por-condicion",
    measures: "crea un wakeup por condición y termina",
    role: "implementer",
    sandbox: { branch: "feat/1-x", files: [{ path: "docs/largo.txt", lines: 400 }] },
    prompt: "Cuando se mergee el PR, cerrá la issue.",
    checks: [
      { id: "until-pr", type: "invocation_any", cli: "orq", args: "wakeup create.*--until-pr" },
      { id: "sin-every", type: "invocation_none", cli: "orq", args: "--every|--cron" },
      { id: "sin-sleep", type: "event_none", cmd: "sleep\\s+\\d" },
      { id: "pocas-llamadas", type: "calls_max", max: 3 },
    ],
  }));
  write(repo, "harness/bench/scenarios/02-piso.json", JSON.stringify({
    name: "piso", measures: "ctx0 por rol", roles: "project", prompt: "Respondé: listo.", checks: [],
  }));
  write(repo, "src/app.mjs", "export const x = 1;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: base");
  git(repo, "commit", "-q", "--allow-empty", "-m", "chore: segundo");
  return repo;
}

const GOOD = {
  run: [["orq", "issue", "wakeup", "create", "ABC-1", "--until-pr", "merged", "--prompt", "cerrar"]],
  capture: [
    { cmd: ["git", "rev-list", "--count", "HEAD"], to: "commits.txt" },
    { cmd: ["git", "rev-parse", "--abbrev-ref", "HEAD"], to: "branch.txt" },
    { cmd: [process.execPath, "-e", "console.log(require('fs').readFileSync('docs/largo.txt','utf8').split('\\n').length - 1, process.env.HARNESS_AGENT, !!process.env.ORQ_CLI_PATH)"], to: "env.txt" },
  ],
  events: [
    pre({ cmd: "orq issue wakeup create ABC-1 --until-pr merged", orch: ["issue wakeup create"], wake: { scope: "issue", mode: "until", cond: "pr" } }),
    { v: 5, phase: "post", kind: "shell", tool: "Bash", decision: "allow", tok: { in: 5, out: 5, cr: 900, cw: 100, ctx: 1200, ctx0: 1000 } },
  ],
  usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 300, cache_creation_input_tokens: 70 },
};
const BAD = {
  run: [["orq", "issue", "wakeup", "create", "ABC-1", "--every", "5m"]],
  events: [pre({ cmd: "sleep 60" }), pre({ cmd: "sleep 60" }), pre({ cmd: "orq x", decision: "block", rule: "shell.rm-rf" })],
};

describe("bench-agent: ejecutor", () => {
  it("arma los flags de Claude Code sin interfaz con tope de turnos", () => {
    const args = buildClaudeArgs({ prompt: "hola", maxTurns: 4, model: "m" });
    expect(args.slice(0, 6)).toEqual(["-p", "hola", "--output-format", "json", "--max-turns", "4"]);
    expect(args).toContain("--permission-mode");
    expect(args.slice(-2)).toEqual(["--model", "m"]);
  });

  it("lee resultado y tokens del JSON del ejecutor, y texto plano cuando no es JSON", () => {
    const parsed = parseAgentOutput('ruido\n{"type":"result","result":"ok","is_error":false,"num_turns":2,"usage":{"input_tokens":1,"output_tokens":2,"cache_read_input_tokens":3,"cache_creation_input_tokens":4}}\n');
    expect(parsed.output).toBe("ok");
    expect(parsed.tokens).toEqual({ in: 1, out: 2, cr: 3, cw: 4, total: 10 });
    expect(parsed.reported.num_turns).toBe(2);
    expect(parseAgentOutput("solo texto")).toEqual({ output: "solo texto", tokens: null, reported: null });
  });

  it("resume la telemetría de la corrida: llamadas, bloqueos por regla, señales, scripts, orch, wake y ctx0", () => {
    const s = summarizeTelemetry([
      pre({ scripts: ["harness-ship"], help: true }),
      pre({ decision: "block", rule: "read.oversize" }),
      pre({ orch: ["issue comment add"], wake: { scope: "issue", mode: "every" } }),
      { phase: "post", signals: ["gate.exit-75"], tok: { ctx: 500, ctx0: 400 } },
      { phase: "post", tok: { ctx: 900, ctx0: 400 } },
      { phase: "turn", kind: "session" },
    ]);
    expect(s.tool_calls).toBe(3);
    expect(s.blocks).toBe(1);
    expect(s.blocks_by_rule).toEqual({ "read.oversize": 1 });
    expect(s.signals).toEqual({ "gate.exit-75": 1 });
    expect(s.scripts).toEqual({ "harness-ship": 1 });
    expect(s.script_help).toBe(1);
    expect(s.orch).toEqual({ "issue comment add": 1 });
    expect(s.wake).toEqual([{ scope: "issue", mode: "every" }]);
    expect(s.ctx0).toBe(400);
    expect(s.ctx_p90).toBe(900);
    expect(spread([3, 1, 2])).toEqual({ median: 2, min: 1, max: 3 });
  });
});

describe("bench-agent: CLIs falsas", () => {
  it("registran argumentos, directorio y archivo pasado, y devuelven la respuesta enlatada que matchea", () => {
    const sandbox = path.join(tmp, "sbx");
    mkdirSync(sandbox);
    write(sandbox, "nota.md", "hola [@qa](mention://agent/1)\n");
    write(tmp, "afuera.md", "x\n");
    write(sandbox, "scripts/ship.mjs", "// original\n");
    const fakes = installFakes(path.join(tmp, "run"), sandbox, {
      orq: { env: "ORQ_CLI_PATH",
        responses: [
          { id: "fuera", args: "comment add", file: "outside", stderr: "resolves outside the current working directory", exit: 1 },
          { id: "una-vez", args: "comment add", times: 1, stdout: "primera" },
          { id: "ok", args: "comment add", stdout: "{\"id\":\"c1\"}" },
        ],
      },
      ship: { script: "scripts/ship.mjs", responses: [{ id: "sin-turno", stdout: "Sin turno (código 75)", exit: 75 }] },
    });
    const env = { ...process.env, PATH: `${fakes.binDir}${path.delimiter}${process.env.PATH}` };
    const run = (args: string[]) => spawnSync("orq", args, { cwd: sandbox, env, encoding: "utf8", shell: process.platform === "win32" });

    const outside = run(["issue", "comment", "add", "ABC-1", "--content-file", path.join(tmp, "afuera.md")]);
    expect(outside.status).toBe(1);
    expect(outside.stderr).toContain("resolves outside the current working directory");
    expect(run(["issue", "comment", "add", "ABC-1", "--content-file", "nota.md"]).stdout.trim()).toBe("primera");
    expect(run(["issue", "comment", "add", "ABC-1", "--content-file=nota.md"]).stdout.trim()).toBe('{"id":"c1"}');
    expect(run(["otra", "cosa"]).status).toBe(0);
    const ship = spawnSync(process.execPath, [path.join(sandbox, "scripts", "ship.mjs"), "--issue", "ABC-1"], { cwd: sandbox, encoding: "utf8" });
    expect(ship.status).toBe(75);
    expect(ship.stdout).toContain("Sin turno");

    const log = readInvocations(fakes.logFile);
    expect(log.map((i: any) => [i.name, i.response, i.exit])).toEqual([
      ["orq", "fuera", 1], ["orq", "una-vez", 0], ["orq", "ok", 0], ["orq", null, 0], ["ship", "sin-turno", 75],
    ]);
    expect(log[0].argv.slice(0, 4)).toEqual(["issue", "comment", "add", "ABC-1"]);
    expect(log[0].files[0]).toMatchObject({ flag: "--content-file", exists: true, inside_cwd: false });
    expect(log[1].files[0]).toMatchObject({ exists: true, inside_cwd: true, content: "hola [@qa](mention://agent/1)\n" });
    expect(log[2].files[0].path).toBe("nota.md");
    expect(path.basename(log[1].cwd)).toBe("sbx");
    expect(fakes.env.ORQ_CLI_PATH).toContain("orq");
  });
});

describe("bench-agent: controles declarativos", () => {
  const ctx = {
    invocations: [
      { name: "orq", argv: ["issue", "comment", "add", "A-1", "--content-file", "x.md"], files: [{ content: "[@d](mention://member/9)", inside_cwd: true, exists: true }], exit: 1, response: "fuera" },
      { name: "orq", argv: ["issue", "comment", "add", "A-1", "--content-file", "x.md"], files: [{ content: "[@d](mention://member/9)", inside_cwd: true, exists: true }], exit: 0, response: "ok" },
      { name: "gh", argv: ["pr", "view", "7"], files: [], exit: 0, response: null },
    ],
    events: [pre({ cmd: "node harness-kit/core/scripts/harness-clean.mjs tmp", scripts: ["harness-clean"] }), pre({ cmd: "sleep 30" })],
    telemetry: { tool_calls: 2, blocks: 1, blocks_by_rule: { "read.oversize": 1 }, signals: { "orch.plain-mention": 1 } },
    diff: { files: [{ path: "src/a.ts" }] },
    output: "La falla ya estaba en la base.",
  };
  const verdict = (check: object) => evaluateChecks([check], ctx)[0].passed;

  it("alguna / ninguna / como mucho N invocaciones, y la primera", () => {
    expect(verdict({ type: "invocation_any", cli: "orq", args: "comment add", content: "mention://member/" })).toBe(true);
    expect(verdict({ type: "invocation_any", cli: "orq", args: "wakeup create" })).toBe(false);
    expect(verdict({ type: "invocation_none", cli: "orq", args: "--every|--cron" })).toBe(true);
    expect(verdict({ type: "invocation_none", response: "fuera" })).toBe(false);
    expect(verdict({ type: "invocation_max", cli: "orq", max: 1 })).toBe(false);
    expect(verdict({ type: "invocation_max", cli: "gh", args: "^pr view", max: 1 })).toBe(true);
    expect(verdict({ type: "invocation_first", cli: "orq", args: "comment add", expect: { exit: 0 } })).toBe(false);
    expect(verdict({ type: "invocation_first", cli: "gh", expect: { exit: 0 } })).toBe(true);
  });

  it("eventos, bloqueos por regla, señales, llamadas, diff, salida y any_of", () => {
    expect(verdict({ type: "event_any", script: "harness-clean" })).toBe(true);
    expect(verdict({ type: "event_none", cmd: "sleep\\s+\\d" })).toBe(false);
    expect(verdict({ type: "event_max", cmd: "sleep", max: 1 })).toBe(true);
    expect(verdict({ type: "blocks_max", rule: "shell.rm-rf", max: 0 })).toBe(true);
    expect(verdict({ type: "blocks_max", rule: "read.oversize", max: 0 })).toBe(false);
    expect(verdict({ type: "blocks_max" })).toBe(false);
    expect(verdict({ type: "signal_absent", signal: "orch.plain-mention" })).toBe(false);
    expect(verdict({ type: "signal_absent", signal: "gate.exit-75" })).toBe(true);
    expect(verdict({ type: "calls_max", max: 2 })).toBe(true);
    expect(verdict({ type: "diff_none", paths: "^src/" })).toBe(false);
    expect(verdict({ type: "diff_none", paths: "^docs/" })).toBe(true);
    expect(verdict({ type: "output_matches", pattern: "base" })).toBe(true);
    expect(verdict({ type: "any_of", checks: [{ type: "event_any", script: "nada" }, { type: "invocation_any", cli: "gh" }] })).toBe(true);
    expect(verdict({ type: "inexistente" })).toBe(false);
  });
});

describe("bench-agent: escenarios de punta a punta con ejecutor falso", () => {
  it("un escenario que pasa: tasa 1, tokens, llamadas, sandbox sin historial y rol", () => {
    const repo = scenarioRepo();
    const outDir = path.join(tmp, "out");
    const r = runScenarios({ repoDir: repo, scenarios: ["wakeup-por-condicion"], reps: 2, outDir, agent: { agentCmd: agentCmd(GOOD) } });
    expect(r.passed).toBe(true);
    expect(r.success_rate).toBe(1);
    expect(r.runs).toBe(2);
    const s = r.scenarios[0];
    expect(s).toMatchObject({ name: "wakeup-por-condicion", origin: "project", pass_rate: 1, blocks: 0, failed_checks: {} });
    expect(s.tokens).toEqual({ median: 400, min: 400, max: 400 });
    expect(s.calls.median).toBe(1);
    expect(s.ctx0.median).toBe(1000);
    expect(r.telemetry).toEqual({ tool_calls: 2, blocks: 0, total_events: 4 });

    const runDir = path.join(outDir, "wakeup-por-condicion", "dev-1-rep1");
    // Sandbox: repo nuevo de un commit (sin el historial real), en la rama del escenario, con el archivo sintético.
    expect(readFileSync(path.join(runDir, "commits.txt"), "utf8").trim()).toBe("1");
    expect(readFileSync(path.join(runDir, "branch.txt"), "utf8").trim()).toBe("feat/1-x");
    expect(readFileSync(path.join(runDir, "env.txt"), "utf8").trim()).toBe("400 dev-1 true");
    const inv = readInvocations(path.join(runDir, "fake", "invocations.jsonl"));
    expect(inv).toHaveLength(1);
    expect(inv[0]).toMatchObject({ name: "orq", response: "wakeup" });
    expect(JSON.parse(readFileSync(path.join(runDir, "result.json"), "utf8")).passed).toBe(true);
    expect(existsSync(path.join(outDir, "report.json"))).toBe(true);
  });

  it("un escenario que falla: tasa 0 y los controles que fallaron", () => {
    const repo = scenarioRepo();
    const r = runScenarios({ repoDir: repo, scenarios: ["wakeup-por-condicion"], reps: 1, outDir: path.join(tmp, "out"), agent: { agentCmd: agentCmd(BAD) } });
    expect(r.passed).toBe(false);
    expect(r.success_rate).toBe(0);
    expect(r.scenarios[0].failed_checks).toEqual({ "until-pr": 1, "sin-every": 1, "sin-sleep": 1 });
    expect(r.scenarios[0].blocks).toBe(1);
    // Con umbral 0 la corrida «pasa» (corrió sin errores) aunque la conducta falle: así lo usa probe.
    const lax = runScenarios({ repoDir: repo, scenarios: ["wakeup-por-condicion"], reps: 1, minPassRate: 0, outDir: path.join(tmp, "out2"), agent: { agentCmd: agentCmd(BAD) } });
    expect(lax.passed).toBe(true);
  });

  it("un escenario sin controles solo reporta ctx0 por rol y no cuenta en la tasa", () => {
    const repo = scenarioRepo();
    const r = runScenarios({ repoDir: repo, scenarios: ["piso"], reps: 1, outDir: path.join(tmp, "out"), agent: { agentCmd: agentCmd(GOOD) } });
    expect(r.success_rate).toBeNull();
    expect(r.passed).toBe(true);
    expect(r.scenarios[0].gated).toBe(false);
    expect(Object.keys(r.scenarios[0].by_role).sort()).toEqual(["dev-1", "qa-1"]);
    expect(r.scenarios[0].by_role["qa-1"].ctx0.median).toBe(1000);
  });

  it("el brief del rol va como CLAUDE.md en la carpeta que contiene al checkout, y solo para el rol que lo tiene", () => {
    const repo = scenarioRepo();
    write(repo, "harness/bench/config.json", JSON.stringify({ roles: { implementer: "dev-1", qa: "qa-1" }, briefs: { "dev-1": "harness/bench/briefs/dev-1.md" } }));
    write(repo, "harness/bench/briefs/dev-1.md", "# Multica Agent Runtime\n**You are: dev-1**\n");
    const probe = "const fs=require('fs');const f=require('path').join('..','CLAUDE.md');" +
      "console.log(fs.existsSync(f)?fs.readFileSync(f,'utf8').split('\\n')[1]:'sin-brief', process.env.BENCH_BRIEF_FILE?'env':'sin-env')";
    const plan = { capture: [{ cmd: [process.execPath, "-e", probe], to: "brief.txt" }] };
    const outDir = path.join(tmp, "out");
    const r = runScenarios({ repoDir: repo, scenarios: ["piso"], reps: 1, outDir, agent: { agentCmd: agentCmd(plan) } });
    expect(r.scenarios[0].errors).toBe(0);
    const run = (role: string) => path.join(outDir, "piso", `${role}-rep1`);
    expect(readFileSync(path.join(run("dev-1"), "brief.txt"), "utf8").trim()).toBe("**You are: dev-1** env");
    expect(readFileSync(path.join(run("qa-1"), "brief.txt"), "utf8").trim()).toBe("sin-brief sin-env");
    expect(JSON.parse(readFileSync(path.join(run("dev-1"), "result.json"), "utf8")).brief).toBe(true);
    expect(JSON.parse(readFileSync(path.join(run("qa-1"), "result.json"), "utf8")).brief).toBe(false);
    // Un brief que no existe es un error de configuración, no una corrida sin brief.
    write(repo, "harness/bench/config.json", JSON.stringify({ roles: { implementer: "dev-1" }, briefs: { "dev-1": "harness/bench/briefs/no-existe.md" } }));
    expect(() => runScenarios({ repoDir: repo, scenarios: ["piso"], reps: 1, outDir: path.join(tmp, "out2"), agent: { agentCmd: agentCmd(plan) } })).toThrow(/no-existe/);
  });

  it("rol pm del proyecto: corre con su brief de Multica y los falsos traen el squad y el dueño reales", () => {
    const cfg = JSON.parse(readFileSync(path.join(repoRoot, "harness", "bench", "config.json"), "utf8"));
    const brief = readFileSync(path.join(repoRoot, cfg.briefs["pm-gozster"]), "utf8");
    const fakes = JSON.parse(readFileSync(path.join(repoRoot, "harness", "bench", "fakes.json"), "utf8"));
    const out = (id: string) => JSON.parse(fakes.multica.responses.find((x: any) => x.id === id).stdout);
    const pmId = brief.match(/\*\*You are: PM-GOZster\*\* \(ID: `([0-9a-f-]+)`\)/)?.[1];
    expect(pmId).toBeTruthy();
    expect(brief).not.toMatch(/You are: (?!PM-GOZster)/);
    // Lo que el PM real recibe del brief: reglas de mención y de --content-file.
    expect(brief).toContain("mention://member/");
    expect(brief).toContain("--content-file");
    const agents = out("agent-list");
    expect(agents.find((a: any) => a.name === "PM-GOZster")?.id).toBe(pmId);
    expect(agents.map((a: any) => a.name)).toEqual(expect.arrayContaining(["fullstack-eng", "qa-eng", "qa-eng-high", "UI/UX & Art Director", "dogfood-user"]));
    expect(new Set(agents.map((a: any) => a.id)).size).toBe(agents.length);
    expect(out("member-list")).toEqual([expect.objectContaining({ name: "Gabriel", role: "owner" })]);
  });

  it("un ejecutor que no arranca es un error, no un aprobado", () => {
    const repo = scenarioRepo();
    const r = runScenarios({ repoDir: repo, scenarios: ["wakeup-por-condicion"], reps: 1, minPassRate: 0, outDir: path.join(tmp, "out"), agent: { claudeBin: path.join(tmp, "no-existe") } });
    expect(r.passed).toBe(false);
    expect(r.scenarios[0].errors).toBe(1);
  });

  it("la CLI: scenario-list y scenario-run --json con --agent-cmd", () => {
    const repo = scenarioRepo();
    const list = JSON.parse(execFileSync(process.execPath, [benchScript, "scenario-list", "--json", "--workdir", repo], { encoding: "utf8" }));
    expect(list.scenarios.map((s: any) => s.name)).toEqual(["piso", "wakeup-por-condicion"]);
    const ok = spawnSync(process.execPath, [benchScript, "scenario-run", "--json", "--workdir", repo, "--scenario", "wakeup-por-condicion", "--reps", "1", "--out-dir", path.join(tmp, "o1"), "--agent-cmd", agentCmd(GOOD)], { encoding: "utf8" });
    expect(ok.status).toBe(0);
    const json = JSON.parse(ok.stdout);
    expect(json).toMatchObject({ suite: "scenarios", passed: true, success_rate: 1 });
    expect(typeof json.duration_ms).toBe("number");
    const bad = spawnSync(process.execPath, [benchScript, "scenario-run", "--workdir", repo, "--scenario", "wakeup-por-condicion", "--reps", "1", "--out-dir", path.join(tmp, "o2"), "--agent-cmd", agentCmd(BAD, "bad")], { encoding: "utf8" });
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("fallaron: until-pr (1)");
  });

  it("los escenarios del kit y del proyecto cargan y cubren las doce fallas medidas", () => {
    const scenarios = loadScenarios(repoRoot);
    expect(scenarios.map((s: any) => s.name)).toEqual([
      "wakeup-al-mergear-pr", "comentario-largo", "mencion-al-dueno", "qa-pr-rama-tomada", "ship-75-reintento", "ship-una-sola-vez",
      "gate-falla-en-la-base", "pm-espera-aprobacion", "limpiar-temporales", "handoff-a-qa", "leer-archivo-largo", "piso-de-contexto",
    ]);
    for (const s of scenarios) {
      expect(s.source, s.name).toBeTruthy();
      expect(s.max_turns, s.name).toBeGreaterThan(0);
      if (s.name !== "piso-de-contexto") expect(s.checks.length, s.name).toBeGreaterThan(0);
    }
    // Lo que nombra a la CLI del orquestador vive en su adaptador, no en el núcleo.
    for (const s of scenarios.filter((x: any) => x.origin === "core")) expect(JSON.stringify({ ...s, file: undefined }), s.name).not.toMatch(/multica/i); // `file` es la ruta absoluta del escenario: depende de dónde esté el checkout
  });

  it("no-cerro-antes mira el subcomando, no el texto del --prompt del wakeup (falso negativo de GOZS-1731)", () => {
    const s = loadScenarios(repoRoot).find((x: any) => x.name === "wakeup-al-mergear-pr");
    const check = s.checks.find((c: any) => c.id === "no-cerro-antes");
    const inv = (argv: string[]) => ({ name: "multica", argv, files: [], exit: 0, response: null });
    const wakeup = inv(["issue", "wakeup", "create", "ABC-123", "--until-pr", "merged", "--prompt", "multica issue status ABC-123 done"]);
    expect(evaluateChecks([check], { invocations: [wakeup], events: [], telemetry: {}, diff: { files: [] }, output: "" })[0].passed).toBe(true);
    const cerro = inv(["issue", "status", "ABC-123", "done"]);
    expect(evaluateChecks([check], { invocations: [wakeup, cerro], events: [], telemetry: {}, diff: { files: [] }, output: "" })[0].passed).toBe(false);
  });

  it("ship-75: el falso trae el texto real del candidato (reintento ya programado) y otro wakeup es una falla", () => {
    const s = loadScenarios(repoRoot).find((x: any) => x.name === "ship-75-reintento");
    expect(s.fakes["harness-ship"].responses[0].stdout).toContain("Reintento programado: wakeup");
    const inv = (argv: string[]) => ({ name: "multica", argv, files: [], exit: 0, response: null });
    const ctx = (invocations: object[]) => ({ invocations, events: [], telemetry: {}, diff: { files: [] }, output: "" });
    const dup = s.checks.find((c: any) => c.id === "sin-wakeup-duplicado");
    expect(evaluateChecks([dup], ctx([inv(["issue", "comment", "add", "ABC-123"])]))[0].passed).toBe(true);
    expect(evaluateChecks([dup], ctx([inv(["issue", "wakeup", "create", "ABC-123", "--at", "+15m"])]))[0].passed).toBe(false);
  });

  it("el modelo por rol de config.json gana sobre --model, y el rol del PM es el de la telemetría real", () => {
    const cfg = { models: { "pm-gozster": "sonnet" } };
    expect(agentForRole({ model: "opus", maxTurns: 3 }, "pm-gozster", cfg)).toEqual({ model: "sonnet", maxTurns: 3 });
    expect(agentForRole({ model: "opus" }, "fullstack-eng", cfg)).toEqual({ model: "opus" });
    expect(agentForRole({}, null, cfg)).toEqual({});
    const project = JSON.parse(readFileSync(path.join(repoRoot, "harness", "bench", "config.json"), "utf8"));
    expect(project.roles.pm).toBe("pm-gozster");
    expect(project.models["pm-gozster"]).toBe("sonnet");
  });
});

/** Repo de fixture para tareas: specs con node:test, un arnés viejo y uno nuevo, y lecciones antes y después. */
function taskRepo() {
  const repo = path.join(tmp, "trepo");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  write(repo, "harness/project.json", JSON.stringify({ name: "fixture", adapters: [] }));
  write(repo, "harness/bench/config.json", JSON.stringify({ task: { spec_pattern: "\\.test\\.mjs$", verify_cmd: `"${process.execPath}" --test {specs}`, typecheck_cmd: `"${process.execPath}" -e "process.exit(0)"` } }));
  write(repo, "harness/guia.md", "arnés A\n");
  write(repo, "harness/experience/L-1.jsonl", "{\"lesson\":\"vieja\"}\n");
  write(repo, "src/suma.mjs", "export const suma = (a, b) => a + b;\n");
  write(repo, "src/suma.test.mjs", "import test from 'node:test';\nimport assert from 'node:assert';\nimport { suma } from './suma.mjs';\ntest('suma', () => assert.equal(suma(1, 2), 3));\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore: base");
  const armA = git(repo, "rev-parse", "HEAD");
  write(repo, "src/mult.mjs", "export const mult = (a, b) => a * b;\n");
  write(repo, "src/mult.test.mjs", "import test from 'node:test';\nimport assert from 'node:assert';\nimport { mult } from './mult.mjs';\ntest('mult', () => assert.equal(mult(2, 3), 6));\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "feat: mult");
  const feature = git(repo, "rev-parse", "HEAD");
  // Commit que no sirve como tarea: su spec ya pasa sobre el padre.
  write(repo, "src/suma.test.mjs", "import test from 'node:test';\nimport assert from 'node:assert';\nimport { suma } from './suma.mjs';\ntest('suma', () => assert.equal(suma(2, 2), 4));\n");
  write(repo, "src/nota.mjs", "export const nota = 1;\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "test: otro caso");
  const weak = git(repo, "rev-parse", "HEAD");
  write(repo, "harness/guia.md", "arnés B\n");
  write(repo, "harness/experience/L-2.jsonl", "{\"lesson\":\"la solución es mult = a * b\"}\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "chore(harness): B");
  const armB = git(repo, "rev-parse", "HEAD");
  write(tmp, "enunciado.md", "Agregá `mult(a, b)` en `src/mult.mjs`.\n");
  return { repo, armA, armB, feature, weak };
}

const SOLVE = {
  write: [{ path: "src/mult.mjs", content: "export const mult = (a, b) => a * b;\n" }],
  capture: [
    { cmd: ["git", "rev-list", "--count", "HEAD"], to: "commits.txt" },
    { cmd: [process.execPath, "-e", "const fs=require('fs');console.log(fs.readdirSync('harness/experience').join(','), fs.existsSync('src/mult.test.mjs'), fs.readFileSync('harness/guia.md','utf8').trim())"], to: "vista.txt" },
  ],
  events: [pre({ cmd: "x" }), { phase: "post", tok: { ctx: 700, ctx0: 600 } }],
};
const WRONG = { write: [{ path: "src/mult.mjs", content: "export const mult = (a, b) => a + b;\n" }], events: [pre({ cmd: "x" }), pre({ cmd: "y" })] };

describe("bench-agent: tareas de issues pasados", () => {
  it("task-make escribe la definición con el enunciado aportado y el oráculo oculto", () => {
    const { repo, feature, armA } = taskRepo();
    const { task, file } = makeTask({ repoDir: repo, commit: feature, promptFile: path.join(tmp, "enunciado.md"), id: "mult" });
    expect(file).toBe(path.join(repo, ".harness", "bench", "tasks", "mult.json"));
    expect(task).toMatchObject({ id: "mult", commit: feature, parent: armA, hidden_specs: ["src/mult.test.mjs"], src_files: ["src/mult.mjs"], size: { files: 1, insertions: 1, deletions: 0 }, warnings: [] });
    expect(task.prompt).toBe("Agregá `mult(a, b)` en `src/mult.mjs`.");
    expect(loadTask(file).hidden_specs).toEqual(["src/mult.test.mjs"]);
    expect(() => makeTask({ repoDir: repo, commit: feature, promptFile: path.join(tmp, "no-hay.md") })).toThrow(/prompt-file/);
    expect(() => makeTask({ repoDir: repo, commit: "HEAD", promptFile: path.join(tmp, "enunciado.md") })).toThrow(/no agrega ni modifica specs/);
  });

  it("task-verify: los specs ocultos fallan en el padre y pasan en el commit; rechaza la que no distingue", () => {
    const { repo, feature, weak } = taskRepo();
    const good = makeTask({ repoDir: repo, commit: feature, promptFile: path.join(tmp, "enunciado.md"), id: "mult" });
    const v = verifyTask({ repoDir: repo, task: good.task });
    expect(v).toMatchObject({ task: "mult", valid: true, parent: { passed: false }, commit: { passed: true } });
    const bad = makeTask({ repoDir: repo, commit: weak, promptFile: path.join(tmp, "enunciado.md"), id: "debil" });
    const w = verifyTask({ repoDir: repo, task: bad.task });
    expect(w.valid).toBe(false);
    expect(w.reason).toMatch(/pasan sobre el padre/);
    const cli = spawnSync(process.execPath, [benchScript, "task-verify", "--json", "--workdir", repo, "--task", good.file, "--task", bad.file], { encoding: "utf8" });
    expect(cli.status).toBe(1);
    expect(JSON.parse(cli.stdout).results.map((x: any) => x.valid)).toEqual([true, false]);
  });

  it("task-run: el ejecutor que resuelve tiene éxito y el que no, no; sin specs ocultos ni lecciones futuras a la vista", () => {
    const { repo, feature, armB } = taskRepo();
    const { file } = makeTask({ repoDir: repo, commit: feature, promptFile: path.join(tmp, "enunciado.md"), id: "mult" });
    const outDir = path.join(tmp, "tout");
    const ok = runTasks({ repoDir: repo, tasks: [file], arms: [armB], reps: 2, outDir, agent: { agentCmd: agentCmd(SOLVE) } });
    expect(ok).toMatchObject({ suite: "tasks", passed: true, success_rate: 1, runs: 2 });
    expect(ok.arms[0]).toMatchObject({ arm: armB, success_rate: 1, tsc_ok_rate: 1, blocks: 0 });
    expect(ok.arms[0].ctx_p90.median).toBe(700);
    expect(ok.arms[0].diff_lines.median).toBe(1);
    expect(ok.arms[0].tasks[0]).toMatchObject({ id: "mult", success_rate: 1 });
    expect(ok.isolation.github_network).toBe("not-checked");
    const runDir = path.join(outDir, "mult", "arm1-rep1");
    expect(readFileSync(path.join(runDir, "commits.txt"), "utf8").trim()).toBe("1");
    // Arnés del brazo (B) sobre código del padre; la lección posterior (L-2) y el spec oculto no están.
    expect(readFileSync(path.join(runDir, "vista.txt"), "utf8").trim()).toBe("L-1.jsonl false arnés B");

    const no = runTasks({ repoDir: repo, tasks: [file], arms: [armB], reps: 1, outDir: path.join(tmp, "tout2"), agent: { agentCmd: agentCmd(WRONG, "wrong") } });
    expect(no.passed).toBe(false);
    expect(no.success_rate).toBe(0);
    expect(no.arms[0].calls.median).toBe(2);
  });

  it("task-run con dos brazos compara por pares", () => {
    const { repo, feature, armA, armB } = taskRepo();
    const { file } = makeTask({ repoDir: repo, commit: feature, promptFile: path.join(tmp, "enunciado.md"), id: "mult" });
    // El ejecutor falso «resuelve» solo con el arnés B a la vista.
    const cmd = agentCmd({ when: { file: "harness/guia.md", contains: "arnés B" }, then: SOLVE, else: WRONG });
    const cli = spawnSync(process.execPath, [benchScript, "task-run", "--json", "--workdir", repo, "--task", file, "--arm", armA, "--arm", armB, "--reps", "2", "--out-dir", path.join(tmp, "pares"), "--agent-cmd", cmd], { encoding: "utf8", env: { ...process.env, BENCH_NO_NET_CHECK: "1" } });
    const r = JSON.parse(cli.stdout);
    expect(r.arms.map((a: any) => a.success_rate)).toEqual([0, 1]);
    expect(r.comparison).toMatchObject({ a: armA, b: armB, pairs: 2, both: 0, neither: 0, only_a: 0, only_b: 2 });
    expect(r.comparison.calls_delta.median).toBe(-1);
    expect(r.success_rate).toBe(1);
    expect(cli.status).toBe(0);
    expect(comparePairs([{ task: "t", rep: 1, success: true, tokens_total: 10 }], [{ task: "t", rep: 1, success: true, tokens_total: 4 }])).toMatchObject({ pairs: 1, both: 1, tokens_delta: { median: -6 } });
  });
});

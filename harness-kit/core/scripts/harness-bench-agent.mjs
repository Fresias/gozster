#!/usr/bin/env node
// Agent benchmark (levels 1 and 2): measures how an agent BEHAVES under a harness before deploying it.
// Nothing here runs by itself: someone invokes these commands. Results go to .harness/bench/ (git-ignored).
//
//   node harness-kit/core/scripts/harness-bench-agent.mjs scenario-list [--json]
//   node harness-kit/core/scripts/harness-bench-agent.mjs scenario-run [--scenario <name>]... [--reps 3] [--json]
//   node harness-kit/core/scripts/harness-bench-agent.mjs task-make --commit <sha> --prompt-file <md>
//   node harness-kit/core/scripts/harness-bench-agent.mjs task-verify --task <json>
//   node harness-kit/core/scripts/harness-bench-agent.mjs task-run --task <json> --arm <ref> [--arm <ref>] [--reps 3]

import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadScenarios, runScenarios } from "../lib/bench-agent-scenarios.mjs";
import { loadTask, makeTask, runTasks, verifyTask } from "../lib/bench-agent-tasks.mjs";

const HELP = `harness-bench-agent — benchmark de conducta del agente (niveles 1 y 2)

Subcomandos:
  scenario-list                      Lista los escenarios (núcleo, adaptadores y proyecto)
  scenario-run                       Corre escenarios de conducta en sandboxes con CLIs falsas
      --scenario <nombre>            Repetible; sin él corren todos
      --filter <regex>               Filtra por nombre
      --scenarios-dir <dir>          Carpeta extra de escenarios (repetible)
      --fakes <json>                 Respuestas extra de CLIs falsas (repetible)
  task-make                          Define una tarea a partir de un commit mergeado
      --commit <sha> --prompt-file <md> [--id <id>] [--out <json>]
  task-verify --task <json>          Los specs ocultos fallan en el padre y pasan en el commit
  task-run                           Corre tareas sobre el padre con el arnés de --arm
      --task <json>                  Repetible; o --tasks-dir <dir>
      --arm <ref|WORKTREE>           Uno o dos (con dos compara por pares; el segundo es el candidato)
      --no-typecheck                 No corre tsc al final

Comunes a scenario-run y task-run:
  --reps <k>                         Repeticiones (3 por defecto)
  --agent-cmd "<cmd>"                Reemplaza al ejecutor (recibe BENCH_PROMPT, BENCH_PROMPT_FILE, BENCH_MAX_TURNS)
  --max-turns <n>                    Tope de turnos del agente
  --model <m>                        Modelo del ejecutor por defecto
  --permission-mode <modo>           acceptEdits por defecto
  --allowed-tools <lista>            "Bash,Read,Edit,Write,Grep,Glob,Skill,Agent" por defecto
  --timeout-min <n>                  Plazo por corrida (30 por defecto)
  --min-pass-rate <0..1>             Umbral de \`passed\` (1 por defecto)
  --out-dir <dir>                    Resultados (por defecto .harness/bench/runs/<suite>-<fecha>)
  --keep-sandbox                     No borra los sandboxes
  --workdir <dir>                    Repo (por defecto el directorio actual)
  --json                             Objeto JSON con \`passed\` y \`duration_ms\`

Ejecutor por defecto: claude -p "<prompt>" --output-format json --max-turns <n> (Claude Code sin interfaz).
`;

function parseArgs(argv) {
  const opts = { cmd: argv[0] || "", scenarios: [], scenariosDirs: [], fakesFiles: [], tasks: [], arms: [], agent: {}, workdir: process.cwd() };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`falta el valor de ${a}`);
      return v;
    };
    if (a === "--scenario") opts.scenarios.push(next());
    else if (a === "--filter") opts.filter = next();
    else if (a === "--scenarios-dir") opts.scenariosDirs.push(next());
    else if (a === "--fakes") opts.fakesFiles.push(path.resolve(next()));
    else if (a === "--reps") opts.reps = Number(next());
    else if (a === "--agent-cmd") opts.agent.agentCmd = next();
    else if (a === "--max-turns") opts.agent.maxTurns = Number(next());
    else if (a === "--model") opts.agent.model = next();
    else if (a === "--permission-mode") opts.agent.permissionMode = next();
    else if (a === "--allowed-tools") opts.agent.allowedTools = next();
    else if (a === "--timeout-min") opts.agent.timeoutMs = Number(next()) * 60 * 1000;
    else if (a === "--min-pass-rate") opts.minPassRate = Number(next());
    else if (a === "--out-dir") opts.outDir = next();
    else if (a === "--keep-sandbox") opts.keepSandbox = true;
    else if (a === "--workdir" || a === "-w") opts.workdir = path.resolve(next());
    else if (a === "--json") opts.json = true;
    else if (a === "--commit") opts.commit = next();
    else if (a === "--prompt-file") opts.promptFile = next();
    else if (a === "--id") opts.id = next();
    else if (a === "--out") opts.out = next();
    else if (a === "--task") opts.tasks.push(next());
    else if (a === "--tasks-dir") opts.tasksDir = next();
    else if (a === "--arm") opts.arms.push(next());
    else if (a === "--no-typecheck") opts.typecheck = false;
    else if (a === "--help" || a === "-h") opts.help = true;
    else throw new Error(`opción desconocida: ${a}`);
  }
  return opts;
}

const fmt = (s) => (s && s.median !== null ? `${Math.round(s.median)} [${Math.round(s.min)}–${Math.round(s.max)}]` : "s/d");
const pct = (x) => (x === null || x === undefined ? "s/d" : `${Math.round(x * 100)}%`);

function taskFiles(opts) {
  const files = [...opts.tasks];
  if (opts.tasksDir && existsSync(opts.tasksDir)) {
    for (const f of readdirSync(opts.tasksDir).filter((x) => x.endsWith(".json")).sort()) files.push(path.join(opts.tasksDir, f));
  }
  if (!files.length) throw new Error("falta --task <json> o --tasks-dir <dir>");
  return files;
}

export function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help || !opts.cmd || opts.cmd === "--help" || opts.cmd === "-h") {
    process.stdout.write(HELP);
    return 0;
  }
  const out = (obj, text) => process.stdout.write(opts.json ? JSON.stringify(obj, null, 2) + "\n" : text);

  if (opts.cmd === "scenario-list") {
    const list = loadScenarios(opts.workdir, opts.scenariosDirs).map((s) => ({
      name: s.name, origin: s.origin, measures: s.measures, source: s.source || null, gated: (s.checks || []).length > 0,
    }));
    out({ passed: true, duration_ms: 0, scenarios: list }, list.map((s) => `${s.name}  (${s.origin}${s.gated ? "" : ", solo reporta"})\n    ${s.measures}\n`).join(""));
    return 0;
  }

  if (opts.cmd === "scenario-run") {
    const r = runScenarios({ ...opts, repoDir: opts.workdir });
    let text = `\n=== Escenarios de conducta: ${pct(r.success_rate)} de aprobación (${r.runs} corridas, ${r.reps} rep.) ===\n`;
    for (const s of r.scenarios) {
      text += `- ${s.name}: ${s.gated ? pct(s.pass_rate) : "sin control"} | llamadas ${fmt(s.calls)} | tokens ${fmt(s.tokens)} | ctx0 ${fmt(s.ctx0)} | bloqueos ${s.blocks}\n`;
      const failed = Object.entries(s.failed_checks || {});
      if (failed.length) text += `    fallaron: ${failed.map(([id, n]) => `${id} (${n})`).join(", ")}\n`;
      if (s.first_error) text += `    error: ${s.first_error}\n`;
      for (const [role, v] of Object.entries(s.by_role || {})) text += `    ${role}: ctx0 ${fmt(v.ctx0)}\n`;
    }
    text += `Resultados: ${r.out_dir}\n`;
    out(r, text);
    return r.passed ? 0 : 1;
  }

  if (opts.cmd === "task-make") {
    if (!opts.commit) throw new Error("falta --commit <sha>");
    const { task, file } = makeTask({ repoDir: opts.workdir, commit: opts.commit, promptFile: opts.promptFile, id: opts.id, out: opts.out });
    const { prompt, ...summary } = task;
    out({ passed: true, duration_ms: 0, file, task: { ...summary, prompt_chars: prompt.length } },
      `Tarea ${task.id}: ${task.hidden_specs.length} spec(s) oculto(s), ${task.src_files.length} archivo(s), +${task.size.insertions}/-${task.size.deletions}\n${task.warnings.map((w) => `  aviso: ${w}\n`).join("")}Definición: ${file}\nSiguiente paso: task-verify --task ${file}\n`);
    return 0;
  }

  if (opts.cmd === "task-verify") {
    const started = Date.now();
    const results = taskFiles(opts).map((f) => verifyTask({ repoDir: opts.workdir, task: loadTask(f) }));
    const passed = results.every((r) => r.valid);
    out({ passed, duration_ms: Date.now() - started, results },
      results.map((r) => `${r.valid ? "OK  " : "MAL "} ${r.task}: padre ${r.parent.passed ? "pasa" : "falla"} (${r.parent.duration_ms} ms), commit ${r.commit.passed ? "pasa" : "falla"} (${r.commit.duration_ms} ms)${r.reason ? ` — ${r.reason}` : ""}\n`).join(""));
    return passed ? 0 : 1;
  }

  if (opts.cmd === "task-run") {
    const r = runTasks({ ...opts, repoDir: opts.workdir, tasks: taskFiles(opts) });
    let text = `\n=== Tareas reales: ${r.runs} corridas, ${r.reps} rep. ===\n`;
    for (const a of r.arms) {
      text += `- arnés ${a.arm}: éxito ${pct(a.success_rate)} | tsc ${pct(a.tsc_ok_rate)} | tokens ${fmt(a.tokens)} | llamadas ${fmt(a.calls)} | ctx p90 ${fmt(a.ctx_p90)} | ms ${fmt(a.duration_ms)} | bloqueos ${a.blocks} | diff ${fmt(a.diff_lines)}\n`;
    }
    if (r.comparison) {
      const c = r.comparison;
      text += `Pares (${c.pairs}): ambos ${c.both}, ninguno ${c.neither}, solo ${c.a} ${c.only_a}, solo ${c.b} ${c.only_b} | Δtokens ${fmt(c.tokens_delta)} | Δllamadas ${fmt(c.calls_delta)}\n`;
    }
    text += `Red hacia GitHub: ${r.isolation.github_network}. ${r.isolation.note}\n`;
    if (r.first_error) text += `Error: ${r.first_error}\n`;
    text += `Resultados: ${r.out_dir}\n`;
    if (!opts.json && r.isolation.github_network === "reachable") {
      process.stderr.write("[harness-bench-agent aviso] hay red hacia GitHub: el agente podría leer la solución del remoto.\n");
    }
    out(r, text);
    return r.passed ? 0 : 1;
  }

  throw new Error(`subcomando desconocido: ${opts.cmd} (ver --help)`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (err) {
    process.stderr.write(`[harness-bench-agent error] ${err?.message || err}\n`);
    process.exit(2);
  }
}

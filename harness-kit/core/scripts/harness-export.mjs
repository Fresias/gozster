#!/usr/bin/env node
// Builds the read-only data package of a measurement window (guard events, gate runs and logs, deep-dive, GitHub PRs, orchestrator).
//
// Usage:
//   node harness-kit/core/scripts/harness-export.mjs --since <ISO> --until <ISO> --out <dir>
//     [--full-logs] [--no-orchestrator] [--no-github] [--dry-run] [--json] [--repo <dir>]
//
// Window: [since, until) — same bounds as harness-telemetry.mjs. Output is deterministic: same input, same bytes.
// Read-only: it never writes to telemetry, GitHub or the orchestrator (`gh api` is restricted to GET).
// Each section fails on its own: the package is still written and LEEME.md says what is missing and why.
//
// Orchestrator extension point (core stays project-agnostic): for every adapter listed in harness/project.json
// (`adapters`), `harness-kit/adapters/<a>/scripts/<a>-export.mjs` may export
//   exportCollector = {
//     id, titulo,
//     plan(ctx)    -> string[]                       // commands it would run, for --dry-run
//     collect(ctx) -> { archivos: [{ nombre, contenido, registros, descripcion }],
//                       secciones: [{ id, estado: "generada"|"parcial"|"omitida", motivo?, archivos: string[] }],
//                       comandos: string[], notas: string[], redaccion: string[] }
//   }
// ctx = { since, until, sinceMs, untilMs, repoRoot, env, exec?, eventos, gateRuns }.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveTelemetryDir } from "../guard/telemetry.mjs";
import {
  PART_MAX_BYTES,
  fenced,
  inWindow,
  parseJsonlRaw,
  partName,
  redactDeep,
  redactText,
  sha256,
  splitParts,
  toCsv,
  unionColumns,
} from "../lib/export-utils.mjs";
import { ghSpawnOptions, resolveGhInvocation } from "../lib/gh-exec.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const KIT_DIR = path.resolve(HERE, "..", "..");
const TELEMETRY_SCRIPT = path.join(HERE, "harness-telemetry.mjs");

export const LOG_TAIL_LINES = 80;
export const GH_PER_PAGE = 100;
export const GH_MAX_PAGES = 50;
const GATE_COLUMNS = [
  "v", "run_id", "ts", "session", "model", "runtime", "branch", "issue", "head", "trigger", "ok", "failed_stage", "exit_code",
  "infra", "rpc_timeout", "holders_at_start", "failed_tests", "failed_files", "projects_run",
  "slots", "lock_wait_ms", "queue_depth", "cores", "total_ms", "stages_ms", "log_path", "log_bytes",
];
const SHIP_COLUMNS = ["v", "run_id", "ts", "session", "model", "runtime", "branch", "issue", "head", "ok"];
/** `gh api` flags that turn a call into a write (or send a body): refused, the export is read-only. */
const GH_WRITE_FLAGS = new Set(["-X", "--method", "-f", "-F", "--field", "--raw-field", "--input"]);

/** GitHub REST calls of the `github-prs` section, in one place. `{owner}/{repo}` is resolved by `gh` from the git remote. */
export const GH_COMMANDS = {
  prList: (page) => ["api", `repos/{owner}/{repo}/pulls?state=all&sort=updated&direction=desc&per_page=${GH_PER_PAGE}&page=${page}`],
  prGet: (n) => ["api", `repos/{owner}/{repo}/pulls/${n}`],
  prReviews: (n, page) => ["api", `repos/{owner}/{repo}/pulls/${n}/reviews?per_page=${GH_PER_PAGE}&page=${page}`],
  checkRuns: (sha, page) => ["api", `repos/{owner}/{repo}/commits/${sha}/check-runs?per_page=${GH_PER_PAGE}&page=${page}`],
};

function usage() {
  return [
    "Usage: node harness-kit/core/scripts/harness-export.mjs --since <ISO> --until <ISO> --out <dir> [options]",
    "",
    "  --since <ISO>        Inclusive lower bound of the window",
    "  --until <ISO>        Exclusive upper bound of the window",
    "  --out <dir>          Output directory of the package",
    "  --full-logs          Whole log of each red gate run (default: last 80 lines)",
    "  --no-orchestrator    Skip the orchestrator sections (adapter collectors)",
    "  --no-github          Skip github-prs.json",
    "  --dry-run            Print the files and the exact external commands; write nothing",
    "  --json               Print the manifest (or the dry-run plan) as JSON",
    "  --repo <dir>         Repository root (default: cwd)",
  ].join("\n");
}

export function parseArgs(argv) {
  const opts = { since: null, until: null, out: null, fullLogs: false, orchestrator: true, github: true, dryRun: false, json: false, repo: null, help: false };
  const flags = { "--full-logs": ["fullLogs", true], "--no-orchestrator": ["orchestrator", false], "--no-github": ["github", false], "--dry-run": ["dryRun", true], "--json": ["json", true], "--help": ["help", true], "-h": ["help", true] };
  const values = { "--since": "since", "--until": "until", "--out": "out", "--repo": "repo" };
  for (let i = 0; i < argv.length; i++) {
    const eq = argv[i].startsWith("--") ? argv[i].indexOf("=") : -1;
    const flag = eq > 0 ? argv[i].slice(0, eq) : argv[i];
    if (flags[flag] && eq < 0) {
      opts[flags[flag][0]] = flags[flag][1];
    } else if (values[flag]) {
      const value = eq > 0 ? argv[i].slice(eq + 1) : argv[++i];
      if (value === undefined || !String(value).trim()) throw new Error(`Missing value for ${flag}`);
      opts[values[flag]] = value;
    } else {
      throw new Error(`Unknown argument: ${argv[i]}`);
    }
  }
  if (opts.help) return opts;
  for (const key of ["since", "until"]) {
    if (!opts[key]) throw new Error(`Missing --${key} <ISO>`);
    if (!Number.isFinite(Date.parse(opts[key]))) throw new Error(`Invalid ISO date for --${key}: ${opts[key]}`);
    opts[key] = new Date(Date.parse(opts[key])).toISOString();
  }
  if (Date.parse(opts.since) >= Date.parse(opts.until)) throw new Error("--since must be earlier than --until");
  if (!opts.out) throw new Error("Missing --out <dir>");
  return opts;
}

function oneLine(text, max = 400) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function errorText(err, repoRoot) {
  return oneLine(redactText(err?.message || String(err), repoRoot));
}

function defaultExec(command, args, options = {}) {
  const res = spawnSync(command, args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, timeout: 120_000, ...options });
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "", error: res.error || null };
}

// ---------------------------------------------------------------------------------------------------------------------
// Local telemetry sections
// ---------------------------------------------------------------------------------------------------------------------

function readIfExists(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

function guardEventsSection(pkg, ctx) {
  const text = readIfExists(path.join(ctx.telemetryDir, "events.jsonl"));
  if (text === null) return pkg.omit("guard-eventos", "no existe events.jsonl en el directorio de telemetría");
  const { rows, malformed } = parseJsonlRaw(text);
  const selected = inWindow(rows, ctx.sinceMs, ctx.untilMs);
  ctx.eventos = selected.map((r) => r.obj);
  if (malformed) pkg.note(`guard-eventos: ${malformed} línea(s) de events.jsonl no son JSON válido y quedaron fuera.`);
  if (!selected.length) return pkg.omit("guard-eventos", "events.jsonl no tiene eventos en la ventana");
  const names = splitParts(selected.map((r) => `${r.raw}\n`), PART_MAX_BYTES).map((part, i) =>
    pkg.file(partName("guard-eventos", i, "jsonl"), part.content, part.count, "Eventos del guard de la ventana, tal como están grabados (orden cronológico)."),
  );
  pkg.section("guard-eventos", "generada", names);
}

function runsCsvSection(pkg, ctx, { id, source, target, preferred, description }) {
  const text = readIfExists(path.join(ctx.telemetryDir, source));
  if (text === null) return { rows: null, done: pkg.omit(id, `no existe ${source} en el directorio de telemetría`) };
  const { rows, malformed } = parseJsonlRaw(text);
  const selected = inWindow(rows, ctx.sinceMs, ctx.untilMs).map((r) => r.obj);
  if (malformed) pkg.note(`${id}: ${malformed} línea(s) de ${source} no son JSON válido y quedaron fuera.`);
  const columns = unionColumns(selected, preferred);
  const name = pkg.file(target, toCsv(columns.length ? columns : preferred, redactDeep(selected, ctx.repoRoot)), selected.length, description);
  pkg.section(id, "generada", [name]);
  return { rows: selected };
}

function redGateLogsSection(pkg, ctx, gateRuns, fullLogs) {
  if (gateRuns === null) return pkg.omit("gate-rojas-logs", "no existe gate-runs.jsonl en el directorio de telemetría");
  const red = gateRuns.filter((r) => r.ok === false);
  const out = [
    "# Corridas rojas del gate",
    "",
    `Ventana: \`${ctx.since}\` → \`${ctx.until}\` · ${red.length} corrida(s) roja(s) de ${gateRuns.length} · ` +
      (fullLogs ? "log completo de cada una." : `últimas ${LOG_TAIL_LINES} líneas del log de cada una.`),
    "",
  ];
  let missing = 0;
  for (const run of red) {
    out.push(`## ${run.run_id || "(sin run_id)"} — ${run.ts}`, "");
    for (const [k, v] of Object.entries(run)) {
      if (k === "run_id" || k === "ts") continue;
      out.push(`- \`${k}\`: ${oneLine(redactText(typeof v === "object" && v !== null ? JSON.stringify(v) : String(v), ctx.repoRoot), 600)}`);
    }
    out.push("");
    const rel = typeof run.log_path === "string" && run.log_path ? run.log_path : `gate-logs/${run.run_id}.log`;
    const logFile = path.resolve(ctx.telemetryDir, rel);
    const inside = !path.relative(ctx.telemetryDir, logFile).startsWith("..");
    const log = inside ? readIfExists(logFile) : null;
    if (log === null) {
      missing++;
      out.push(`_Log no disponible (\`${redactText(rel, ctx.repoRoot)}\`): el gate no escribió log o ya fue podado._`, "");
      continue;
    }
    const lines = log.replace(/\r\n/g, "\n").replace(/\n+$/, "").split("\n");
    const shown = fullLogs ? lines : lines.slice(-LOG_TAIL_LINES);
    out.push(`Log \`${redactText(rel, ctx.repoRoot)}\`: ${shown.length} de ${lines.length} línea(s).`, "", fenced(redactText(shown.join("\n"), ctx.repoRoot), "text"));
  }
  const name = pkg.file("gate-rojas-logs.md", out.join("\n"), red.length, "Cabecera y log de cada corrida roja del gate.");
  if (missing) pkg.note(`gate-rojas-logs: ${missing} corrida(s) roja(s) sin log en gate-logs/ (declarado en el archivo).`);
  pkg.section("gate-rojas-logs", "generada", [name]);
}

function deepDiveCommand(ctx, outDir) {
  return [TELEMETRY_SCRIPT, path.join(ctx.telemetryDir, "events.jsonl"), "--deep", "--since", ctx.since, "--until", ctx.until, "--out", outDir, "--repo", ctx.repoRoot];
}

function deepDiveSection(pkg, ctx) {
  if (!existsSync(path.join(ctx.telemetryDir, "events.jsonl"))) return pkg.omit("deep-dive", "no existe events.jsonl en el directorio de telemetría");
  mkdirSync(ctx.outDir, { recursive: true });
  const tmp = mkdtempSync(path.join(ctx.outDir, ".deep-dive-"));
  try {
    const args = deepDiveCommand(ctx, tmp);
    pkg.command(`node ${displayArgs(args, ctx, tmp)}`);
    const res = ctx.exec(process.execPath, args, { cwd: ctx.repoRoot, env: { ...ctx.env, HARNESS_TELEMETRY_DIR: ctx.telemetryDir } });
    if (res.error || res.status !== 0) throw new Error(`harness-telemetry --deep terminó con código ${res.status}: ${res.error?.message || res.stderr}`);
    let json = readFileSync(path.join(tmp, "deep-dive.json"), "utf8");
    let md = readFileSync(path.join(tmp, "deep-dive.md"), "utf8");
    // The report stamps the wall clock (`generatedAt`): pin it to the end of the window so the package is reproducible.
    const stamp = JSON.parse(json).generatedAt;
    if (typeof stamp === "string" && stamp) {
      json = json.split(stamp).join(ctx.until);
      md = md.split(stamp).join(ctx.until);
    }
    const names = [
      pkg.file("deep-dive.json", json, null, "Deep-dive de la ventana (harness-telemetry --deep), detalle en JSON."),
      pkg.file("informe-telemetria.md", md, null, "Deep-dive de la ventana (harness-telemetry --deep), informe legible."),
    ];
    pkg.section("deep-dive", "generada", names);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function displayArgs(args, ctx, tmp) {
  return args
    .map((a) => {
      let s = String(a);
      if (tmp) s = s.split(tmp).join("<tmp>");
      s = s.split(ctx.telemetryDir).join("<telemetria>").split(ctx.repoRoot).join(".").split(KIT_DIR).join("harness-kit");
      return /\s/.test(s) ? JSON.stringify(s) : s;
    })
    .join(" ")
    .replace(/\\/g, "/");
}

// ---------------------------------------------------------------------------------------------------------------------
// GitHub (REST through `gh api`, GET only)
// ---------------------------------------------------------------------------------------------------------------------

/** Runs one read-only `gh api` call and returns the parsed JSON. Refuses any flag that would write. */
export function ghApi(args, ctx, pkg) {
  if (args[0] !== "api" || args.some((a) => GH_WRITE_FLAGS.has(a))) throw new Error(`llamada a gh no permitida (solo lectura): gh ${args.join(" ")}`);
  pkg?.command(`gh ${args.join(" ")}`);
  // The resolver is injectable like `exec`: on Windows the default one turns `gh` into the path of gh.exe (or a
  // cmd.exe line for a shim), so a test that fakes `gh` must not depend on what the host has installed.
  const inv = (ctx.resolveGh ?? resolveGhInvocation)(args);
  const res = ctx.exec(inv.command, inv.args, ghSpawnOptions(inv, { cwd: ctx.repoRoot, env: ctx.env }));
  if (res.error) throw new Error(`gh no se pudo ejecutar: ${res.error.code || res.error.message}`);
  if (res.status !== 0) throw new Error(`gh ${args.join(" ")} terminó con código ${res.status}: ${res.stderr || res.stdout}`);
  try {
    return JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`gh ${args.join(" ")} no devolvió JSON: ${err.message}`);
  }
}

function ghPaged(build, ctx, pkg, { unwrap = (x) => x, keepGoing = () => true } = {}) {
  const all = [];
  for (let page = 1; page <= GH_MAX_PAGES; page++) {
    const items = unwrap(ghApi(build(page), ctx, pkg));
    if (!Array.isArray(items)) throw new Error("respuesta inesperada de gh api (se esperaba una lista)");
    all.push(...items);
    if (items.length < GH_PER_PAGE || !keepGoing(items)) break;
  }
  return all;
}

function login(user) {
  return user && typeof user.login === "string" ? user.login : null;
}

function buildPr(pr, detail, reviews, checkRuns, ctx) {
  const reviewRows = reviews
    .map((r) => ({ autor: login(r.user), estado: r.state ?? null, commit: r.commit_id ?? null, fecha: r.submitted_at ?? null }))
    .sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  const completed = checkRuns.filter((c) => c.status === "completed" && c.completed_at);
  const allDone = checkRuns.length > 0 && completed.length === checkRuns.length;
  const conclusions = {};
  for (const c of checkRuns) conclusions[c.conclusion || c.status || "desconocido"] = (conclusions[c.conclusion || c.status || "desconocido"] || 0) + 1;
  const checks = {
    commit: pr.head?.sha ?? null,
    total: checkRuns.length,
    completos: completed.length,
    primer_inicio: checkRuns.map((c) => c.started_at).filter(Boolean).sort()[0] ?? null,
    completados_en: allDone ? completed.map((c) => c.completed_at).sort().at(-1) : null,
    conclusiones: Object.fromEntries(Object.entries(conclusions).sort(([a], [b]) => a.localeCompare(b))),
  };
  const merged = detail.merged_at ?? pr.merged_at ?? null;
  const merge = merged ? { fecha: merged, quien: login(detail.merged_by) } : null;
  const timeline = [{ fecha: pr.created_at, tipo: "creacion", autor: login(pr.user) }];
  for (const r of reviewRows) timeline.push({ fecha: r.fecha, tipo: "review", autor: r.autor, estado: r.estado, commit: r.commit });
  if (checks.completados_en) timeline.push({ fecha: checks.completados_en, tipo: "checks_completos", commit: checks.commit });
  if (merge) timeline.push({ fecha: merge.fecha, tipo: "merge", quien: merge.quien });
  else if (pr.closed_at) timeline.push({ fecha: pr.closed_at, tipo: "cierre_sin_merge" });
  timeline.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  return {
    numero: pr.number,
    titulo: redactText(pr.title ?? "", ctx.repoRoot),
    url: pr.html_url ?? null,
    estado: pr.state ?? null,
    borrador: pr.draft ?? null,
    autor: login(pr.user),
    base: { ref: pr.base?.ref ?? null, sha: pr.base?.sha ?? null },
    head: { ref: pr.head?.ref ?? null, sha: pr.head?.sha ?? null },
    creado: pr.created_at ?? null,
    actualizado: pr.updated_at ?? null,
    cerrado: pr.closed_at ?? null,
    merge,
    reviews: reviewRows,
    checks,
    linea_de_tiempo: timeline,
  };
}

function githubSection(pkg, ctx) {
  const listed = ghPaged(GH_COMMANDS.prList, ctx, pkg, {
    keepGoing: (items) => Date.parse(items.at(-1)?.updated_at) >= ctx.sinceMs,
  });
  // Touched since `since` and already existing before `until`: created, updated or merged in the window.
  const selected = listed
    .filter((pr) => Date.parse(pr.updated_at) >= ctx.sinceMs && Date.parse(pr.created_at) < ctx.untilMs)
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.number - b.number);
  const prs = [];
  const errors = [];
  for (const pr of selected) {
    const part = (label, fn, fallback) => {
      try {
        return fn();
      } catch (err) {
        errors.push(`PR #${pr.number} (${label}): ${errorText(err, ctx.repoRoot)}`);
        return fallback;
      }
    };
    const detail = part("detalle", () => ghApi(GH_COMMANDS.prGet(pr.number), ctx, pkg), {});
    const reviews = part("reviews", () => ghPaged((p) => GH_COMMANDS.prReviews(pr.number, p), ctx, pkg), []);
    const checkRuns = pr.head?.sha
      ? part("checks", () => ghPaged((p) => GH_COMMANDS.checkRuns(pr.head.sha, p), ctx, pkg, { unwrap: (x) => x?.check_runs }), [])
      : [];
    prs.push(buildPr(pr, detail, reviews, checkRuns, ctx));
  }
  const body = { ventana: { since: ctx.since, until: ctx.until }, criterio: "actualizado desde since y creado antes de until", prs };
  const name = pkg.file("github-prs.json", `${JSON.stringify(body, null, 2)}\n`, prs.length, "PRs creados, actualizados o mergeados en la ventana, con reviews, checks y merge.");
  pkg.section("github-prs", errors.length ? "parcial" : "generada", [name], errors.join(" · ") || undefined);
}

function githubPlan() {
  return [
    `gh ${GH_COMMANDS.prList("<página>").join(" ")}`,
    `gh ${GH_COMMANDS.prGet("<PR>").join(" ")}   # una vez por PR de la ventana`,
    `gh ${GH_COMMANDS.prReviews("<PR>", "<página>").join(" ")}   # una vez por PR`,
    `gh ${GH_COMMANDS.checkRuns("<SHA del head>", "<página>").join(" ")}   # una vez por PR`,
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// Adapter collectors
// ---------------------------------------------------------------------------------------------------------------------

/** Loads `exportCollector` from every configured adapter that ships `scripts/<adapter>-export.mjs`. */
export async function loadCollectors(repoRoot, kitDir = KIT_DIR) {
  let adapters = null;
  try {
    const project = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8"));
    if (Array.isArray(project.adapters)) adapters = project.adapters;
  } catch {
    // no overlay: fall back to every adapter shipped with the kit
  }
  const adaptersDir = path.join(kitDir, "adapters");
  if (!adapters) adapters = existsSync(adaptersDir) ? readdirSync(adaptersDir).sort() : [];
  const collectors = [];
  for (const name of adapters) {
    const file = path.join(adaptersDir, String(name), "scripts", `${name}-export.mjs`);
    if (!existsSync(file)) continue;
    const mod = await import(pathToFileURL(file).href);
    if (mod.exportCollector && typeof mod.exportCollector.collect === "function") collectors.push(mod.exportCollector);
  }
  return collectors;
}

// ---------------------------------------------------------------------------------------------------------------------
// Package assembly
// ---------------------------------------------------------------------------------------------------------------------

function createPackage() {
  const files = new Map();
  const sections = [];
  const commands = [];
  const notes = [];
  const redactions = [];
  const pkg = {
    files,
    sections,
    commands,
    notes,
    redactions,
    file(name, content, count, description) {
      if (!/^[\w.-]+$/.test(name) || name === "LEEME.md" || name === "manifest.json") throw new Error(`nombre de archivo no permitido: ${name}`);
      files.set(name, { nombre: name, contenido: String(content), registros: count ?? null, descripcion: description || "" });
      return name;
    },
    section(id, estado, archivos = [], motivo) {
      sections.push({ id, estado, archivos, ...(motivo ? { motivo } : {}) });
    },
    omit(id, motivo) {
      pkg.section(id, "omitida", [], motivo);
    },
    command(line) {
      commands.push(line);
    },
    note(text) {
      notes.push(text);
    },
  };
  return pkg;
}

const CORE_REDACTION = [
  "Logs del gate, títulos de PR y mensajes de error: sin códigos ANSI; tokens y claves (`sk-…`, JWT `eyJ…`, tokens de GitHub, credenciales en URL, cabeceras `Authorization`) reemplazados por `[REDACTED]`; rutas absolutas del equipo reemplazadas por `[repo]/` o `[USER_HOME]/`.",
  "Valores de contraseñas y secretos con nombre (`password`, `passwd`, `pwd`, `contraseña`, `secret`, `api_key`, y flags `--password`): reemplazados por `[REDACTADO]`.",
  "Los eventos del guard (`guard-eventos-parteNN.jsonl`) van tal como están grabados: el guard ya los redacta al escribirlos (`redactCmd`), no se vuelven a tocar.",
  "`deep-dive.json` e `informe-telemetria.md` salen de `harness-telemetry --deep` sin cambios, salvo `generatedAt`, que se fija al fin de la ventana para que el paquete sea reproducible.",
  "Puede quedar: correos de cuentas de prueba, nombres de usuario de GitHub, nombres de ramas, IDs de issues y de sesiones, y cualquier secreto con un formato que los redactores no reconocen. Revisá el paquete antes de compartirlo fuera del equipo.",
];

function buildManifest(pkg, ctx, opts) {
  const archivos = [...pkg.files.values()]
    .sort((a, b) => a.nombre.localeCompare(b.nombre))
    .map((f) => ({ nombre: f.nombre, descripcion: f.descripcion, registros: f.registros, bytes: Buffer.byteLength(f.contenido, "utf8"), sha256: sha256(f.contenido) }));
  return {
    schema: 1,
    herramienta: "harness-export",
    ventana: { since: ctx.since, until: ctx.until, limites: "[since, until)" },
    opciones: { full_logs: opts.fullLogs, github: opts.github, orquestador: opts.orchestrator },
    archivos,
    secciones: pkg.sections,
    no_generadas: pkg.sections.filter((s) => s.estado !== "generada").map((s) => ({ id: s.id, estado: s.estado, motivo: s.motivo || "" })),
    comandos: pkg.commands,
    redaccion: [...CORE_REDACTION, ...pkg.redactions],
    notas: pkg.notes,
  };
}

function mdCell(text) {
  return String(text ?? "").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

function buildReadme(manifest, opts) {
  const flags = [opts.fullLogs && "--full-logs", !opts.orchestrator && "--no-orchestrator", !opts.github && "--no-github"].filter(Boolean).join(" ");
  const out = [
    "# Paquete de datos de la ventana",
    "",
    `- **Ventana:** \`${manifest.ventana.since}\` (inclusive) → \`${manifest.ventana.until}\` (exclusive), en UTC.`,
    "- **Cómo se generó:** `node harness-kit/core/scripts/harness-export.mjs --since " +
      `${manifest.ventana.since} --until ${manifest.ventana.until} --out <dir>${flags ? ` ${flags}` : ""}\`. ` +
      "Solo lectura: no modifica la telemetría, GitHub ni el orquestador. Mismo input, mismos bytes.",
    "- **Detalle en JSON:** `manifest.json` (los mismos datos de este archivo, más la lista de comandos externos ejecutados).",
    "",
    "## Archivos",
    "",
    "| Archivo | Registros | Bytes | sha256 | Contenido |",
    "|---|---:|---:|---|---|",
    ...manifest.archivos.map((f) => `| \`${f.nombre}\` | ${f.registros ?? "—"} | ${f.bytes} | \`${f.sha256}\` | ${mdCell(f.descripcion)} |`),
    "",
    "## Secciones que no se generaron (o quedaron incompletas)",
    "",
  ];
  if (!manifest.no_generadas.length) out.push("Todas las secciones pedidas se generaron completas.");
  for (const s of manifest.no_generadas) out.push(`- **${s.id}** (${s.estado}): ${s.motivo || "sin detalle"}`);
  out.push("", "## Qué se redactó y qué puede quedar", "", ...manifest.redaccion.map((r) => `- ${r}`));
  if (manifest.notas.length) out.push("", "## Notas", "", ...manifest.notas.map((n) => `- ${n}`));
  out.push("");
  return out.join("\n");
}

function buildPlan(ctx, opts, collectors) {
  const tmp = path.join(ctx.outDir, ".deep-dive-XXXXXX");
  const archivos = [
    "LEEME.md", "manifest.json", "deep-dive.json", "informe-telemetria.md", "guard-eventos-parteNN.jsonl",
    "gate-corridas.csv", "ship-corridas.csv (si existe ship-runs.jsonl)", "gate-rojas-logs.md",
    ...(opts.github ? ["github-prs.json"] : []),
  ];
  const comandos = [`node ${displayArgs(deepDiveCommand(ctx, tmp), ctx, tmp)}`, ...(opts.github ? githubPlan() : [])];
  const adaptadores = [];
  for (const c of opts.orchestrator ? collectors : []) {
    let plan = [];
    try {
      plan = c.plan ? c.plan(ctx) : [];
    } catch (err) {
      plan = [`# ${c.id}: no se pudo armar el plan: ${errorText(err, ctx.repoRoot)}`];
    }
    adaptadores.push({ id: c.id, comandos: plan, archivos: c.archivos || [] });
    archivos.push(...(c.archivos || []));
    comandos.push(...plan);
  }
  return { dry_run: true, ventana: { since: ctx.since, until: ctx.until }, salida: opts.out, telemetria: "<telemetria> = directorio de telemetría del repo", archivos, comandos, adaptadores };
}

/**
 * Builds the package. `deps`: `{ cwd, env, exec(command, args, options) -> { status, stdout, stderr, error }, collectors,
 * resolveGh(args) -> { command, args, shell } }` (defaults: real spawn and `resolveGhInvocation`).
 * @returns {Promise<object>} the manifest (or the plan with `--dry-run`)
 */
export async function runExport(opts, deps = {}) {
  const env = deps.env ?? process.env;
  const repoRoot = path.resolve(opts.repo || deps.cwd || process.cwd());
  const telemetryDir = path.resolve(env.HARNESS_TELEMETRY_DIR || resolveTelemetryDir(repoRoot));
  const ctx = {
    since: opts.since,
    until: opts.until,
    sinceMs: Date.parse(opts.since),
    untilMs: Date.parse(opts.until),
    repoRoot,
    telemetryDir,
    outDir: path.resolve(deps.cwd || process.cwd(), opts.out),
    env,
    exec: deps.exec ?? defaultExec,
    resolveGh: deps.resolveGh ?? resolveGhInvocation,
    eventos: [],
    gateRuns: [],
  };
  const collectors = opts.orchestrator ? (deps.collectors ?? (await loadCollectors(repoRoot))) : [];
  if (opts.dryRun) return buildPlan(ctx, opts, collectors);

  const pkg = createPackage();
  const guarded = (id, fn) => {
    try {
      fn();
    } catch (err) {
      pkg.omit(id, errorText(err, repoRoot));
    }
  };
  guarded("deep-dive", () => deepDiveSection(pkg, ctx));
  guarded("guard-eventos", () => guardEventsSection(pkg, ctx));
  let gateRuns = null;
  guarded("gate-corridas", () => {
    gateRuns = runsCsvSection(pkg, ctx, { id: "gate-corridas", source: "gate-runs.jsonl", target: "gate-corridas.csv", preferred: GATE_COLUMNS, description: "Una fila por corrida del gate en la ventana (todas las columnas presentes en gate-runs.jsonl)." }).rows;
  });
  ctx.gateRuns = gateRuns || [];
  guarded("ship-corridas", () => {
    runsCsvSection(pkg, ctx, { id: "ship-corridas", source: "ship-runs.jsonl", target: "ship-corridas.csv", preferred: SHIP_COLUMNS, description: "Una fila por corrida de ship en la ventana (todas las columnas presentes en ship-runs.jsonl)." });
  });
  guarded("gate-rojas-logs", () => redGateLogsSection(pkg, ctx, gateRuns, opts.fullLogs));
  if (opts.github) guarded("github-prs", () => githubSection(pkg, ctx));
  else pkg.omit("github-prs", "pedido con --no-github");

  if (!opts.orchestrator) pkg.omit("orquestador", "pedido con --no-orchestrator");
  else if (!collectors.length) pkg.omit("orquestador", "ningún adaptador configurado trae un colector de exportación");
  for (const collector of collectors) {
    try {
      const res = (await collector.collect(ctx)) || {};
      for (const f of res.archivos || []) pkg.file(f.nombre, f.contenido, f.registros, f.descripcion);
      for (const s of res.secciones || []) pkg.section(s.id, s.estado, s.archivos || [], s.motivo);
      pkg.commands.push(...(res.comandos || []));
      pkg.notes.push(...(res.notas || []));
      pkg.redactions.push(...(res.redaccion || []));
    } catch (err) {
      pkg.omit(`orquestador:${collector.id}`, errorText(err, repoRoot));
    }
  }

  const manifest = buildManifest(pkg, ctx, opts);
  mkdirSync(ctx.outDir, { recursive: true });
  // Parts of a previous run with the same names would survive a smaller package: drop this tool's own part files first.
  for (const name of readdirSync(ctx.outDir)) {
    if (/-parte\d+\.(jsonl|md)$/.test(name) && !pkg.files.has(name)) rmSync(path.join(ctx.outDir, name), { force: true });
  }
  for (const f of pkg.files.values()) writeFileSync(path.join(ctx.outDir, f.nombre), f.contenido, "utf8");
  writeFileSync(path.join(ctx.outDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  writeFileSync(path.join(ctx.outDir, "LEEME.md"), buildReadme(manifest, opts), "utf8");
  return manifest;
}

export async function main(argv, deps = {}) {
  const stdout = deps.stdout ?? ((s) => process.stdout.write(s));
  const stderr = deps.stderr ?? ((s) => process.stderr.write(s));
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    stderr(`${err.message}\n\n${usage()}\n`);
    return 1;
  }
  if (opts.help) {
    stdout(`${usage()}\n`);
    return 0;
  }
  const result = await runExport(opts, deps);
  if (opts.json) {
    stdout(`${JSON.stringify(result, null, 2)}\n`);
  } else if (opts.dryRun) {
    stdout(
      [`[harness-export] dry-run: no se escribe nada. Ventana ${result.ventana.since} → ${result.ventana.until}`, "Archivos que generaría:", ...result.archivos.map((f) => `  ${f}`), "Comandos externos que correría:", ...result.comandos.map((c) => `  ${c}`), ""].join("\n"),
    );
  } else {
    stdout(
      [`[harness-export] ${result.archivos.length} archivo(s) en ${opts.out} (más LEEME.md y manifest.json)`, ...result.no_generadas.map((s) => `[harness-export] ${s.estado}: ${s.id} — ${s.motivo}`), ""].join("\n"),
    );
  }
  return 0;
}

const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : "";
if (invokedPath === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      process.stderr.write(`[harness-export] ${err?.stack || err}\n`);
      process.exit(1);
    },
  );
}

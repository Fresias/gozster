import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { ghApi, loadCollectors, main, parseArgs, runExport } from "../core/scripts/harness-export.mjs";
// @ts-expect-error - mjs module
import { PART_MAX_BYTES, redactDeep, redactText, splitParts, toCsv } from "../core/lib/export-utils.mjs";
// @ts-expect-error - mjs module
import { COMMANDS, exportCollector } from "../adapters/multica/scripts/multica-export.mjs";

// Telemetría v5, parte 4: paquete de datos de una ventana. Sin red: `gh` y la CLI del orquestador son la CLI falsa de fixtures.

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE_CLI = path.join(here, "fixtures", "export", "fake-cli.mjs");
const SINCE = "2026-12-18T00:00:00.000Z";
const UNTIL = "2026-12-25T00:00:00.000Z";
// Armados en tiempo de ejecución: ningún literal con forma de secreto queda escrito en el repo.
const TOKEN = `ghp_${"Ab1".repeat(12)}`;
const PASSWORD = ["hunter2", "secreto"].join("-");

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

type Sandbox = { root: string; repo: string; telemetry: string; out: string; log: string; data: string; env: NodeJS.ProcessEnv };

function sandbox(cliData: Record<string, unknown> = {}, extraEnv: Record<string, string> = {}): Sandbox {
  const root = mkdtempSync(path.join(os.tmpdir(), "harness-export-"));
  roots.push(root);
  const repo = path.join(root, "repo");
  const telemetry = path.join(root, "telemetry");
  mkdirSync(repo, { recursive: true });
  mkdirSync(path.join(telemetry, "gate-logs"), { recursive: true });
  const log = path.join(root, "cli.log");
  const data = path.join(root, "cli.json");
  writeFileSync(log, "");
  writeFileSync(data, JSON.stringify(cliData));
  const env = { ...process.env, HARNESS_TELEMETRY_DIR: telemetry, MULTICA_CLI_PATH: FAKE_CLI, FAKE_CLI_DATA: data, FAKE_CLI_LOG: log, ...extraEnv };
  return { root, repo, telemetry, out: path.join(root, "out"), log, data, env };
}

/** Ejecutor real, salvo `gh`, que se desvía a la CLI falsa con el prefijo `gh` en la clave. */
function exec(command: string, args: string[], options: Record<string, unknown> = {}) {
  const [cmd, argv] = command === "gh" ? [process.execPath, [FAKE_CLI, "gh", ...args]] : [command, args];
  const res = spawnSync(cmd, argv, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, ...options });
  return { status: res.status, stdout: res.stdout || "", stderr: res.stderr || "", error: res.error || null };
}

/**
 * Resolvedor de `gh` para los tests: deja el comando como `gh`, sin mirar qué hay instalado. El de producción,
 * en Windows, lo cambia por la ruta de gh.exe (o por cmd.exe + shim) y `exec` de arriba ya no lo reconocería:
 * la CLI real corría en lugar de la falsa.
 */
const resolveGh = (args: string[]) => ({ command: "gh", args, shell: false });

function event(ts: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ v: 4, ts, session: "s-1", runtime: "claude-code", phase: "pre", kind: "shell", tool: "Bash", decision: "allow", rule: null, cmd: "git status -s", model: "m-1", ...extra });
}

function gateRow(runId: string, ts: string, extra: Record<string, unknown> = {}) {
  return JSON.stringify({ v: 2, run_id: runId, ts, session: "s-1", model: "m-1", runtime: "claude-code", branch: "feat/1-x", issue: "ABC-1", head: "abc123", trigger: "ship", ok: true, failed_stage: null, exit_code: 0, total_ms: 1000, stages_ms: { typecheck: 400, test: 600 }, ...extra });
}

function seedLocal(sb: Sandbox) {
  // Desordenados a propósito y con eventos fuera de la ventana (el límite superior es exclusivo).
  const lines = [
    event("2026-12-20T10:00:02.000Z", { cmd: "npm test" }),
    event("2026-12-17T23:59:59.999Z", { cmd: "antes de la ventana" }),
    event("2026-12-18T00:00:00.000Z", { cmd: "primer evento" }),
    event(UNTIL, { cmd: "justo en until" }),
    event("2026-12-20T10:00:01.000Z", { cmd: "multica issue status ABC-1 in_review" }),
  ];
  writeFileSync(path.join(sb.telemetry, "events.jsonl"), `${lines.join("\n")}\n`);
  const longLog = Array.from({ length: 200 }, (_, i) => `linea ${i + 1}`);
  longLog[150] = `export E2E_COACH_PASSWORD=${PASSWORD} con Authorization: Bearer ${TOKEN}`;
  writeFileSync(path.join(sb.telemetry, "gate-logs", "run-rojo.log"), `${longLog.join("\n")}\n`);
  const gate = [
    gateRow("run-verde", "2026-12-19T08:00:00.000Z"),
    gateRow("run-rojo", "2026-12-21T09:00:00.000Z", {
      ok: false, failed_stage: "test", exit_code: 1, log_path: "gate-logs/run-rojo.log", log_bytes: 10,
      infra: false, rpc_timeout: true, holders_at_start: 2, failed_tests: 3, failed_files: ["a.spec.ts", "b.spec.ts"], projects_run: ["unit"],
    }),
    gateRow("run-sin-log", "2026-12-22T09:00:00.000Z", { ok: false, failed_stage: "queue", exit_code: 75 }),
    gateRow("run-viejo", "2026-12-01T09:00:00.000Z", { ok: false }),
  ];
  writeFileSync(path.join(sb.telemetry, "gate-runs.jsonl"), `${gate.join("\n")}\n`);
  writeFileSync(path.join(sb.telemetry, "ship-runs.jsonl"), `${JSON.stringify({ v: 1, ts: "2026-12-21T10:00:00.000Z", branch: "feat/1-x", ok: true, pr: 7, etapa_nueva: "x,y" })}\n`);
}

function baseOpts(sb: Sandbox, extra: Record<string, unknown> = {}) {
  return { since: SINCE, until: UNTIL, out: sb.out, repo: sb.repo, fullLogs: false, orchestrator: false, github: false, dryRun: false, json: false, ...extra };
}

function sha(file: string) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

function read(sb: Sandbox, name: string) {
  return readFileSync(path.join(sb.out, name), "utf8");
}

function calls(sb: Sandbox) {
  return readFileSync(sb.log, "utf8").split("\n").filter(Boolean);
}

// --- Datos de las CLIs falsas -----------------------------------------------------------------------------------------

const PR_LIST = "gh api repos/{owner}/{repo}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=1";
function ghData() {
  const pr = (number: number, created: string, updated: string, extra: Record<string, unknown> = {}) => ({
    number, title: `PR ${number}`, html_url: `https://example.test/pull/${number}`, state: "closed", draft: false, user: { login: "bot" },
    base: { ref: "develop", sha: "base000" }, head: { ref: `feat/${number}-x`, sha: `head${number}` }, created_at: created, updated_at: updated, closed_at: null, merged_at: null, ...extra,
  });
  return {
    [PR_LIST]: [
      pr(12, "2026-12-26T00:00:00Z", "2026-12-26T01:00:00Z"), // creado después de la ventana
      pr(11, "2026-12-20T10:00:00Z", "2026-12-22T12:00:00Z", { title: `fix con token ${TOKEN}`, closed_at: "2026-12-22T12:00:00Z", merged_at: "2026-12-22T12:00:00Z" }),
      pr(10, "2026-12-10T10:00:00Z", "2026-12-19T09:00:00Z", { state: "open" }),
      pr(9, "2026-12-01T10:00:00Z", "2026-12-05T10:00:00Z"), // sin actividad en la ventana
    ],
    "gh api repos/{owner}/{repo}/pulls/11": { merged_at: "2026-12-22T12:00:00Z", merged_by: { login: "pm" } },
    "gh api repos/{owner}/{repo}/pulls/11/reviews?per_page=100&page=1": [
      { user: { login: "dueno" }, state: "APPROVED", commit_id: "head11", submitted_at: "2026-12-22T11:00:00Z", body: "no debe salir" },
      { user: { login: "qa" }, state: "CHANGES_REQUESTED", commit_id: "old11", submitted_at: "2026-12-20T15:00:00Z" },
    ],
    "gh api repos/{owner}/{repo}/commits/head11/check-runs?per_page=100&page=1": {
      total_count: 2,
      check_runs: [
        { name: "ci", status: "completed", conclusion: "success", started_at: "2026-12-21T10:00:00Z", completed_at: "2026-12-21T10:20:00Z" },
        { name: "e2e", status: "completed", conclusion: "success", started_at: "2026-12-21T10:01:00Z", completed_at: "2026-12-21T10:45:00Z" },
      ],
    },
    "gh api repos/{owner}/{repo}/pulls/10": { merged_at: null, merged_by: null },
    "gh api repos/{owner}/{repo}/pulls/10/reviews?per_page=100&page=1": [],
    "gh api repos/{owner}/{repo}/commits/head10/check-runs?per_page=100&page=1": {
      total_count: 1,
      check_runs: [{ name: "ci", status: "in_progress", conclusion: null, started_at: "2026-12-19T09:00:00Z", completed_at: null }],
    },
  };
}

const HUMAN_TEXT = "texto privado de una persona";
function multicaData() {
  const longOk = "o".repeat(5000);
  const longFail = `${"f".repeat(25000)} FIN`;
  return {
    "issue list --output json --limit 100 --offset 0": [
      { id: "uuid-1", identifier: "ABC-1", created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-20T00:00:00Z" },
      { id: "uuid-2", identifier: "ABC-2", created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z" }, // sin actividad
    ],
    "agent list --output json": [{ id: "ag-1", name: "fullstack-eng" }],
    "issue get ABC-1 --output json": { id: "uuid-1", identifier: "ABC-1", title: "Arreglar login", status: "in_review", description: `Descripción completa.\nUsar password: "${PASSWORD}" en staging.`, created_at: "2026-12-10T00:00:00Z", updated_at: "2026-12-20T00:00:00Z" },
    "issue comment list ABC-1 --output json": [
      { id: "c-2", author_type: "agent", author_name: "fullstack-eng", created_at: "2026-12-20T09:00:00Z", content: "Listo [@qa-eng](mention://agent/ag-2), revisá." },
      { id: "c-1", author_type: "member", author_name: "Persona", created_at: "2026-12-19T08:00:00Z", content: HUMAN_TEXT },
      { id: "c-0", author_type: "member", author_name: "Persona", created_at: "2026-12-11T08:00:00Z", content: HUMAN_TEXT },
    ],
    "issue runs ABC-1 --output json": [
      { id: "run-2", agent_id: "ag-1", type: "comment", status: "failed", created_at: "2026-12-20T09:05:00Z", started_at: "2026-12-20T09:05:10Z", completed_at: "2026-12-20T09:15:00Z", attempt: 2, error: `límite de uso; token ${TOKEN}`, model: "m-1", usage: { input_tokens: 10, output_tokens: 20, cache_read_tokens: 3000, cache_write_tokens: 400 }, trigger_type: "mention", trigger_comment_id: "c-2" },
      { id: "run-1", agent_id: "ag-1", type: "direct", status: "completed", created_at: "2026-12-19T09:00:00Z", started_at: "2026-12-19T09:00:05Z", completed_at: "2026-12-19T09:30:00Z", attempt: 1 },
      { id: "run-0", agent_id: "ag-1", type: "direct", status: "completed", created_at: "2026-12-01T09:00:00Z", completed_at: "2026-12-01T09:30:00Z" }, // fuera de la ventana
    ],
    "agent tasks ag-1 --output json": [
      { id: "run-1", agent_id: "ag-1", type: "direct", status: "completed", created_at: "2026-12-19T09:00:00Z", wakeup_id: "wk-1" },
      { id: "run-chat", agent_id: "ag-1", type: "chat", status: "completed", created_at: "2026-12-21T09:00:00Z", completed_at: "2026-12-21T09:01:00Z" },
    ],
    "issue run-messages run-1 --output json": [
      { seq: 1, type: "tool_use", tool: "Bash", input: { command: "npm test" } },
      { seq: 2, type: "tool_result", tool: "Bash", output: `Authorization: Bearer ${TOKEN} ${longOk}` },
    ],
    "issue run-messages run-2 --output json": [{ seq: 1, type: "tool_result", tool: "Bash", is_error: true, output: longFail }],
    "issue run-messages run-chat --output json": { __fail: "run not found" },
    "issue wakeup list ABC-1 --output json": [{ id: "wk-1", mode: "until-pr-checks", status: "active", created_by: { name: "fullstack-eng", type: "agent" }, created_at: "2026-12-19T09:20:00Z", next_fire_at: "2026-12-19T10:20:00Z", last_fired_at: null }],
    // Como la CLI real fuera de un chat (GOZS-1796): si se llamara, rompería la sección de wakeups.
    "chat wakeup list --output json": { __fail: "Invalid request: this task is not a chat turn; use `multica issue wakeup` for issue work", __code: 5 },
  };
}

// --- Specs ------------------------------------------------------------------------------------------------------------

describe("harness-export: paquete local desde fixtures", () => {
  it("GIVEN eventos, gate-runs y logs WHEN exporta la ventana THEN arma el paquete completo con conteos y sha256", async () => {
    const sb = sandbox();
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb), { env: sb.env, exec, resolveGh });

    expect(readdirSync(sb.out).sort()).toEqual([
      "LEEME.md", "deep-dive.json", "gate-corridas.csv", "gate-rojas-logs.md", "guard-eventos-parte01.jsonl", "informe-telemetria.md", "manifest.json", "ship-corridas.csv",
    ]);
    // Eventos: tal como están grabados, en orden cronológico, [since, until).
    const cmds = read(sb, "guard-eventos-parte01.jsonl").trim().split("\n").map((l) => JSON.parse(l).cmd);
    expect(cmds).toEqual(["primer evento", "multica issue status ABC-1 in_review", "npm test"]);
    expect(read(sb, "guard-eventos-parte01.jsonl")).toContain(event("2026-12-20T10:00:02.000Z", { cmd: "npm test" }) + "\n");

    // gate-corridas.csv: solo la ventana, con las columnas nuevas y los objetos como JSON en la celda.
    const gateCsv = read(sb, "gate-corridas.csv").trim().split("\n");
    for (const col of ["infra", "rpc_timeout", "holders_at_start", "failed_tests", "failed_files", "projects_run", "stages_ms", "log_path"]) {
      expect((gateCsv[0] ?? "").split(",")).toContain(col);
    }
    expect(gateCsv).toHaveLength(4);
    expect(gateCsv[2]).toContain('"[""a.spec.ts"",""b.spec.ts""]"');
    expect(read(sb, "gate-corridas.csv")).not.toContain("run-viejo");
    expect(read(sb, "ship-corridas.csv").split("\n")[0]).toBe("v,ts,branch,ok,etapa_nueva,pr");
    expect(read(sb, "ship-corridas.csv")).toContain('"x,y"');

    // Corridas rojas: cabecera y últimas 80 líneas; la que no tiene log queda declarada.
    const red = read(sb, "gate-rojas-logs.md");
    expect(red).toContain("## run-rojo — 2026-12-21T09:00:00.000Z");
    expect(red).toContain("- `failed_stage`: test");
    expect(red).toContain("80 de 200 línea(s)");
    expect(red).toContain("linea 121\n");
    expect(red).not.toContain("linea 120\n");
    expect(red).toContain("## run-sin-log");
    expect(red).toContain("Log no disponible");
    expect(red).not.toContain("run-verde");

    // deep-dive con la misma ventana.
    const deep = JSON.parse(read(sb, "deep-dive.json"));
    expect(deep.coverage.events).toBe(3);
    expect(read(sb, "informe-telemetria.md")).toContain(SINCE);

    // Manifest y LEEME: conteos, sha256 reales y secciones que faltan con su motivo.
    const onDisk = JSON.parse(read(sb, "manifest.json"));
    expect(onDisk).toEqual(manifest);
    for (const f of manifest.archivos) expect(sha(path.join(sb.out, f.nombre)), f.nombre).toBe(f.sha256);
    const byName = Object.fromEntries(manifest.archivos.map((f: { nombre: string }) => [f.nombre, f]));
    expect(byName["guard-eventos-parte01.jsonl"].registros).toBe(3);
    expect(byName["gate-corridas.csv"].registros).toBe(3);
    expect(byName["gate-rojas-logs.md"].registros).toBe(2);
    const leeme = read(sb, "LEEME.md");
    for (const f of manifest.archivos) expect(leeme).toContain(`| \`${f.nombre}\` | ${f.registros ?? "—"} | ${f.bytes} | \`${f.sha256}\``);
    expect(leeme).toContain(`\`${SINCE}\` (inclusive) → \`${UNTIL}\` (exclusive)`);
    expect(leeme).toContain("**github-prs** (omitida): pedido con --no-github");
    expect(leeme).toContain("**orquestador** (omitida): pedido con --no-orchestrator");
    expect(leeme).toContain("## Qué se redactó y qué puede quedar");
    expect(leeme).toContain("correos de cuentas de prueba");
    // La telemetría no se toca.
    expect(readdirSync(sb.telemetry).sort()).toEqual(["events.jsonl", "gate-logs", "gate-runs.jsonl", "ship-runs.jsonl"]);
  });

  it("GIVEN un secreto y una contraseña en el log de una corrida roja WHEN exporta THEN salen redactados", async () => {
    const sb = sandbox();
    seedLocal(sb);
    await runExport(baseOpts(sb, { fullLogs: true }), { env: sb.env, exec, resolveGh });
    const red = read(sb, "gate-rojas-logs.md");
    expect(red).toContain("200 de 200 línea(s)");
    expect(red).toContain("linea 1\n");
    expect(red).toContain("E2E_COACH_PASSWORD=[REDACTADO]");
    expect(red).toContain("Authorization: Bearer [REDACTED]");
    for (const name of readdirSync(sb.out)) {
      expect(read(sb, name), name).not.toContain(TOKEN);
      expect(read(sb, name), name).not.toContain(PASSWORD);
    }
  });

  it("GIVEN más de 1,5 MB de eventos WHEN exporta THEN los parte sin cortar líneas y cada parte respeta el límite", async () => {
    const sb = sandbox();
    const lines: string[] = [];
    const start = Date.parse("2026-12-19T00:00:00.000Z");
    for (let i = 0; i < 3600; i++) lines.push(event(new Date(start + i * 1000).toISOString(), { cmd: `echo ${i} ${"x".repeat(900)}`, id: `t-${i}` }));
    writeFileSync(path.join(sb.telemetry, "events.jsonl"), `${lines.join("\n")}\n`);
    const manifest = await runExport(baseOpts(sb), { env: sb.env, exec, resolveGh });

    const parts = readdirSync(sb.out).filter((f) => f.startsWith("guard-eventos-parte")).sort();
    expect(parts).toEqual(["guard-eventos-parte01.jsonl", "guard-eventos-parte02.jsonl", "guard-eventos-parte03.jsonl"]);
    for (const p of parts) {
      expect(Buffer.byteLength(read(sb, p))).toBeLessThanOrEqual(PART_MAX_BYTES);
      expect(read(sb, p).endsWith("\n")).toBe(true);
    }
    expect(parts.map((p) => read(sb, p)).join("")).toBe(`${lines.join("\n")}\n`);
    const counts = manifest.archivos.filter((f: { nombre: string }) => f.nombre.startsWith("guard-eventos")).map((f: { registros: number }) => f.registros);
    expect(counts.reduce((a: number, b: number) => a + b, 0)).toBe(3600);

    // Un paquete posterior más chico en el mismo directorio no deja partes viejas.
    writeFileSync(path.join(sb.telemetry, "events.jsonl"), `${lines.slice(0, 10).join("\n")}\n`);
    await runExport(baseOpts(sb), { env: sb.env, exec, resolveGh });
    expect(readdirSync(sb.out).filter((f) => f.startsWith("guard-eventos-parte"))).toEqual(["guard-eventos-parte01.jsonl"]);
  });

  it("GIVEN el mismo input WHEN exporta dos veces THEN los bytes de todos los archivos coinciden", async () => {
    const sb = sandbox({ ...ghData(), ...multicaData() });
    seedLocal(sb);
    const opts = { orchestrator: true, github: true };
    await runExport(baseOpts(sb, opts), { env: sb.env, exec, resolveGh });
    const out2 = path.join(sb.root, "out-2");
    await runExport(baseOpts(sb, { ...opts, out: out2 }), { env: sb.env, exec, resolveGh });
    const names = readdirSync(sb.out).sort();
    expect(readdirSync(out2).sort()).toEqual(names);
    expect(names).toContain("LEEME.md");
    for (const name of names) expect(sha(path.join(out2, name)), name).toBe(sha(path.join(sb.out, name)));
  });

  it("GIVEN un directorio de telemetría vacío WHEN exporta THEN el paquete sale igual y declara cada sección faltante", async () => {
    const sb = sandbox();
    const manifest = await runExport(baseOpts(sb), { env: sb.env, exec, resolveGh });
    expect(readdirSync(sb.out).sort()).toEqual(["LEEME.md", "manifest.json"]);
    expect(manifest.no_generadas.map((s: { id: string }) => s.id)).toEqual(["deep-dive", "guard-eventos", "gate-corridas", "ship-corridas", "gate-rojas-logs", "github-prs", "orquestador"]);
    expect(read(sb, "LEEME.md")).toContain("**gate-corridas** (omitida): no existe gate-runs.jsonl");
  });
});

describe("harness-export: --dry-run y CLI", () => {
  it("GIVEN --dry-run WHEN corre THEN imprime los comandos exactos, no escribe nada y no llama a ninguna CLI", async () => {
    const sb = sandbox({ ...ghData(), ...multicaData() });
    seedLocal(sb);
    let printed = "";
    const code = await main(["--since", SINCE, "--until", UNTIL, "--out", sb.out, "--repo", sb.repo, "--dry-run"], { env: sb.env, exec, resolveGh, stdout: (s: string) => (printed += s) });
    expect(code).toBe(0);
    expect(existsSync(sb.out)).toBe(false);
    expect(calls(sb)).toEqual([]);
    expect(printed).toContain("harness-telemetry.mjs <telemetria>/events.jsonl --deep --since 2026-12-18T00:00:00.000Z --until 2026-12-25T00:00:00.000Z");
    expect(printed).toContain("gh api repos/{owner}/{repo}/pulls?state=all&sort=updated&direction=desc&per_page=100&page=<página>");
    expect(printed).toContain("multica issue list --output json --limit 100 --offset 0");
    expect(printed).not.toContain("chat wakeup list");
    expect(printed).toContain("multica issue runs <ISSUE> --output json");
    expect(printed).toContain("multica issue run-messages <CORRIDA> --output json   # una vez por corrida de la ventana; SIN VERIFICAR contra la CLI real");
    // Lo que imprime el plan del adaptador sale de la misma tabla que usa el colector.
    const plan: string[] = exportCollector.plan();
    for (const key of Object.keys(COMMANDS)) expect(plan.some((l) => l.startsWith(`multica ${COMMANDS[key].args("X").slice(0, 2).join(" ")}`)), key).toBe(true);
  });

  it("GIVEN --dry-run --json con --no-github y --no-orchestrator WHEN corre THEN el plan solo trae el deep-dive", async () => {
    const sb = sandbox();
    let printed = "";
    await main(["--since=2026-12-18", "--until=2026-12-25", "--out", sb.out, "--repo", sb.repo, "--dry-run", "--json", "--no-github", "--no-orchestrator"], { env: sb.env, exec, resolveGh, stdout: (s: string) => (printed += s) });
    const plan = JSON.parse(printed);
    expect(plan.dry_run).toBe(true);
    expect(plan.ventana).toEqual({ since: SINCE, until: UNTIL });
    expect(plan.comandos).toHaveLength(1);
    expect(plan.archivos).not.toContain("github-prs.json");
    expect(plan.archivos).not.toContain("multica-corridas.csv");
  });

  it("GIVEN argumentos inválidos WHEN se parsean THEN falla con un mensaje claro", async () => {
    expect(() => parseArgs(["--since", SINCE, "--until", UNTIL])).toThrow(/--out/);
    expect(() => parseArgs(["--since", "ayer", "--until", UNTIL, "--out", "x"])).toThrow(/Invalid ISO date for --since/);
    expect(() => parseArgs(["--since", UNTIL, "--until", SINCE, "--out", "x"])).toThrow(/earlier/);
    expect(() => parseArgs(["--since", SINCE, "--until", UNTIL, "--out", "x", "--borrar"])).toThrow(/Unknown argument/);
    let err = "";
    expect(await main(["--out", "x"], { stderr: (s: string) => (err += s) })).toBe(1);
    expect(err).toContain("Missing --since");
  });

  it("GIVEN el overlay del repo WHEN el core busca colectores THEN encuentra el del adaptador por convención de nombre", async () => {
    const collectors = await loadCollectors(path.resolve(here, "..", ".."));
    expect(collectors.map((c: { id: string }) => c.id)).toEqual(["multica"]);
  });
});

describe("harness-export: GitHub por REST con CLI falsa", () => {
  it("GIVEN PRs dentro y fuera de la ventana WHEN exporta THEN arma la línea de tiempo con reviews, checks y merge, solo con GET", async () => {
    const sb = sandbox(ghData());
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { github: true }), { env: sb.env, exec, resolveGh });
    const body = JSON.parse(read(sb, "github-prs.json"));
    expect(body.prs.map((p: { numero: number }) => p.numero)).toEqual([10, 11]);

    const pr11 = body.prs[1];
    expect(pr11.base).toEqual({ ref: "develop", sha: "base000" });
    expect(pr11.head).toEqual({ ref: "feat/11-x", sha: "head11" });
    expect(pr11.merge).toEqual({ fecha: "2026-12-22T12:00:00Z", quien: "pm" });
    expect(pr11.reviews).toEqual([
      { autor: "qa", estado: "CHANGES_REQUESTED", commit: "old11", fecha: "2026-12-20T15:00:00Z" },
      { autor: "dueno", estado: "APPROVED", commit: "head11", fecha: "2026-12-22T11:00:00Z" },
    ]);
    expect(pr11.checks).toMatchObject({ commit: "head11", total: 2, completos: 2, completados_en: "2026-12-21T10:45:00Z", conclusiones: { success: 2 } });
    expect(pr11.linea_de_tiempo.map((e: { tipo: string }) => e.tipo)).toEqual(["creacion", "review", "checks_completos", "review", "merge"]);
    expect(pr11.titulo).toBe("fix con token gh*_[REDACTED]");
    expect(read(sb, "github-prs.json")).not.toContain("no debe salir");

    const pr10 = body.prs[0];
    expect(pr10.merge).toBeNull();
    expect(pr10.checks).toMatchObject({ total: 1, completos: 0, completados_en: null });

    expect(manifest.secciones.find((s: { id: string }) => s.id === "github-prs").estado).toBe("generada");
    const ghCalls = calls(sb);
    expect(ghCalls).toHaveLength(7);
    for (const c of ghCalls) expect(c).toMatch(/^gh api repos\/\{owner\}\/\{repo\}\/(pulls|commits)\b[^ ]*$/);
    expect(manifest.comandos.filter((c: string) => c.startsWith("gh "))).toEqual(ghCalls);
  });

  it("GIVEN una llamada a gh con método o campos WHEN se intenta THEN se rechaza sin ejecutar nada", () => {
    const ctx = { repoRoot: ".", env: {}, exec: () => { throw new Error("no debería ejecutarse"); } };
    expect(() => ghApi(["api", "-X", "POST", "repos/{owner}/{repo}/issues"], ctx)).toThrow(/solo lectura/);
    expect(() => ghApi(["api", "repos/{owner}/{repo}/issues", "-f", "title=x"], ctx)).toThrow(/solo lectura/);
    expect(() => ghApi(["pr", "merge", "1"], ctx)).toThrow(/solo lectura/);
  });

  it("GIVEN un resolvedor de gh inyectado WHEN se llama a gh THEN se ejecuta lo que resolvió (en Windows el real da la ruta de gh.exe)", () => {
    const seen: string[] = [];
    const ok = (command: string) => {
      seen.push(command);
      return { status: 0, stdout: "[]", stderr: "", error: null };
    };
    // Como lo resuelve un host Windows: ruta absoluta de gh.exe. Un ejecutor falso que solo mira `gh` no lo desviaría.
    const comoWindows = (args: string[]) => ({ command: "C:\\Program Files\\GitHub CLI\\gh.exe", args, shell: false });
    expect(ghApi(["api", "repos/{owner}/{repo}/pulls"], { repoRoot: ".", env: {}, exec: ok, resolveGh: comoWindows })).toEqual([]);
    expect(ghApi(["api", "repos/{owner}/{repo}/pulls"], { repoRoot: ".", env: {}, exec: ok, resolveGh })).toEqual([]);
    expect(seen).toEqual(["C:\\Program Files\\GitHub CLI\\gh.exe", "gh"]);
  });

  it("GIVEN gh ausente o que falla WHEN exporta THEN omite la sección, lo declara en el LEEME y el resto sale igual", async () => {
    const sb = sandbox({ [PR_LIST]: { __fail: `HTTP 401: Bad credentials (token ${TOKEN})`, __code: 1 } });
    seedLocal(sb);
    await runExport(baseOpts(sb, { github: true }), { env: sb.env, exec, resolveGh });
    expect(existsSync(path.join(sb.out, "github-prs.json"))).toBe(false);
    expect(read(sb, "LEEME.md")).toMatch(/\*\*github-prs\*\* \(omitida\): gh api .* terminó con código 1: HTTP 401: Bad credentials \(token gh\*_\[REDACTED\]\)/);
    expect(existsSync(path.join(sb.out, "gate-corridas.csv"))).toBe(true);

    const missing = (command: string, args: string[], options: Record<string, unknown>) =>
      command === "gh" ? { status: null, stdout: "", stderr: "", error: Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" }) } : exec(command, args, options);
    const sb2 = sandbox();
    seedLocal(sb2);
    await runExport(baseOpts(sb2, { github: true }), { env: sb2.env, exec: missing, resolveGh });
    expect(read(sb2, "LEEME.md")).toContain("**github-prs** (omitida): gh no se pudo ejecutar: ENOENT");
  });

  it("GIVEN un PR cuyo detalle falla WHEN exporta THEN la sección queda parcial y conserva lo demás", async () => {
    const data: Record<string, unknown> = ghData();
    data["gh api repos/{owner}/{repo}/pulls/11/reviews?per_page=100&page=1"] = { __fail: "HTTP 502" };
    const sb = sandbox(data);
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { github: true }), { env: sb.env, exec, resolveGh });
    const section = manifest.secciones.find((s: { id: string }) => s.id === "github-prs");
    expect(section.estado).toBe("parcial");
    expect(section.motivo).toContain("PR #11 (reviews)");
    expect(JSON.parse(read(sb, "github-prs.json")).prs[1].merge).toEqual({ fecha: "2026-12-22T12:00:00Z", quien: "pm" });
  });
});

describe("harness-export: orquestador con CLI falsa", () => {
  it("GIVEN corridas, mensajes, wakeups e issues WHEN exporta THEN genera las cinco secciones del adaptador", async () => {
    const sb = sandbox(multicaData());
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { orchestrator: true }), { env: sb.env, exec, resolveGh });

    // Corridas: una fila por corrida de la ventana, con tokens y disparador.
    const csv = read(sb, "multica-corridas.csv").trim().split("\n");
    expect(csv[0]).toBe("id,agente,agente_id,tipo,estado,issue,creada,inicio,fin,intento,error,modelo,tokens_input,tokens_output,tokens_cache_read,tokens_cache_write,disparador,disparador_id,fuente");
    expect(csv.slice(1).map((l) => l.split(",")[0])).toEqual(["run-1", "run-2", "run-chat"]);
    expect(csv[1]).toBe("run-1,fullstack-eng,ag-1,direct,completed,ABC-1,2026-12-19T09:00:00Z,2026-12-19T09:00:05Z,2026-12-19T09:30:00Z,1,,,,,,,wakeup,wk-1,issue-runs");
    expect(csv[2]).toBe("run-2,fullstack-eng,ag-1,comment,failed,ABC-1,2026-12-20T09:05:00Z,2026-12-20T09:05:10Z,2026-12-20T09:15:00Z,2,límite de uso; token gh*_[REDACTED],m-1,10,20,3000,400,mention,c-2,issue-runs");
    expect(csv[3]).toContain("run-chat,fullstack-eng,ag-1,chat,completed,,");
    expect(read(sb, "multica-corridas.csv")).not.toContain("run-0");

    // Transcripciones: 3000 caracteres por salida, 20000 en pasos fallidos; la corrida sin mensajes queda declarada.
    const tr = read(sb, "agentes-transcripciones-parte01.md");
    expect(tr).toContain("## Corrida run-1 — fullstack-eng — ABC-1");
    expect(tr).toContain("### run-1 · 1 · tool_use · `Bash`");
    expect(tr).toContain('"command": "npm test"');
    // El recorte cuenta sobre el texto ya redactado: 33 caracteres de cabecera + 2967 de salida = 3000.
    expect(tr).toContain(`Authorization: Bearer [REDACTED] ${"o".repeat(2967)}\n[… recortado: 2033 caracteres omitidos]`);
    expect(tr).not.toContain("o".repeat(2968));
    expect(tr).toContain("### run-2 · 1 · tool_result · `Bash` · FALLÓ");
    expect(tr).toContain(`${"f".repeat(20000)}\n[… recortado: 5004 caracteres omitidos]`);
    expect(tr).not.toContain("f".repeat(20001));
    const trSection = manifest.secciones.find((s: { id: string }) => s.id === "agentes-transcripciones");
    expect(trSection.estado).toBe("parcial");
    expect(trSection.motivo).toContain("run-chat");

    // Wakeups: modo, creador, disparos y activo; los de chat no se piden fuera de un chat y quedan avisados.
    const wk = JSON.parse(read(sb, "multica-wakeups.json"));
    expect(wk.wakeups).toHaveLength(1);
    expect(wk.wakeups[0]).toMatchObject({ origen: "issue", issue: "ABC-1", id: "wk-1", modo: "until-pr-checks", creado_por: "fullstack-eng", creado_por_tipo: "agent", proximo_disparo: "2026-12-19T10:20:00Z", ultimo_disparo: null, activo: true });
    expect(wk.chats).toEqual({ estado: "omitida", motivo: expect.stringContaining("this task is not a chat turn") });
    expect(manifest.secciones.find((x: { id: string }) => x.id === "multica-wakeups").estado).toBe("generada");

    // Issues: descripción completa (redactada), estados y comentarios sin texto, con menciones.
    const issues = JSON.parse(read(sb, "multica-issues.json")).issues;
    expect(issues.map((i: { id: string }) => i.id)).toEqual(["ABC-1"]);
    expect(issues[0].descripcion).toBe('Descripción completa.\nUsar password: "[REDACTADO]" en staging.');
    expect(issues[0].linea_de_tiempo.map((e: { tipo: string; fecha: string }) => `${e.fecha} ${e.tipo}`)).toEqual([
      "2026-12-11T08:00:00Z comentario", "2026-12-19T08:00:00Z comentario", "2026-12-20T09:00:00Z comentario", "2026-12-20T10:00:01.000Z estado",
    ]);
    expect(issues[0].linea_de_tiempo[2]).toMatchObject({ autor: "fullstack-eng", autor_tipo: "agent", menciona: [{ tipo: "agent", id: "ag-2", nombre: "qa-eng" }] });
    expect(issues[0].linea_de_tiempo[3]).toMatchObject({ a: "in_review", fuente: "telemetria-guard", autor: "s-1" });

    // Mensajes humanos: cantidad y fecha de los de la ventana, sin texto en ningún archivo.
    const hum = JSON.parse(read(sb, "multica-mensajes-humanos.json"));
    expect(hum.total).toBe(1);
    expect(hum.issues).toEqual([{ issue: "ABC-1", cantidad: 1, fechas: ["2026-12-19T08:00:00Z"] }]);
    expect(hum.chats.estado).toBe("omitida");
    for (const name of readdirSync(sb.out)) {
      expect(read(sb, name), name).not.toContain(HUMAN_TEXT);
      expect(read(sb, name), name).not.toContain(TOKEN);
      expect(read(sb, name), name).not.toContain(PASSWORD);
    }
    expect(tr).toContain("Authorization: Bearer [REDACTED]");

    // Solo comandos de lectura de la tabla, cada uno una sola vez, y quedan en el manifest.
    const run = calls(sb);
    expect(new Set(run).size).toBe(run.length);
    expect(run.sort()).toEqual([
      "agent list --output json", "agent tasks ag-1 --output json", "issue comment list ABC-1 --output json",
      "issue get ABC-1 --output json", "issue list --output json --limit 100 --offset 0", "issue run-messages run-1 --output json", "issue run-messages run-2 --output json",
      "issue run-messages run-chat --output json", "issue runs ABC-1 --output json", "issue wakeup list ABC-1 --output json",
    ]);
    expect(manifest.comandos.filter((c: string) => c.startsWith("multica ")).sort()).toEqual(run.map((c) => `multica ${c}`));
    const leeme = read(sb, "LEEME.md");
    expect(leeme).toContain("comandos sin verificar contra la CLI real");
    expect(leeme).toContain("campos crudos vistos en las corridas");
    expect(leeme).toContain("multica-wakeups: sin wakeups de chat:");
    expect(leeme).not.toContain("**multica-wakeups** (parcial)");
  });

  it("GOZS-1796: GIVEN más de 100 issues WHEN exporta THEN pagina `issue list` con --limit 100 y --offset mientras has_more", async () => {
    const issue = (n: number, updated: string) => ({ id: `uuid-${n}`, identifier: `ABC-${n}`, created_at: "2026-11-01T00:00:00Z", updated_at: updated });
    const viejo = "2026-11-02T00:00:00Z";
    const data: Record<string, unknown> = multicaData();
    // Formato real de la CLI: { has_more, issues }. 100 + 100 + 37 issues; la actividad está en la 2.ª y la 3.ª página.
    data["issue list --output json --limit 100 --offset 0"] = { has_more: true, issues: Array.from({ length: 100 }, (_, i) => issue(1000 + i, viejo)) };
    data["issue list --output json --limit 100 --offset 100"] = { has_more: true, issues: [issue(1, "2026-12-20T00:00:00Z"), ...Array.from({ length: 99 }, (_, i) => issue(2000 + i, viejo))] };
    data["issue list --output json --limit 100 --offset 200"] = { has_more: false, issues: [issue(7, "2026-12-21T00:00:00Z"), ...Array.from({ length: 36 }, (_, i) => issue(3000 + i, viejo))] };
    for (const cmd of ["get", "comment list", "runs", "wakeup list"]) data[`issue ${cmd} ABC-7 --output json`] = cmd === "get" ? issue(7, "2026-12-21T00:00:00Z") : [];
    const sb = sandbox(data);
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { orchestrator: true }), { env: sb.env, exec, resolveGh });

    expect(calls(sb).filter((c) => c.startsWith("issue list"))).toEqual([
      "issue list --output json --limit 100 --offset 0",
      "issue list --output json --limit 100 --offset 100",
      "issue list --output json --limit 100 --offset 200",
    ]);
    expect(calls(sb).some((c) => /--limit (?!100 )/.test(c))).toBe(false);
    expect(JSON.parse(read(sb, "multica-issues.json")).issues.map((i: { id: string }) => i.id)).toEqual(["ABC-1", "ABC-7"]);
    const state = Object.fromEntries(manifest.secciones.map((x: { id: string; estado: string }) => [x.id, x.estado]));
    for (const id of ["multica-corridas", "multica-wakeups", "multica-issues"]) expect(state[id], id).toBe("generada");
  });

  it("GOZS-1796: GIVEN respuestas en array sin has_more WHEN una página viene llena THEN pide la siguiente; una incompleta corta", async () => {
    const data: Record<string, unknown> = multicaData();
    const full = Array.from({ length: 100 }, (_, i) => ({ id: `u-${i}`, identifier: `OLD-${i}`, created_at: "2026-11-01T00:00:00Z", updated_at: "2026-11-02T00:00:00Z" }));
    data["issue list --output json --limit 100 --offset 0"] = full;
    data["issue list --output json --limit 100 --offset 100"] = multicaData()["issue list --output json --limit 100 --offset 0"];
    const sb = sandbox(data);
    seedLocal(sb);
    await runExport(baseOpts(sb, { orchestrator: true }), { env: sb.env, exec, resolveGh });
    expect(calls(sb).filter((c) => c.startsWith("issue list"))).toEqual(["issue list --output json --limit 100 --offset 0", "issue list --output json --limit 100 --offset 100"]);
    expect(JSON.parse(read(sb, "multica-issues.json")).issues.map((i: { id: string }) => i.id)).toEqual(["ABC-1"]);
  });

  it("GOZS-1796: GIVEN una sesión que no es chat WHEN exporta THEN no llama a `chat wakeup list`, no omite ninguna sección y avisa por qué faltan los de chat", async () => {
    const sb = sandbox(multicaData());
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { orchestrator: true }), { env: sb.env, exec, resolveGh });
    expect(calls(sb).some((c) => c.startsWith("chat "))).toBe(false);
    const omitidas = manifest.secciones.filter((x: { id: string; estado: string }) => x.estado === "omitida" && /multica|transcripciones/.test(x.id));
    expect(omitidas).toEqual([]);
    expect(JSON.parse(read(sb, "multica-wakeups.json")).chats).toMatchObject({ estado: "omitida" });
    expect(read(sb, "LEEME.md")).toContain("multica-wakeups: sin wakeups de chat:");
  });

  it("GIVEN la CLI del orquestador ausente WHEN exporta THEN omite sus secciones, lo declara y el paquete local sale igual", async () => {
    const sb = sandbox({}, { MULTICA_CLI_PATH: path.join(os.tmpdir(), "no-existe", "multica-inexistente") });
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { orchestrator: true }), { env: sb.env, exec, resolveGh });
    expect(readdirSync(sb.out).filter((f) => /multica|transcripciones/.test(f))).toEqual([]);
    const ids = manifest.no_generadas.map((s: { id: string }) => s.id);
    for (const id of ["multica-corridas", "agentes-transcripciones", "multica-wakeups", "multica-issues", "multica-mensajes-humanos"]) expect(ids).toContain(id);
    expect(read(sb, "LEEME.md")).toMatch(/\*\*multica-corridas\*\* \(omitida\): .*la CLI de Multica no se pudo ejecutar \(ENOENT\)/);
    expect(existsSync(path.join(sb.out, "guard-eventos-parte01.jsonl"))).toBe(true);
  });

  it("GIVEN un comando del orquestador que falla WHEN exporta THEN solo cae esa sección y las demás se generan", async () => {
    const data: Record<string, unknown> = multicaData();
    data["issue wakeup list ABC-1 --output json"] = { __fail: "unknown flag: --output", __code: 2 };
    data["issue runs ABC-1 --output json"] = { __fail: "boom" };
    data["agent tasks ag-1 --output json"] = { __fail: "boom" };
    const sb = sandbox(data);
    seedLocal(sb);
    const manifest = await runExport(baseOpts(sb, { orchestrator: true }), { env: sb.env, exec, resolveGh });
    const state = Object.fromEntries(manifest.secciones.map((s: { id: string; estado: string }) => [s.id, s.estado]));
    expect(state["multica-wakeups"]).toBe("omitida");
    expect(state["multica-corridas"]).toBe("omitida");
    expect(state["agentes-transcripciones"]).toBe("omitida");
    expect(state["multica-issues"]).toBe("generada");
    expect(existsSync(path.join(sb.out, "multica-issues.json"))).toBe(true);
    expect(read(sb, "LEEME.md")).toContain("**multica-wakeups** (omitida): issue ABC-1: multica issue wakeup list terminó con código 2: unknown flag: --output");
  });

  it("GIVEN --no-orchestrator WHEN exporta THEN no llama a la CLI del orquestador", async () => {
    const sb = sandbox(multicaData());
    seedLocal(sb);
    await runExport(baseOpts(sb), { env: sb.env, exec, resolveGh });
    expect(calls(sb)).toEqual([]);
  });
});

describe("export-utils: redacción, CSV y partes", () => {
  it("GIVEN textos con secretos y contraseñas WHEN se redactan THEN no queda el valor", () => {
    expect(redactText(`PASSWORD=${PASSWORD}`)).toBe("PASSWORD=[REDACTADO]");
    expect(redactText(`{"password": "${PASSWORD} con espacios", "user": "qa@example.test"}`)).toBe('{"password": "[REDACTADO]", "user": "qa@example.test"}');
    expect(redactText(`login --password ${PASSWORD} --user qa`)).toBe("login --password [REDACTADO] --user qa");
    expect(redactText(`contraseña: ${PASSWORD}`)).toBe("contraseña: [REDACTADO]");
    expect(redactText(`curl -H "Authorization: Bearer ${TOKEN}"`)).not.toContain(TOKEN);
    expect(redactText("tokens: 1234 · passed 12 tests")).toBe("tokens: 1234 · passed 12 tests");
    expect(redactDeep({ user: "qa", db_password: PASSWORD, nested: [{ note: `key ${TOKEN}` }] })).toEqual({ user: "qa", db_password: "[REDACTADO]", nested: [{ note: "key gh*_[REDACTED]" }] });
  });

  it("GIVEN celdas con comas, comillas y saltos WHEN se arma el CSV THEN quedan escapadas", () => {
    expect(toCsv(["a", "b"], [{ a: 'di "hola"', b: "x,y" }, { a: null, b: "l1\nl2" }])).toBe('a,b\n"di ""hola""","x,y"\n,"l1\nl2"\n');
  });

  it("GIVEN trozos WHEN se parten THEN no se corta ninguno y uno gigante va solo", () => {
    const parts = splitParts(["aaaa", "bbbb", "c".repeat(20), "dd"], 10);
    expect(parts.map((p: { content: string }) => p.content)).toEqual(["aaaabbbb", "c".repeat(20), "dd"]);
    expect(parts.map((p: { count: number }) => p.count)).toEqual([2, 1, 1]);
  });
});

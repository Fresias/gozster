import { spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error - mjs module
import { COMPACT_INSTRUCTIONS } from "../core/guard/compact.mjs";
// @ts-expect-error - mjs module
import { normalize, SIGNAL_SCAN_BYTES } from "../core/guard/normalize.mjs";
// @ts-expect-error - mjs module
import { readSessionUsage } from "../core/guard/session-usage.mjs";
import {
  buildEvent,
  CMD_MAX,
  detectOrch,
  detectScripts,
  detectSignals,
  detectWake,
  loadTelemetryExtensions,
  recordEvent,
  envKeyNames,
  recordSessionHook,
  recordSessionStart,
  resolveAttribution,
  shouldRecordOutsideRepo,
  SIGNALS,
  TELEMETRY_SCHEMA,
  // @ts-expect-error - mjs module
} from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import { filterEvents, parseJsonl } from "../core/scripts/harness-telemetry.mjs";
// @ts-expect-error - mjs module
import { noteTurn } from "../core/scripts/harness-stop-tests.mjs";

// Telemetría v5 (post-mortem L-004): atribución agent/run, contexto por llamada, tamaños, scripts/orch/wake,
// señales de salida, fases de sesión turn/prompt/compact, herramientas fuera del matcher y sesiones sin repo.

type Ev = Record<string, any>;

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const fixtures = path.join(here, "fixtures", "telemetry-v5");
const guardCli = path.join(kitDir, "core", "guard", "guard-cli.mjs");
const dispatcher = path.join(kitDir, "core", "plugins", "claude-code", "dispatch.mjs");
const hooks = JSON.parse(readFileSync(path.join(fixtures, "hooks.json"), "utf8"));

const tempDirs: string[] = [];
const temp = (prefix = "tel-v5-") => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterEach(() => vi.unstubAllEnvs());
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Repo mínimo sin git: alcanza con .git/HEAD (branch-info no lanza procesos). */
function fakeRepo(branch: string, root = temp("tel-v5-repo-"), project: Record<string, unknown> = {}) {
  mkdirSync(path.join(root, ".git"), { recursive: true });
  writeFileSync(path.join(root, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
  mkdirSync(path.join(root, "harness"), { recursive: true });
  writeFileSync(path.join(root, "harness", "project.json"), JSON.stringify({ name: "t", issue_prefix: "PROJ", ...project }));
  return root;
}
const checkout = (repo: string, branch: string) => writeFileSync(path.join(repo, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
const readEvents = (dir: string): Ev[] =>
  existsSync(path.join(dir, "events.jsonl")) ? (parseJsonl(readFileSync(path.join(dir, "events.jsonl"), "utf8")) as Ev[]) : [];
const transcriptCopy = (dir: string) => {
  const file = path.join(dir, "sesion.jsonl");
  copyFileSync(path.join(fixtures, "transcript.jsonl"), file);
  return file;
};
const shellCall = (command: string, extra: Record<string, unknown> = {}) =>
  normalize({ session_id: "s-v5", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command }, ...extra });
const shellPost = (stdout: string, extra: Record<string, unknown> = {}) =>
  normalize({
    session_id: "s-v5",
    hook_event_name: "PostToolUse",
    tool_name: "Bash",
    tool_input: { command: "echo x" },
    tool_response: { stdout, stderr: "", interrupted: false },
    ...extra,
  });
/** Corre un hook como proceso real, con la telemetría redirigida. */
function run(script: string, payload: unknown, opts: { cwd: string; env?: Record<string, string> }) {
  const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_TELEMETRY: "1", ...opts.env };
  // Sin marcas de sesión ni interruptores de compactación heredados del host (L-005: PreCompact imprime según HARNESS_COMPACT*).
  for (const k of Object.keys(env)) {
    const inherited = !(opts.env && k in opts.env);
    if (inherited && (k.startsWith("HARNESS_COMPACT") || ["HARNESS_AGENT", "HARNESS_RUN_ID", "CLAUDE_PROJECT_DIR", "HARNESS_CALIB"].includes(k))) delete env[k];
  }
  return spawnSync(process.execPath, [script, "--runtime", "claude-code"], { cwd: opts.cwd, input: JSON.stringify(payload), encoding: "utf8", env });
}

describe("v5: el esquema es aditivo sobre v4", () => {
  it("TELEMETRY_SCHEMA es 5 y un evento v4 viejo sigue siendo válido para los lectores", () => {
    expect(TELEMETRY_SCHEMA).toBe(5);
    const v4 = { v: 4, ts: "2026-12-20T10:00:00.000Z", session: "s-old", runtime: "claude-code", phase: "post", kind: "shell", tool: "Bash", decision: "allow", rule: null, inject: false, cmd: "npm test", cmdLen: 8, branch: "fix/1581-gate", issue: "PROJ-1581", ok: true, outBytes: 12, tok: { in: 5, out: 10, cr: 1000, cw: 0, api: 1, tools: 1 } };
    const v3 = { v: 3, ts: "2026-11-01T10:00:00.000Z", session: "s-old", runtime: "claude-code", phase: "pre", kind: "read", tool: "Read", decision: "allow", rule: null, inject: false, cmd: "a.ts" };
    const v5 = buildEvent(shellCall("npm test"), { allowed: true }, new Date("2026-12-26T00:00:00Z"));
    const parsed = parseJsonl([v3, v4, v5].map((e) => JSON.stringify(e)).join("\n")) as Ev[];
    expect(parsed.map((e) => e.v)).toEqual([3, 4, 5]);
    expect(filterEvents(parsed)).toHaveLength(3);
    // Todo lo nuevo es opcional: un v5 sin atribución ni scripts no agrega esas claves.
    for (const key of ["agent", "run", "scripts", "help", "orch", "wake", "signals", "norepo"]) expect(v5).not.toHaveProperty(key);
    // Y los campos de v4 conservan nombre y forma.
    for (const key of ["v", "ts", "session", "runtime", "phase", "kind", "tool", "decision", "rule", "inject", "cmd", "cmdLen"]) expect(v5).toHaveProperty(key);
  });
});

describe("v5: agent (pegajoso por sesión) y run (por evento)", () => {
  it("resuelve agent y run de la rama agent/<agent>/<run> y el agent persiste al pasar a una rama de trabajo", () => {
    const dir = temp();
    const repo = fakeRepo("agent/fullstack-eng/08e44a90c551");
    const first = buildEvent(shellCall("git status", { cwd: repo }), { allowed: true }, { repoRoot: repo, dir });
    expect(first).toMatchObject({ agent: "fullstack-eng", run: "08e44a90c551" });
    expect(readFileSync(path.join(dir, "agent-s-v5.txt"), "utf8")).toBe("fullstack-eng");

    checkout(repo, "fix/1635-algo");
    const later = buildEvent(shellCall("git status", { cwd: repo }), { allowed: true }, { repoRoot: repo, dir });
    expect(later).toMatchObject({ agent: "fullstack-eng", branch: "fix/1635-algo", issue: "PROJ-1635" });
    expect(later.run).toBeUndefined();

    // Otra sesión en el mismo directorio no hereda el agente.
    const other = buildEvent(shellCall("git status", { cwd: repo, session_id: "s-otra" }), { allowed: true }, { repoRoot: repo, dir });
    expect(other.agent).toBeUndefined();
  });

  it("HARNESS_AGENT y HARNESS_RUN_ID mandan sobre la rama, y sin estado de sesión no se inventa nada", () => {
    const repo = fakeRepo("agent/qa-eng/aaaaaaaaaaaa");
    vi.stubEnv("HARNESS_AGENT", "pm");
    vi.stubEnv("HARNESS_RUN_ID", "run-77");
    expect(buildEvent(shellCall("ls", { cwd: repo }), { allowed: true }, { repoRoot: repo, dir: temp() })).toMatchObject({ agent: "pm", run: "run-77" });
    vi.unstubAllEnvs();
    expect(resolveAttribution({ branch: "main", cwds: ["/srv/app"], dir: temp(), session: "s" })).toEqual({ agent: "", run: "", runDir: "" });
    // Valores con caracteres raros no entran al evento.
    expect(resolveAttribution({ env: { HARNESS_AGENT: "a b; rm", HARNESS_RUN_ID: "x\ny" }, branch: "" })).toEqual({ agent: "", run: "", runDir: "" });
  });

  it("run sale del cwd con el patrón del adaptador y se evalúa en cada evento de la misma sesión", () => {
    const dir = temp();
    const base = temp("tel-v5-wd-");
    const repoA = fakeRepo("fix/1635-a", path.join(base, "gozs-1635-08e44a90c551", "workdir", "repo"));
    const repoB = fakeRepo("fix/1640-b", path.join(base, "gozs-1640-1f2e3d4c5b6a", "workdir", "repo"));
    const a = buildEvent(shellCall("ls", { cwd: repoA }), { allowed: true }, { repoRoot: repoA, dir });
    const b = buildEvent(shellCall("ls", { cwd: path.join(repoB, "src") }), { allowed: true }, { repoRoot: repoB, dir });
    expect(a.runDir).toBe("08e44a90c551");
    expect(b.runDir).toBe("1f2e3d4c5b6a");
    // La carpeta se reutiliza entre corridas: su id es runDir, nunca run.
    expect(a.run).toBeUndefined();
    // El patrón vive en el adaptador (o en harness/project.json), no en core.
    expect(loadTelemetryExtensions("").runCwd.length).toBeGreaterThan(0);
    expect(readFileSync(path.join(kitDir, "core", "guard", "telemetry.mjs"), "utf8")).not.toMatch(/workdir\(\?:/);
  });

  it("harness/project.json puede declarar su propio patrón de run (telemetry.run.cwd)", () => {
    const base = temp("tel-v5-own-");
    const repo = fakeRepo("main", path.join(base, "runs", "r-9f8e7d", "checkout"), { telemetry: { run: { cwd: "[\\\\/]runs[\\\\/](r-[0-9a-f]+)[\\\\/]" } } });
    expect(buildEvent(shellCall("ls", { cwd: repo }), { allowed: true }, { repoRoot: repo }).runDir).toBe("r-9f8e7d");
  });

  it("recordEvent escribe agent y run en events.jsonl (pre y post)", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const dir = temp();
    const repo = fakeRepo("agent/fullstack-eng/08e44a90c551");
    recordEvent(shellCall("ls", { cwd: repo }), { allowed: true }, { dir, repoRoot: repo });
    checkout(repo, "feat/12-x");
    recordEvent(shellPost("ok", { cwd: repo }), { allowed: true }, { dir, repoRoot: repo });
    const events = readEvents(dir);
    expect(events.map((e) => [e.v, e.phase, e.agent, e.run])).toEqual([
      [5, "pre", "fullstack-eng", "08e44a90c551"],
      [5, "post", "fullstack-eng", undefined],
    ]);
  });
});

describe("v5: tok.ctx y tok.ctx0 leídos del transcript", () => {
  it("ctx0 es el contexto de la primera llamada y ctx el de la última; el sidechain no los mueve", () => {
    const dir = temp();
    const transcript = transcriptCopy(dir);
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s-v5" })).toEqual({
      in: 32, out: 315, cr: 966_528, cw: 4700, api: 4, tools: 2, ctx: 24_725, ctx0: 23_012,
    });
  });

  it("la lectura sigue siendo incremental: una llamada nueva mueve ctx y deja ctx0", () => {
    const dir = temp();
    const transcript = transcriptCopy(dir);
    readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s-v5" });
    const offset = JSON.parse(readFileSync(path.join(dir, "usage-s-v5.json"), "utf8")).offset;
    expect(offset).toBe(readFileSync(transcript).length);
    appendFileSync(
      transcript,
      JSON.stringify({ type: "assistant", message: { id: "msg_04", content: [], usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 0 } } }) + "\n",
    );
    const tok = readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s-v5" });
    expect(tok).toMatchObject({ api: 5, ctx: 30_001, ctx0: 23_012 });
    expect(JSON.parse(readFileSync(path.join(dir, "usage-s-v5.json"), "utf8")).offset).toBeGreaterThan(offset);
  });

  it("un estado guardado antes de v5 (sin `first`) no inventa ctx0 ni relee el transcript", () => {
    const dir = temp();
    const transcript = transcriptCopy(dir);
    const size = readFileSync(transcript).length;
    writeFileSync(
      path.join(dir, "usage-s-v5.json"),
      JSON.stringify({ v: 1, path: transcript, offset: size, totals: { in: 23, out: 115, cr: 943_012, cw: 3500, api: 2, tools: 2 }, pendId: "msg_03", pend: { in: 9, out: 200, cr: 23_516, cw: 1200 }, lastTool: "toolu_02" }),
    );
    appendFileSync(
      transcript,
      JSON.stringify({ type: "assistant", message: { id: "msg_04", content: [], usage: { input_tokens: 1, output_tokens: 2, cache_read_input_tokens: 30_000, cache_creation_input_tokens: 0 } } }) + "\n",
    );
    const tok = readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s-v5" });
    expect(tok).toMatchObject({ api: 4, ctx: 30_001 });
    expect(tok).not.toHaveProperty("ctx0");
  });

  it("recordEvent lleva ctx/ctx0 en el `tok` de los eventos post", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const dir = temp();
    const repo = fakeRepo("fix/9-ctx");
    recordEvent(shellPost("ok", { cwd: repo, transcript_path: transcriptCopy(dir) }), { allowed: true }, { dir, repoRoot: repo });
    expect(readEvents(dir)[0]!.tok).toMatchObject({ ctx: 24_725, ctx0: 23_012, api: 4 });
  });
});

describe("v5: inBytes y outBytes", () => {
  it("inBytes mide lo que entra al contexto según la herramienta (bytes UTF-8)", () => {
    const pre = (tool_name: string, tool_input: Record<string, unknown>) =>
      buildEvent(normalize({ hook_event_name: "PreToolUse", tool_name, tool_input }), { allowed: true });
    expect(pre("Bash", { command: "echo ñandú", description: "no cuenta" }).inBytes).toBe(Buffer.byteLength("echo ñandú"));
    expect(pre("Write", { file_path: "/repo/a.ts", content: "áé\n" }).inBytes).toBe(5);
    expect(pre("Edit", { file_path: "/repo/a.ts", old_string: "uno", new_string: "dos y tres" }).inBytes).toBe(13);
    expect(pre("Grep", { pattern: "foo.*bar", path: "/repo/src" }).inBytes).toBe(8);
    expect(pre("Read", { file_path: "/repo/a.ts", limit: 10 }).inBytes).toBe(Buffer.byteLength(JSON.stringify({ file_path: "/repo/a.ts", limit: 10 })));
  });

  it("outBytes sale para todas las herramientas, no solo para la salida de shell", () => {
    const post = (tool_name: string, tool_input: Record<string, unknown>, tool_response: unknown) =>
      buildEvent(normalize({ hook_event_name: "PostToolUse", tool_name, tool_input, tool_response }), { allowed: true });
    expect(post("Bash", { command: "echo hi" }, { stdout: "hi", stderr: "", interrupted: false }).outBytes).toBe(2);
    expect(post("Bash", { command: "true" }, { stdout: "", stderr: "", interrupted: false }).outBytes).toBe(0);
    expect(post("Read", { file_path: "/r/a.ts" }, { type: "text", file: { filePath: "/r/a.ts", content: "línea\n", numLines: 1 } }).outBytes).toBe(7);
    expect(post("mcp__x__y", { q: 1 }, [{ type: "text", text: "abc" }, { type: "text", text: "de" }]).outBytes).toBe(6);
    expect(post("Grep", { pattern: "x" }, "a.ts:1:x").outBytes).toBe(8);
    const write = post("Write", { file_path: "/r/a.ts", content: "x" }, { filePath: "/r/a.ts", type: "create" });
    expect(write.outBytes).toBe(Buffer.byteLength(JSON.stringify({ filePath: "/r/a.ts", type: "create" })));
    // PostToolUseFailure no trae tool_response: el tamaño es el del error.
    const failed = buildEvent(normalize({ hook_event_name: "PostToolUseFailure", tool_name: "WebFetch", tool_input: { url: "https://x" }, error: "timeout" }), { allowed: true });
    expect(failed).toMatchObject({ kind: "other", ok: false, outBytes: 7 });
    // Un pre no lleva outBytes.
    expect(buildEvent(shellCall("ls"), { allowed: true })).not.toHaveProperty("outBytes");
  });
});

describe("v5: scripts del kit en cualquier segmento del comando", () => {
  it("detecta el script aunque no sea el primer comando", () => {
    const ev = buildEvent(shellCall("cd /srv/repo && git fetch origin && node harness-kit/core/scripts/harness-ship.mjs --title 'x' --body-file b.md"), { allowed: true });
    expect(ev.scripts).toEqual(["harness-ship"]);
    expect(ev).not.toHaveProperty("help");
  });

  it("junta varios scripts (core, adaptador, .sh, con envoltorios) sin repetir y solo en posición de comando", () => {
    const { scripts, help } = detectScripts(
      [
        "FOO=1 timeout 600 node harness-kit/core/scripts/harness-gate.mjs",
        "bash ./harness-kit/core/scripts/harness-gate.sh",
        "node harness-kit/adapters/multica/scripts/multica-ctx.mjs PROJ-1",
        "node harness-kit/core/scripts/harness-gate.mjs --again",
        "grep -n foo harness-kit/core/scripts/harness-clean.mjs",
        "echo 'node harness-kit/core/scripts/harness-render.mjs'",
      ].join(" && "),
    );
    expect(scripts).toEqual(["harness-gate", "multica-ctx"]);
    expect(help).toBe(false);
  });

  it("help: true solo cuando la invocación es nada más que --help o -h", () => {
    expect(detectScripts("node harness-kit/core/scripts/harness-ship.mjs --help")).toEqual({ scripts: ["harness-ship"], help: true });
    expect(detectScripts("cd x; node harness-kit/core/scripts/harness-clean.mjs -h")).toEqual({ scripts: ["harness-clean"], help: true });
    expect(detectScripts("node harness-kit/core/scripts/harness-ship.mjs --help --dry-run").help).toBe(false);
    // Forma real de L-004 (66 casos): la redirección y el pipe no son argumentos del script.
    expect(detectScripts("git status -s; node harness-kit/core/scripts/harness-ship.mjs --help 2>&1 | head -30")).toEqual({ scripts: ["harness-ship"], help: true });
    expect(detectScripts("node harness-kit/core/scripts/harness-ship.mjs")).toEqual({ scripts: ["harness-ship"], help: false });
    expect(detectScripts("npm test")).toEqual({ scripts: [], help: false });
  });

  it("lo detecta sobre el comando completo aunque `cmd` quede truncado a 1000 caracteres", () => {
    const command = `echo ${"relleno ".repeat(200)} && node harness-kit/core/scripts/harness-ship.mjs --pr`;
    const ev = buildEvent(shellCall(command), { allowed: true });
    expect(ev.cmdLen).toBeGreaterThan(CMD_MAX);
    expect(ev.cmd).toHaveLength(CMD_MAX);
    expect(ev.cmd).not.toContain("harness-ship");
    expect(ev.scripts).toEqual(["harness-ship"]);
  });
});

describe("v5: orch y wake (CLI del orquestador)", () => {
  const wakeSpec = loadTelemetryExtensions("").wake;

  it("orch lista los subcomandos en posición de comando, hasta 3 posicionales y sin ids", () => {
    const ev = buildEvent(
      shellCall('multica issue comment add PROJ-12 --content-file ./r.md && multica chat wakeup create --every 10m; multica issue get PROJ-12 --output json; echo "multica agent list"'),
      { allowed: true },
    );
    expect(ev.orch).toEqual(["issue comment add", "chat wakeup create", "issue get"]);
    expect(detectOrch('& "$env:MULTICA_CLI_PATH" issue status PROJ-1 in_review')).toEqual(["issue status"]);
    expect(detectOrch("git status && npm test")).toEqual([]);
  });

  it("wake: issue wakeup create --kind at --after 10m", () => {
    const ev = buildEvent(shellCall("multica issue wakeup create PROJ-12 --kind at --after 10m --note 'revisar CI'"), { allowed: true });
    expect(ev.orch).toEqual(["issue wakeup create"]);
    expect(ev.wake).toEqual({ scope: "issue", mode: "at" });
  });

  it("wake: chat wakeup create --every 10m", () => {
    expect(buildEvent(shellCall("multica chat wakeup create --every 10m"), { allowed: true }).wake).toEqual({ scope: "chat", mode: "every" });
  });

  it("wake: --until-pr y las demás condiciones --until-*", () => {
    expect(buildEvent(shellCall("cd repo && multica issue wakeup create PROJ-12 --until-pr checks"), { allowed: true }).wake).toEqual({ scope: "issue", mode: "until", cond: "pr" });
    expect(detectWake("multica issue wakeup create PROJ-12 --until-children-done", wakeSpec)).toEqual({ scope: "issue", mode: "until", cond: "children-done" });
    expect(detectWake("multica issue wakeup create PROJ-12 --until-status=done", wakeSpec)).toEqual({ scope: "issue", mode: "until", cond: "status" });
  });

  it("wake: cron y event, y solo cuando el comando crea el wakeup", () => {
    expect(detectWake("multica chat wakeup create --cron '0 9 * * 1'", wakeSpec)).toEqual({ scope: "chat", mode: "cron" });
    expect(detectWake("multica issue wakeup create PROJ-1 --kind event --event pr.merged", wakeSpec)).toEqual({ scope: "issue", mode: "event", cond: "pr.merged" });
    expect(detectWake("multica issue wakeup list PROJ-1", wakeSpec)).toBeNull();
    // Pedir la ayuda no crea nada (21 casos reales en L-004).
    expect(detectWake("multica issue wakeup create --help 2>/dev/null | head -40", wakeSpec)).toBeNull();
    expect(detectWake("echo 'multica issue wakeup create --every 1m'", wakeSpec)).toBeNull();
    expect(detectWake("multica issue wakeup create PROJ-1 --every 5m", null)).toBeNull();
    expect(buildEvent(shellCall("multica issue get PROJ-1"), { allowed: true })).not.toHaveProperty("wake");
  });
});

describe("v5: signals en la salida (solo post, escaneo acotado)", () => {
  const cases: Array<[string, string]> = [
    ["gh.checkout-worktree-lock", "fatal: 'fix/1-x' is already used by worktree at '/srv/wt'"],
    ["next.turbopack-root", "Error: Could not find the Next.js package (next/package.json) from the project directory"],
    ["gate.exit-75", "[harness gate] Sin turno (código 75): otro gate está corriendo"],
    ["gate.exit-124", "[harness gate] la etapa build se cortó por plazo"],
    ["clean.refused", "harness-clean: tmp/x no está en la lista de temporales"],
    ["vitest.rpc-timeout", 'Error: [vitest-worker]: Timeout calling "onTaskUpdate"'],
    ["agents-md.dirty", "## fix/1-x\n M AGENTS.md\n?? nuevo.txt"],
    ["orch.plain-mention", 'warning: "@qa-eng" is plain text and did not mention anyone'],
    ["orch.no-agent-triggered", "comment added; it triggered no agent through mentions or squad routing"],
    ["orch.content-file-outside", "error: --content-file /tmp/r.md resolves outside the current working directory"],
  ];

  // GOZS-1834 (O3): las señales orch.* solo cuentan si el comando corrió el CLI de Multica.
  const cliPost = (output: string) =>
    normalize({
      session_id: "s-v5",
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_input: { command: '"$MULTICA_CLI_PATH" issue comment add GOZS-1 --content-file ./r.md' },
      tool_response: { stdout: output, stderr: "", interrupted: false },
    });
  it.each(cases)("%s", (id, output) => {
    const ev = buildEvent(id.startsWith("orch.") ? cliPost(output) : shellPost(output), { allowed: true });
    expect(ev.signals).toEqual([id]);
  });

  it("la tabla de core tiene las 7 señales genéricas y las de orquestador vienen del adaptador", () => {
    expect(SIGNALS.map((s: { id: string }) => s.id)).toEqual(cases.slice(0, 7).map(([id]) => id));
    expect(loadTelemetryExtensions("").signals.map((s: { id: string }) => s.id)).toEqual(cases.slice(7).map(([id]) => id));
    expect(detectSignals(cases[8]![1], { signals: [] })).toEqual([]);
  });

  it("el overlay del repo puede sumar señales sin tocar core", () => {
    const repo = fakeRepo("main", undefined, { telemetry: { signals: [{ id: "db.lock-timeout", pattern: "canceling statement due to lock timeout" }, { id: "roto", pattern: "(" }] } });
    const ev = buildEvent(shellPost("ERROR: canceling statement due to lock timeout", { cwd: repo }), { allowed: true }, { repoRoot: repo });
    expect(ev.signals).toEqual(["db.lock-timeout"]);
  });

  it("junta varias etiquetas, no guarda el texto y un pre nunca lleva signals", () => {
    const out = `${cases[0]![1]}\n${cases[5]![1]}`;
    const ev = buildEvent(shellPost(out), { allowed: true });
    expect(ev.signals).toEqual(["gh.checkout-worktree-lock", "vitest.rpc-timeout"]);
    expect(JSON.stringify(ev)).not.toContain("onTaskUpdate");
    expect(buildEvent(shellCall(`echo "${cases[2]![1]}"`), { allowed: true })).not.toHaveProperty("signals");
    expect(buildEvent(shellPost("todo bien"), { allowed: true })).not.toHaveProperty("signals");
  });

  it("escanea solo los primeros y los últimos 64 KB de la salida", () => {
    const pad = "x".repeat(SIGNAL_SCAN_BYTES + 1000);
    const mark = cases[3]![1];
    expect(buildEvent(shellPost(`${mark}\n${pad}${pad}`), { allowed: true }).signals).toEqual(["gate.exit-124"]);
    expect(buildEvent(shellPost(`${pad}${pad}\n${mark}`), { allowed: true }).signals).toEqual(["gate.exit-124"]);
    const middle = buildEvent(shellPost(`${pad}\n${mark}\n${pad}`), { allowed: true });
    expect(middle).not.toHaveProperty("signals");
    expect(middle.outBytes).toBe(2 * pad.length + mark.length + 3);
    expect(normalize({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: {}, tool_response: { stdout: pad + pad + pad } }).signalText.length).toBeLessThanOrEqual(2 * SIGNAL_SCAN_BYTES + 1);
  });

  it("también mira la salida de herramientas que no son shell", () => {
    const ev = buildEvent(
      normalize({ hook_event_name: "PostToolUse", tool_name: "mcp__orq__comment", tool_input: {}, tool_response: [{ type: "text", text: cases[7]![1] }] }),
      { allowed: true },
    );
    expect(ev.signals).toEqual(["orch.plain-mention"]);
  });
});

describe("v5: fases de sesión turn, prompt y compact", () => {
  it("turn: un evento por Stop con la foto de tok, aunque no corran tests", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const dir = temp();
    const repo = fakeRepo("agent/qa-eng/0a1b2c3d4e5f");
    expect(recordSessionHook(repo, { ...hooks.stop, cwd: repo, transcript_path: transcriptCopy(dir) }, { dir })).toBe(true);
    const [ev] = readEvents(dir);
    expect(ev).toMatchObject({ v: 5, phase: "turn", kind: "session", tool: "Stop", decision: "allow", rule: null, cmd: "", session: "s-v5", agent: "qa-eng", run: "0a1b2c3d4e5f", branch: "agent/qa-eng/0a1b2c3d4e5f" });
    expect(ev!.tok).toMatchObject({ api: 4, ctx: 24_725, ctx0: 23_012 });
    expect(JSON.stringify(ev)).not.toContain("PRIVADO");
  });

  it("turn: harness-stop-tests lo registra en Stop y no en TaskCompleted", () => {
    const calls: unknown[][] = [];
    const record = (...args: unknown[]) => {
      calls.push(args);
      return true;
    };
    const git = () => "/srv/repo";
    expect(noteTurn({ hook_event_name: "Stop", session_id: "s" }, { cwd: "/srv/repo/src", git, record })).toBe(true);
    expect(noteTurn({ hook_event_name: "TaskCompleted", session_id: "s" }, { cwd: "/srv/repo", git, record })).toBe(false);
    expect(noteTurn({}, { cwd: "/srv/repo", git, record })).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0]![0]).toBe("/srv/repo");
    // Sin git o con el registro roto, el hook sigue: nunca lanza.
    const noGit = () => {
      throw new Error("no git");
    };
    expect(noteTurn({ hook_event_name: "Stop" }, { cwd: "/tmp/x", git: noGit, record })).toBe(true);
    expect(calls[1]![0]).toBe("/tmp/x");
    expect(noteTurn({ hook_event_name: "Stop" }, { cwd: "/tmp/x", git, record: () => { throw new Error("disco lleno"); } })).toBe(false);
  });

  it("turn: el script del hook Stop deja el evento aunque no haya código cambiado (sesión de chat)", () => {
    const dir = temp();
    const repo = fakeRepo("main");
    const res = spawnSync(process.execPath, [path.join(kitDir, "core", "scripts", "harness-stop-tests.mjs")], {
      cwd: repo,
      input: JSON.stringify({ ...hooks.stop, cwd: repo }),
      encoding: "utf8",
      env: { ...process.env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: dir },
    });
    expect(res.status).toBe(0);
    expect(res.stdout).toBe("");
    expect(readEvents(dir).map((e) => [e.phase, e.kind, e.tool])).toEqual([["turn", "session", "Stop"]]);
  });

  it("prompt: solo chars, nunca el texto", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const dir = temp();
    recordSessionHook("", { ...hooks.prompt, cwd: "/srv/x" }, { dir });
    const [ev] = readEvents(dir);
    expect(ev).toMatchObject({ v: 5, phase: "prompt", kind: "session", tool: "UserPromptSubmit", chars: hooks.prompt.prompt.length, cmd: "" });
    expect(ev).not.toHaveProperty("tok");
    expect(JSON.stringify(ev)).not.toContain("PRIVADO");
  });

  it("compact: when pre/post, trigger y tok; sin el resumen", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const dir = temp();
    const transcript_path = transcriptCopy(dir);
    recordSessionHook("", { ...hooks.pre_compact, transcript_path }, { dir });
    recordSessionHook("", { ...hooks.post_compact, transcript_path }, { dir });
    const events = readEvents(dir);
    expect(events.map((e) => [e.phase, e.kind, e.tool, e.when, e.trigger])).toEqual([
      ["compact", "session", "PreCompact", "pre", "auto"],
      ["compact", "session", "PostCompact", "post", "manual"],
    ]);
    for (const e of events) expect(e.tok).toMatchObject({ ctx: 24_725, ctx0: 23_012 });
    expect(JSON.stringify(events)).not.toContain("PRIVADO");
  });

  it("un hook que no es fase de sesión no registra nada, y HARNESS_TELEMETRY=0 se respeta", () => {
    const dir = temp();
    expect(recordSessionHook("", { hook_event_name: "PreToolUse", session_id: "s" }, { dir })).toBe(false);
    vi.stubEnv("HARNESS_TELEMETRY", "0");
    expect(recordSessionHook("", hooks.prompt, { dir })).toBe(true);
    expect(readEvents(dir)).toEqual([]);
  });

  it("guard-cli: registra prompt, compact y turn y sale con 0; solo PreCompact escribe stdout (las instrucciones del resumen, L-005)", () => {
    const dir = temp();
    const repo = fakeRepo("fix/3-sesion");
    // El stdout de UserPromptSubmit llegaría al modelo y el de PostCompact no lo usa nadie: los dos siguen vacíos.
    const expected: [Record<string, unknown>, string][] = [
      [hooks.prompt, ""],
      [hooks.pre_compact, COMPACT_INSTRUCTIONS + "\n"],
      [hooks.post_compact, ""],
      [hooks.stop, ""],
    ];
    for (const [payload, stdout] of expected) {
      const res = run(guardCli, { ...payload, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
      expect([res.status, res.stdout, res.stderr], String(payload.hook_event_name)).toEqual([0, stdout, ""]);
    }
    const events = readEvents(dir);
    expect(events.map((e) => e.phase)).toEqual(["prompt", "compact", "compact", "turn"]);
    for (const e of events) expect(e).toMatchObject({ v: 5, kind: "session", branch: "fix/3-sesion", issue: "PROJ-3" });
  });

  it("guard-cli: con el interruptor apagado (HARNESS_COMPACT=0 o HARNESS_COMPACT_INSTRUCTIONS=0) PreCompact no escribe stdout y el evento se registra igual", () => {
    const switches: Record<string, string>[] = [{ HARNESS_COMPACT: "0" }, { HARNESS_COMPACT_INSTRUCTIONS: "0" }];
    for (const off of switches) {
      const dir = temp();
      const repo = fakeRepo("fix/3-sesion");
      const res = run(guardCli, { ...hooks.pre_compact, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir, ...off } });
      expect([res.status, res.stdout, res.stderr], JSON.stringify(off)).toEqual([0, "", ""]);
      expect(readEvents(dir).map((e) => [e.phase, e.when, e.branch, e.issue])).toEqual([["compact", "pre", "fix/3-sesion", "PROJ-3"]]);
    }
  });
});

describe("v5: herramientas fuera del matcher (kind other, solo registro)", () => {
  it("guard-cli registra una llamada MCP pre y post sin cmd, siempre allow y sin contenido", () => {
    const dir = temp();
    const repo = fakeRepo("fix/4-mcp");
    const pre = run(guardCli, { ...hooks.pre_mcp, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
    const post = run(guardCli, { ...hooks.post_mcp, cwd: repo, transcript_path: transcriptCopy(dir) }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect([pre.status, pre.stdout.trim()]).toEqual([0, "{}"]);
    expect([post.status, post.stdout.trim()]).toEqual([0, "{}"]);
    const events = readEvents(dir);
    expect(events).toHaveLength(2);
    for (const e of events) {
      expect(e).toMatchObject({ v: 5, kind: "other", tool: "mcp__docs__read", decision: "allow", rule: null, inject: false, cmd: "", id: "toolu_02" });
      expect(e.inBytes).toBe(Buffer.byteLength(JSON.stringify(hooks.pre_mcp.tool_input)));
      expect(e).not.toHaveProperty("observed");
    }
    expect(events[0]).toMatchObject({ phase: "pre" });
    expect(events[0]).not.toHaveProperty("outBytes");
    expect(events[1]).toMatchObject({ phase: "post", ok: true, outBytes: Buffer.byteLength("CONTENIDO-PRIVADO del documento") });
    expect(events[1]!.tok).toMatchObject({ ctx: 24_725 });
    const raw = readFileSync(path.join(dir, "events.jsonl"), "utf8");
    expect(raw).not.toContain("SECRETO");
    expect(raw).not.toContain("PRIVADO");
  });

  it.each(["Agent", "Task", "ToolSearch", "WebFetch", "WebSearch", "TaskStop", "mcp__plugin_a_b__c"])("%s: kind other y allow", (tool_name) => {
    const call = normalize({ hook_event_name: "PreToolUse", tool_name, tool_input: { prompt: "TEXTO-PRIVADO", url: "https://interno.example/x" } }, { runtime: "claude-code" });
    const ev = buildEvent(call, { allowed: true });
    expect(ev).toMatchObject({ kind: "other", tool: tool_name, decision: "allow", cmd: "" });
    expect(JSON.stringify(ev)).not.toMatch(/PRIVADO|interno\.example/);
  });

  it("las herramientas vigiladas siguen pasando por las reglas (el desvío es solo para kind other)", () => {
    const dir = temp();
    const repo = fakeRepo("fix/5-reglas");
    const res = run(guardCli, { session_id: "s-v5", hook_event_name: "PreToolUse", cwd: repo, tool_name: "Bash", tool_input: { command: "git push --force origin main" } }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("[git.force-push]");
    expect(readEvents(dir)[0]).toMatchObject({ decision: "block", rule: "git.force-push", kind: "shell" });
  });
});

describe("v5: registro de hooks de Claude Code (fuentes, no generados)", () => {
  const contract = JSON.parse(readFileSync(path.join(kitDir, "core", "runtimes", "claude-code.json"), "utf8"));

  it("el contrato del runtime declara el matcher de solo registro y las fases de sesión", () => {
    expect(contract.hooks.log_only.matcher).toBe(".*");
    const re = new RegExp(contract.hooks.log_only.matcher);
    for (const tool of ["Bash", "Read", "Skill", "mcp__docs__read", "Agent", "WebFetch", "ToolSearch"]) expect(re.test(tool)).toBe(true);
    expect(contract.hooks.session.turn.event).toBe("Stop");
    expect(contract.hooks.session.prompt.event).toBe("UserPromptSubmit");
    expect(contract.hooks.session.compact.map((c: { event: string; when: string }) => [c.event, c.when])).toEqual([["PreCompact", "pre"], ["PostCompact", "post"]]);
  });

  it("el render emite el bloque de hooks desde el contrato", () => {
    const src = readFileSync(path.join(kitDir, "core", "scripts", "harness-render.mjs"), "utf8");
    expect(src).toContain("claudeHooks.log_only?.matcher");
    expect(src).toContain("...sessionHooks,");
    expect(src).toContain("claudeHooks.session?.prompt");
  });

  it("el instalador de usuario registra todas las tools y las fases de sesión, y --check lo confirma", () => {
    const home = temp("tel-v5-home-");
    const install = path.join(kitDir, "core", "plugins", "claude-code", "install.mjs");
    expect(spawnSync(process.execPath, [install, "--home", home], { encoding: "utf8" }).status).toBe(0);
    const settings = JSON.parse(readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
    for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) expect(settings.hooks[event][0].matcher).toBe(".*");
    for (const event of ["Stop", "TaskCompleted", "UserPromptSubmit", "PreCompact", "PostCompact"]) {
      expect(settings.hooks[event]).toHaveLength(1);
      expect(settings.hooks[event][0].hooks[0].command).toContain("harness-dispatch.mjs");
    }
    expect(settings.hooks.UserPromptSubmit[0].hooks[0].timeout).toBe(10);
    expect(spawnSync(process.execPath, [install, "--home", home, "--check"], { encoding: "utf8" }).status).toBe(0);
    // Reinstalar sobre un settings con el matcher viejo lo reemplaza sin duplicar.
    settings.hooks.PreToolUse[0].matcher = "Bash|PowerShell|Read|Grep|Glob|Write|Edit|NotebookEdit|Skill";
    writeFileSync(path.join(home, ".claude", "settings.json"), JSON.stringify(settings));
    expect(spawnSync(process.execPath, [install, "--home", home, "--check"], { encoding: "utf8" }).status).toBe(1);
    spawnSync(process.execPath, [install, "--home", home], { encoding: "utf8" });
    const again = JSON.parse(readFileSync(path.join(home, ".claude", "settings.json"), "utf8"));
    expect(again.hooks.PreToolUse.map((h: { matcher: string }) => h.matcher)).toEqual([".*"]);
  });
});

describe("v5: sesiones fuera de un repo con arnés (solo registro, nunca bloqueo)", () => {
  const outside = (name: string) => {
    const dir = path.join(temp("tel-v5-out-"), name, "workdir");
    mkdirSync(dir, { recursive: true });
    return dir;
  };
  const env = (userDir: string, extra: Record<string, string> = {}) => ({ HARNESS_USER_TELEMETRY_DIR: userDir, HARNESS_TELEMETRY_DIR: "", HARNESS_SESSION_DIR: temp("tel-v5-sess-"), ...extra });

  it("shouldRecordOutsideRepo: solo sesiones orquestadas o con opt-in explícito", () => {
    expect(shouldRecordOutsideRepo("/home/u/proyecto-personal", {})).toBe(false);
    expect(shouldRecordOutsideRepo("/w/gozs-1635-08e44a90c551/workdir", {})).toBe(true);
    expect(shouldRecordOutsideRepo("/home/u/x", { HARNESS_AGENT: "dogfood-user" })).toBe(true);
    expect(shouldRecordOutsideRepo("/home/u/x", { HARNESS_TELEMETRY_NOREPO: "1" })).toBe(true);
    expect(shouldRecordOutsideRepo("/w/gozs-1635-08e44a90c551/workdir", { HARNESS_TELEMETRY: "0" })).toBe(false);
    expect(shouldRecordOutsideRepo("/w/gozs-1635-08e44a90c551/workdir", { HARNESS_TELEMETRY_NOREPO: "0" })).toBe(false);
  });

  it("el despachador registra una sesión orquestada sin repo: tamaños y etiquetas, sin cmd, y no bloquea", () => {
    const userDir = temp("tel-v5-user-");
    const cwd = outside("gozs-1700-0123456789ab");
    const pre = run(dispatcher, { session_id: "s-dog", hook_event_name: "PreToolUse", cwd, tool_name: "Bash", tool_input: { command: "git push --force origin main && multica issue comment add PROJ-1 --content-file r.md" } }, { cwd, env: env(userDir, { HARNESS_AGENT: "dogfood-user" }) });
    expect([pre.status, pre.stdout, pre.stderr]).toEqual([0, "", ""]);
    const post = run(dispatcher, { session_id: "s-dog", hook_event_name: "PostToolUse", cwd, tool_name: "mcp__docs__read", tool_input: { id: "X" }, tool_response: [{ type: "text", text: "hola" }] }, { cwd, env: env(userDir, { HARNESS_AGENT: "dogfood-user" }) });
    expect([post.status, post.stdout]).toEqual([0, ""]);
    for (const payload of [hooks.prompt, hooks.stop, hooks.pre_compact]) {
      const res = run(dispatcher, { ...payload, session_id: "s-dog", cwd }, { cwd, env: env(userDir, { HARNESS_AGENT: "dogfood-user" }) });
      expect([res.status, res.stdout]).toEqual([0, ""]);
    }
    const events = readEvents(userDir);
    expect(events.map((e) => [e.phase, e.kind, e.tool])).toEqual([
      ["pre", "shell", "Bash"],
      ["post", "other", "mcp__docs__read"],
      ["prompt", "session", "UserPromptSubmit"],
      ["turn", "session", "Stop"],
      ["compact", "session", "PreCompact"],
    ]);
    for (const e of events) expect(e).toMatchObject({ v: 5, norepo: true, agent: "dogfood-user", runDir: "0123456789ab", decision: "allow", cmd: "", session: "s-dog" });
    expect(events[0]).toMatchObject({ orch: ["issue comment add"], rule: null });
    expect(events[0]!.inBytes).toBeGreaterThan(0);
    expect(events[1]).toMatchObject({ outBytes: 4 });
    expect(readFileSync(path.join(userDir, "events.jsonl"), "utf8")).not.toMatch(/force|PRIVADO/);
  });

  it("una sesión cualquiera fuera de un repo no deja nada, como antes", () => {
    const userDir = temp("tel-v5-user-");
    const cwd = outside("proyecto-personal");
    for (const payload of [
      { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } },
      { hook_event_name: "PostToolUse", tool_name: "mcp__x__y", tool_input: {}, tool_response: "ok" },
      hooks.prompt,
      hooks.stop,
    ]) {
      const res = run(dispatcher, { ...payload, session_id: "s-mia", cwd }, { cwd, env: env(userDir) });
      expect([res.status, res.stdout]).toEqual([0, ""]);
    }
    expect(existsSync(path.join(userDir, "events.jsonl"))).toBe(false);
  });

  it("dentro de un repo con arnés el despachador pasa las fases de sesión al guard del repo", () => {
    const dir = temp();
    const res = run(dispatcher, { ...hooks.prompt, cwd: path.resolve(kitDir, "..") }, { cwd: path.resolve(kitDir, ".."), env: { HARNESS_TELEMETRY_DIR: dir, HARNESS_SESSION_DIR: temp("tel-v5-sess-") } });
    expect([res.status, res.stdout]).toEqual([0, ""]);
    expect(readEvents(dir).map((e) => [e.phase, e.chars])).toEqual([["prompt", hooks.prompt.prompt.length]]);
  });
});

describe("v5: datos del orquestador declarados por el adaptador (archivo de contexto y envKeys)", () => {
  function taskFolder() {
    const workdir = path.join(temp("tel-v5-task-"), "gozs-1700-0123456789ab", "workdir");
    mkdirSync(path.join(workdir, ".multica"), { recursive: true });
    writeFileSync(path.join(workdir, ".multica", "daemon_task_context.json"), JSON.stringify({ managed_by: "x", agent_id: "3f2a9c1e-0000-4000-8000-00000000abcd", issue_id: "i-1" }));
    return workdir;
  }

  it("sin env ni rama, agent sale del archivo de contexto subiendo desde el cwd y queda pegajoso", () => {
    const dir = temp();
    const workdir = taskFolder();
    const repo = fakeRepo("fix/1700-x", path.join(workdir, "repo"));
    const ev = buildEvent(shellCall("ls", { cwd: path.join(repo, "harness") }), { allowed: true }, { repoRoot: repo, dir });
    expect(ev).toMatchObject({ agent: "3f2a9c1e-0000-4000-8000-00000000abcd", runDir: "0123456789ab" });
    expect(ev.run).toBeUndefined();
    rmSync(path.join(workdir, ".multica"), { recursive: true });
    expect(buildEvent(shellCall("ls", { cwd: repo }), { allowed: true }, { repoRoot: repo, dir }).agent).toBe("3f2a9c1e-0000-4000-8000-00000000abcd");
    // La rama y el entorno siguen mandando sobre el archivo.
    expect(resolveAttribution({ env: { HARNESS_AGENT: "qa-eng" }, cwds: [taskFolder()] }).agent).toBe("qa-eng");
    expect(shouldRecordOutsideRepo(taskFolder(), {})).toBe(true);
  });

  it("session-start lleva los NOMBRES de las variables del orquestador, nunca sus valores", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    vi.stubEnv("MULTICA_TASK_ID", "valor-secreto-1");
    vi.stubEnv("MULTICA_CLI_PATH", "C:/valor-secreto-2/multica.exe");
    vi.stubEnv("OTRA_VARIABLE", "x");
    const dir = temp();
    recordSessionStart("", { runtime: "claude-code", session: "s-env", repoResolved: true, deferred: false, chars: 10, dir });
    const [ev] = readEvents(dir);
    expect(ev).toMatchObject({ phase: "session-start", kind: "session" });
    expect(ev!.envKeys).toEqual(expect.arrayContaining(["MULTICA_CLI_PATH", "MULTICA_TASK_ID"]));
    expect(ev!.envKeys.every((k: string) => k.startsWith("MULTICA_"))).toBe(true);
    expect(JSON.stringify(ev)).not.toContain("valor-secreto");
    expect(envKeyNames({ PATH: "x", HOME: "y" })).toEqual([]);
  });
});

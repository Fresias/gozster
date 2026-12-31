// L-005: compactación del contexto y relevo dentro de la misma sesión (Claude Code).
// PreCompact -> instrucciones para el resumen + foto de estado; SessionStart(compact) -> relevo acotado.
// Sin red: git local y homes temporales.
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const compact = await import(pathToFileURL(path.join(kitDir, "core", "guard", "compact.mjs")).href);
const KIT_PARTS = ["core", "adapters"];

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));
function temp(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(d);
  return d;
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

type Ev = Record<string, unknown>;
const readEvents = (dir: string): Ev[] =>
  existsSync(path.join(dir, "events.jsonl"))
    ? readFileSync(path.join(dir, "events.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ev)
    : [];

const PROGRESS = "# GOZS-1700 — feat/1700-relevo\n- hecho: módulo\n- falta: specs\n- próximo: npx vitest run x\n";
const GATE_FAILED = { ok: false, ts: "2026-12-25T10:00:00.000Z", head: "x", failed_stage: "test", exit_code: 1, total_ms: 9000, log_path: ".harness/gate.log", error_excerpt: "FAIL a.spec.ts" };

/** Repo git real: base origin/main, rama feat/1700-relevo con 1 commit propio, un archivo sucio y `.harness/` con notas, gate y acciones. */
function repoWithWork(opts: { project?: Record<string, unknown>; withKit?: boolean; breakCompact?: boolean; breakContext?: boolean } = {}): { workdir: string; repo: string } {
  const workdir = temp("compact-l005-");
  const repo = path.join(workdir, "repo");
  mkdirSync(path.join(repo, "harness"), { recursive: true });
  if (opts.withKit) {
    for (const p of KIT_PARTS) cpSync(path.join(kitDir, p), path.join(repo, "harness-kit", p), { recursive: true });
    if (opts.breakCompact) writeFileSync(path.join(repo, "harness-kit", "core", "guard", "compact.mjs"), "throw new Error('roto a propósito');\n");
    if (opts.breakContext) writeFileSync(path.join(repo, "harness-kit", "core", "scripts", "harness-context.mjs"), "process.exit(3);\n");
  }
  writeFileSync(path.join(repo, "harness", "project.json"), JSON.stringify({ name: "c", issue_prefix: "GOZS", runtimes: [], ...opts.project }));
  writeFileSync(path.join(repo, ".gitignore"), ".harness/\n");
  writeFileSync(path.join(repo, "a.txt"), "uno\n");
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "base");
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(repo, "checkout", "-q", "-b", "feat/1700-relevo");
  writeFileSync(path.join(repo, "b.txt"), "dos\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "feat: paso uno del relevo");
  writeFileSync(path.join(repo, "a.txt"), "uno cambiado\n");
  mkdirSync(path.join(repo, ".harness"), { recursive: true });
  writeFileSync(path.join(repo, ".harness", "progress.md"), PROGRESS);
  writeFileSync(path.join(repo, ".harness", "last-gate.json"), JSON.stringify(GATE_FAILED));
  writeFileSync(
    path.join(repo, ".harness", "last-actions.jsonl"),
    [1, 2].map((i) => JSON.stringify({ ts: `2026-12-25T10:0${i}:00.000Z`, runtime: "claude-code", tool: "Bash", ok: true, cmd_short: `npx vitest run spec-${i}` })).join("\n") + "\n",
  );
  return { workdir, repo };
}

/** Entorno determinista: sin interruptores heredados ni marcas de sesión del host. */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HARNESS_TELEMETRY: "1", MULTICA_CLI_PATH: path.join(tmpdir(), "no-multica-cli"), GH_TOKEN: "", ANTHROPIC_MODEL: "", HARNESS_MODEL: "" };
  for (const k of Object.keys(env)) if (k.startsWith("HARNESS_COMPACT") || ["CLAUDE_PROJECT_DIR", "HARNESS_AGENT", "HARNESS_RUN_ID", "HARNESS_CALIB"].includes(k)) delete env[k];
  return { ...env, HARNESS_SESSION_DIR: temp("compact-l005-sess-"), ...extra };
}
function run(script: string, payload: unknown, opts: { cwd: string; env?: Record<string, string> }) {
  return spawnSync(process.execPath, [script, "--runtime", "claude-code"], { cwd: opts.cwd, input: JSON.stringify(payload), encoding: "utf8", env: cleanEnv(opts.env) });
}

const guardCli = path.join(kitDir, "core", "guard", "guard-cli.mjs");
const dispatcher = path.join(kitDir, "core", "plugins", "claude-code", "dispatch.mjs");
const PRE = { session_id: "s-compact", hook_event_name: "PreCompact", trigger: "auto", custom_instructions: null };
const POST = { session_id: "s-compact", hook_event_name: "PostCompact", trigger: "auto", compact_summary: "RESUMEN-PRIVADO" };
const countFirst = (text: string) => (text.match(/Primero:/g) || []).length;

describe("L-005 compact: instrucciones para el resumen (PreCompact)", () => {
  it("el texto es fijo, corto, en español y pide lo que no se puede perder, sin datos sensibles", () => {
    const text: string = compact.COMPACT_INSTRUCTIONS;
    for (const needle of ["Issue y rama", "Criterios de aceptación pendientes", "Archivos tocados", "Decisiones tomadas", "resultado del gate", "próximo paso"]) expect(text).toContain(needle);
    expect(text).toContain("No copies secretos");
    expect(text.length).toBeLessThan(800);
    expect(text).not.toMatch(/GOZS|multica|gozster/i);
  });

  it("se apaga por entorno (todo o solo esto) y por harness/project.json", () => {
    const { repo } = repoWithWork();
    expect(compact.compactInstructions(repo, {})).toBe(compact.COMPACT_INSTRUCTIONS);
    expect(compact.compactInstructions(repo, { HARNESS_COMPACT: "0" })).toBe("");
    expect(compact.compactInstructions(repo, { HARNESS_COMPACT_INSTRUCTIONS: "0" })).toBe("");
    expect(compact.compactEnabled(repo, "snapshot", { HARNESS_COMPACT_INSTRUCTIONS: "0" })).toBe(true);
    expect(compact.compactInstructions(repoWithWork({ project: { compact: false } }).repo, {})).toBe("");
    const partial = repoWithWork({ project: { compact: { instructions: false } } }).repo;
    expect(compact.compactInstructions(partial, {})).toBe("");
    expect(compact.compactEnabled(partial, "relay", {})).toBe(true);
    expect(compact.compactEnabled(repo, "otra-cosa", {})).toBe(false);
  });

  it("guard-cli: PreCompact imprime las instrucciones, registra el evento y sale con 0; PostCompact no imprime nada", () => {
    const { repo } = repoWithWork();
    const dir = temp("compact-l005-tel-");
    const pre = run(guardCli, { ...PRE, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect([pre.status, pre.stdout, pre.stderr]).toEqual([0, compact.COMPACT_INSTRUCTIONS + "\n", ""]);
    const post = run(guardCli, { ...POST, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect([post.status, post.stdout, post.stderr]).toEqual([0, "", ""]);
    expect(readEvents(dir).map((e) => [e.phase, e.when])).toEqual([["compact", "pre"], ["compact", "post"]]);
    expect(readFileSync(path.join(dir, "events.jsonl"), "utf8")).not.toContain("PRIVADO");
  });

  it("guard-cli: con HARNESS_COMPACT=0 no hay texto ni foto, y el evento se registra igual", () => {
    const { repo } = repoWithWork();
    const dir = temp("compact-l005-tel-");
    const res = run(guardCli, { ...PRE, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir, HARNESS_COMPACT: "0" } });
    expect([res.status, res.stdout, res.stderr]).toEqual([0, "", ""]);
    expect(existsSync(path.join(repo, compact.SNAPSHOT_FILE))).toBe(false);
    expect(readEvents(dir).map((e) => e.phase)).toEqual(["compact"]);
  });

  it("despachador de usuario: reenvía las instrucciones del guard en PreCompact y nada en PostCompact", () => {
    const { workdir, repo } = repoWithWork({ withKit: true });
    const dir = temp("compact-l005-tel-");
    const pre = run(dispatcher, { ...PRE, cwd: workdir }, { cwd: workdir, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect([pre.status, pre.stdout]).toEqual([0, compact.COMPACT_INSTRUCTIONS + "\n"]);
    expect(existsSync(path.join(repo, compact.SNAPSHOT_FILE))).toBe(true);
    const post = run(dispatcher, { ...POST, cwd: workdir }, { cwd: workdir, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect([post.status, post.stdout]).toEqual([0, ""]);
    const off = run(dispatcher, { ...PRE, cwd: workdir }, { cwd: workdir, env: { HARNESS_TELEMETRY_DIR: dir, HARNESS_COMPACT_INSTRUCTIONS: "0" } });
    expect([off.status, off.stdout]).toEqual([0, ""]);
  });
});

describe("L-005 compact: foto de estado antes de compactar", () => {
  it("deja .harness/compact-state.md con rama, commits propios, árbol, gate y acciones, sin pisar progress.md", async () => {
    const { repo } = repoWithWork();
    const res = await compact.writeSnapshot(repo, { trigger: "auto", now: Date.parse("2026-12-25T12:00:00.000Z"), env: {} });
    const file = path.join(repo, ".harness", "compact-state.md");
    expect(res).toEqual({ file, chars: readFileSync(file, "utf8").length });
    const text = readFileSync(file, "utf8");
    expect(text.split("\n")[0]).toMatch(/^<!-- Foto del arnés antes de compactar \(2026-12-25T12:00:00\.000Z, auto\)\. .*no la edites.* -->$/);
    expect(text).toContain("# Relevo: feat/1700-relevo");
    expect(text).toContain("base `origin/main` | 1 commit(s) propios");
    expect(text).toContain("feat: paso uno del relevo");
    expect(text).toContain(" M a.txt");
    expect(text).toContain("FALLÓ en `test` (exit 1)");
    expect(text).toContain("npx vitest run spec-2");
    expect(text.length).toBeLessThanOrEqual(compact.SNAPSHOT_MAX_CHARS + 300);
    expect(readFileSync(path.join(repo, ".harness", "progress.md"), "utf8")).toBe(PROGRESS);
    expect(git(repo, "status", "--short")).toBe("M a.txt");
  });

  it("guard-cli en PreCompact la escribe; apagada (entorno o proyecto) no deja archivo", async () => {
    const { repo } = repoWithWork();
    const res = run(guardCli, { ...PRE, trigger: "manual", cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY: "0" } });
    expect(res.status).toBe(0);
    expect(readFileSync(path.join(repo, compact.SNAPSHOT_FILE), "utf8")).toMatch(/^<!-- Foto del arnés antes de compactar \([^)]*, manual\)/);
    expect(readFileSync(path.join(repo, ".harness", "progress.md"), "utf8")).toBe(PROGRESS);

    const off = repoWithWork().repo;
    expect(await compact.writeSnapshot(off, { env: { HARNESS_COMPACT_SNAPSHOT: "0" } })).toBeNull();
    const offProject = repoWithWork({ project: { compact: { snapshot: false } } }).repo;
    expect(await compact.writeSnapshot(offProject, { env: {} })).toBeNull();
    for (const r of [off, offProject]) expect(existsSync(path.join(r, compact.SNAPSHOT_FILE))).toBe(false);
  });

  it("fuera de un checkout git o con un fallo interno devuelve null y no escribe nada", async () => {
    const none = temp("compact-l005-none-");
    expect(await compact.writeSnapshot(none, { env: {} })).toBeNull();
    expect(existsSync(path.join(none, ".harness"))).toBe(false);
    const { repo } = repoWithWork();
    const boom = { buildResume: () => { throw new Error("boom"); } };
    expect(await compact.writeSnapshot(repo, { env: {}, resume: boom })).toBeNull();
    expect(await compact.writeSnapshot("", { env: {} })).toBeNull();
  });
});

describe("L-005 compact: relevo después de compactar", () => {
  it("buildRelay: estado vivo del checkout, un único «Primero:» y menos de 1.000 tokens", async () => {
    const { repo } = repoWithWork();
    const { text, state } = await compact.buildRelay(repo, {});
    expect(text.startsWith("[harness SessionStart: compact] El contexto se acaba de compactar")).toBe(true);
    expect(text).toContain("# Relevo: feat/1700-relevo");
    expect(text).toContain("- falta: specs");
    expect(countFirst(text)).toBe(1);
    expect(text).toContain("- **Primero:** Hay cambios sin commitear");
    expect(state).toMatchObject({ branch: "feat/1700-relevo", base: "origin/main", ahead: 1, dirty: 1 });
    expect(text.length).toBeLessThanOrEqual(compact.RELAY_MAX_CHARS);
    expect(compact.RELAY_MAX_CHARS / 3).toBeLessThan(1000);
  });

  it("límite de tamaño: notas, árbol, gate y acciones enormes siguen entrando en el tope, con un solo «Primero:»", async () => {
    const { workdir, repo } = repoWithWork();
    writeFileSync(path.join(repo, ".harness", "progress.md"), ["# GOZS-1700 — feat/1700-relevo", ...Array.from({ length: 60 }, (_, i) => `- Primero: nota ${i} ${"x".repeat(180)}`)].join("\n"));
    for (let i = 0; i < 40; i++) writeFileSync(path.join(repo, `sucio-${i}-${"n".repeat(60)}.txt`), "x\n");
    writeFileSync(path.join(repo, ".harness", "last-gate.json"), JSON.stringify({ ...GATE_FAILED, error_excerpt: Array.from({ length: 50 }, (_, i) => `error ${i} ${"e".repeat(150)}`).join("\n") }));
    writeFileSync(
      path.join(repo, ".harness", "last-actions.jsonl"),
      Array.from({ length: 20 }, (_, i) => JSON.stringify({ ts: "2026-12-25T10:00:00.000Z", runtime: "claude-code", tool: "Bash", ok: true, cmd_short: `Primero: cmd ${i} ${"c".repeat(150)}` })).join("\n"),
    );
    const { text } = await compact.buildRelay(repo, { cwd: workdir });
    expect(text.length).toBeLessThanOrEqual(compact.RELAY_MAX_CHARS);
    expect(countFirst(text)).toBe(1);
    expect(text).toContain("- **Primero:**");
    expect(text).toContain(`cwd: ${workdir} | repo: ${repo}.`);
    expect(text).toContain("recortado a");
  });

  it("si harness-resume falla usa la foto previa; sin foto ni git no dice nada", async () => {
    const { repo } = repoWithWork();
    await compact.writeSnapshot(repo, { env: {} });
    const boom = { buildResume: () => { throw new Error("boom"); } };
    const { text, state } = await compact.buildRelay(repo, { resume: boom });
    expect(state).toBeNull();
    expect(text).toContain("Foto previa a compactar: `.harness/compact-state.md`.");
    expect(text).toContain("# Relevo: feat/1700-relevo");
    expect(text).not.toContain("<!--");
    expect(countFirst(text)).toBe(1);
    expect(await compact.buildRelay(repoWithWork().repo, { resume: boom })).toEqual({ text: "", state: null });
    expect(await compact.buildRelay(temp("compact-l005-none-"), {})).toEqual({ text: "", state: null });
    expect(await compact.buildRelay("", {})).toEqual({ text: "", state: null });
  });

  it("deliverRelay: registra session-start y resume con el tamaño inyectado; apagado o roto devuelve vacío sin registrar", async () => {
    const { repo } = repoWithWork();
    const calls: [string, Ev][] = [];
    const telemetry = {
      readTranscriptModel: () => "modelo-x",
      recordSessionStart: (_r: string, info: Ev) => calls.push(["session-start", info]),
      recordResume: (_r: string, info: Ev) => calls.push(["resume", info]),
    };
    const text: string = await compact.deliverRelay(repo, { session: "s9", transcriptPath: "/t.jsonl", env: {}, telemetry });
    expect(text).toContain("# Relevo: feat/1700-relevo");
    expect(calls).toEqual([
      ["session-start", { runtime: "claude-code", session: "s9", repoResolved: true, deferred: false, chars: text.length, model: "modelo-x" }],
      ["resume", { runtime: "claude-code", session: "s9", chars: text.length, progress: true, gate: "failed", ahead: 1, dirty: 1 }],
    ]);
    calls.length = 0;
    expect(await compact.deliverRelay(repo, { env: { HARNESS_COMPACT_RELAY: "0" }, telemetry })).toBe("");
    expect(await compact.deliverRelay(repo, { env: { HARNESS_COMPACT: "0" }, telemetry })).toBe("");
    expect(await compact.deliverRelay(repo, { env: {}, telemetry, resume: { buildResume: () => { throw new Error("boom"); } } })).toBe("");
    expect(calls).toEqual([]);
    const broken = { ...telemetry, recordSessionStart: () => { throw new Error("tel"); } };
    expect(await compact.deliverRelay(repo, { env: {}, telemetry: broken })).toContain("# Relevo:");
  });
});

describe("L-005 compact: SessionStart en el despachador de Claude Code", () => {
  const { workdir, repo } = repoWithWork({ withKit: true });
  const start = (source: string, env: Record<string, string> = {}, cwd = workdir) =>
    run(dispatcher, { hook_event_name: "SessionStart", source, cwd, session_id: "s-ss" }, { cwd, env });
  const context = (res: { stdout: string }): string => JSON.parse(res.stdout).hookSpecificOutput.additionalContext;

  it("origen compact: inyecta el relevo (no el contexto de inicio) y deja session-start + resume con su tamaño", () => {
    const dir = temp("compact-l005-tel-");
    const res = start("compact", { HARNESS_TELEMETRY_DIR: dir });
    expect([res.status, res.stderr]).toEqual([0, ""]);
    expect(JSON.parse(res.stdout).hookSpecificOutput.hookEventName).toBe("SessionStart");
    const text = context(res);
    expect(text.startsWith("[harness SessionStart: compact]")).toBe(true);
    expect(text).toContain("# Relevo: feat/1700-relevo");
    expect(text).toContain(`cwd: ${workdir} | repo: `);
    expect(text).not.toContain("== Rama ==");
    expect(text).not.toContain("Contexto inicial");
    expect(countFirst(text)).toBe(1);
    expect(text.length).toBeLessThanOrEqual(compact.RELAY_MAX_CHARS);
    const events = readEvents(dir);
    expect(events.map((e) => [e.phase, e.tool, e.chars, e.session])).toEqual([
      ["session-start", "SessionStart", text.length, "s-ss"],
      ["resume", "harness-resume", text.length, "s-ss"],
    ]);
    expect(events[1]).toMatchObject({ runtime: "claude-code", progress: true, gate: "failed", ahead: 1, dirty: 1, branch: "feat/1700-relevo" });
  });

  it("origen startup o clear: sigue recibiendo el contexto de inicio, sin relevo ni evento resume", () => {
    for (const source of ["startup", "clear"]) {
      const dir = temp("compact-l005-tel-");
      const text = context(start(source, { HARNESS_TELEMETRY_DIR: dir }));
      expect(text.startsWith("[harness SessionStart] cwd: ")).toBe(true);
      expect(text).toContain("Contexto inicial (no hace falta correr harness-context):");
      expect(text).toContain("== Rama ==");
      expect(text).not.toContain("# Relevo:");
      expect(readEvents(dir).map((e) => e.phase)).toEqual(["session-start"]);
    }
  });

  it("origen compact con el relevo apagado: el contexto de inicio, igual que antes", () => {
    const switches: Record<string, string>[] = [{ HARNESS_COMPACT_RELAY: "0" }, { HARNESS_COMPACT: "0" }];
    for (const env of switches) {
      const dir = temp("compact-l005-tel-");
      const text = context(start("compact", { ...env, HARNESS_TELEMETRY_DIR: dir }));
      expect(text).toContain("== Rama ==");
      expect(text).not.toContain("# Relevo:");
      expect(readEvents(dir).map((e) => e.phase)).toEqual(["session-start"]);
    }
  });

  it("fuera de un repo con arnés: sin salida y exit 0", () => {
    const none = temp("compact-l005-none-");
    const res = start("compact", {}, none);
    expect([res.status, res.stdout, res.stderr]).toEqual([0, "", ""]);
  });
});

describe("L-005 compact: un fallo interno nunca rompe al agente (kit instalado con el módulo roto)", () => {
  /** Kit instalado como lo deja install.mjs: ~/.claude/hooks/harness-dispatch.mjs + harness-kit/, igual a origin/main del repo. */
  function installedBroken(opts: { breakContext?: boolean } = {}) {
    const { workdir, repo } = repoWithWork({ withKit: true, breakCompact: true, ...opts });
    git(repo, "update-ref", "refs/remotes/origin/main", "refs/heads/main");
    const hooks = path.join(temp("compact-l005-home-"), ".claude", "hooks");
    mkdirSync(hooks, { recursive: true });
    cpSync(path.join(repo, "harness-kit"), path.join(hooks, "harness-kit"), { recursive: true });
    cpSync(dispatcher, path.join(hooks, "harness-dispatch.mjs"));
    return { workdir, repo, dispatch: path.join(hooks, "harness-dispatch.mjs") };
  }

  it("guard-cli con compact.mjs roto: PreCompact sale con 0, sin texto, y el evento queda registrado", () => {
    const { repo } = repoWithWork({ withKit: true, breakCompact: true });
    const dir = temp("compact-l005-tel-");
    const res = run(path.join(repo, "harness-kit", "core", "guard", "guard-cli.mjs"), { ...PRE, cwd: repo }, { cwd: repo, env: { HARNESS_TELEMETRY_DIR: dir } });
    expect([res.status, res.stdout, res.stderr]).toEqual([0, "", ""]);
    expect(existsSync(path.join(repo, compact.SNAPSHOT_FILE))).toBe(false);
    expect(readEvents(dir).map((e) => e.phase)).toEqual(["compact"]);
  });

  it("despachador con compact.mjs roto: PreCompact sin texto; SessionStart(compact) cae al contexto de inicio", () => {
    const { workdir, dispatch } = installedBroken();
    const pre = run(dispatch, { ...PRE, cwd: workdir }, { cwd: workdir, env: { HARNESS_TELEMETRY: "0" } });
    expect([pre.status, pre.stdout]).toEqual([0, ""]);
    const res = run(dispatch, { hook_event_name: "SessionStart", source: "compact", cwd: workdir, session_id: "s-roto" }, { cwd: workdir, env: { HARNESS_TELEMETRY: "0" } });
    expect(res.status).toBe(0);
    const text: string = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    expect(text).toContain("== Rama ==");
    expect(text).not.toContain("# Relevo:");
  });

  it("despachador con el relevo y el contexto de inicio rotos: exit 0 y sin texto", () => {
    const { workdir, dispatch } = installedBroken({ breakContext: true });
    const res = run(dispatch, { hook_event_name: "SessionStart", source: "compact", cwd: workdir, session_id: "s-roto" }, { cwd: workdir, env: { HARNESS_TELEMETRY: "0" } });
    expect([res.status, res.stdout]).toEqual([0, ""]);
  });

  it("entrada que no es JSON en el despachador: exit 0 y sin texto", () => {
    const res = spawnSync(process.execPath, [dispatcher], { input: "no-json", encoding: "utf8", env: cleanEnv() });
    expect([res.status, res.stdout]).toEqual([0, ""]);
  });
});

describe("L-005 compact: install.mjs y la ventana de auto-compactación", () => {
  const install = path.join(kitDir, "core", "plugins", "claude-code", "install.mjs");
  const cli = (home: string, args: string[] = [], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, [install, "--home", home, ...args], { encoding: "utf8", env: cleanEnv(env) });
  function home(settings: Record<string, unknown>): { dir: string; file: string; read: () => Record<string, any> } {
    const dir = temp("compact-l005-home-");
    const file = path.join(dir, ".claude", "settings.json");
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(settings));
    return { dir, file, read: () => JSON.parse(readFileSync(file, "utf8")) };
  }
  const warnings = (stdout: string) => stdout.split("\n").filter((l) => l.startsWith("claude-code compact: AVISO"));

  it("--check avisa sin fallar: clave ausente (línea de la raíz) y valor por modelo mayor a 250000 (línea del modelo)", () => {
    const h = home({ model: "claude-sonnet-5-6", modelSettings: { "claude-opus-5-5": { autoCompactWindow: 800000 } } });
    expect(cli(h.dir).status).toBe(0);
    const before = readFileSync(h.file, "utf8");
    const res = cli(h.dir, ["--check"]);
    expect(res.status).toBe(0);
    expect(res.stdout.split("\n")[0]).toBe("claude-code user guard: installed");
    const file = h.file.replace(/\\/g, "/");
    expect(warnings(res.stdout)).toEqual([
      `claude-code compact: AVISO autoCompactWindow = 800000 (> 250000) para claude-opus-5-5. En ${file} cambiá: "modelSettings": { "claude-opus-5-5": { "autoCompactWindow": 200000 } } (o: node harness-kit/core/plugins/claude-code/install.mjs --compact-window 200000 --compact-models claude-opus-5-5)`,
      `claude-code compact: AVISO autoCompactWindow ausente para claude-sonnet-5-6. En ${file} agregá en la raíz: "autoCompactWindow": 200000 (o: node harness-kit/core/plugins/claude-code/install.mjs --compact-window 200000)`,
    ]);
    expect(readFileSync(h.file, "utf8")).toBe(before);
    expect(warnings(cli(h.dir, ["--check"], { HARNESS_COMPACT: "0" }).stdout)).toEqual([]);
  });

  it("--check: sin settings de modelos avisa por la raíz; con valores dentro del tope no avisa; el hook faltante sigue saliendo con 1", () => {
    const empty = home({});
    const missing = cli(empty.dir, ["--check"]);
    expect(missing.status).toBe(1);
    expect(warnings(missing.stdout)).toHaveLength(1);
    expect(warnings(missing.stdout)[0]).toContain("ausente para los modelos sin entrada propia");

    const fine = home({ model: "claude-sonnet-5-6", autoCompactWindow: 200000, modelSettings: { "claude-opus-5-5": { autoCompactWindow: "250k" } } });
    cli(fine.dir);
    const ok = cli(fine.dir, ["--check"]);
    expect([ok.status, warnings(ok.stdout)]).toEqual([0, []]);
    expect(warnings(cli(fine.dir, ["--check", "--compact-models", "claude-haiku-5-5"]).stdout)).toEqual([]);

    const auto = home({ autoCompactWindow: "auto", modelSettings: { "claude-opus-5-5": { autoCompactWindow: "1M" } } });
    const lines = warnings(cli(auto.dir, ["--check"]).stdout);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("autoCompactWindow = 1000000 (> 250000) para claude-opus-5-5");

    const byEnv = home({ env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: "150000" }, modelSettings: { "claude-opus-5-5": { autoCompactWindow: 800000 } } });
    expect(warnings(cli(byEnv.dir, ["--check"]).stdout)).toEqual([]);
  });

  it("sin --compact-window el instalador no toca el valor (y avisa); con la opción lo fija para los modelos indicados", () => {
    const h = home({ model: "claude-sonnet-5-6", theme: "dark", modelSettings: { "claude-opus-5-5": { autoCompactWindow: 800000, effort: "high" } } });
    const plain = cli(h.dir);
    expect(plain.status).toBe(0);
    expect(warnings(plain.stdout)).toHaveLength(2);
    expect(h.read().autoCompactWindow).toBeUndefined();
    expect(h.read().modelSettings).toEqual({ "claude-opus-5-5": { autoCompactWindow: 800000, effort: "high" } });

    const set = cli(h.dir, ["--compact-window", "200000", "--compact-models", "claude-opus-5-5,claude-sonnet-5-6"]);
    expect(set.status).toBe(0);
    expect(set.stdout).toContain('claude-code compact: modelSettings["claude-opus-5-5"].autoCompactWindow: 800000 -> 200000');
    expect(set.stdout).toContain('claude-code compact: modelSettings["claude-sonnet-5-6"].autoCompactWindow: ausente -> 200000');
    expect(h.read().modelSettings).toEqual({ "claude-opus-5-5": { autoCompactWindow: 200000, effort: "high" }, "claude-sonnet-5-6": { autoCompactWindow: 200000 } });
    expect(h.read().autoCompactWindow).toBeUndefined();
    expect(h.read().theme).toBe("dark");
    expect(existsSync(`${h.file}.bak-harness`)).toBe(true);
    const check = cli(h.dir, ["--check"]);
    expect([check.status, warnings(check.stdout)]).toEqual([0, []]);
  });

  it("--compact-window sin modelos fija la raíz y los valores por modelo que la pisarían; un valor inválido no cambia nada", () => {
    const h = home({ modelSettings: { "claude-opus-5-5": { autoCompactWindow: 800000 }, "claude-haiku-5-5": { effort: "low" } } });
    const bad = cli(h.dir, ["--compact-window", "5000"]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("--compact-window espera tokens (mínimo 100000");
    expect(cli(h.dir, ["--compact-window", "auto"]).status).toBe(1);
    expect(cli(h.dir, ["--compact-models", "claude-opus-5-5"]).status).toBe(1);
    expect(h.read()).toEqual({ modelSettings: { "claude-opus-5-5": { autoCompactWindow: 800000 }, "claude-haiku-5-5": { effort: "low" } } });

    expect(cli(h.dir, ["--compact-window", "200k"]).status).toBe(0);
    expect(h.read().autoCompactWindow).toBe(200000);
    expect(h.read().modelSettings).toEqual({ "claude-opus-5-5": { autoCompactWindow: 200000 }, "claude-haiku-5-5": { effort: "low" } });
    const again = cli(h.dir, ["--compact-window", "200000"]);
    expect(again.stdout).toContain("already installed");
    expect(again.stdout).not.toContain("claude-code compact:");
  });
});

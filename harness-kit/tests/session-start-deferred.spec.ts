// GOZS-1130: SessionStart delivered after `multica repo checkout` (deferred), `session-start` telemetry event,
// `model` from the transcript tail, `outBytes`, AGY post `inject` and calib markers.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const kit = await import(pathToFileURL(path.join(kitDir, "core", "plugins", "shared", "kit.mjs")).href);
const tel = await import(pathToFileURL(path.join(kitDir, "core", "guard", "telemetry.mjs")).href);
const { normalize } = await import(pathToFileURL(path.join(kitDir, "core", "guard", "normalize.mjs")).href);
const agg = await import(pathToFileURL(path.join(kitDir, "core", "scripts", "harness-telemetry.mjs")).href);

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));
function temp(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(d);
  return d;
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

/** What `multica repo checkout` leaves in <workdir>/repo: this checkout's kit in a git repo with origin/main. */
function checkout(workdir: string): string {
  const repo = path.join(workdir, "repo");
  for (const p of kit.KIT_PARTS) cpSync(path.join(kitDir, p), path.join(repo, "harness-kit", p), { recursive: true });
  mkdirSync(path.join(repo, "harness"));
  writeFileSync(path.join(repo, "harness", "project.json"), JSON.stringify({ name: "c", issue_prefix: "GOZS", runtimes: [] }));
  git(repo, "init", "-q");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "kit");
  git(repo, "update-ref", "refs/remotes/origin/main", "HEAD");
  const cache = path.join(repo, ".git", "harness", "cache");
  mkdirSync(cache, { recursive: true });
  writeFileSync(path.join(cache, "multica-agents.json"), JSON.stringify({ cached_at: new Date().toISOString(), agents: [] }));
  return repo;
}

function env(telemetryDir: string, sessionDir: string) {
  return {
    ...process.env,
    MULTICA_CLI_PATH: path.join(tmpdir(), "no-multica-cli"),
    GH_TOKEN: "",
    ANTHROPIC_MODEL: "",
    HARNESS_MODEL: "",
    CLAUDE_PROJECT_DIR: "",
    HARNESS_TELEMETRY: "1",
    HARNESS_TELEMETRY_DIR: telemetryDir,
    HARNESS_SESSION_DIR: sessionDir,
  };
}
function run(file: string, payload: unknown, e: NodeJS.ProcessEnv, args: string[] = []): string {
  return execFileSync(process.execPath, [file, ...args], { input: JSON.stringify(payload), encoding: "utf8", stdio: "pipe", env: e });
}
const events = (dir: string) =>
  existsSync(path.join(dir, "events.jsonl"))
    ? readFileSync(path.join(dir, "events.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l))
    : [];
const sessionStarts = (dir: string) => events(dir).filter((e) => e.phase === "session-start");

const ccDispatch = path.join(kitDir, "core", "plugins", "claude-code", "dispatch.mjs");
const agyDispatch = path.join(kitDir, "core", "plugins", "antigravity", "dispatch.mjs");
const assistant = (model: string) => JSON.stringify({ type: "assistant", message: { model, content: [] } });
const filler = (bytes: number) => JSON.stringify({ type: "user", message: { content: "x".repeat(bytes) } });

describe("GOZS-1130: SessionStart diferido en Claude Code", () => {
  it("GIVEN sesión nueva en un workdir vacío WHEN multica repo checkout y luego tool calls en el repo THEN [harness SessionStart] llega exactamente una vez (PostToolUse) y se registra session-start{deferred:true}", () => {
    const workdir = temp("ssd-cc-");
    const telDir = temp("ssd-cc-tel-");
    const e = env(telDir, temp("ssd-cc-mark-"));
    const transcript = path.join(temp("ssd-cc-tr-"), "t.jsonl");
    // Multica brief: the first assistant line lies past the 64 KB head.
    writeFileSync(transcript, [filler(tel.TRANSCRIPT_HEAD_BYTES + 100), assistant("claude-opus-x")].join("\n") + "\n");
    const base = { session_id: "cc-1", transcript_path: transcript, cwd: workdir };

    expect(run(ccDispatch, { ...base, hook_event_name: "SessionStart", source: "startup" }, e)).toBe("");
    expect(sessionStarts(telDir)).toHaveLength(0);

    const repo = checkout(workdir);
    const post = (id: string) =>
      run(ccDispatch, { ...base, hook_event_name: "PostToolUse", tool_name: "Read", tool_use_id: id, tool_input: { file_path: path.join(repo, "harness", "project.json") }, tool_response: "{}" }, e);

    const first = JSON.parse(post("t1"));
    expect(first.hookSpecificOutput.hookEventName).toBe("PostToolUse");
    const text: string = first.hookSpecificOutput.additionalContext;
    expect(text).toContain("[harness SessionStart]");
    expect(text).toContain("== Rama ==");
    expect(text.length).toBeLessThanOrEqual(kit.SESSION_CONTEXT_MAX_CHARS);

    for (const id of ["t2", "t3"]) expect(post(id)).not.toContain("[harness SessionStart]");

    const ss = sessionStarts(telDir);
    expect(ss).toHaveLength(1);
    expect(ss[0]).toMatchObject({ phase: "session-start", runtime: "claude-code", session: "cc-1", repoResolved: false, deferred: true, inject: true, model: "claude-opus-x" });
    expect(ss[0].chars).toBe(text.length);
  });

  it("GIVEN SessionStart con el repo ya presente THEN entrega directa, session-start{repoResolved:true, deferred:false} y ninguna tool call la repite", () => {
    const workdir = temp("ssd-cc2-");
    const repo = checkout(workdir);
    const telDir = temp("ssd-cc2-tel-");
    const e = env(telDir, temp("ssd-cc2-mark-"));
    const out = JSON.parse(run(ccDispatch, { hook_event_name: "SessionStart", session_id: "cc-2", cwd: workdir }, e));
    expect(out.hookSpecificOutput.additionalContext).toContain("[harness SessionStart]");
    const post = run(ccDispatch, { hook_event_name: "PostToolUse", session_id: "cc-2", cwd: repo, tool_name: "Bash", tool_input: { command: "git status" }, tool_response: { stdout: "ok" } }, e);
    expect(post).not.toContain("[harness SessionStart]");
    const ss = sessionStarts(telDir);
    expect(ss).toHaveLength(1);
    expect(ss[0]).toMatchObject({ repoResolved: true, deferred: false, inject: true });
  });

  it("claimSessionPending: un marcador pendiente se reclama una sola vez; sin sesión no se marca", () => {
    vi.stubEnv("HARNESS_SESSION_DIR", temp("ssd-claim-"));
    try {
      expect(kit.markSessionPending("claude-code", "")).toBe(false);
      expect(kit.markSessionPending("claude-code", "s/../x")).toBe(true);
      expect(kit.claimSessionPending("claude-code", "s/../x")).toBe(true);
      expect(kit.claimSessionPending("claude-code", "s/../x")).toBe(false);
      expect(kit.claimSessionPending("antigravity", "never")).toBe(false);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("GOZS-1130: SessionStart diferido en Antigravity (canal: PostInvocation → injectSteps)", () => {
  it("GIVEN SessionStart sin repo WHEN el repo aparece THEN el primer PostInvocation inyecta injectSteps una sola vez y registra session-start{deferred:true} con model", () => {
    const workdir = temp("ssd-agy-");
    const telDir = temp("ssd-agy-tel-");
    const e = env(telDir, temp("ssd-agy-mark-"));
    const base = { conversationId: "agy-1", workspacePaths: [workdir], modelName: "gemini-x" };
    expect(JSON.parse(run(agyDispatch, { ...base, hookEventName: "SessionStart" }, e, ["--event", "session-start"]))).toEqual({});
    // Turns before the checkout: nothing to deliver yet, the marker stays.
    expect(JSON.parse(run(agyDispatch, base, e, ["--event", "post-invocation"]))).toEqual({});

    checkout(workdir);
    const first = JSON.parse(run(agyDispatch, base, e, ["--event", "post-invocation"]));
    const text: string = first.injectSteps[0].systemMessage.systemMessage;
    expect(text).toContain("[harness SessionStart]");
    expect(text).toContain("Set-Location repo;");
    expect(JSON.parse(run(agyDispatch, base, e, ["--event", "post-invocation"]))).toEqual({});

    const ss = sessionStarts(telDir);
    expect(ss).toHaveLength(1);
    expect(ss[0]).toMatchObject({ runtime: "antigravity", session: "agy-1", repoResolved: false, deferred: true, model: "gemini-x" });
  });

  it("GIVEN una sesión cuyo SessionStart ya entregó THEN PostInvocation no vuelve a inyectar en cada turno", () => {
    const workdir = temp("ssd-agy2-");
    checkout(workdir);
    const telDir = temp("ssd-agy2-tel-");
    const e = env(telDir, temp("ssd-agy2-mark-"));
    const base = { conversationId: "agy-2", workspacePaths: [workdir] };
    expect(JSON.parse(run(agyDispatch, base, e, ["--event", "session-start"])).injectSteps).toHaveLength(1);
    expect(JSON.parse(run(agyDispatch, base, e, ["--event", "post-invocation"]))).toEqual({});
    expect(sessionStarts(telDir).map((x) => x.deferred)).toEqual([false]);
  });

  it("GIVEN antigravity install THEN registra PostInvocation (array plano) y --check lo exige", () => {
    const home = temp("ssd-agy-home-");
    const installer = path.join(kitDir, "core", "plugins", "antigravity", "install.mjs");
    execFileSync(process.execPath, [installer, "--home", home], { stdio: "pipe" });
    const file = path.join(home, ".gemini", "config", "hooks.json");
    const cfg = JSON.parse(readFileSync(file, "utf8"));
    const pi = cfg["harness-kit-user-guard"].PostInvocation;
    expect(pi).toHaveLength(1);
    expect(pi[0].command).toMatch(/^node ".*harness-dispatch-antigravity\.mjs" --event post-invocation$/);
    delete cfg["harness-kit-user-guard"].PostInvocation;
    writeFileSync(file, JSON.stringify(cfg));
    let code = 0;
    try {
      execFileSync(process.execPath, [installer, "--home", home, "--check"], { stdio: "pipe" });
    } catch (err) {
      code = (err as { status?: number }).status ?? 1;
    }
    expect(code).toBe(1);
  });
});

describe("GOZS-1130: AGENTS.md (render desde harness-kit/core/tool_guidance.md)", () => {
  it("indica correr harness-context solo si no llegó [harness SessionStart] y respeta el presupuesto de 8.000 caracteres", () => {
    const agents = readFileSync(path.resolve(kitDir, "..", "AGENTS.md"), "utf8").replace(/\r\n/g, "\n");
    expect(agents).toContain("**Al empezar:** solo si no recibiste `[harness SessionStart]`, `node harness-kit/core/scripts/harness-context.mjs`");
    expect(agents.length).toBeLessThanOrEqual(8000);
  });
});

describe("GOZS-1130: telemetría (model, outBytes, inject, calib, session-start fuera de las acciones)", () => {
  it("GIVEN el primer assistant pasado los 64 KB iniciales THEN readTranscriptModel toma el último assistant de los 64 KB finales", () => {
    const dir = temp("ssd-tr-");
    const f = path.join(dir, "t.jsonl");
    writeFileSync(f, [filler(tel.TRANSCRIPT_HEAD_BYTES * 3), assistant("claude-a"), filler(100), assistant("claude-b"), filler(100)].join("\n") + "\n");
    expect(tel.readTranscriptModel(f)).toBe("claude-b");
  });

  it("GIVEN un evento de Claude Code con transcript THEN incluye model", () => {
    const dir = temp("ssd-ev-");
    const transcript = path.join(dir, "t.jsonl");
    writeFileSync(transcript, [filler(tel.TRANSCRIPT_HEAD_BYTES + 10), assistant("claude-sonnet-z")].join("\n") + "\n");
    const n = normalize({ hook_event_name: "PreToolUse", session_id: "m-1", transcript_path: transcript, tool_name: "Bash", tool_input: { command: "ls" } }, { env: {} });
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    try {
      tel.recordEvent(n, { allowed: true }, { dir, repoRoot: dir });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(events(dir)[0]).toMatchObject({ runtime: "claude-code", model: "claude-sonnet-z" });
  });

  it("post: outBytes = bytes UTF-8 de la salida; en Antigravity inject queda en false (el runtime no entrega post)", () => {
    const cc = normalize({ hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "ls" }, tool_response: { stdout: "añ" } }, { env: {} });
    const ev = tel.buildEvent({ ...cc, phase: "post" }, { allowed: true, inject: true }, new Date(0));
    expect(ev.outBytes).toBe(3);
    expect(ev.inject).toBe(true);
    const agy = tel.buildEvent({ runtime: "antigravity", phase: "post", kind: "shell", command: "ls", output: "x" }, { allowed: true, inject: true }, new Date(0));
    expect(agy.inject).toBe(false);
    expect(agy.outBytes).toBe(1);
    const pre = tel.buildEvent({ runtime: "antigravity", phase: "pre", kind: "shell", command: "ls" }, { allowed: true, inject: true }, new Date(0));
    expect(pre.inject).toBe(true);
    expect(pre).not.toHaveProperty("outBytes");
  });

  it("HARNESS_CALIB=1 marca calib y los agregadores excluyen calib y session-start de las acciones", () => {
    vi.stubEnv("HARNESS_CALIB", "1");
    let calibEv;
    try {
      calibEv = tel.buildEvent({ runtime: "claude-code", phase: "pre", kind: "shell", command: "ls" }, { allowed: true }, new Date(0));
    } finally {
      vi.unstubAllEnvs();
    }
    expect(calibEv.calib).toBe(true);
    const t = "2026-12-03T00:00:00.000Z";
    const list = [
      { ts: t, session: "a", runtime: "claude-code", phase: "pre", kind: "shell", decision: "allow", cmd: "ls" },
      { ...calibEv, ts: t, session: "b" },
      { ts: t, session: "calib-x", runtime: "claude-code", phase: "pre", kind: "shell", decision: "allow", cmd: "ls" },
      { ts: t, session: "a", runtime: "claude-code", phase: "session-start", kind: "session", decision: "allow", chars: 10, deferred: true, repoResolved: false },
    ];
    const s = agg.summarize(list);
    expect(s.totalActions).toBe(1);
    expect(s.totalSessions).toBe(1);
    expect(agg.sessionStartEvents(list)).toMatchObject({ total: 1, injected: 1, deferred: 1, direct: 0 });
  });

  it("recordSessionStart respeta HARNESS_TELEMETRY=0", () => {
    const dir = temp("ssd-off-");
    vi.stubEnv("HARNESS_TELEMETRY", "0");
    try {
      tel.recordSessionStart(dir, { runtime: "claude-code", session: "s", repoResolved: true, deferred: false, chars: 5, dir });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(events(dir)).toHaveLength(0);
  });
});

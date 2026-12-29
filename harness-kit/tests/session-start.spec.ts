// L-003 #6 (GOZS-992): SessionStart (harness-context + agents) in Claude Code and Antigravity, and `model` provenance.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const kit = await import(pathToFileURL(path.join(kitDir, "core", "plugins", "shared", "kit.mjs")).href);
const ctx = await import(pathToFileURL(path.join(kitDir, "core", "scripts", "harness-context.mjs")).href);
const { normalize } = await import(pathToFileURL(path.join(kitDir, "core", "guard", "normalize.mjs")).href);
const tel = await import(pathToFileURL(path.join(kitDir, "core", "guard", "telemetry.mjs")).href);

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));
function temp(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(d);
  return d;
}
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();

const AGENTS = [
  { id: "a-1", name: "PM-GOZster", role: "pm" },
  { id: "a-2", name: "backend-eng", role: "backend" },
];
// Deterministic: no Multica CLI, no gh token, no network for the issue/PR sections.
const ENV = { ...process.env, MULTICA_CLI_PATH: path.join(tmpdir(), "no-multica-cli"), GH_TOKEN: "", ANTHROPIC_MODEL: "", HARNESS_MODEL: "" };

/** <workdir>/repo with this checkout's kit and a fresh shared agents cache in <git-common-dir>/harness/cache. */
function consumer(): { workdir: string; repo: string } {
  const workdir = temp("ss-workdir-");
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
  writeFileSync(path.join(cache, "multica-agents.json"), JSON.stringify({ cached_at: new Date().toISOString(), agents: AGENTS }));
  return { workdir, repo };
}

function run(file: string, payload: unknown, args: string[] = []): { code: number; out: string } {
  try {
    return { code: 0, out: execFileSync(process.execPath, [file, ...args], { input: JSON.stringify(payload), encoding: "utf8", stdio: "pipe", env: ENV }) };
  } catch (e) {
    const x = e as { status?: number; stdout?: string };
    return { code: x.status ?? 1, out: x.stdout ?? "" };
  }
}

const ccDispatch = path.join(kitDir, "core", "plugins", "claude-code", "dispatch.mjs");
const agyDispatch = path.join(kitDir, "core", "plugins", "antigravity", "dispatch.mjs");

describe("SessionStart: dispatchers (Claude Code / Antigravity)", () => {
  const { workdir, repo } = consumer();

  it("GIVEN SessionStart en Claude Code desde el workdir de Multica THEN additionalContext con harness-context, agentes cacheados y nota de cwd persistente", () => {
    const r = run(ccDispatch, { hook_event_name: "SessionStart", source: "startup", cwd: workdir, session_id: "s1" });
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out);
    expect(out.hookSpecificOutput.hookEventName).toBe("SessionStart");
    const text: string = out.hookSpecificOutput.additionalContext;
    expect(text).toContain(`cwd: ${workdir}`);
    expect(text).toContain("La cwd del shell persiste entre llamadas");
    expect(text).toContain("no antepongas `cd repo &&`");
    expect(text).toContain("== Rama ==");
    expect(text).toContain("== Agentes ==");
    expect(text).toContain("PM-GOZster → a-1 | backend-eng → a-2");
    expect(text.length).toBeLessThanOrEqual(kit.SESSION_CONTEXT_MAX_CHARS);
  });

  it("L-005: GIVEN SessionStart con origen compact THEN recibe el relevo acotado en vez del contexto de inicio; con HARNESS_COMPACT_RELAY=0, el de siempre", () => {
    const payload = { hook_event_name: "SessionStart", source: "compact", cwd: workdir, session_id: "s1" };
    const r = run(ccDispatch, payload);
    expect(r.code).toBe(0);
    const text: string = JSON.parse(r.out).hookSpecificOutput.additionalContext;
    expect(text.startsWith("[harness SessionStart: compact]")).toBe(true);
    expect(text).toContain("# Relevo: ");
    expect((text.match(/Primero:/g) || []).length).toBe(1);
    expect(text).not.toContain("== Agentes ==");
    expect(text.length).toBeLessThan(3000);
    const off = execFileSync(process.execPath, [ccDispatch], { input: JSON.stringify(payload), encoding: "utf8", stdio: "pipe", env: { ...ENV, HARNESS_COMPACT_RELAY: "0" } });
    const same: string = JSON.parse(off).hookSpecificOutput.additionalContext;
    expect(same).toContain("== Agentes ==");
    expect(same).not.toContain("# Relevo: ");
  });

  it("GIVEN SessionStart en Antigravity (--event session-start) THEN injectSteps sin nota de cwd persistente y lastUserInput resuelve el issue", () => {
    const r = run(agyDispatch, { hookEventName: "SessionStart", workspacePaths: [workdir], modelName: "gemini-x", lastUserInput: "Trabajá en GOZS-77" }, [
      "--event",
      "session-start",
    ]);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.out);
    const text: string = out.injectSteps[0].systemMessage.systemMessage;
    expect(text).not.toContain("persiste entre llamadas");
    expect(text).not.toContain("no antepongas");
    expect(text).toContain(`Cada comando abre una sesión nueva en \`${workdir}\``);
    expect(text).toContain("Set-Location repo;");
    expect(text).toContain("== Agentes ==");
    expect(text).toContain("backend-eng → a-2");
    expect(text).toContain("== Issue (GOZS-77) ==");
  });

  it("GIVEN sessionContext con persistentCwd=false dentro del repo THEN refleja sesión nueva sin sugerir Set-Location redundante", () => {
    const text: string = kit.sessionContext(repo, { cwd: repo, persistentCwd: false });
    expect(text).not.toContain("persiste entre llamadas");
    expect(text).not.toContain("no antepongas");
    expect(text).not.toContain("Set-Location");
    expect(text).toContain(`Cada comando abre una sesión nueva en \`${repo}\`.`);
  });

  it("GIVEN SessionStart fuera de un repo con harness THEN fail-open: CC sin salida, AGY {}", () => {
    const none = temp("ss-none-");
    expect(run(ccDispatch, { hook_event_name: "SessionStart", cwd: none })).toEqual({ code: 0, out: "" });
    const agy = run(agyDispatch, { workspacePaths: [none] }, ["--event", "session-start"]);
    expect(agy.code).toBe(0);
    expect(JSON.parse(agy.out)).toEqual({});
  });

  it("GIVEN harness-context que falla THEN sessionContext devuelve vacío (fail-open)", () => {
    const broken = temp("ss-kit-");
    mkdirSync(path.join(broken, "core", "scripts"), { recursive: true });
    writeFileSync(path.join(broken, "core", "scripts", "harness-context.mjs"), "process.exit(3);\n");
    expect(kit.sessionContext(repo, { kitRoot: broken })).toBe("");
    writeFileSync(path.join(broken, "core", "scripts", "harness-context.mjs"), "setTimeout(() => {}, 60000);\n");
    expect(kit.sessionContext(repo, { kitRoot: broken, timeoutMs: 300 })).toBe("");
  });
});

describe("SessionStart: install.mjs --check", () => {
  const check = (runtime: string, home: string) => {
    try {
      execFileSync(process.execPath, [path.join(kitDir, "core", "plugins", runtime, "install.mjs"), "--home", home, "--check"], { stdio: "pipe" });
      return 0;
    } catch (e) {
      return (e as { status?: number }).status ?? 1;
    }
  };
  const install = (runtime: string, home: string) =>
    execFileSync(process.execPath, [path.join(kitDir, "core", "plugins", runtime, "install.mjs"), "--home", home], { stdio: "pipe" });

  it("GIVEN claude-code install THEN registra SessionStart (startup|clear|compact, timeout) y --check lo exige", () => {
    const home = temp("ss-cc-home-");
    install("claude-code", home);
    const file = path.join(home, ".claude", "settings.json");
    const cfg = JSON.parse(readFileSync(file, "utf8"));
    const entry = cfg.hooks.SessionStart[0];
    expect(entry.matcher).toBe("startup|clear|compact");
    expect(entry.hooks[0].command).toMatch(/^node ".*harness-dispatch\.mjs"$/);
    expect(entry.hooks[0].timeout).toBe(30);
    expect(check("claude-code", home)).toBe(0);
    delete cfg.hooks.SessionStart;
    writeFileSync(file, JSON.stringify(cfg));
    expect(check("claude-code", home)).toBe(1);
    install("claude-code", home);
    expect(check("claude-code", home)).toBe(0);
  });

  it("GIVEN antigravity install THEN SessionStart es un array plano de handlers y --check lo exige", () => {
    const home = temp("ss-agy-home-");
    install("antigravity", home);
    const file = path.join(home, ".gemini", "config", "hooks.json");
    const cfg = JSON.parse(readFileSync(file, "utf8"));
    const ss = cfg["harness-kit-user-guard"].SessionStart;
    expect(ss).toHaveLength(1);
    expect(ss[0]).not.toHaveProperty("matcher");
    expect(ss[0]).not.toHaveProperty("hooks");
    expect(ss[0].command).toMatch(/^node ".*harness-dispatch-antigravity\.mjs" --event session-start$/);
    expect(check("antigravity", home)).toBe(0);
    delete cfg["harness-kit-user-guard"].SessionStart;
    writeFileSync(file, JSON.stringify(cfg));
    expect(check("antigravity", home)).toBe(1);
  });
});

describe("harness-context: agentes e issue desde el prompt", () => {
  it("buildAgentsSection: mapa nombre → id en una línea; sin loader o con error degrada a una línea", () => {
    const s = ctx.buildAgentsSection({ loadAgents: () => ({ cached: true, cached_at: "T", agents: AGENTS }) });
    expect(s.status).toBe("ok");
    expect(s.lines).toEqual(["2 [caché T]: PM-GOZster → a-1 | backend-eng → a-2"]);
    expect(ctx.buildAgentsSection({ loadAgents: null }).status).toBe("missing");
    const failed = ctx.buildAgentsSection({
      loadAgents: () => {
        throw new Error("multica: not found");
      },
    });
    expect(failed).toEqual({ status: "missing", lines: ["CLI de Multica no disponible (multica: not found)"] });
  });

  it("issueKeyFromText toma el primer PREFIX-n mencionado y no confunde sufijos", () => {
    expect(ctx.issueKeyFromText("mirá gozs-12 y GOZS-13", "GOZS")).toBe("GOZS-12");
    expect(ctx.issueKeyFromText("XGOZS-12", "GOZS")).toBeNull();
    expect(ctx.issueKeyFromText("sin issue", "GOZS")).toBeNull();
    expect(ctx.issueKeyFromText("GOZS-1", "")).toBeNull();
  });

  it("main: la rama manda sobre --prompt; sin número en la rama usa --prompt", async () => {
    const base = {
      repoRoot: temp("ss-ctx-"),
      project: { issue_prefix: "GOZS" },
      runGit: (args: string[]) => (args[0] === "rev-parse" && args[1] === "--abbrev-ref" ? "agent/x/abc" : ""),
      fetchIssue: null,
      runPrStatus: null,
      loadAgents: null,
      writeStdout: () => {},
    };
    const res = await ctx.main(["--prompt", "trabajá en GOZS-9"], base);
    expect(res.sections.issue.key).toBe("GOZS-9");
    const branch = await ctx.main(["--prompt", "GOZS-9"], { ...base, runGit: (a: string[]) => (a[1] === "--abbrev-ref" ? "chore/5-x" : "") });
    expect(branch.sections.issue.key).toBe("GOZS-5");
  });

  it("USAGE (--help) documenta [--prompt <texto>] en la línea de uso", () => {
    const out = execFileSync(process.execPath, [path.join(kitDir, "core", "scripts", "harness-context.mjs"), "--help"], {
      encoding: "utf8",
      stdio: "pipe",
    });
    const usageLine = out.split(/\r?\n/).find((l) => l.includes("node harness-kit/core/scripts/harness-context.mjs")) ?? "";
    expect(usageLine).toContain("[--prompt <texto>]");
  });
});

describe("Provenance model (telemetría v3)", () => {
  const ccPayload = (transcript: string, session = "sess-m") => ({
    hook_event_name: "PreToolUse",
    session_id: session,
    transcript_path: transcript,
    cwd: "/x",
    tool_name: "Bash",
    tool_input: { command: "git status" },
  });
  const assistant = (model: string) => JSON.stringify({ type: "assistant", message: { model, content: [] } });
  const filler = (bytes: number) => JSON.stringify({ type: "user", message: { content: "x".repeat(bytes) } });

  it("Antigravity: raw.modelName → model; Claude Code: env ANTHROPIC_MODEL antes que HARNESS_MODEL", () => {
    expect(normalize({ toolCall: { name: "run_command", args: {} }, modelName: "gemini-3-pro" }, { env: {} }).model).toBe("gemini-3-pro");
    const cc = { tool_name: "Bash", tool_input: { command: "ls" } };
    expect(normalize(cc, { env: { ANTHROPIC_MODEL: "claude-a", HARNESS_MODEL: "h" } }).model).toBe("claude-a");
    expect(normalize(cc, { env: { HARNESS_MODEL: "h" } }).model).toBe("h");
    expect(normalize(cc, { env: {} }).model).toBe("");
  });

  it("GIVEN transcript > 1 MB WHEN se extrae model THEN solo lee los primeros 64 KB", () => {
    const dir = temp("ss-tr-");
    const near = path.join(dir, "near.jsonl");
    writeFileSync(near, [filler(1000), assistant("claude-opus-x"), filler(1_200_000)].join("\n") + "\n");
    expect(readFileSync(near).length).toBeGreaterThan(1024 * 1024);
    expect(tel.readTranscriptModel(near)).toBe("claude-opus-x");
    // The first assistant line starts past 64 KB: never reached, whatever follows.
    const far = path.join(dir, "far.jsonl");
    writeFileSync(far, [filler(tel.TRANSCRIPT_HEAD_BYTES + 10), assistant("claude-far"), filler(1_100_000)].join("\n") + "\n");
    expect(tel.readTranscriptModel(far)).toBe("");
    expect(tel.readTranscriptModel(path.join(dir, "missing.jsonl"))).toBe("");
  });

  it("GIVEN assistant cortado en el límite de 64 KB THEN toma model del texto", () => {
    const dir = temp("ss-cut-");
    const f = path.join(dir, "cut.jsonl");
    const line = JSON.stringify({ type: "assistant", message: { model: "claude-cut", content: "y".repeat(200) } });
    const pad = filler(tel.TRANSCRIPT_HEAD_BYTES - 120);
    writeFileSync(f, `${pad}\n${line}\n`);
    expect(tel.readTranscriptModel(f)).toBe("claude-cut");
  });

  it("GIVEN Claude Code sin env WHEN recordEvent THEN emite model (v 3) y lo cachea en el marcador de sesión", () => {
    const dir = temp("ss-tel-");
    const transcript = path.join(dir, "t.jsonl");
    writeFileSync(transcript, [filler(10), assistant("claude-sonnet-x")].join("\n") + "\n");
    const n = normalize(ccPayload(transcript), { env: {} });
    expect(n.model).toBe("");
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    try {
      tel.recordEvent(n, { allowed: true }, { dir, repoRoot: dir });
      const marker = path.join(dir, "model-sess-m.txt");
      expect(readFileSync(marker, "utf8")).toBe("claude-sonnet-x");
      // Cached: the transcript is not needed again in this session.
      rmSync(transcript);
      tel.recordEvent(n, { allowed: true }, { dir, repoRoot: dir });
    } finally {
      vi.unstubAllEnvs();
    }
    const events = readFileSync(path.join(dir, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(events).toHaveLength(2);
    for (const e of events) expect(e).toMatchObject({ v: 5, model: "claude-sonnet-x", runtime: "claude-code" });
  });

  it("sin model conocido THEN el evento no lleva el campo", () => {
    const n = normalize({ tool_name: "Bash", tool_input: { command: "ls" } }, { env: {} });
    const e = tel.buildEvent(n, { allowed: true }, new Date(0));
    expect(e).not.toHaveProperty("model");
    expect(e.v).toBe(5);
  });
});

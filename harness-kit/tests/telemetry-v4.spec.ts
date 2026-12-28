import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
// @ts-expect-error - mjs module
import { normalize } from "../core/guard/normalize.mjs";
// @ts-expect-error - mjs module
import { foldTranscriptLine, readSessionUsage } from "../core/guard/session-usage.mjs";
// @ts-expect-error - mjs module
import { buildEvent, MATCH_MAX, REASON_MAX, recordEvent, TELEMETRY_SCHEMA } from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import { branchInfo, issueFromBranch, readBranch } from "../core/lib/branch-info.mjs";
// @ts-expect-error - mjs module
import { filterEvents, NON_ACTION_PHASES, parseJsonl } from "../core/scripts/harness-telemetry.mjs";

const tempDirs: string[] = [];
const temp = (prefix = "l004-tel-") => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Repo mínimo sin git: alcanza con .git/HEAD (branch-info no lanza procesos). */
function fakeRepo(branch: string, prefix = "PROJ") {
  const dir = temp("l004-repo-");
  mkdirSync(path.join(dir, ".git"));
  writeFileSync(path.join(dir, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ name: "t", issue_prefix: prefix }));
  return dir;
}

const assistant = (id: string, usage: Record<string, number>, content: unknown[] = [{ type: "text", text: "ok" }]) =>
  JSON.stringify({ type: "assistant", message: { id, role: "assistant", content, usage } }) + "\n";
const usage = (cr: number, out = 10, inp = 5, cw = 0) => ({
  input_tokens: inp,
  output_tokens: out,
  cache_read_input_tokens: cr,
  cache_creation_input_tokens: cw,
});

describe("telemetría v4: rama e issue en cada evento, sin lanzar git", () => {
  it("issueFromBranch entiende <tipo>/<n>-<slug> y <PREFIJO>-<n>", () => {
    expect(issueFromBranch("fix/1581-gate-lento", "PROJ")).toBe("PROJ-1581");
    expect(issueFromBranch("chore/1600-harness-telemetria-v4", "PROJ")).toBe("PROJ-1600");
    expect(issueFromBranch("agent/fullstack/proj-1581-abc123", "PROJ")).toBe("PROJ-1581");
    expect(issueFromBranch("main", "PROJ")).toBe("");
    expect(issueFromBranch("", "PROJ")).toBe("");
  });

  it("readBranch lee .git/HEAD, también en un worktree (.git es un archivo gitdir:) y en HEAD suelto", () => {
    const repo = fakeRepo("feature/12-algo");
    expect(readBranch(repo)).toBe("feature/12-algo");
    const wt = temp("l004-wt-");
    const gitdir = path.join(repo, ".git", "worktrees", "wt1");
    mkdirSync(gitdir, { recursive: true });
    writeFileSync(path.join(gitdir, "HEAD"), "ref: refs/heads/fix/34-otra\n");
    writeFileSync(path.join(wt, ".git"), `gitdir: ${gitdir}\n`);
    expect(readBranch(wt)).toBe("fix/34-otra");
    writeFileSync(path.join(repo, ".git", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
    expect(readBranch(repo)).toBe("");
    expect(readBranch(path.join(repo, "no-existe"))).toBe("");
  });

  it("buildEvent agrega branch e issue cuando conoce el repo, y no los inventa cuando no", () => {
    const repo = fakeRepo("fix/1581-gate-lento");
    expect(branchInfo(repo)).toEqual({ branch: "fix/1581-gate-lento", issue: "PROJ-1581" });
    const call = normalize({ tool_name: "Bash", cwd: repo, tool_input: { command: "ls" }, session_id: "s-v4" });
    const ev = buildEvent(call, { allowed: true }, { repoRoot: repo });
    expect(TELEMETRY_SCHEMA).toBe(5);
    expect(ev).toMatchObject({ v: 5, branch: "fix/1581-gate-lento", issue: "PROJ-1581" });
    const bare = buildEvent(call, { allowed: true });
    expect(bare.branch).toBeUndefined();
    expect(bare.issue).toBeUndefined();
  });
});

describe("telemetría v4: reason y match en los bloqueos", () => {
  const call = normalize({ tool_name: "Bash", tool_input: { command: "rm -rf pkg" }, session_id: "s-v4" });

  it("un bloqueo guarda el mensaje que vio el agente y el fragmento que disparó la regla, acotados", () => {
    const ev = buildEvent(call, {
      allowed: false,
      ruleId: "shell.rm-rf",
      reason: "Borrado recursivo prohibido.\n  Usá   la herramienta. " + "x".repeat(600),
      matchDetail: "rm -rf pkg " + "y".repeat(600),
    });
    expect(ev.reason.startsWith("Borrado recursivo prohibido. Usá la herramienta.")).toBe(true);
    expect(ev.reason.length).toBe(REASON_MAX);
    expect(ev.match.startsWith("rm -rf pkg")).toBe(true);
    expect(ev.match.length).toBe(MATCH_MAX);
  });

  it("redacta secretos en reason y match", () => {
    const secret = "ghp_" + "a1B2".repeat(9);
    const ev = buildEvent(call, { allowed: false, ruleId: "x.y", reason: `token ${secret}`, matchDetail: `curl -H ${secret}` });
    expect(ev.reason).not.toContain(secret);
    expect(ev.match).not.toContain(secret);
  });

  it("un allow no lleva reason ni match; un observe lleva match pero no reason", () => {
    const allow = buildEvent(call, { allowed: true, reason: "no aplica", matchDetail: "no aplica" });
    expect(allow.reason).toBeUndefined();
    expect(allow.match).toBeUndefined();
    const observe = buildEvent(call, { allowed: true, observe: true, ruleId: "a.b", observed: ["a.b"], matchDetail: "ctx read" });
    expect(observe.reason).toBeUndefined();
    expect(observe.match).toBe("ctx read");
  });
});

describe("telemetría v4: tokens acumulados de la sesión leídos del transcript", () => {
  it("cuenta cada mensaje una vez aunque el transcript lo repita por bloque, y cuenta los tool_use", () => {
    const dir = temp();
    const transcript = path.join(dir, "t.jsonl");
    writeFileSync(
      transcript,
      JSON.stringify({ type: "user", message: { role: "user", content: "hola" } }) + "\n" +
        assistant("msg_1", usage(1000, 1)) +
        assistant("msg_1", usage(1000, 40), [{ type: "tool_use", id: "toolu_a", name: "Bash", input: {} }]) +
        assistant("msg_1", usage(1000, 40), [{ type: "tool_use", id: "toolu_b", name: "Read", input: {} }]) +
        "esto no es json\n" +
        assistant("msg_2", usage(2500, 7, 3, 100), [{ type: "tool_use", id: "toolu_c", name: "Bash", input: {} }]),
    );
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s1" })).toEqual({
      in: 8, out: 47, cr: 3500, cw: 100, api: 2, tools: 3, ctx: 2603, ctx0: 1005,
    });
  });

  it("es incremental: guarda el offset y solo lee lo agregado; una línea a medio escribir espera", () => {
    const dir = temp();
    const transcript = path.join(dir, "t.jsonl");
    writeFileSync(transcript, assistant("msg_1", usage(1000)));
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s2" })?.cr).toBe(1000);
    const state = JSON.parse(readFileSync(path.join(dir, "usage-s2.json"), "utf8"));
    expect(state.offset).toBe(readFileSync(transcript).length);
    const half = assistant("msg_2", usage(3000));
    appendFileSync(transcript, half.slice(0, 40));
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s2" })?.cr).toBe(1000);
    appendFileSync(transcript, half.slice(40));
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s2" })).toMatchObject({ cr: 4000, api: 2 });
  });

  it("si el transcript se achica (otra sesión reusa el archivo) arranca de cero", () => {
    const dir = temp();
    const transcript = path.join(dir, "t.jsonl");
    writeFileSync(transcript, assistant("msg_1", usage(1000)) + assistant("msg_2", usage(1000)));
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s3" })?.cr).toBe(2000);
    writeFileSync(transcript, assistant("msg_9", usage(7)));
    expect(readSessionUsage({ transcriptPath: transcript, stateDir: dir, session: "s3" })).toMatchObject({ cr: 7, api: 1 });
  });

  it("sin transcript legible devuelve null (otros runtimes): el llamador omite el dato", () => {
    const dir = temp();
    expect(readSessionUsage({ transcriptPath: "", stateDir: dir, session: "s" })).toBeNull();
    expect(readSessionUsage({ transcriptPath: path.join(dir, "no-existe.jsonl"), stateDir: dir, session: "s" })).toBeNull();
    expect(readSessionUsage({ transcriptPath: path.join(dir, "t.txt"), stateDir: dir, session: "s" })).toBeNull();
    expect(readSessionUsage({ transcriptPath: path.join(dir, "t.jsonl"), stateDir: dir, session: "unknown" })).toBeNull();
  });

  it("foldTranscriptLine ignora líneas que no son de assistant o sin usage", () => {
    const state = { totals: { in: 0, out: 0, cr: 0, cw: 0, api: 0, tools: 0 }, pendId: "", pend: { in: 0, out: 0, cr: 0, cw: 0 }, lastTool: "" };
    foldTranscriptLine(state, JSON.stringify({ type: "user", message: { content: '"assistant"' } }));
    foldTranscriptLine(state, JSON.stringify({ type: "assistant", message: { id: "m", content: [] } }));
    expect(state.totals).toEqual({ in: 0, out: 0, cr: 0, cw: 0, api: 0, tools: 0 });
    expect(state.pendId).toBe("");
  });

  it("recordEvent pone `tok` solo en eventos post de Claude Code", () => {
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    const dir = temp();
    const repo = fakeRepo("fix/77-tokens");
    const transcript = path.join(dir, "sesion.jsonl");
    writeFileSync(transcript, assistant("msg_1", usage(12_000_000, 500), [{ type: "tool_use", id: "toolu_1", name: "Bash", input: {} }]));
    const base = { session_id: "s-tok", cwd: repo, transcript_path: transcript, tool_name: "Bash", tool_input: { command: "echo hi" }, tool_use_id: "toolu_1" };
    recordEvent(normalize({ ...base, hook_event_name: "PreToolUse" }), { allowed: true }, { dir, repoRoot: repo });
    recordEvent(
      normalize({ ...base, hook_event_name: "PostToolUse", tool_response: { stdout: "hi", stderr: "", interrupted: false } }),
      { allowed: true },
      { dir, repoRoot: repo },
    );
    const events = parseJsonl(readFileSync(path.join(dir, "events.jsonl"), "utf8")) as Record<string, unknown>[];
    expect(events).toHaveLength(2);
    expect(events[0]!.tok).toBeUndefined();
    expect(events[1]).toMatchObject({ v: 5, phase: "post", branch: "fix/77-tokens", issue: "PROJ-77" });
    expect(events[1]!.tok).toEqual({ in: 5, out: 500, cr: 12_000_000, cw: 0, api: 1, tools: 1, ctx: 12_000_005, ctx0: 12_000_005 });
    expect(existsSync(path.join(dir, "usage-s-tok.json"))).toBe(true);
    vi.unstubAllEnvs();
  });
});

describe("telemetría v4: las fases nuevas no cuentan como acciones del agente", () => {
  it("filterEvents descarta resume y quota-hit igual que session-start y stop-tests", () => {
    expect([...NON_ACTION_PHASES].sort()).toEqual(["quota-hit", "resume", "session-start", "stop-tests"]);
    const events = [
      { v: 4, ts: "2027-01-01T00:00:00Z", session: "s", phase: "pre", kind: "shell", decision: "allow" },
      { v: 4, ts: "2027-01-01T00:00:01Z", session: "s", phase: "resume", kind: "session", decision: "allow" },
      { v: 4, ts: "2027-01-01T00:00:02Z", session: "s", phase: "quota-hit", kind: "session", decision: "allow" },
    ];
    expect(filterEvents(events).map((e: { phase: string }) => e.phase)).toEqual(["pre"]);
  });
});

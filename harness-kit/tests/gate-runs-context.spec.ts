import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { resolveBash } from "../core/guard/guard-core.mjs";

// GOZS-1628: cada fila de gate-runs.jsonl trae session, model, runtime, branch e issue (o "unknown" explícito).
// Corre el gate real (harness-gate.sh) y no importa módulos nuevos: sobre la base falla por aserción.

const here = path.dirname(fileURLToPath(import.meta.url));
const scripts = path.resolve(here, "..", "core", "scripts");
const gateScript = path.join(scripts, "harness-gate.sh").replace(/\\/g, "/");
const runner = path.join(scripts, "harness-gate-runner.mjs");

const tempDirs: string[] = [];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const CONTEXT_ENV = /^(CLAUDE|ANTHROPIC_MODEL$|AI_AGENT$|GEMINI_CLI$|HARNESS_(SESSION_ID|MODEL|RUNTIME|ISSUE)$)/;
/** The run context a test declares; CLAUDE_CONFIG_DIR points at an empty temp dir (no real transcripts). */
function bareEnv(extra: Record<string, string> = {}): Record<string, string> & { CLAUDE_CONFIG_DIR: string } {
  return { CLAUDE_CONFIG_DIR: temp("gr-cfg-"), ...extra };
}

function gateRepo(branch: string) {
  const dir = temp("gr-ctx-");
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  mkdirSync(path.join(dir, "harness"));
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ name: "t", runtimes: [], issue_prefix: "PROJ", gate: "node -e 0" }));
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n");
  // The gate asks for the issue's lesson on a `<tipo>/<n>-<slug>` branch.
  const n = /^[a-z]+\/(\d+)-/.exec(branch)?.[1];
  if (n) {
    mkdirSync(path.join(dir, "harness", "experience"));
    writeFileSync(path.join(dir, "harness", "experience", `PROJ-${n}.jsonl`), JSON.stringify({ task: `PROJ-${n}`, lesson: "x" }) + "\n");
  }
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  if (branch === "(detached)") git(["checkout", "--detach"]);
  else git(["checkout", "-b", branch]);
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  mkdirSync(telemetryDir, { recursive: true });
  return { dir, telemetryDir };
}

/** Runs the real gate with process.env minus any runtime/session hint, plus exactly the context the test declares. */
function runGate(dir: string, telemetryDir: string, context: Record<string, string>) {
  const gateEnv = { ...process.env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, HARNESS_GATE_SLOTS: "0", ...context } as NodeJS.ProcessEnv;
  for (const k of Object.keys(gateEnv)) if (CONTEXT_ENV.test(k) && !(k in context)) delete gateEnv[k];
  const res = spawnSync(resolveBash(), [gateScript], {
    cwd: dir,
    encoding: "utf8",
    env: gateEnv,
  });
  const out = (res.stdout || "") + (res.stderr || "");
  const file = path.join(telemetryDir, "gate-runs.jsonl");
  const rows = existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  return { code: res.status ?? 1, out, row: rows.at(-1) };
}

/** A Claude Code transcript as the CLI writes it: the model lives in the first assistant line. */
function writeTranscript(configDir: string, session: string, model: string) {
  const dir = path.join(configDir, "projects", "C--work-some-checkout");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, `${session}.jsonl`),
    [
      JSON.stringify({ type: "user", message: { role: "user", content: "brief" } }),
      JSON.stringify({ type: "assistant", message: { model, role: "assistant", content: [] } }),
    ].join("\n") + "\n",
  );
}

describe("GOZS-1628: la fila de gate-runs.jsonl trae su contexto", () => {
  it("GIVEN una corrida del gate bajo un agente de Multica (Claude Code) WHEN se escribe la fila THEN session, model, runtime, issue y branch tienen valor", () => {
    const { dir, telemetryDir } = gateRepo("chore/42-harness-algo");
    const env = bareEnv({ CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "sess-cc-1", AI_AGENT: "claude-code_2-1-346_agent" });
    writeTranscript(env.CLAUDE_CONFIG_DIR, "sess-cc-1", "claude-opus-5-5");
    const res = runGate(dir, telemetryDir, env);
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({
      v: 1,
      ok: true,
      session: "sess-cc-1",
      model: "claude-opus-5-5",
      runtime: "claude-code",
      branch: "chore/42-harness-algo",
      issue: "PROJ-42",
    });
  });

  it("GIVEN el guard ya cacheó el modelo de la sesión (model-<session>.txt) THEN la fila usa ese modelo", () => {
    const { dir, telemetryDir } = gateRepo("feat/7-algo");
    writeFileSync(path.join(telemetryDir, "model-sess-2.txt"), "claude-sonnet-5-5\n");
    const res = runGate(dir, telemetryDir, bareEnv({ CLAUDE_CODE_SESSION_ID: "sess-2" }));
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ session: "sess-2", model: "claude-sonnet-5-5", runtime: "claude-code", issue: "PROJ-7" });
  });

  it("GIVEN otro runtime que declara HARNESS_SESSION_ID/HARNESS_MODEL/HARNESS_RUNTIME THEN la fila los toma", () => {
    const { dir, telemetryDir } = gateRepo("fix/9-algo");
    const env = bareEnv({ HARNESS_SESSION_ID: "ag-1", HARNESS_MODEL: "gemini-x", HARNESS_RUNTIME: "antigravity" });
    const res = runGate(dir, telemetryDir, env);
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ session: "ag-1", model: "gemini-x", runtime: "antigravity", issue: "PROJ-9" });
  });

  it("GIVEN un checkout agent/* (la rama no trae el issue) y la corrida viene de harness-ship THEN issue es el que ship resolvió", () => {
    const { dir, telemetryDir } = gateRepo("agent/fullstack-eng/abc123");
    const res = runGate(dir, telemetryDir, bareEnv({ CLAUDE_CODE_SESSION_ID: "s3", HARNESS_ISSUE: "PROJ-15" }));
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ branch: "agent/fullstack-eng/abc123", issue: "PROJ-15" });
  });
});

describe("GOZS-1628: sin contexto disponible", () => {
  it("GIVEN una corrida sin sesión, modelo, runtime ni issue detectables (HEAD desprendido) WHEN se escribe la fila THEN cada campo dice 'unknown' y la corrida no falla", () => {
    const { dir, telemetryDir } = gateRepo("(detached)");
    const res = runGate(dir, telemetryDir, bareEnv());
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ ok: true, session: "unknown", model: "unknown", runtime: "unknown", branch: "unknown", issue: "unknown" });
  });

  it("GIVEN una sesión de Claude Code sin transcript ni caché THEN model es 'unknown' (no null) y la corrida no falla", () => {
    const { dir, telemetryDir } = gateRepo("agent/x/y");
    const res = runGate(dir, telemetryDir, bareEnv({ CLAUDE_CODE_SESSION_ID: "sin-transcript" }));
    expect(res.code, res.out).toBe(0);
    expect(res.row).toMatchObject({ session: "sin-transcript", model: "unknown", runtime: "claude-code", issue: "unknown" });
  });
});

describe("GOZS-1628: compatibilidad con filas viejas", () => {
  it("GIVEN filas viejas con session y model en null (y branch/issue vacíos) WHEN corre --summary THEN las lee sin error junto con las nuevas", () => {
    const telemetryDir = temp("gr-old-");
    const base = { v: 1, trigger: "gate", failed_stage: null, exit_code: 0, slots: 2, lock_wait_ms: 3, queue_depth: 0, cores: 4 };
    const rows = [
      { ...base, run_id: "a", ts: "2026-12-17T10:00:00.000Z", session: null, model: null, branch: "", issue: "", ok: true, total_ms: 100, stages_ms: { test: 90 } },
      { ...base, run_id: "b", ts: "2026-12-17T11:00:00.000Z", session: null, model: null, branch: "fix/1-x", issue: "GOZS-1", ok: false, failed_stage: "test", exit_code: 1, total_ms: 50, stages_ms: { test: 40 } },
      { ...base, run_id: "c", ts: "2026-12-18T11:00:00.000Z", session: "s", model: "m", runtime: "claude-code", branch: "fix/2-x", issue: "GOZS-2", ok: true, total_ms: 300, stages_ms: { test: 280 } },
    ];
    writeFileSync(path.join(telemetryDir, "gate-runs.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
    const res = spawnSync(process.execPath, [runner, "--summary", "--json"], {
      encoding: "utf8",
      env: { ...process.env, HARNESS_TELEMETRY_DIR: telemetryDir },
    });
    expect(res.status, res.stderr).toBe(0);
    const summary = JSON.parse(res.stdout);
    expect(summary).toMatchObject({ runs: 3, green: 2, red: 1, failedByStage: { test: 1 } });
    expect(summary.totalMs).toMatchObject({ n: 2, max: 300 });
  });
});

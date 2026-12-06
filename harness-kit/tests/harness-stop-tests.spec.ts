import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error - mjs module
import { main } from "../core/scripts/harness-stop-tests.mjs";
// @ts-expect-error - mjs module
import { recordStopTests } from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import { filterEvents, parseJsonl } from "../core/scripts/harness-telemetry.mjs";

// GOZS-1162: hook Stop/TaskCompleted que corre solo los specs afectados y bloquea con exit 2.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function repo(): string {
  const root = mkdtempSync(path.join(tmpdir(), "harness-stop-"));
  dirs.push(root);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "ignore" });
  git("init", "-q");
  writeFileSync(path.join(root, "a.ts"), "export const a = 1;\n");
  writeFileSync(path.join(root, "README.md"), "x\n");
  git("add", ".");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  return root;
}

function run(root: string, status: number) {
  const calls: string[][] = [];
  const errors: string[] = [];
  const records: Record<string, unknown>[] = [];
  let clock = 1000;
  const code = main({
    cwd: root,
    payload: { session_id: "s-1", hook_event_name: "TaskCompleted" },
    record: (_root: string, info: Record<string, unknown>) => records.push(info),
    now: () => (clock += 250),
    runTests: (_root: string, files: string[]) => {
      calls.push(files);
      return { status, output: status ? "FAIL a.spec.ts > suma\nAssertionError: expected 2 to be 3" : "ok" };
    },
    stderr: (s: string) => errors.push(s),
  });
  return { code, calls, records, stderr: errors.join("") };
}

describe("GOZS-1162: harness-stop-tests", () => {
  it("GIVEN código cambiado con specs que fallan WHEN termina la tarea THEN corre solo los archivos cambiados y devuelve exit 2 con el resumen", () => {
    const root = repo();
    writeFileSync(path.join(root, "a.ts"), "export const a = 2;\n");
    writeFileSync(path.join(root, "b.spec.ts"), "// nuevo\n");
    const res = run(root, 1);
    expect(res.calls).toEqual([["a.ts", "b.spec.ts"]]);
    expect(res.code).toBe(2);
    expect(res.stderr).toContain("AssertionError: expected 2 to be 3");
    expect(res.stderr).toContain("npx vitest related --run a.ts b.spec.ts");
  });

  it("GIVEN specs afectados en verde THEN deja terminar (exit 0)", () => {
    const root = repo();
    writeFileSync(path.join(root, "a.ts"), "export const a = 2;\n");
    expect(run(root, 0)).toMatchObject({ code: 0, stderr: "" });
  });

  it("GIVEN sin cambios de código (solo docs) THEN no corre nada", () => {
    const root = repo();
    writeFileSync(path.join(root, "README.md"), "y\n");
    expect(run(root, 1)).toMatchObject({ code: 0, calls: [] });
  });

  it("GIVEN el mismo estado ya verificado o ya reportado THEN no vuelve a correr (sin bucle); un cambio nuevo sí corre", () => {
    const root = repo();
    writeFileSync(path.join(root, "a.ts"), "export const a = 2;\n");
    expect(run(root, 1).code).toBe(2);
    expect(run(root, 1)).toMatchObject({ code: 0, calls: [] });
    writeFileSync(path.join(root, "a.ts"), "export const a = 3;\n");
    expect(run(root, 1)).toMatchObject({ code: 2, calls: [["a.ts"]] });
  });

  it("GIVEN una corrida real THEN registra un evento propio con sesión, hook, duración y bloqueo; los saltos no registran", () => {
    const root = repo();
    writeFileSync(path.join(root, "a.ts"), "export const a = 2;\n");
    expect(run(root, 1).records).toEqual([
      { runtime: "claude-code", session: "s-1", hook: "TaskCompleted", files: 1, durationMs: 250, blocked: true },
    ]);
    expect(run(root, 1).records).toEqual([]);
  });

  it("GIVEN eventos stop-tests en events.jsonl THEN quedan fuera del stream de acciones (duración, TTFE y C4)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "harness-stop-tel-"));
    dirs.push(dir);
    const now = new Date("2026-12-05T12:00:00Z");
    vi.stubEnv("HARNESS_TELEMETRY", "1");
    recordStopTests("", { runtime: "claude-code", session: "s-1", hook: "Stop", files: 2, durationMs: 9000, blocked: false, dir, now });
    const events = parseJsonl(readFileSync(path.join(dir, "events.jsonl"), "utf8"));
    expect(events).toMatchObject([{ phase: "stop-tests", kind: "session", tool: "Stop", session: "s-1", duration_ms: 9000, blocked: false }]);
    const action = { ...events[0], phase: "pre", kind: "shell", tool: "Bash" };
    expect(filterEvents([...events, action])).toEqual([action]);
  });

  it("GIVEN un directorio fuera de git THEN fail-open (exit 0)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "harness-stop-nogit-"));
    dirs.push(dir);
    expect(run(dir, 1)).toMatchObject({ code: 0, calls: [] });
  });

  it("GIVEN el settings.json generado THEN registra Stop y TaskCompleted con el script, no el build", () => {
    const settings = JSON.parse(readFileSync(path.join(repoRoot, ".claude", "settings.json"), "utf8"));
    for (const event of ["Stop", "TaskCompleted"]) {
      const cmds = settings.hooks[event].flatMap((h: { hooks: { command: string }[] }) => h.hooks.map((x) => x.command));
      expect(cmds).toEqual(["node harness-kit/core/scripts/harness-stop-tests.mjs"]);
    }
  });
});

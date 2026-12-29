import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_CHARS,
  PROGRESS_MAX_LINES,
  ago,
  buildResume,
  detectRuntime,
  main,
  nextStep,
  parseArgs,
  readLastActions,
  readLastGate,
  readProgress,
  // @ts-expect-error - mjs module
} from "../core/scripts/harness-resume.mjs";

// L-004 (PR 3): relevo entre sesiones y entre runtimes en una sola llamada, sin tokens de exploración.

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function checkout(files: Record<string, string> = {}): string {
  const root = mkdtempSync(path.join(tmpdir(), "harness-resume-"));
  dirs.push(root);
  mkdirSync(path.join(root, ".harness"), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(root, ".harness", name), text);
  return root;
}

const HEAD = "1111111111111111111111111111111111111111";
const NOW = Date.parse("2026-12-17T12:00:00.000Z");

/** git simulado: una rama con `ahead` commits sobre origin/main y `dirty` archivos tocados. */
function fakeGit(over: Partial<{ branch: string; ahead: number; behind: number; dirty: string[]; bases: string[]; developAhead: number; developBehind: number }> = {}) {
  const bases = over.bases || ["origin/main"];
  const ahead = over.ahead ?? 2;
  const calls: string[] = [];
  const git = (args: string[]) => {
    calls.push(args.join(" "));
    const [sub, ...rest] = args;
    if (sub === "rev-parse" && rest[0] === "--abbrev-ref") return { status: 0, stdout: over.branch ?? "feat/1556-export-csv" };
    if (sub === "rev-parse" && rest[0] === "--verify") return { status: bases.includes(String(rest[2]).replace("^{commit}", "")) ? 0 : 1, stdout: "" };
    if (sub === "rev-parse") return { status: 0, stdout: HEAD };
    if (sub === "rev-list") {
      const range = rest[1];
      if (range === "origin/main..HEAD") return { status: 0, stdout: String(ahead) };
      if (range === "HEAD..origin/main") return { status: 0, stdout: String(over.behind ?? 0) };
      if (range === "origin/develop..HEAD") return { status: 0, stdout: String(over.developAhead ?? ahead) };
      if (range === "HEAD..origin/develop") return { status: 0, stdout: String(over.developBehind ?? 40) };
    }
    if (sub === "log") return { status: 0, stdout: Array.from({ length: ahead }, (_, i) => `abc000${i} feat: paso ${i + 1}`).join("\n") };
    if (sub === "status") return { status: 0, stdout: (over.dirty || []).map((f) => ` M ${f}`).join("\n") };
    if (sub === "diff") return { status: 0, stdout: (over.dirty || []).length ? ` ${(over.dirty || [])[0]} | 4 ++--\n 1 file changed` : "" };
    return { status: 1, stdout: "" };
  };
  return { git, calls };
}
const opts = (over: Record<string, unknown> = {}) => ({ ...parseArgs([]), ...over });

describe("L-004 PR 3: harness-resume.mjs — argumentos y utilidades", () => {
  it("GIVEN argumentos WHEN se parsean THEN respeta los valores y rechaza lo desconocido", () => {
    expect(parseArgs([])).toMatchObject({ maxChars: DEFAULT_MAX_CHARS, checkPr: false, json: false, error: "" });
    expect(parseArgs(["--base", "develop", "--check-pr", "--json", "--max-chars", "800", "--runtime", "gemini", "--session", "s1"])).toMatchObject({
      base: "develop",
      checkPr: true,
      json: true,
      maxChars: 800,
      runtime: "gemini",
      session: "s1",
      error: "",
    });
    expect(parseArgs(["--max-chars", "50"]).error).toContain("mínimo 400");
    expect(parseArgs(["--todo"]).error).toContain("--todo");
  });

  it("GIVEN una marca de tiempo WHEN se pasa a palabras THEN usa minutos, horas o días", () => {
    expect(ago(NOW - 20_000, NOW)).toBe("hace menos de 1 min");
    expect(ago(NOW - 45 * 60_000, NOW)).toBe("hace 45 min");
    expect(ago(new Date(NOW - 5 * 3600_000).toISOString(), NOW)).toBe("hace 5 h");
    expect(ago(NOW - 72 * 3600_000, NOW)).toBe("hace 3 días");
    expect(ago("no es fecha", NOW)).toBe("fecha desconocida");
  });

  it("GIVEN el entorno WHEN detecta el runtime THEN gana el flag, después las marcas conocidas", () => {
    expect(detectRuntime("gemini", { CLAUDECODE: "1" })).toBe("gemini");
    expect(detectRuntime("", { HARNESS_RUNTIME: "codex" })).toBe("codex");
    expect(detectRuntime("", { CLAUDECODE: "1" })).toBe("claude-code");
    expect(detectRuntime("", { ANTIGRAVITY_AGENT: "1" })).toBe("antigravity");
    expect(detectRuntime("", {})).toBe("unknown");
  });
});

describe("L-004 PR 3: harness-resume.mjs — fuentes locales", () => {
  it("GIVEN notas de avance largas y con un secreto WHEN se leen THEN corta en 20 líneas y tapa el secreto", () => {
    const lines = ["# GOZS-1556 — feat/1556-export-csv", "- token de prueba: ghp_abcdefghijklmnopqrstuvwxyz0123", ...Array.from({ length: 30 }, (_, i) => `- paso ${i}`)];
    const root = checkout({ "progress.md": lines.join("\n") + "\n\n\n" });
    const p = readProgress(root, "feat/1556-export-csv", { now: Date.now() });
    expect(p.exists).toBe(true);
    expect(p.stale).toBe(false);
    expect(p.lines).toHaveLength(PROGRESS_MAX_LINES + 1);
    expect(p.lines[PROGRESS_MAX_LINES]).toContain("recortalo");
    expect(p.lines.join("\n")).not.toContain("ghp_abcdefghijklmnop");
    expect(p.age).toMatch(/^hace /);
  });

  it("GIVEN notas que nombran otra rama WHEN se leen THEN las marca como viejas; sin archivo no hay notas", () => {
    const root = checkout({ "progress.md": "# GOZS-1400 — fix/1400-login\n- falta: revisar cookies\n" });
    expect(readProgress(root, "feat/1556-export-csv").stale).toBe(true);
    expect(readProgress(root, "fix/1400-login").stale).toBe(false);
    expect(readProgress(checkout(), "feat/1556-export-csv")).toMatchObject({ exists: false, lines: [] });
  });

  it("GIVEN last-gate.json WHEN se lee THEN dice si es de este commit; roto o ausente es null", () => {
    const record = { ok: false, head: HEAD, failed_stage: "tsc", exit_code: 2, total_ms: 41000, lock_wait_ms: 3000, log_path: "/tel/gate-logs/a.log", error_excerpt: "error TS2322", ts: "2026-12-17T11:00:00.000Z" };
    const root = checkout({ "last-gate.json": JSON.stringify(record) });
    expect(readLastGate(root, HEAD)).toMatchObject({ ok: false, sameHead: true, failedStage: "tsc", exitCode: 2, logPath: "/tel/gate-logs/a.log", excerpt: "error TS2322" });
    expect(readLastGate(root, "2222")?.sameHead).toBe(false);
    expect(readLastGate(checkout({ "last-gate.json": "{roto" }), HEAD)).toBeNull();
    expect(readLastGate(checkout(), HEAD)).toBeNull();
  });

  it("GIVEN last-actions.jsonl con una línea rota WHEN se lee THEN devuelve las últimas válidas", () => {
    const rows = Array.from({ length: 14 }, (_, i) => JSON.stringify({ ts: `2026-12-17T10:${String(i).padStart(2, "0")}:00Z`, runtime: "claude-code", tool: "Bash", cmd_short: `cmd ${i}`, ok: true }));
    const root = checkout({ "last-actions.jsonl": [...rows.slice(0, 7), "{roto", ...rows.slice(7)].join("\n") + "\n" });
    const actions = readLastActions(root);
    expect(actions).toHaveLength(10);
    expect(actions[0].cmd_short).toBe("cmd 4");
    expect(actions[9].cmd_short).toBe("cmd 13");
    expect(readLastActions(checkout())).toEqual([]);
  });
});

describe("L-004 PR 3: harness-resume.mjs — un único primer paso", () => {
  const gate = (over: Record<string, unknown>) => ({ ok: false, sameHead: true, failedStage: "vitest", ...over });
  it.each([
    ["HEAD suelto", { branch: "HEAD", ahead: 0, dirty: 0, gate: null }, "HEAD suelto"],
    ["gate sin turno", { branch: "feat/1-x", ahead: 1, dirty: 0, gate: gate({ failedStage: "lock" }) }, "falta de turno"],
    ["gate rojo en este commit", { branch: "feat/1-x", ahead: 1, dirty: 3, gate: gate({}) }, "falló en `vitest`"],
    ["cambios sin commitear", { branch: "feat/1-x", ahead: 1, dirty: 3, gate: gate({ sameHead: false }) }, "sin commitear"],
    ["gate verde en este commit", { branch: "feat/1-x", ahead: 2, dirty: 0, gate: gate({ ok: true }) }, "El gate ya pasó"],
    ["commits sin entregar", { branch: "feat/1-x", ahead: 2, dirty: 0, gate: null }, "commits sin entregar"],
    ["rama recién creada", { branch: "feat/1-x", ahead: 0, dirty: 0, gate: null }, "arrancá por el issue"],
  ])("GIVEN %s WHEN decide THEN lo dice primero", (_name, state, expected) => {
    expect(nextStep(state)).toContain(expected);
  });
});

describe("L-004 PR 3: harness-resume.mjs — armado del relevo", () => {
  it("GIVEN commits, árbol sucio, notas, gate verde y acciones WHEN arma el relevo THEN trae todas las secciones y el estado", () => {
    const root = checkout({
      "progress.md": "# GOZS-1556 — feat/1556-export-csv\n- hecho: endpoint\n- falta: permisos\n",
      "last-gate.json": JSON.stringify({ ok: true, head: HEAD, total_ms: 183000, lock_wait_ms: 12000, ts: new Date(NOW - 10 * 60_000).toISOString() }),
      "last-actions.jsonl": JSON.stringify({ ts: "2026-12-17T11:50:00.000Z", runtime: "claude-code", tool: "Bash", cmd_short: "npx vitest run lib/export.spec.ts", ok: false }) + "\n",
    });
    const { git } = fakeGit({ ahead: 2, behind: 1, dirty: ["lib/export.ts"] });
    const { state, text } = buildResume(opts(), { repoRoot: root, git, project: {}, now: NOW });
    expect(state).toMatchObject({ branch: "feat/1556-export-csv", base: "origin/main", ahead: 2, behind: 1, dirty: 1, actions: 1, pr: null });
    expect(state.gate).toMatchObject({ ok: true, sameHead: true });
    expect(text.split("\n")[0]).toBe("# Relevo: feat/1556-export-csv");
    expect(text).toContain("2 commit(s) propios, 1 atrás | 1 archivo(s) sin commitear");
    expect(text).toContain("- falta: permisos");
    expect(text).toContain("abc0001 feat: paso 2");
    expect(text).toContain(" M lib/export.ts");
    expect(text).toContain("OK hace 10 min, sobre este commit. Duró 183 s (espera de turno 12 s).");
    expect(text).toContain("11:50 claude-code Bash [falló]: npx vitest run lib/export.spec.ts");
    expect(text.match(/\*\*Primero:\*\*/g)).toHaveLength(1);
  });

  it("GIVEN un checkout sin rastros WHEN arma el relevo THEN lo dice sin inventar estado", () => {
    const { git } = fakeGit({ ahead: 0 });
    const { state, text } = buildResume(opts(), { repoRoot: checkout(), git, project: {}, now: NOW });
    expect(state.progress).toEqual({ exists: false, stale: false });
    expect(state.gate).toBeNull();
    expect(text).toContain("No hay notas");
    expect(text).toContain("(no corrió en este checkout)");
    expect(text).toContain("(sin registro)");
    expect(text).toContain("(limpio)");
  });

  it("L-005: GIVEN un proyecto con default_base_branch WHEN main y develop empatan en commits propios THEN gana la base declarada, no la de menos atraso", () => {
    // Después de una promoción develop -> main las dos tienen los mismos commits; develop sigue avanzando (40 atrás).
    const tie = () => fakeGit({ bases: ["origin/main", "origin/develop"], ahead: 2, developAhead: 2, developBehind: 40 });
    const declared = buildResume(opts(), { repoRoot: checkout(), git: tie().git, project: { default_base_branch: "develop" }, now: NOW });
    expect(declared.state.base).toBe("origin/develop");
    expect(declared.text).toContain("| base `origin/develop` | 2 commit(s) propios, 40 atrás |");
    expect(buildResume(opts(), { repoRoot: checkout(), git: tie().git, project: { default_base_branch: "origin/develop" }, now: NOW }).state.base).toBe("origin/develop");
    // Sin base declarada sigue desempatando el atraso, como antes.
    expect(buildResume(opts(), { repoRoot: checkout(), git: tie().git, project: {}, now: NOW }).state.base).toBe("origin/main");
    // Una rama del arnés cortada de main (menos commits propios contra main) sigue midiéndose contra main.
    const fromMain = fakeGit({ bases: ["origin/main", "origin/develop"], ahead: 2, developAhead: 30 });
    expect(buildResume(opts(), { repoRoot: checkout(), git: fromMain.git, project: { default_base_branch: "develop" }, now: NOW }).state.base).toBe("origin/main");
    // --base manda sobre todo.
    expect(buildResume(opts({ base: "main" }), { repoRoot: checkout(), git: tie().git, project: { default_base_branch: "develop" }, now: NOW }).state.base).toBe("origin/main");
  });

  it("L-005: GIVEN la base declarada ausente en el checkout THEN lo dice con el comando para traerla, en vez de medir en silencio contra otra", () => {
    const { text, state } = buildResume(opts(), { repoRoot: checkout(), git: fakeGit({ bases: ["origin/main"] }).git, project: { default_base_branch: "develop" }, now: NOW });
    expect(state.base).toBe("origin/main");
    expect(text).toContain("base `origin/main` (la base del proyecto, `origin/develop`, no está en este checkout: `git fetch origin develop`) |");
    const present = buildResume(opts(), { repoRoot: checkout(), git: fakeGit({ bases: ["origin/main"] }).git, project: { default_base_branch: "main" }, now: NOW });
    expect(present.text).not.toContain("no está en este checkout");
    expect((present.text.match(/Primero:/g) || []).length).toBe(1);
  });

  it("GIVEN main y develop como bases posibles WHEN no se pide base THEN elige la más cercana a la rama", () => {
    const near = fakeGit({ bases: ["origin/main", "origin/develop"], ahead: 2, developAhead: 2, developBehind: 40 });
    expect(buildResume(opts(), { repoRoot: checkout(), git: near.git, project: {}, now: NOW }).state.base).toBe("origin/main");
    const fromDevelop = fakeGit({ bases: ["origin/main", "origin/develop"], ahead: 30, developAhead: 2 });
    expect(buildResume(opts(), { repoRoot: checkout(), git: fromDevelop.git, project: {}, now: NOW }).state.base).toBe("origin/develop");
    const forced = fakeGit({ bases: ["origin/main", "origin/develop"], ahead: 30, developAhead: 2 });
    expect(buildResume(opts({ base: "main" }), { repoRoot: checkout(), git: forced.git, project: {}, now: NOW }).state.base).toBe("origin/main");
  });

  it("GIVEN un gate rojo con un extracto enorme WHEN arma el relevo THEN el texto no pasa el tope de caracteres", () => {
    const root = checkout({
      "progress.md": Array.from({ length: 20 }, (_, i) => `- nota ${i} ${"y".repeat(150)}`).join("\n"),
      "last-gate.json": JSON.stringify({ ok: false, head: HEAD, failed_stage: "vitest", exit_code: 1, log_path: "/tel/gate-logs/a.log", error_excerpt: Array.from({ length: 80 }, (_, i) => `FAIL caso ${i} ${"x".repeat(180)}`).join("\n") }),
    });
    const { git } = fakeGit({ ahead: 10, dirty: Array.from({ length: 40 }, (_, i) => `lib/archivo-${i}.ts`) });
    const { text } = buildResume(opts(), { repoRoot: root, git, project: {}, now: NOW });
    expect(text.length).toBeLessThanOrEqual(DEFAULT_MAX_CHARS);
    expect(text).toContain("recortado a 3600 caracteres");
    expect(text).toContain("**Primero:** El último gate falló en `vitest`");
    const small = buildResume(opts({ maxChars: 600 }), { repoRoot: root, git, project: {}, now: NOW }).text;
    expect(small.length).toBeLessThanOrEqual(600);
  });

  it("GIVEN --check-pr WHEN arma el relevo THEN consulta la PR de la rama; sin el flag no toca la red", () => {
    const seen: string[] = [];
    const findPr = (_root: string, branch: string) => {
      seen.push(branch);
      return { prs: [{ number: 1601, url: "https://github.com/acme/app/pull/1601", title: "feat: export csv", isDraft: true }] };
    };
    const { git } = fakeGit();
    const without = buildResume(opts(), { repoRoot: checkout(), git, project: {}, now: NOW, findPr });
    expect(seen).toEqual([]);
    expect(without.state.pr).toBeNull();
    const withPr = buildResume(opts({ checkPr: true }), { repoRoot: checkout(), git, project: {}, now: NOW, findPr });
    expect(seen).toEqual(["feat/1556-export-csv"]);
    expect(withPr.state.pr).toEqual({ number: 1601, url: "https://github.com/acme/app/pull/1601" });
    expect(withPr.text).toContain("PR abierta: #1601 (borrador) feat: export csv");
    const failing = buildResume(opts({ checkPr: true }), { repoRoot: checkout(), git, project: {}, now: NOW, findPr: () => ({ error: "gh: sin red" }) });
    expect(failing.text).toContain("PR: no pude consultar (gh: sin red)");
  });
});

describe("L-004 PR 3: harness-resume.mjs — main", () => {
  it("GIVEN una corrida normal WHEN termina THEN imprime el relevo, sale con 0 y registra un evento con el tamaño", () => {
    const root = checkout({ "progress.md": "# GOZS-1556 — feat/1556-export-csv\n- falta: permisos\n" });
    const { git } = fakeGit({ ahead: 1 });
    const out: string[] = [];
    const records: Record<string, unknown>[] = [];
    const code = main(["--runtime", "gemini"], { repoRoot: root, git, project: {}, stdout: (s: string) => out.push(s), record: (_r: string, info: Record<string, unknown>) => records.push(info), env: {} });
    expect(code).toBe(0);
    expect(out.join("")).toContain("# Relevo: feat/1556-export-csv");
    expect(records).toEqual([{ runtime: "gemini", session: "", chars: out.join("").length, progress: true, gate: "none", ahead: 1, dirty: 0 }]);
  });

  it("GIVEN --json WHEN corre THEN el estado sale parseable con el mismo texto", () => {
    const { git } = fakeGit({ ahead: 1 });
    const out: string[] = [];
    main(["--json"], { repoRoot: checkout(), git, project: {}, stdout: (s: string) => out.push(s), record: () => {}, env: {} });
    const parsed = JSON.parse(out.join(""));
    expect(parsed).toMatchObject({ branch: "feat/1556-export-csv", ahead: 1 });
    expect(parsed.text).toContain("# Relevo:");
  });

  it("GIVEN un argumento desconocido WHEN corre THEN sale con 1 y muestra el uso sin registrar nada", () => {
    const errs: string[] = [];
    const records: unknown[] = [];
    expect(main(["--nope"], { stderr: (s: string) => errs.push(s), record: () => records.push(1) })).toBe(1);
    expect(errs.join("")).toContain("Uso:");
    expect(records).toEqual([]);
  });
});

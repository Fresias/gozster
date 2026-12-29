import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import * as telemetry from "../core/guard/telemetry.mjs";
// @ts-expect-error - mjs module
import * as context from "../core/scripts/harness-context.mjs";
// @ts-expect-error - mjs module
import * as ship from "../core/scripts/harness-ship.mjs";
// @ts-expect-error - mjs module
import * as stopTests from "../core/scripts/harness-stop-tests.mjs";

// L-004 (PR 3): entrega sin duplicados, relevo entre sesiones y veredicto de QA.
// Spec trampa: sobre la base (sin el PR 3) carga igual y falla por aserción, no por import. Por eso entra a los
// módulos que ya existen por namespace y a los scripts nuevos por proceso hijo o import dinámico.

const here = path.dirname(fileURLToPath(import.meta.url));
const kitScripts = path.resolve(here, "..", "core", "scripts");

// El probe comparte HARNESS_TELEMETRY_DIR entre corridas: este spec usa el suyo (convención de guard-efficiency.spec.ts).
const telemetryDir = mkdtempSync(path.join(tmpdir(), "handoff-l004-tel-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
const prevTelemetry = process.env.HARNESS_TELEMETRY;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
process.env.HARNESS_TELEMETRY = "1";

const dirs: string[] = [];
function tmp(prefix: string): string {
  const d = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(d);
  return d;
}
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  if (prevTelemetry === undefined) delete process.env.HARNESS_TELEMETRY;
  else process.env.HARNESS_TELEMETRY = prevTelemetry;
  rmSync(telemetryDir, { recursive: true, force: true });
});

function events(dir: string): Record<string, unknown>[] {
  const file = path.join(dir, "events.jsonl");
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

// ---------- harness-ship: duplicados, cola llena, log del gate ----------

type Res = { status: number; stdout: string; stderr: string };
const ok = (stdout = ""): Res => ({ status: 0, stdout, stderr: "" });
const BRANCH = "feat/1556-export-csv";
const BODY = "/work/pr-body.md";
const ARGS = ["--lesson", "Exportar con stream", "--title", "feat: export csv", "--body-file", BODY];
type Pr = { number: number; headRefName?: string; url?: string; title?: string };

function shipEnv(over: Partial<{ openPrs: Pr[]; ghListFails: boolean; gateStatus: number; lastGate: Record<string, unknown> }> = {}) {
  const st = {
    head: "aaaaaaa1",
    sealHead: "",
    commits: [] as string[],
    pushed: [] as string[],
    created: 0,
    lessonDirty: false,
    lessons: [] as string[],
    calls: [] as string[],
    gateEnv: [] as (string | undefined)[],
    gateIssue: [] as (string | undefined)[],
    files: new Map<string, string>([[BODY, "## Resumen\n\nCambio."]]),
  };
  if (over.lastGate) st.files.set("/repo/.harness/last-gate.json", JSON.stringify(over.lastGate));
  const fp = () => `${st.head}0000000000000000`.slice(0, 16);
  const run = (cmd: string, args: string[], opts: { env?: Record<string, string | undefined> } = {}): Res => {
    const script = (args[0] || "").split("/").pop() || "";
    const line = cmd === "git" || cmd === "gh" ? `${cmd} ${args.join(" ")}` : `${cmd} ${script} ${args.slice(1).join(" ")}`;
    st.calls.push(line.trim());
    if (cmd === "git") {
      const [sub, ...rest] = args;
      if (sub === "rev-parse") return ok(`${BRANCH}\n`);
      if (sub === "diff") return ok("");
      if (sub === "status") return ok(st.lessonDirty ? " M harness/experience/GOZS-1556.jsonl" : "");
      if (sub === "fetch" || sub === "add") return ok();
      if (sub === "rev-list") return ok("0\n");
      if (sub === "commit") {
        st.commits.push(rest[1] ?? "");
        st.lessonDirty = false;
        st.head = `bbbbbb${st.commits.length}`;
        return ok();
      }
      if (sub === "push") {
        st.pushed.push(rest.join(" "));
        return ok();
      }
    }
    if (script === "harness-learn.sh") {
      const text = args[args.indexOf("--lesson") + 1] ?? "";
      if (!st.lessons.includes(text)) {
        st.lessons.push(text);
        st.lessonDirty = true;
      }
      return ok("[harness-learn OK]");
    }
    if (script === "harness-gate.sh") {
      if (args.includes("--verify")) return st.sealHead === st.head && !st.lessonDirty ? ok() : { status: 1, stdout: "", stderr: "" };
      if (args.includes("--pr-block")) {
        return ok(`<!-- harness-seal: {"head":"${st.sealHead}","fingerprint":"${fp()}"} -->\nHarness seal: \`${fp()}\` on \`${st.sealHead.slice(0, 7)}\` (gate)\n`);
      }
      // L-005 (parte «gate»): harness-ship consulta el pre-flight antes de la lección; no es una corrida del gate.
      if (args.includes("--preflight")) return ok("[harness-gate] Pre-flight OK");
      st.gateEnv.push(opts.env?.HARNESS_GATE_TRIGGER);
      st.gateIssue.push(opts.env?.HARNESS_ISSUE);
      if (over.gateStatus) {
        const text = over.gateStatus === 75 ? "[harness-gate] Sin turno: ya hay 2 gates corriendo." : "FAIL lib/x.spec.ts > suma";
        return { status: over.gateStatus, stdout: text, stderr: "" };
      }
      st.sealHead = st.head;
      st.files.set("/repo/.harness/complete.json", JSON.stringify({ head: st.head, fingerprint: fp() }));
      return ok("[harness-gate] Sello generado");
    }
    if (cmd === "gh") {
      if (args[1] === "list") {
        if (over.ghListFails) return { status: 1, stdout: "", stderr: "gh: error connecting to api.github.com" };
        if (args.includes("--head")) return ok("[]");
        return ok(JSON.stringify(over.openPrs || []));
      }
      if (args[0] === "api" && args[2] === "PATCH") return ok();
      if (args[1] === "create") {
        st.created += 1;
        return ok("https://github.com/acme/app/pull/900\n");
      }
    }
    throw new Error(`comando no simulado: ${line}`);
  };
  const out: string[] = [];
  const norm = (f: string) => f.replace(/\\/g, "/").replace(/^[A-Za-z]:/, "");
  const deps = {
    run,
    repoRoot: "/repo",
    project: { issue_prefix: "GOZS" },
    bash: "BASH",
    scriptsDir: "/kit/scripts",
    readFile: (f: string) => {
      if (!st.files.has(norm(f))) throw new Error(`ENOENT ${norm(f)}`);
      return st.files.get(norm(f))!;
    },
    writeFile: (f: string, s: string) => st.files.set(norm(f), s),
    exists: (f: string) => st.files.has(norm(f)),
    log: (s: string) => out.push(s),
    err: (s: string) => out.push(s),
  };
  return { st, deps, out };
}

const gateRan = (calls: string[]) => calls.some((c) => c.includes("harness-gate.sh --base"));

describe("L-004 PR 3: harness-ship no abre una PR duplicada", () => {
  it("GIVEN el issue ya tiene una PR abierta desde un checkout agent/* WHEN corre THEN sale con 3 antes de la lección y del gate, y nombra la PR", async () => {
    const { st, deps, out } = shipEnv({
      openPrs: [{ number: 1601, headRefName: "agent/fullstack-eng/3f2a91c0", url: "https://github.com/acme/app/pull/1601", title: "feat: export csv (GOZS-1556)" }],
    });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(3);
    expect(gateRan(st.calls)).toBe(false);
    expect(st.lessons).toEqual([]);
    expect(st.commits).toEqual([]);
    expect(st.pushed).toEqual([]);
    expect(st.created).toBe(0);
    const text = out.join("\n");
    expect(text).toContain("#1601");
    expect(text).toContain("agent/fullstack-eng/3f2a91c0");
    expect(text).toContain("--allow-second-pr");
  });

  it("GIVEN otra rama <tipo>/<n>-… del mismo issue con PR abierta y título sin el id WHEN corre THEN también la detecta", async () => {
    const { st, deps } = shipEnv({ openPrs: [{ number: 1602, headRefName: "fix/1556-export-csv-v2", title: "fix: export" }] });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(3);
    expect(st.created).toBe(0);
  });

  it("GIVEN PRs abiertas de otros issues (GOZS-15560, feat/155-…) WHEN corre THEN no las confunde y entrega", async () => {
    const { st, deps } = shipEnv({
      openPrs: [
        { number: 1700, headRefName: "feat/15560-otra-cosa", title: "feat: otra cosa (GOZS-15560)" },
        { number: 1701, headRefName: "feat/155-vieja", title: "feat: vieja GOZS-155" },
      ],
    });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(0);
    expect(st.created).toBe(1);
  });

  it("GIVEN una PR duplicada y --allow-second-pr WHEN corre THEN entrega igual", async () => {
    const { st, deps } = shipEnv({ openPrs: [{ number: 1601, headRefName: "agent/fullstack-eng/3f2a91c0", title: "feat: export csv (GOZS-1556)" }] });
    const res = await ship.main([...ARGS, "--allow-second-pr"], deps);
    expect(res.exitCode).toBe(0);
    expect(st.created).toBe(1);
  });

  it("GIVEN gh no responde al consultar las PRs abiertas WHEN corre THEN se detiene antes de la lección y del gate (auditoría L-004)", async () => {
    const { st, deps, out } = shipEnv({ ghListFails: true });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(1);
    expect(gateRan(st.calls)).toBe(false);
    expect(st.lessons).toEqual([]);
    expect(st.commits).toEqual([]);
    expect(st.created).toBe(0);
    expect(out.join("\n")).toContain("no pude consultar las PRs abiertas");
    expect(out.join("\n")).toContain("--allow-second-pr");
  });

  it("GIVEN gh no responde y --allow-second-pr WHEN corre THEN no consulta y sigue hasta el gate", async () => {
    const { st, deps } = shipEnv({ ghListFails: true, gateStatus: 1 });
    const res = await ship.main([...ARGS, "--allow-second-pr"], deps);
    expect(res.exitCode).toBe(1);
    expect(gateRan(st.calls)).toBe(true);
  });

  it("GIVEN duplicatePrs WHEN recibe la PR de la propia rama THEN no la cuenta como duplicado", () => {
    expect(typeof ship.duplicatePrs).toBe("function");
    const prs = [
      { number: 1, headRefName: BRANCH, title: "feat: export csv (GOZS-1556)" },
      { number: 2, headRefName: "agent/qa-eng/GOZS-1556-retry", title: "wip" },
    ];
    expect(ship.duplicatePrs(prs, "GOZS-1556", BRANCH).map((p: Pr) => p.number)).toEqual([2]);
  });
});

describe("L-004 PR 3: harness-ship ante un gate sin turno o en rojo", () => {
  it("GIVEN el gate sale con 75 (cola llena) WHEN corre THEN devuelve 75, dice que no es un fallo del código y no reintenta solo", async () => {
    const { st, deps, out } = shipEnv({ gateStatus: 75 });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(75);
    const text = out.join("\n");
    expect(text).toContain("no hubo turno: reintentá más tarde, no cambies código");
    expect(text).not.toContain("El gate falló");
    expect(st.calls.filter((c) => c.includes("harness-gate.sh --base"))).toHaveLength(1);
    expect(st.pushed).toEqual([]);
  });

  it("GOZS-1624: GIVEN el gate sale con 124 (plazo) WHEN corre THEN devuelve 124, dice que no hubo veredicto y no lo trata como falla de código", async () => {
    const { st, deps, out } = shipEnv({ gateStatus: 124 });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(124);
    const text = out.join("\n");
    expect(text).toContain("se cortó por plazo, sin veredicto: reintentá, no cambies código");
    expect(text).not.toContain("El gate falló");
    expect(st.calls.filter((c) => c.includes("harness-gate.sh --base"))).toHaveLength(1);
    expect(st.pushed).toEqual([]);
  });

  it("GIVEN el gate falla y dejó .harness/last-gate.json WHEN corre THEN muestra la etapa y la ruta del log completo", async () => {
    const { deps, out } = shipEnv({ gateStatus: 1, lastGate: { ok: false, failed_stage: "vitest", log_path: "/tel/gate-logs/20261217-aaaaaaa1-1.log" } });
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(1);
    const text = out.join("\n");
    expect(text).toContain("FAIL lib/x.spec.ts > suma");
    expect(text).toContain("/tel/gate-logs/20261217-aaaaaaa1-1.log");
    expect(text).toContain("falló en vitest");
    expect(text).toContain("por rangos");
  });

  it("GIVEN una entrega WHEN corre el gate THEN lo marca como disparado por ship (HARNESS_GATE_TRIGGER)", async () => {
    const { st, deps } = shipEnv();
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(0);
    expect(st.gateEnv).toEqual(["ship"]);
  });

  it("GIVEN una entrega WHEN corre el gate THEN le pasa el issue que resolvió (HARNESS_ISSUE, fila de gate-runs.jsonl: GOZS-1628)", async () => {
    const { st, deps } = shipEnv();
    const res = await ship.main(ARGS, deps);
    expect(res.exitCode).toBe(0);
    expect(st.gateIssue).toEqual(["GOZS-1556"]);
  });
});

// ---------- Rastros locales: últimas acciones ----------

function harnessRepo(): string {
  const root = tmp("handoff-l004-repo-");
  mkdirSync(path.join(root, "harness"), { recursive: true });
  writeFileSync(path.join(root, "harness", "project.json"), JSON.stringify({ issue_prefix: "GOZS" }));
  return root;
}
const action = (i: number, over: Record<string, unknown> = {}) => ({
  ts: `2026-12-17T10:${String(i).padStart(2, "0")}:00.000Z`,
  runtime: "claude-code",
  phase: "post",
  kind: "shell",
  tool: "Bash",
  cmd: `npx vitest run lib/caso-${i}.spec.ts`,
  ok: true,
  ...over,
});
const lastActions = (root: string) =>
  readFileSync(path.join(root, ".harness", "last-actions.jsonl"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { ts: string; runtime: string; tool: string; cmd_short: string; ok: boolean });

describe("L-004 PR 3: .harness/last-actions.jsonl", () => {
  it("GIVEN 25 acciones terminadas WHEN se registran THEN quedan las últimas 20, en orden, con el comando recortado", () => {
    expect(typeof telemetry.appendLastAction).toBe("function");
    const root = harnessRepo();
    for (let i = 0; i < 25; i++) expect(telemetry.appendLastAction(root, action(i))).toBe(true);
    telemetry.appendLastAction(root, action(25, { cmd: `echo ${"x".repeat(400)}`, ok: false }));
    const rows = lastActions(root);
    expect(rows).toHaveLength(20);
    expect(rows[0]?.cmd_short).toContain("caso-6.spec.ts");
    const last = rows[rows.length - 1]!;
    expect(last.ok).toBe(false);
    expect(last.cmd_short.length).toBeLessThanOrEqual(160);
    expect(Object.keys(last).sort()).toEqual(["cmd_short", "ok", "runtime", "tool", "ts"]);
  });

  it("GIVEN eventos pre, lecturas o un repo sin harness/project.json WHEN se registran THEN no escribe nada", () => {
    expect(typeof telemetry.appendLastAction).toBe("function");
    const root = harnessRepo();
    expect(telemetry.appendLastAction(root, action(1, { phase: "pre" }))).toBe(false);
    expect(telemetry.appendLastAction(root, action(2, { kind: "read", tool: "Read" }))).toBe(false);
    expect(existsSync(path.join(root, ".harness"))).toBe(false);
    const plain = tmp("handoff-l004-plain-");
    expect(telemetry.appendLastAction(plain, action(3))).toBe(false);
    expect(existsSync(path.join(plain, ".harness"))).toBe(false);
  });
});

describe("L-004 PR 3: el guard deja el rastro solo en sesiones reales", () => {
  const call = { runtime: "claude-code", session: "s-rastro", phase: "post", kind: "shell", tool: "Bash", command: "npm run lint", raw: {} };
  const result = { decision: "allow", ok: true };

  it("GIVEN la telemetría redirigida (tests, candidatos del probe) WHEN el guard registra una acción THEN no toca .harness/last-actions.jsonl", () => {
    expect(typeof telemetry.appendLastAction).toBe("function");
    const root = harnessRepo();
    telemetry.recordEvent(call, result, { repoRoot: root });
    telemetry.recordEvent(call, result, { repoRoot: root, dir: tmp("handoff-l004-dir-") });
    expect(existsSync(path.join(root, ".harness", "last-actions.jsonl"))).toBe(false);
  });

  it("GIVEN una sesión real (sin HARNESS_TELEMETRY_DIR) WHEN el guard registra una acción terminada THEN queda en .harness/last-actions.jsonl", () => {
    const root = harnessRepo();
    delete process.env.HARNESS_TELEMETRY_DIR;
    try {
      telemetry.recordEvent(call, result, { repoRoot: root });
    } finally {
      process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
    }
    expect(existsSync(path.join(root, ".harness", "telemetry", "events.jsonl"))).toBe(true);
    const rows = lastActions(root);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ runtime: "claude-code", tool: "Bash", ok: true });
    expect(rows[0]?.cmd_short).toContain("npm run lint");
  });
});

// ---------- Telemetría: resume y quota-hit ----------

describe("L-004 PR 3: eventos resume y quota-hit", () => {
  it("GIVEN un relevo WHEN se registra THEN deja un evento phase=resume con tamaño y estado, fuera del flujo de acciones", () => {
    expect(typeof telemetry.recordResume).toBe("function");
    const dir = tmp("handoff-l004-ev-");
    telemetry.recordResume("", { runtime: "gemini", session: "s-relevo", chars: 1800, progress: true, gate: "failed", ahead: 3, dirty: 2, dir });
    const [ev] = events(dir);
    expect(ev).toMatchObject({ phase: "resume", kind: "session", tool: "harness-resume", runtime: "gemini", chars: 1800, progress: true, gate: "failed", ahead: 3, dirty: 2 });
    expect(ev?.cmd).toBe("");
  });

  it("GIVEN un corte por límite del proveedor WHEN se registra THEN deja un evento phase=quota-hit solo con el tipo de límite", () => {
    expect(typeof telemetry.recordQuotaHit).toBe("function");
    const dir = tmp("handoff-l004-ev-");
    telemetry.recordQuotaHit("", { runtime: "claude-code", session: "s-corte", limit: "usage", hook: "Stop", dir });
    const [ev] = events(dir);
    expect(ev).toMatchObject({ phase: "quota-hit", kind: "session", tool: "Stop", limit: "usage", session: "s-corte" });
  });
});

function transcript(lines: Record<string, unknown>[]): string {
  const dir = tmp("handoff-l004-tr-");
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
  return file;
}
const assistantText = (text: string, extra: Record<string, unknown> = {}) => ({
  type: "assistant",
  uuid: "u-" + text.length,
  message: { role: "assistant", content: [{ type: "text", text }] },
  ...extra,
});

describe("L-004 PR 3: detección pasiva del corte por cuota en el hook Stop", () => {
  it("GIVEN una transcripción que termina en un error de API por límite de uso WHEN se inspecciona THEN lo detecta", () => {
    expect(typeof stopTests.detectQuotaHit).toBe("function");
    const file = transcript([assistantText("Listo el cambio."), assistantText("You've hit your usage limit. Resets at 3pm.", { isApiErrorMessage: true })]);
    expect(stopTests.detectQuotaHit(file)).toMatchObject({ limit: "usage" });
  });

  it("GIVEN un agente que solo habla de límites (sin marca de error de API) WHEN se inspecciona THEN no es un corte", () => {
    expect(typeof stopTests.detectQuotaHit).toBe("function");
    const file = transcript([assistantText("Documenté el rate limit y la quota del endpoint: usage limit reached devuelve 429.")]);
    expect(stopTests.detectQuotaHit(file)).toBeNull();
    expect(stopTests.detectQuotaHit("")).toBeNull();
    expect(stopTests.detectQuotaHit(path.join(tmpdir(), "no-existe-handoff-l004.jsonl"))).toBeNull();
  });

  it("GIVEN el mismo corte visto dos veces por el hook WHEN se anota THEN registra un solo evento", () => {
    expect(typeof stopTests.noteQuotaHit).toBe("function");
    const dir = tmp("handoff-l004-q-");
    const file = transcript([assistantText("API Error: 429 rate_limit_error", { isApiErrorMessage: true })]);
    const records: Record<string, unknown>[] = [];
    const record = (_root: string, info: Record<string, unknown>) => records.push(info);
    const payload = { session_id: "s-9", hook_event_name: "Stop", transcript_path: file };
    expect(stopTests.noteQuotaHit("", payload, { record, telemetryDir: dir })).toBe(true);
    expect(stopTests.noteQuotaHit("", payload, { record, telemetryDir: dir })).toBe(false);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ limit: "rate", session: "s-9", hook: "Stop" });
  });
});

// ---------- Aviso de relevo al iniciar la sesión ----------

describe("L-004 PR 3: aviso de relevo en harness-context", () => {
  const files = (map: Record<string, string>) => (p: string) => map[p.replace(/\\/g, "/")] ?? null;

  it("GIVEN notas de avance de una sesión anterior WHEN arma el contexto THEN avisa y apunta a harness-resume.mjs", () => {
    expect(typeof context.resumeWarning).toBe("function");
    const note = context.resumeWarning(files({ ".harness/progress.md": "# GOZS-1556\n- hecho: migración\n" }), "abc");
    expect(note).toContain("harness-resume.mjs");
    expect(note).toContain("notas de avance");
  });

  it("GIVEN el último gate falló sobre este mismo commit WHEN arma el contexto THEN nombra la etapa; sobre otro commit o en verde no avisa", () => {
    expect(typeof context.resumeWarning).toBe("function");
    const failed = JSON.stringify({ ok: false, head: "abc", failed_stage: "tsc" });
    expect(context.resumeWarning(files({ ".harness/last-gate.json": failed }), "abc")).toContain("tsc");
    expect(context.resumeWarning(files({ ".harness/last-gate.json": failed }), "def")).toBeNull();
    expect(context.resumeWarning(files({ ".harness/last-gate.json": JSON.stringify({ ok: true, head: "abc" }) }), "abc")).toBeNull();
    expect(context.resumeWarning(files({ ".harness/last-gate.json": "{roto" }), "abc")).toBeNull();
    expect(context.resumeWarning(files({ ".harness/progress.md": "  \n" }), "abc")).toBeNull();
  });
});

// ---------- Scripts nuevos, de punta a punta ----------

function gitRepo(): string {
  const root = harnessRepo();
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, stdio: "ignore" });
  git("init", "-q", "-b", "main");
  writeFileSync(path.join(root, ".gitignore"), ".harness/\n");
  writeFileSync(path.join(root, "a.ts"), "export const a = 1;\n");
  git("add", ".");
  git("commit", "-qm", "init");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-q", "-b", "feat/1556-export-csv");
  writeFileSync(path.join(root, "b.ts"), "export const b = 2;\n");
  git("add", ".");
  git("commit", "-qm", "feat: export csv (GOZS-1556)");
  writeFileSync(path.join(root, "a.ts"), "export const a = 3;\n");
  return root;
}

describe("L-004 PR 3: harness-resume.mjs de punta a punta", () => {
  it("GIVEN una rama con un commit, cambios sin commitear, notas y un gate en rojo WHEN corre THEN da el relevo en una pantalla y deja el evento", () => {
    const root = gitRepo();
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    mkdirSync(path.join(root, ".harness"), { recursive: true });
    writeFileSync(path.join(root, ".harness", "progress.md"), "# GOZS-1556 — feat/1556-export-csv\n- hecho: endpoint\n- falta: test de permisos\n- próximo: npx vitest run lib/export.spec.ts\n");
    writeFileSync(
      path.join(root, ".harness", "last-gate.json"),
      JSON.stringify({ ok: false, head, failed_stage: "vitest", exit_code: 1, total_ms: 91000, lock_wait_ms: 0, log_path: "/tel/gate-logs/x.log", error_excerpt: "FAIL lib/export.spec.ts > permisos", ts: new Date().toISOString() }),
    );
    const tel = tmp("handoff-l004-rtel-");
    const res = spawnSync(process.execPath, [path.join(kitScripts, "harness-resume.mjs"), "--runtime", "gemini", "--session", "s-e2e"], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: tel },
    });
    expect(res.status, res.stderr).toBe(0);
    const text = res.stdout;
    expect(text).toContain("# Relevo: feat/1556-export-csv");
    expect(text).toContain("1 commit(s) propios");
    expect(text).toContain("falta: test de permisos");
    expect(text).toContain("FALLÓ en `vitest`");
    expect(text).toContain("/tel/gate-logs/x.log");
    expect(text).toMatch(/\*\*Primero:\*\* El último gate falló en `vitest`/);
    expect(text.length).toBeLessThanOrEqual(3600);
    const ev = events(tel).find((e) => e.phase === "resume");
    expect(ev).toMatchObject({ runtime: "gemini", session: "s-e2e", progress: true, gate: "failed", ahead: 1, dirty: 1, issue: "GOZS-1556" });
  });

  it("L-005: GIVEN default_base_branch develop y develop más adelantada que main WHEN corre THEN la base es origin/develop (antes mostraba origin/main)", () => {
    const root = gitRepo();
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd: root, encoding: "utf8" }).trim();
    // develop = main + 1 commit: la rama (cortada de main) tiene 1 commit propio contra las dos y 1 atrás solo contra develop.
    const tree = git("rev-parse", "main^{tree}");
    git("update-ref", "refs/remotes/origin/develop", git("commit-tree", tree, "-p", "main", "-m", "chore: develop avanza"));
    const resume = () => spawnSync(process.execPath, [path.join(kitScripts, "harness-resume.mjs"), "--json"], { cwd: root, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "0" } });
    expect(JSON.parse(resume().stdout)).toMatchObject({ base: "origin/main", ahead: 1, behind: 0 });
    writeFileSync(path.join(root, "harness", "project.json"), JSON.stringify({ issue_prefix: "GOZS", default_base_branch: "develop" }));
    expect(JSON.parse(resume().stdout)).toMatchObject({ base: "origin/develop", ahead: 1, behind: 1 });
  });
});

describe("L-004 PR 3: harness-approve.mjs", () => {
  it("GIVEN una revisión con encabezado decorado WHEN se publica THEN la primera línea es el veredicto pelado y queda atada al commit revisado", async () => {
    const file = path.join(kitScripts, "harness-approve.mjs");
    expect(existsSync(file)).toBe(true);
    const approve = await import(/* @vite-ignore */ file);
    const head = "0123456789abcdef0123456789abcdef01234567";
    const calls: string[][] = [];
    let published = "";
    const res = approve.main(["1601", "--verdict", "approved", "--body-file", "/work/review.md", "--head", "0123456"], {
      cwd: "/repo",
      exists: () => true,
      readFile: () => "## ✅ APPROVED\n\nRevisé el export y los permisos.\n",
      writeTemp: (text: string) => {
        published = text;
        return "/tmp/review-body.md";
      },
      removeTemp: () => {},
      log: () => {},
      err: () => {},
      runGh: (args: string[]) => {
        calls.push(args);
        if (args[0] === "pr") return { status: 0, stdout: JSON.stringify({ number: 1601, state: "OPEN", headRefOid: head, url: "https://github.com/acme/app/pull/1601" }), stderr: "" };
        return { status: 0, stdout: JSON.stringify({ html_url: "https://github.com/acme/app/pull/1601#pullrequestreview-1" }), stderr: "" };
      },
    });
    expect(res.exitCode).toBe(0);
    expect(published.split("\n")[0]).toBe("APPROVED");
    expect(/^APPROVED\b/.test(published.trimStart())).toBe(true);
    expect(published).toContain("Revisé el export y los permisos.");
    const post = calls.find((c) => c[0] === "api")!;
    expect(post).toContain(`commit_id=${head}`);
    expect(post).toContain("event=COMMENT");
    expect(post.join(" ")).toContain("pulls/1601/reviews");
  });
});

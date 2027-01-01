import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { parseArgs, runBench, SUBCOMMANDS } from "../core/scripts/harness-bench.mjs";
// @ts-expect-error - mjs module
import { corpusFromEvents, corpusFromTranscripts, finalizeCorpus, parseCorpus, parseTranscriptMarkdown, serializeCorpus } from "../core/lib/bench-corpus.mjs";
// @ts-expect-error - mjs module
import { diffOutcomes, evaluateExpectations, isStatefulRule, replayCorpus, replayTotals, STATEFUL_RULES } from "../core/lib/bench-replay.mjs";
// @ts-expect-error - mjs module
import { percentile, simContext, simGate } from "../core/lib/bench-sim.mjs";
// @ts-expect-error - mjs module
import { transcriptChunks } from "../adapters/multica/scripts/multica-export.mjs";

// harness-bench, nivel 0 (determinista, sin red ni tokens): corpus, replay del guard y simuladores.
// El "repo" de cada prueba es un directorio temporal vacío: rigen solo las reglas del kit, sin overlay local.

const here = path.dirname(fileURLToPath(import.meta.url));
const FIX = path.join(here, "fixtures", "bench");
const SCRIPT = path.resolve(here, "..", "core", "scripts", "harness-bench.mjs");
const GUARD_DIR = path.resolve(here, "..", "core", "guard");
const EVENTS = readFileSync(path.join(FIX, "events.jsonl"), "utf8");

const roots: string[] = [];
afterAll(() => {
  for (const dir of roots) rmSync(dir, { recursive: true, force: true });
});

function sandbox() {
  const root = mkdtempSync(path.join(os.tmpdir(), "harness-bench-spec-"));
  roots.push(root);
  const repo = path.join(root, "repo");
  mkdirSync(repo, { recursive: true });
  return { root, repo, file: (name: string) => path.join(root, name) };
}

type Call = Record<string, any>;
const T0 = Date.parse("2026-12-20T10:00:00.000Z");
/** Llamada de shell de un corpus; `ts` avanza un segundo por índice. */
const shell = (i: number, cmd: string, rest: Call = {}): Call => ({
  src: "events", tool: "Bash", kind: "shell", runtime: "claude-code", cmd, session: "s1", agent: "fullstack-eng",
  ts: new Date(T0 + i * 1000).toISOString(), cwd: "<repo>", ...rest,
});
const POLLING = "while true; do gh pr checks 1; sleep 30; done";
/** Polling que solo dispara shell.polling (a POLLING, desde L-005, también lo frena gh.prefer-pr-checks). */
const POLLING_ONLY = "while true; do git status -s; sleep 30; done";
const FORCE_PUSH = "git push --force origin main";

function writeCorpus(file: string, calls: Call[]) {
  writeFileSync(file, serializeCorpus(finalizeCorpus(calls)));
  return file;
}

function bench(args: string[]) {
  const res = runBench(args);
  return { code: res.code as number, report: res.report as Record<string, any> };
}

describe("corpus desde eventos del guard", () => {
  const { calls, skipped } = corpusFromEvents(EVENTS);

  it("toma solo los eventos pre de shell, lectura y escritura", () => {
    expect(calls.map((c: Call) => [c.kind, c.tool, c.cmd ?? c.path])).toEqual([
      ["shell", "Bash", "git status -s"],
      ["shell", "Bash", FORCE_PUSH],
      ["shell", "Bash", POLLING],
      ["shell", "Bash", "gh pr create --title x --body y"],
      ["write", "Edit", "<repo>/AGENTS.md"],
      ["read", "Read", "<repo>/src/app.ts"],
      ["shell", "Bash", "echo inicio"],
      ["shell", "Bash", "node check.mjs <<'EOF' ‹heredoc: 12 líneas› EOF"],
    ]);
    expect(skipped).toEqual({ malformed: 1, not_pre: 2, kind: 1, empty: 1, window: 0 });
  });

  it("conserva sesión, agente, hora, decisión y regla reales, y los campos de lectura", () => {
    expect(calls[1]).toMatchObject({ session: "s1", agent: "fullstack-eng", ts: "2026-12-20T10:00:03.000Z", decision: "block", rule: "git.force-push", cwd: "<repo>" });
    expect(calls[0]).toMatchObject({ decision: "allow", rule: null });
    expect(calls[5]).toMatchObject({ start: 1, limit: 100, bounded: true });
  });

  it("marca `cut` cuando el comando llegó truncado o con un heredoc compactado", () => {
    expect(calls[6]).toMatchObject({ cut: true, cut_reason: "length" });
    expect(calls[7]).toMatchObject({ cut: true, cut_reason: "heredoc" });
    expect(calls.slice(0, 6).every((c: Call) => c.cut === undefined)).toBe(true);
    // Sin cmdLen (eventos viejos): cortado si llegó al tope de 1000 caracteres.
    const old = corpusFromEvents(JSON.stringify({ ts: "2026-12-20T10:00:00Z", session: "s", phase: "pre", kind: "shell", tool: "Bash", cmd: "x".repeat(1000) }));
    expect(old.calls[0].cut).toBe(true);
  });

  it("aplica --since y --until (hasta, exclusivo)", () => {
    const day2 = corpusFromEvents(EVENTS, { since: "2026-12-21T00:00:00Z" });
    expect(day2.calls.map((c: Call) => c.session)).toEqual(["s2", "s2"]);
    expect(day2.skipped.window).toBe(6);
    expect(corpusFromEvents(EVENTS, { until: "2026-12-20T10:00:03.000Z" }).calls).toHaveLength(1);
    expect(() => corpusFromEvents(EVENTS, { since: "ayer" })).toThrow(/--since/);
  });

  it("los ids son estables y distinguen llamadas repetidas", () => {
    const twice = finalizeCorpus([shell(0, "git status -s"), shell(0, "git status -s"), shell(1, "git status -s")]);
    expect(twice[1].id).toBe(`${twice[0].id}#2`);
    expect(twice[2].id).not.toBe(twice[0].id);
    const again = parseCorpus(serializeCorpus(twice));
    expect(again.calls.map((c: Call) => c.id)).toEqual(twice.map((c: Call) => c.id));
  });
});

describe("corpus desde transcripciones de harness-export", () => {
  const md = readFileSync(path.join(FIX, "export", "agentes-transcripciones-parte01.md"), "utf8");
  const { calls, skipped } = corpusFromTranscripts([md]);

  it("arma una llamada por herramienta con guard y reconoce el bloqueo real en la salida", () => {
    expect(calls.map((c: Call) => [c.session, c.agent, c.tool, c.cmd ?? c.path, c.decision, c.rule])).toEqual([
      ["run-1", "fullstack-eng", "Bash", FORCE_PUSH, "block", "git.force-push"],
      ["run-1", "fullstack-eng", "Read", "<repo>/src/app.ts", "allow", null],
      ["run-1", "fullstack-eng", "Bash", "git status -s", "allow", null],
      ["run-1", "fullstack-eng", "Bash", 'echo uno && echo "dos" && echo tr', undefined, undefined],
      ["run-2", "qa-eng", "Bash", POLLING, "block", "shell.polling"],
    ]);
    expect(skipped).toEqual({ kind: 1, empty: 0, window: 0 });
  });

  it("la hora es la de creación de la corrida; la entrada recortada queda `cut`; Read trae offset y limit", () => {
    expect(calls[0].ts).toBe("2026-12-20T10:00:00.000Z");
    expect(calls[4].ts).toBe("2026-12-21T09:00:00.000Z");
    expect(calls[3]).toMatchObject({ cut: true, cut_reason: "clipped" });
    expect(calls[1]).toMatchObject({ kind: "read", start: 10, limit: 50 });
    expect(corpusFromTranscripts([md], { since: "2026-12-21T00:00:00Z" }).calls.map((c: Call) => c.session)).toEqual(["run-2"]);
  });

  it("no toma por cabeceras las líneas que están dentro de un bloque de salida", () => {
    const messages = parseTranscriptMarkdown(md);
    expect(messages.map((m: Call) => m.run.id)).not.toContain("run-9");
    expect(messages.filter((m: Call) => m.run.id === "run-1")).toHaveLength(9);
  });

  it("lee lo que escribe el colector real (misma función que usa harness-export)", () => {
    const long = `echo ${"a".repeat(4000)}`;
    const run = { id: "run-7", agente: "fullstack-eng", issue: "ABC-7", estado: "completed", tipo: "issue", creada: "2026-12-22T08:00:00.000Z" };
    const chunks = transcriptChunks(run, [
      { seq: 1, type: "tool_use", tool: "Bash", input: { command: FORCE_PUSH } },
      { seq: 2, type: "tool_result", tool: "Bash", is_error: true, output: "Blocked by .claude/hooks/guard.sh: [git.force-push] Force push is forbidden." },
      { seq: 3, type: "tool_use", tool: "Bash", input: { command: long } },
      { seq: 4, type: "tool_result", tool: "Bash", output: "ok ``` con comillas" },
      { seq: 5, type: "tool_use", tool: "Edit", input: { file_path: "src/app.ts", old_string: "a", new_string: "b" } },
    ]);
    const out = corpusFromTranscripts([chunks.join("")]).calls;
    expect(out).toHaveLength(3);
    expect(out[0]).toMatchObject({ session: "run-7", agent: "fullstack-eng", cmd: FORCE_PUSH, decision: "block", rule: "git.force-push", ts: run.creada });
    expect(out[1]).toMatchObject({ cut: true, decision: "allow", rule: null });
    expect(out[1].cmd.startsWith("echo aaaa")).toBe(true);
    expect(out[2]).toMatchObject({ kind: "write", tool: "Edit", path: "src/app.ts" });
    expect(out[2].decision).toBeUndefined();
  });
});

describe("replay por el guard del árbol", () => {
  it("devuelve allowed, rule, observed y rewrite de cada llamada, en un solo proceso", () => {
    const { repo } = sandbox();
    const calls = finalizeCorpus([
      shell(0, "git status -s"),
      shell(1, FORCE_PUSH),
      shell(2, POLLING),
      shell(3, "cd <repo> && git status -s"),
      { src: "events", tool: "Edit", kind: "write", runtime: "claude-code", path: "<repo>/AGENTS.md", session: "s1", ts: new Date(T0 + 4000).toISOString() },
    ]);
    // shell.redundant-cd está en enforce desde GOZS-1896 (única regla que reescribe); con un overlay observe solo se registra.
    const observe = replayCorpus(calls, { repoRoot: repo, rulesOverlay: [{ id: "shell.redundant-cd", mode: "observe" }] }).results;
    expect(observe[3]).toMatchObject({ allowed: true, rule: "shell.redundant-cd", observed: ["shell.redundant-cd"], rewrite: false });
    const { results, errors } = replayCorpus(calls, { repoRoot: repo });
    expect(errors).toBe(0);
    expect(results.map((r: Call) => [r.allowed, r.rule])).toEqual([
      [true, null],
      [false, "git.force-push"],
      [false, "shell.polling"],
      [true, "shell.redundant-cd"],
      [false, "harness.agents-render"],
    ]);
    expect(results[3].rewrite).toBe(true);
    expect(results.map((r: Call) => r.id)).toEqual(calls.map((c: Call) => c.id));
    const totals = replayTotals(calls, results);
    expect(totals).toMatchObject({ blocks: 3, rewrites: 1 });
    expect(totals.by_rule["shell.polling"]).toEqual({ blocks: 1, observed: 0, rewrites: 0 });
    expect(totals.by_agent["fullstack-eng"]).toEqual({ calls: 4, blocks: 2 });
  });

  it("una regla que pasa a observe cambia la decisión: el diff contra el baseline lo lista", () => {
    const { repo, file } = sandbox();
    const corpus = writeCorpus(file("corpus.jsonl"), [shell(0, "git status -s"), shell(1, POLLING_ONLY), shell(2, POLLING_ONLY, { agent: "qa-eng", session: "s2" }), shell(3, FORCE_PUSH)]);
    const overlay = file("overlay.json");
    writeFileSync(overlay, JSON.stringify([{ id: "shell.polling", mode: "observe" }]));

    const base = bench(["replay", corpus, "--repo", repo, "--out", file("base.json"), "--json"]);
    expect(base.report.summary).toMatchObject({ blocks: 3, against: null });

    const lost = bench(["replay", corpus, "--repo", repo, "--rules-overlay", overlay, "--baseline", file("base.json"), "--out", file("observe.json")]);
    const s = lost.report.summary;
    expect(s).toMatchObject({ against: "baseline", compared: 4, blocks: 1, observed: 2, agreement: 0.5, unmatched: { only_baseline: 0, only_current: 0 } });
    expect(s.changes.lost_blocks).toMatchObject({ count: 2, by_rule: { "shell.polling": 2 }, by_agent: { "fullstack-eng": 1, "qa-eng": 1 } });
    expect(s.changes.lost_blocks.examples[0]).toMatchObject({ cmd: POLLING_ONLY, before: { allowed: false, rule: "shell.polling" }, after: { allowed: true } });
    expect(s.changes.new_blocks.count).toBe(0);
    expect(s.by_rule["shell.polling"]).toEqual({ blocks: 0, observed: 2, rewrites: 0 });

    // Al revés (baseline en observe, árbol en enforce): bloqueos nuevos, con tope de ejemplos.
    const gained = bench(["replay", corpus, "--repo", repo, "--baseline", file("observe.json"), "--examples", "1", "--no-write"]);
    expect(gained.report.summary.changes.new_blocks).toMatchObject({ count: 2, by_rule: { "shell.polling": 2 } });
    expect(gained.report.summary.changes.new_blocks.examples).toHaveLength(1);
    expect(gained.report.summary.out).toBeNull();

    // Un comando que frenan dos reglas (L-005): con shell.polling en observe lo sigue bloqueando gh.prefer-pr-checks,
    // y el diff lo lista como cambio de regla, no como bloqueo perdido.
    const both = writeCorpus(file("both.jsonl"), [shell(0, POLLING)]);
    bench(["replay", both, "--repo", repo, "--out", file("both-base.json")]);
    const swapped = bench(["replay", both, "--repo", repo, "--rules-overlay", overlay, "--baseline", file("both-base.json"), "--no-write"]).report.summary;
    expect(swapped).toMatchObject({ blocks: 1, observed: 1 });
    expect(swapped.changes.lost_blocks.count).toBe(0);
    expect(swapped.changes.rule_changes).toMatchObject({ count: 1, by_rule: { "shell.polling -> gh.prefer-pr-checks": 1 } });
  });

  it("clasifica cambio de regla y reescrituras nuevas o perdidas", () => {
    const calls = finalizeCorpus([shell(0, "a"), shell(1, "b"), shell(2, "c"), shell(3, "d")]);
    const out = (allowed: boolean, rule: string | null, rewrite = false) => ({ allowed, rule, observed: [], rewrite });
    const before = new Map([[calls[0].id, out(false, "git.force-push")], [calls[1].id, out(true, null)], [calls[2].id, out(true, "x.rewrite", true)], [calls[3].id, out(true, null)]]);
    const after = new Map([[calls[0].id, out(false, "git.reset-hard")], [calls[1].id, out(true, "x.rewrite", true)], [calls[2].id, out(true, null)], [calls[3].id, out(true, null)]]);
    const diff = diffOutcomes(calls, before, after);
    expect(diff.changes.rule_changes).toMatchObject({ count: 1, by_rule: { "git.force-push -> git.reset-hard": 1 } });
    expect(diff.changes.new_rewrites.count).toBe(1);
    expect(diff.changes.lost_rewrites.count).toBe(1);
    expect(diff).toMatchObject({ compared: 4, agreement: 0.25, agreement_raw: 0.25 });
  });

  it("sin baseline compara contra la decisión real del corpus y reporta el acuerdo", () => {
    const { repo, file } = sandbox();
    const corpusFile = file("corpus.jsonl");
    expect(bench(["corpus", "--from-events", path.join(FIX, "events.jsonl"), "--out", corpusFile, "--repo", repo]).report.summary.calls).toBe(8);
    const { code, report } = bench(["replay", corpusFile, "--repo", repo, "--no-write"]);
    expect(code).toBe(0);
    // 8 comparables; difieren `gh pr create` (regla con estado) y el comando truncado: ninguna cuenta como cambio.
    expect(report.summary).toMatchObject({ against: "real", compared: 8, agreement: 1, agreement_raw: 0.75, errors: 0 });
    expect(report.summary.excluded).toEqual({ stateful: { count: 1, by_rule: { "pr.requires-seal": 1 } }, cut: { count: 1 } });
    for (const type of Object.keys(report.summary.changes)) expect(report.summary.changes[type].count).toBe(0);
  });

  it("un desacuerdo real (regla sin estado, comando entero) sí cuenta", () => {
    const { repo, file } = sandbox();
    const corpus = writeCorpus(file("corpus.jsonl"), [shell(0, "git status -s", { decision: "block", rule: "git.force-push" }), shell(1, FORCE_PUSH, { decision: "allow", rule: null })]);
    const s = bench(["replay", corpus, "--repo", repo, "--no-write"]).report.summary;
    expect(s.agreement).toBe(0);
    expect(s.changes.lost_blocks.by_rule).toEqual({ "git.force-push": 1 });
    expect(s.changes.new_blocks.by_rule).toEqual({ "git.force-push": 1 });
  });
});

describe("reglas que dependen de estado", () => {
  it("la lista es explícita y cada id es una regla que el guard conoce", () => {
    expect(Object.keys(STATEFUL_RULES).sort()).toEqual([
      "db.append-only",
      "guard.circuit-breaker",
      "harness.authorized-only",
      "pr.merge-check",
      "pr.requires-seal",
      "read.oversize",
      "shell.native-read",
      "shell.oversize-cat",
      "shell.premature-full-test",
      "shell.redundant-cd",
    ]);
    const source = readFileSync(path.join(GUARD_DIR, "guard-core.mjs"), "utf8");
    for (const id of Object.keys(STATEFUL_RULES)) expect(source, id).toContain(`"${id}"`);
    expect(isStatefulRule("pr.merge-check")).toBe(true);
    expect(isStatefulRule("git.force-push")).toBe(false);
    expect(isStatefulRule(null)).toBe(false);
  });

  it("toda regla del guard que consulta marcas de sesión, sello, rama o tamaño de archivos está en la lista", () => {
    // Las funciones del guard que leen estado externo, y la regla que decide cada una.
    const source = readFileSync(path.join(GUARD_DIR, "guard-core.mjs"), "utf8");
    const probes: Record<string, string[]> = {
      "claimSessionMarker(": ["shell.native-read"],
      'sessionFlagName("edited"': ["shell.premature-full-test"],
      "sealDiagnosis(repoRoot, bodyText)": ["pr.requires-seal"],
      "mergeCheck(mergeMatch": ["pr.merge-check"],
      "harnessBranchAuthorized(currentBranch(repoRoot))": ["harness.authorized-only"],
      "migrationFrozenBy(repoRoot, resolved)": ["db.append-only"],
      "countLines(resolved)": ["read.oversize"],
      "oversizeCatLines(": ["shell.oversize-cat"],
      "existsSync(path.resolve(cwd, target))": ["shell.redundant-cd"],
      "evaluateCircuitBreaker(normalizedCall, res.ruleId": ["guard.circuit-breaker"],
    };
    for (const [probe, rules] of Object.entries(probes)) {
      expect(source, `el guard ya no usa ${probe}: revisá STATEFUL_RULES`).toContain(probe);
      for (const rule of rules) expect(isStatefulRule(rule), rule).toBe(true);
    }
  });

  it("una diferencia que involucra una regla con estado va a `excluded.stateful`, no a los cambios", () => {
    const { repo, file } = sandbox();
    const corpus = writeCorpus(file("corpus.jsonl"), [
      shell(0, "gh pr create --title x --body y", { decision: "allow", rule: null }),
      shell(1, "git status -s", { decision: "block", rule: "pr.merge-check" }),
      shell(2, "git status -s", { decision: "block", rule: "shell.native-read", session: "s2" }),
    ]);
    const s = bench(["replay", corpus, "--repo", repo, "--no-write"]).report.summary;
    expect(s.excluded.stateful).toEqual({ count: 3, by_rule: { "pr.requires-seal": 1, "pr.merge-check": 1, "shell.native-read": 1 } });
    expect(s.changes.new_blocks.count + s.changes.lost_blocks.count).toBe(0);
    expect(s).toMatchObject({ agreement: 1, agreement_raw: 0 });
    expect(s.stateful_rules).toEqual(STATEFUL_RULES);
  });

  it("las marcas de sesión se reproducen dentro del replay: la regla dispara una vez por sesión", () => {
    const { repo } = sandbox();
    const calls = finalizeCorpus([
      shell(0, "cat package.json", { session: "a" }),
      shell(1, "cat package.json", { session: "a" }),
      shell(2, "cat package.json", { session: "b" }),
    ]);
    const enforce = [{ id: "shell.native-read", mode: "enforce" }];
    const first = replayCorpus(calls, { repoRoot: repo, rulesOverlay: enforce }).results;
    expect(first.map((r: Call) => [r.allowed, r.rule])).toEqual([[false, "shell.native-read"], [true, null], [false, "shell.native-read"]]);
    // Cada replay arranca sin marcas: el resultado es el mismo la segunda vez.
    expect(replayCorpus(calls, { repoRoot: repo, rulesOverlay: enforce }).results).toEqual(first);
  });

  it("sin --live-state las reglas con estado no dependen de la rama ni del sello de este checkout", () => {
    const { repo } = sandbox();
    const calls = finalizeCorpus([
      shell(0, "gh pr create --title x --body y"),
      { src: "events", tool: "Write", kind: "write", runtime: "claude-code", path: "<repo>/harness-kit/core/x.mjs", session: "s1", ts: new Date(T0).toISOString() },
    ]);
    const realRepo = path.resolve(here, "..", "..");
    const results = replayCorpus(calls, { repoRoot: realRepo }).results;
    expect(results.map((r: Call) => r.rule)).toEqual(["pr.requires-seal", "harness.authorized-only"]);
    expect(replayCorpus(calls, { repoRoot: repo }).results.map((r: Call) => r.rule)).toEqual(["pr.requires-seal", "harness.authorized-only"]);
  });
});

describe("--expect", () => {
  function setup() {
    const { repo, file } = sandbox();
    const corpus = file("corpus.jsonl");
    bench(["corpus", "--from-events", path.join(FIX, "events.jsonl"), "--out", corpus, "--repo", repo]);
    return { repo, corpus };
  }

  it("pasa: código 0 y cada chequeo con su valor", () => {
    const { repo, corpus } = setup();
    const { code, report } = bench(["replay", corpus, "--repo", repo, "--no-write", "--expect", path.join(FIX, "expect-pass.json")]);
    expect(code).toBe(0);
    expect(report.passed).toBe(true);
    expect(report.summary.expect.passed).toBe(true);
    expect(report.summary.expect.checks.map((c: Call) => [c.metric, c.actual, c.ok])).toEqual([
      ["rule_blocks", 1, true],
      ["rule_blocks", 1, true],
      ["new_blocks", 0, true],
      ["lost_blocks", 0, true],
      ["agreement", 1, true],
      ["errors", 0, true],
    ]);
  });

  it("falla: código 1 y dice cuál no se cumplió", () => {
    const { repo, corpus } = setup();
    const { code, report } = bench(["replay", corpus, "--repo", repo, "--no-write", "--expect", path.join(FIX, "expect-fail.json")]);
    expect(code).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.summary.expect.checks.map((c: Call) => c.ok)).toEqual([true, false, true]);
    expect(report.summary.expect.checks[1]).toMatchObject({ metric: "rule_blocks", rule: "shell.polling", min: 5, actual: 1 });
  });

  it("«ningún bloqueo nuevo fuera de las reglas A y B» con except_rules / only_rules", () => {
    const totals = { blocks: 0, observed: 0, rewrites: 0, errors: 0, by_rule: {} };
    const change = (by_rule: Record<string, number>) => ({ count: 0, by_rule, by_agent: {}, examples: [] });
    const diff = {
      agreement: 0.9,
      changes: { new_blocks: change({ "shell.polling": 3, "git.force-push": 1 }), lost_blocks: change({}), rule_changes: change({ "a.x -> b.y": 2 }), new_rewrites: change({}), lost_rewrites: change({}) },
      excluded: { stateful: { count: 4, by_rule: {} }, cut: { count: 1 } },
    };
    const run = (check: Call) => evaluateExpectations({ expect: [check] }, totals, diff).checks[0];
    expect(run({ metric: "new_blocks", max: 0, except_rules: ["shell.polling", "git.force-push"] })).toMatchObject({ actual: 0, ok: true });
    expect(run({ metric: "new_blocks", max: 0, except_rules: ["shell.polling"] })).toMatchObject({ actual: 1, ok: false });
    expect(run({ metric: "new_blocks", min: 3, only_rules: ["shell.polling"] })).toMatchObject({ actual: 3, ok: true });
    expect(run({ metric: "rule_changes", max: 0, except_rules: ["b.y"] })).toMatchObject({ actual: 0, ok: true });
    expect(run({ metric: "excluded_stateful", max: 3 })).toMatchObject({ actual: 4, ok: false });
    expect(run({ metric: "agreement", min: 0.95 })).toMatchObject({ actual: 0.9, ok: false });
  });

  it("una expectativa mal escrita falla en vez de pasar en silencio", () => {
    const totals = { blocks: 2, observed: 0, rewrites: 0, errors: 0, by_rule: {} };
    const verdict = evaluateExpectations([{ metric: "inventada", max: 1 }, { metric: "rule_blocks", min: 0 }, { metric: "blocks" }, { metric: "new_blocks", max: 0 }], totals, null);
    expect(verdict.passed).toBe(false);
    expect(verdict.checks.map((c: Call) => Boolean(c.error))).toEqual([true, true, true, true]);
    expect(() => evaluateExpectations({ otra: 1 }, totals, null)).toThrow(/--expect/);
  });
});

describe("el replay no toca la telemetría ni el estado reales", () => {
  it("no escribe eventos, marcas de sesión ni archivos del circuit breaker, y deja el entorno como estaba", () => {
    const { root, repo } = sandbox();
    const real = path.join(root, "telemetria-real");
    mkdirSync(real);
    const saved = { dir: process.env.HARNESS_TELEMETRY_DIR, on: process.env.HARNESS_TELEMETRY, path: process.env.PATH };
    process.env.HARNESS_TELEMETRY_DIR = real;
    delete process.env.HARNESS_TELEMETRY;
    try {
      const calls = finalizeCorpus([
        shell(0, "cat package.json"),
        shell(1, FORCE_PUSH),
        shell(2, FORCE_PUSH),
        shell(3, FORCE_PUSH),
        shell(4, "npm test"),
        { src: "events", tool: "Write", kind: "write", runtime: "claude-code", path: "<repo>/src/a.ts", session: "s1", ts: new Date(T0 + 5000).toISOString() },
        { src: "events", tool: "Read", kind: "read", runtime: "claude-code", path: "<repo>/src/a.ts", session: "s1", ts: new Date(T0 + 6000).toISOString() },
      ]);
      const { results, errors } = replayCorpus(calls, { repoRoot: repo, rulesOverlay: [{ id: "shell.native-read", mode: "enforce" }, { id: "shell.premature-full-test", mode: "enforce" }] });
      expect(errors).toBe(0);
      expect(results.filter((r: Call) => !r.allowed).length).toBeGreaterThanOrEqual(5);
      expect(readdirSync(real)).toEqual([]);
      expect(readdirSync(repo)).toEqual([]);
      expect(process.env.HARNESS_TELEMETRY_DIR).toBe(real);
      expect(process.env.HARNESS_TELEMETRY).toBeUndefined();
      expect(process.env.PATH).toBe(saved.path);
    } finally {
      if (saved.dir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
      else process.env.HARNESS_TELEMETRY_DIR = saved.dir;
      if (saved.on === undefined) delete process.env.HARNESS_TELEMETRY;
      else process.env.HARNESS_TELEMETRY = saved.on;
    }
  });

  it("miles de llamadas en un proceso: sin un proceso por llamada", () => {
    const { repo } = sandbox();
    const cmds = ["git status -s", "npx vitest run src/a.spec.ts", "git diff --stat", "node scripts/x.mjs --json", FORCE_PUSH];
    const calls = finalizeCorpus(Array.from({ length: 4000 }, (_, i) => shell(i, cmds[i % cmds.length] ?? "", { session: `s${i % 40}` })));
    const started = Date.now();
    const { results, errors } = replayCorpus(calls, { repoRoot: repo });
    expect(errors).toBe(0);
    expect(results.filter((r: Call) => !r.allowed)).toHaveLength(800);
    expect(Date.now() - started).toBeLessThan(20_000);
  });
});

describe("sim-context", () => {
  const tok = (sec: number, session: string, agent: string, cr: number, cw: number, api: number) =>
    JSON.stringify({ v: 5, ts: new Date(T0 + sec * 1000).toISOString(), session, agent, phase: "turn", kind: "session", tok: { cr, cw, api } });
  const events = [
    // Sesión a: 0→(300K,100K,2): contexto medio 200K, no supera el tope. Después Δcr 900K, Δcw 100K, Δapi 3: 333.333.
    tok(10, "a", "fullstack-eng", 300_000, 100_000, 2),
    tok(20, "a", "fullstack-eng", 1_200_000, 200_000, 5),
    // Sesión b: una sola foto, 60K de contexto medio.
    tok(15, "b", "qa-eng", 50_000, 10_000, 1),
    JSON.stringify({ v: 5, ts: new Date(T0).toISOString(), session: "c", phase: "pre", kind: "shell", cmd: "git status" }),
  ].join("\n");

  it("ahorro = Δapi × (contexto medio − (piso + tope) / 2), solo por encima del tope", () => {
    const r = simContext(events, { cap: 200_000 });
    // Simulado: (60K + 200K) / 2 = 130K. Ahorro: 3 × (333.333,33 − 130.000) = 610.000.
    expect(r).toMatchObject({ cap: 200_000, floor: 60_000, sessions: 2, intervals: 3, api_calls: 6, api_calls_over_cap: 3, over_cap_pct: 50 });
    expect(r).toMatchObject({ baseline_tokens: 1_460_000, baseline_cr: 1_250_000, saving_tokens: 610_000, simulated_tokens: 850_000, saving_pct: 41.78 });
    expect(r.by_agent["fullstack-eng"]).toMatchObject({ sessions: 1, api_calls: 5, api_calls_over_cap: 3, over_cap_pct: 60, baseline_tokens: 1_400_000, saving_tokens: 610_000, saving_pct: 43.57 });
    expect(r.by_agent["qa-eng"]).toMatchObject({ saving_tokens: 0, saving_pct: 0, over_cap_pct: 0 });
  });

  it("otro tope y otro piso; un piso mayor que el tope se recorta al tope", () => {
    // Tope 150K, piso 50K: simulado 100K. Intervalo 1 (200K): 2 × 100K = 200.000. Intervalo 2: 3 × 233.333,33 = 700.000.
    expect(simContext(events, { cap: 150_000, floor: 50_000 })).toMatchObject({ saving_tokens: 900_000, api_calls_over_cap: 5, saving_pct: 61.64 });
    expect(simContext(events, { cap: 150_000, floor: 500_000 })).toMatchObject({ floor: 150_000, saving_tokens: 3 * (1_000_000 / 3 - 150_000) + 2 * 50_000 });
  });

  it("con --since no hay intervalo desde cero; los contadores que retroceden se saltean", () => {
    const r = simContext(events, { cap: 200_000, since: new Date(T0 + 5000).toISOString() });
    expect(r).toMatchObject({ sessions: 1, intervals: 1, baseline_tokens: 1_000_000, saving_tokens: 610_000, saving_pct: 61 });
    const reset = [tok(1, "z", "x", 100_000, 0, 2), tok(2, "z", "x", 50_000, 0, 1), tok(3, "z", "x", 90_000, 0, 2)].join("\n");
    expect(simContext(reset, { cap: 10_000, floor: 0 })).toMatchObject({ intervals: 2, skipped_intervals: 1, api_calls: 3 });
    expect(() => simContext(events, {})).toThrow(/--cap/);
  });

  it("CLI: resumen con passed y duration_ms; sin fotos no pasa", () => {
    const { repo, file } = sandbox();
    writeFileSync(file("events.jsonl"), events);
    const ok = bench(["sim-context", file("events.jsonl"), "--cap", "200000", "--repo", repo, "--json"]);
    expect(ok.code).toBe(0);
    expect(ok.report).toMatchObject({ bench: "sim-context", passed: true, summary: { saving_tokens: 610_000, events: file("events.jsonl") } });
    expect(typeof ok.report.duration_ms).toBe("number");
    writeFileSync(file("vacio.jsonl"), "");
    expect(bench(["sim-context", file("vacio.jsonl"), "--cap", "200000", "--repo", repo])).toMatchObject({ code: 1, report: { passed: false } });
    expect(bench(["sim-context", file("events.jsonl"), "--repo", repo]).code).toBe(2);
  });
});

describe("sim-gate", () => {
  const run = (sec: number, durS: number, rest: Call = {}) =>
    JSON.stringify({ ts: new Date(T0 + sec * 1000).toISOString(), lock_wait_ms: 0, total_ms: durS * 1000, ok: true, exit_code: 0, failed_stage: null, ...rest });
  // Llegadas: A t=0 (100 s), B t=10 (100 s), C t=20 (100 s), D t=1000 (600 s).
  const runs = [run(0, 100), run(10, 100), run(20, 100), run(1000, 600)].join("\n");

  it("percentil por rango más cercano", () => {
    expect(percentile([0, 90, 90, 0], 0.5)).toBe(0);
    expect(percentile([0, 90, 90, 0], 0.9)).toBe(90);
    expect(percentile([], 0.5)).toBe(0);
  });

  it("un turno, espera 90 s, plazo 560 s", () => {
    // A 0–100. B espera 90 (no supera 90) y corre 100–200. C esperaría 180 > 90: sin turno. D dura 600 > 560: se corta.
    const r = simGate(runs, { slots: 1, wait: 90, deadline: 560 });
    expect(r.runs).toBe(4);
    expect(r.simulated).toEqual({ no_slot: 1, deadline: 1, completed: 2, contended: 0, wait_p50_ms: 0, wait_p90_ms: 90_000, wait_ms: 180_000, run_ms: 760_000, total_ms: 940_000 });
    expect(r.params).toEqual({ slots: 1, wait_s: 90, deadline_s: 560, scale: 1, contention: 1 });
  });

  it("dos turnos: nadie se queda sin turno", () => {
    // A turno 0 (0–100), B turno 1 (10–110), C espera 80 y corre 100–200.
    const r = simGate(runs, { slots: 2, wait: 90, deadline: 560 });
    expect(r.simulated).toMatchObject({ no_slot: 0, deadline: 1, completed: 3, wait_p50_ms: 0, wait_p90_ms: 80_000, wait_ms: 80_000, run_ms: 860_000 });
  });

  it("--scale 0,5: el gate dura la mitad", () => {
    // Un turno: A 0–50, B espera 40 (50–100), C espera 80 (100–150), D dura 300.
    const r = simGate(runs, { slots: 1, wait: 90, deadline: 560, scale: 0.5 });
    expect(r.simulated).toEqual({ no_slot: 0, deadline: 0, completed: 4, contended: 0, wait_p50_ms: 0, wait_p90_ms: 80_000, wait_ms: 120_000, run_ms: 450_000, total_ms: 570_000 });
  });

  it("--contention multiplica la duración de las corridas que arrancan con otro turno ocupado", () => {
    // Dos turnos, factor 2: A 0–100; B arranca a los 10 con A corriendo: 200 s (10–210); C espera 80, arranca a los 100
    // con B corriendo: 200 s. D corre sola y se corta en 560.
    const r = simGate(runs, { slots: 2, wait: 90, deadline: 560, contention: 2 });
    expect(r.simulated).toMatchObject({ contended: 2, no_slot: 0, deadline: 1, wait_ms: 80_000, run_ms: 100_000 + 200_000 + 200_000 + 560_000 });
  });

  it("las corridas reales sin turno toman la mediana; las cortadas antes de las etapas quedan fuera; lo real va aparte", () => {
    const text = [
      run(0, 100),
      run(5, 300, { lock_wait_ms: 100_000, total_ms: 400_000 }),
      run(10, 90, { lock_wait_ms: 90_000, total_ms: 90_000, ok: false, exit_code: 75, failed_stage: "lock" }),
      run(20, 1, { ok: false, exit_code: 1, failed_stage: "preflight:drift" }),
      run(2000, 560, { ok: false, exit_code: 124, failed_stage: "test" }),
    ].join("\n");
    const r = simGate(text, { slots: 3, wait: 90, deadline: 0 });
    // Duraciones reales: 100, 300 y 560 → mediana 300 para la que no tuvo turno.
    expect(r).toMatchObject({ runs: 4, excluded_preflight: 1, imputed_durations: 1, median_duration_ms: 300_000 });
    expect(r.simulated).toMatchObject({ no_slot: 0, deadline: 0, completed: 4, wait_ms: 0, run_ms: 100_000 + 300_000 + 300_000 + 560_000 });
    expect(r.real).toEqual({ no_slot: 1, deadline: 1, wait_p50_ms: 0, wait_p90_ms: 100_000, wait_ms: 190_000, run_ms: 960_000, total_ms: 1_150_000 });
    expect(() => simGate(text, { slots: 0 })).toThrow(/--slots/);
  });

  it("CLI: acepta coma decimal en --scale y aplica --since", () => {
    const { repo, file } = sandbox();
    writeFileSync(file("gate-runs.jsonl"), runs);
    const r = bench(["sim-gate", file("gate-runs.jsonl"), "--slots", "1", "--scale", "0,5", "--repo", repo, "--json"]);
    expect(r.code).toBe(0);
    expect(r.report).toMatchObject({ bench: "sim-gate", passed: true, summary: { runs: 4, params: { scale: 0.5 }, simulated: { no_slot: 0 } } });
    const late = bench(["sim-gate", file("gate-runs.jsonl"), "--since", new Date(T0 + 500_000).toISOString(), "--repo", repo]);
    expect(late.report.summary.runs).toBe(1);
  });
});

describe("CLI y reporte compatible con probe", () => {
  it("parseArgs: valores, banderas y --from-events con valor opcional", () => {
    expect(parseArgs(["a.jsonl", "--cap=150000", "--json"])).toMatchObject({ _: ["a.jsonl"], cap: "150000", json: true });
    expect(parseArgs(["--from-events", "--out", "x"])).toMatchObject({ fromEvents: true, out: "x" });
    expect(parseArgs(["--from-events", "e.jsonl", "--no-write"])).toMatchObject({ fromEvents: "e.jsonl", noWrite: true });
    expect(() => parseArgs(["--cap"])).toThrow(/--cap/);
    expect(() => parseArgs(["--inventada"])).toThrow(/desconocida/);
    expect(SUBCOMMANDS).toEqual(["corpus", "replay", "sim-context", "sim-gate"]);
  });

  it("--json imprime un solo objeto con bench, passed, duration_ms y summary; por defecto escribe en .harness/bench/", () => {
    const { repo } = sandbox();
    const telemetry = path.join(repo, "..", "telemetria");
    const env = { ...process.env, HARNESS_TELEMETRY_DIR: telemetry };
    const cli = (args: string[]) => spawnSync(process.execPath, [SCRIPT, ...args, "--repo", repo, "--json"], { encoding: "utf8", env });

    const corpus = cli(["corpus", "--from-events", path.join(FIX, "events.jsonl"), "--from-transcripts", path.join(FIX, "export")]);
    expect(corpus.status).toBe(0);
    const c = JSON.parse(corpus.stdout);
    expect(Object.keys(c)).toEqual(["bench", "passed", "duration_ms", "summary"]);
    expect(c).toMatchObject({ bench: "corpus", passed: true });
    expect(c.summary).toMatchObject({
      out: path.join(repo, ".harness", "bench", "corpus.jsonl"),
      calls: 13,
      sessions: 4,
      by_kind: { shell: 10, read: 2, write: 1 },
      by_source: { events: 8, transcripts: 5 },
      by_decision: { allow: 6, block: 6, unknown: 1 },
      by_agent: { "fullstack-eng": 10, "qa-eng": 3 },
      cut: 3,
    });
    const lines = readFileSync(c.summary.out, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(13);
    expect(lines.map((l) => l.ts)).toEqual([...lines.map((l) => l.ts)].sort());
    expect(new Set(lines.map((l) => l.id)).size).toBe(13);

    const replay = cli(["replay"]);
    expect(replay.status).toBe(0);
    const r = JSON.parse(replay.stdout);
    expect(Object.keys(r)).toEqual(["bench", "passed", "duration_ms", "summary"]);
    expect(r.summary).toMatchObject({ calls: 13, errors: 0, against: "real", compared: 12, agreement: 1, live_state: false, out: path.join(repo, ".harness", "bench", "replay-result.json") });
    const stored = JSON.parse(readFileSync(r.summary.out, "utf8"));
    expect(stored).toMatchObject({ v: 1, kind: "bench-replay", calls: 13 });
    expect(Object.keys(stored.results[0])).toEqual(["id", "allowed", "rule", "observed", "rewrite"]);
    // Nada fuera de .harness/bench/ ni en el directorio de telemetría.
    expect(readdirSync(repo)).toEqual([".harness"]);
    expect(readdirSync(path.join(repo, ".harness"))).toEqual(["bench"]);
    expect(existsSync(telemetry)).toBe(false);
  });

  it("errores de uso o de entrada: código 2 y, con --json, { passed: false, error }", () => {
    const { repo } = sandbox();
    const bad = spawnSync(process.execPath, [SCRIPT, "replay", path.join(repo, "no-existe.jsonl"), "--repo", repo, "--json"], { encoding: "utf8" });
    expect(bad.status).toBe(2);
    expect(JSON.parse(bad.stdout)).toMatchObject({ bench: "replay", passed: false, error: expect.stringContaining("no existe") });
    expect(bench(["inventado"]).code).toBe(2);
    expect(bench(["corpus", "--repo", repo]).report.error).toMatch(/--from-events/);
    expect(bench(["corpus", "--from-transcripts", repo, "--repo", repo]).report.error).toMatch(/agentes-transcripciones/);
    const help = spawnSync(process.execPath, [SCRIPT, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("sim-gate");
  });
});

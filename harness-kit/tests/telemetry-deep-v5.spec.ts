import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { analyzeDeep, analyzeV5, compareDeepReports, kitScriptInvocations, resolveMetricValue, runDeepDive } from "../core/lib/telemetry-deep.mjs";
// @ts-expect-error - mjs module
import { filterEvents, isNonActionEvent, parseCliArgs, summarize } from "../core/scripts/harness-telemetry.mjs";

// Telemetría v5 (L-004): secciones 16–25 de `--deep`. Cada sección se prueba con una fixture v4 pura
// (derivando lo que se pueda) y otra con los campos v5, con cifras exactas.

const T0 = Date.parse("2026-12-18T00:00:00.000Z");
const SINCE = "2026-12-18T00:00:00.000Z";
const UNTIL = "2026-12-25T00:00:00.000Z";
const at = (sec: number) => new Date(T0 + sec * 1000).toISOString();
const SCRIPTS = "harness-kit/core/scripts";

type Ev = Record<string, unknown>;
const ev = (v: number, sec: number, session: string, rest: Ev = {}): Ev => ({
  v,
  ts: at(sec),
  session,
  runtime: "claude-code",
  phase: "pre",
  kind: "shell",
  tool: "Bash",
  decision: "allow",
  ...rest,
});
const tok = (api: number, cr: number, cw = 0, extra: Ev = {}) => ({ in: 0, out: 0, cr, cw, api, tools: 0, ...extra });
const post = (v: number, sec: number, session: string, t: Ev, rest: Ev = {}) => ev(v, sec, session, { phase: "post", ok: true, tok: t, ...rest });
const v5 = (events: Ev[], options: Ev = {}) => analyzeV5(events, { since: SINCE, until: UNTIL, ...options });

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("v5 §16: adopción real de scripts en cualquier tramo del comando", () => {
  it("kitScriptInvocations cuenta cada tramo y no las menciones dentro de otro comando", () => {
    expect(
      kitScriptInvocations(
        `cd x && node ${SCRIPTS}/harness-pr-status.mjs 12 | head\nfor p in 1 2; do node ./${SCRIPTS}/harness-pr-status.mjs $p --help; done; OUT=$(node ${SCRIPTS}/harness-context.mjs) || bash ${SCRIPTS}/harness-gate.sh`,
      ),
    ).toEqual([
      { name: "harness-pr-status", help: false },
      { name: "harness-pr-status", help: true },
      { name: "harness-context", help: false },
      { name: "harness-gate", help: false },
    ]);
    expect(kitScriptInvocations('git commit -m "docs: harness-ship.mjs" && rg harness-gate.sh docs')).toEqual([]);
    expect(kitScriptInvocations(`./${SCRIPTS}/harness-gate.sh; pwsh -File ${SCRIPTS}\\harness-init.ps1`)).toEqual([
      { name: "harness-gate", help: false },
      { name: "harness-init", help: false },
    ]);
  });

  it("v4: deriva del texto del comando (encadenados incluidos) lo que la firma principal no ve", () => {
    const events = [
      ev(4, 10, "a", { cmd: `cd repo && node ${SCRIPTS}/harness-pr-status.mjs 12 | head -5`, id: "1" }),
      ev(4, 20, "a", { cmd: `git status; node ${SCRIPTS}/harness-pr-status.mjs 13 && node ${SCRIPTS}/harness-pr-status.mjs 14`, id: "2" }),
      ev(4, 30, "b", { cmd: `node ${SCRIPTS}/harness-ship.mjs --help`, id: "3" }),
      ev(4, 31, "b", { cmd: `node ${SCRIPTS}/harness-ship.mjs --help`, id: "3", phase: "post", ok: true }),
      ev(4, 40, "b", { cmd: 'git commit -m "docs: harness-ship.mjs"', id: "4" }),
      ev(4, 50, "b", { cmd: `bash ${SCRIPTS}/harness-gate.sh`, id: "5", decision: "block", rule: "x.y" }),
      ev(4, 60, "b", { cmd: "x".repeat(1000), cmdLen: 1500, id: "6" }),
    ];
    const { json, md } = v5(events);
    expect(json.scriptAdoption).toEqual({
      source: { field: 0, derived: 4 },
      truncatedWithoutField: 1,
      scripts: {
        "harness-pr-status": { calls: 2, invocations: 3, sessions: 1, help: 0, asMain: 1, blocked: 0 },
        "harness-gate": { calls: 1, invocations: 1, sessions: 1, help: 0, asMain: 1, blocked: 1 },
        "harness-ship": { calls: 1, invocations: 1, sessions: 1, help: 1, asMain: 1, blocked: 0 },
      },
    });
    expect(md.join("\n")).toContain("| harness-pr-status | 2 | 3 | 1 | 0 | 1 | 0 |");
  });

  it("v5: usa `scripts` y `help` aunque el comando llegue truncado", () => {
    const events = [
      ev(5, 10, "a", { cmd: "cd repo && ...", cmdLen: 4000, scripts: [`${SCRIPTS}/harness-pr-status.mjs`, "harness-pr-status"], id: "1" }),
      ev(5, 20, "b", { cmd: "...", cmdLen: 4000, scripts: ["harness-ship.mjs"], help: true, id: "2" }),
      ev(5, 30, "b", { cmd: `node ${SCRIPTS}/harness-ship.mjs --base main`, scripts: [], id: "3" }),
    ];
    expect(v5(events).json.scriptAdoption).toEqual({
      source: { field: 2, derived: 0 },
      truncatedWithoutField: 0,
      scripts: {
        "harness-pr-status": { calls: 1, invocations: 2, sessions: 1, help: 0, asMain: 0, blocked: 0 },
        "harness-ship": { calls: 1, invocations: 1, sessions: 1, help: 1, asMain: 0, blocked: 0 },
      },
    });
  });
});

/** A: empieza en la ventana. B: entra empezada (primera foto con api > 4). C: tiene una foto anterior a la ventana. */
function tokFixtureV4(): Ev[] {
  return [
    post(4, 10, "A", { in: 10, out: 5, cr: 1000, cw: 3000, api: 2, tools: 1 }, { model: "m1" }),
    post(4, 20, "A", { in: 30, out: 15, cr: 101_000, cw: 23_000, api: 22, tools: 2 }, { model: "m1" }),
    post(4, 30, "A", { in: 30, out: 15, cr: 501_000, cw: 33_000, api: 24, tools: 3 }, { model: "m1" }),
    post(4, 40, "B", { in: 100, out: 50, cr: 5_000_000, cw: 100_000, api: 60, tools: 9 }, { model: "m1" }),
    post(4, 50, "B", { in: 100, out: 50, cr: 5_600_000, cw: 100_000, api: 64, tools: 9 }, { model: "m1" }),
    post(4, -60, "C", tok(30, 2_000_000), { model: "m2" }),
    post(4, 60, "C", tok(33, 2_300_000), { model: "m2" }),
  ];
}

describe("v5 §17: contexto por llamada API", () => {
  it("v4: deriva (Δcr + Δcw) / Δapi entre fotos, por modelo y por tramo de llamadas acumuladas", () => {
    const { json, md } = v5(tokFixtureV4());
    expect(json.apiContext.source).toEqual({ v5Sessions: 0, derivedSessions: 3 });
    expect(json.apiContext.groups.m1).toEqual({
      by: "model",
      sessions: 2,
      buckets: {
        "1-20": { n: 1, p50: 2000, p90: 2000 },
        "21-50": { n: 2, p50: 105_500, p90: 185_100 },
        "51-100": { n: 1, p50: 150_000, p90: 150_000 },
        "101-150": { n: 0, p50: null, p90: null },
        "150+": { n: 0, p50: null, p90: null },
      },
      ctx0: { n: 1, p50: 2000 },
      peakOver150k: 1,
      peakOver200k: 1,
      // Piso de A: 2000 de contexto inicial × 24 llamadas sobre 501 000 de cache read.
      floor: { sessions: 1, tokens: 48_000, cacheRead: 501_000, pct: 9.6 },
    });
    expect(json.apiContext.groups.m2.buckets["21-50"]).toEqual({ n: 1, p50: 100_000, p90: 100_000 });
    expect(json.apiContext.groups.m2.ctx0).toEqual({ n: 0, p50: null });
    expect(json.apiContext.total.sessions).toBe(3);
    expect(json.apiContext.total.buckets["21-50"].n).toBe(3);
    expect(md.join("\n")).toContain("| m1 | modelo | 2 | 2 K / 2 K (1) | 105.5 K / 185.1 K (2) | 150 K / 150 K (1) | – | – | 2 K | 1 | 1 | 9.6% |");
  });

  it("v5: usa tok.ctx / tok.ctx0 y agrupa por agente; una foto sin llamada nueva no repite la muestra", () => {
    const events = [
      post(5, 10, "D", tok(1, 0, 20_000, { ctx: 20_000, ctx0: 20_000 }), { agent: "dev", model: "m1" }),
      post(5, 11, "D", tok(1, 0, 20_000, { ctx: 20_000, ctx0: 20_000 }), { agent: "dev", model: "m1" }),
      post(5, 20, "D", tok(21, 2_000_000, 50_000, { ctx: 160_000, ctx0: 20_000 }), { agent: "dev", model: "m1" }),
      post(5, 30, "E", tok(160, 9_000_000, 0, { ctx: 210_000, ctx0: 30_000 }), { agent: "qa" }),
      ev(5, 40, "E", { kind: "session", phase: "turn", tool: undefined, tok: tok(161, 9_210_000, 0, { ctx: 215_000, ctx0: 30_000 }) }),
    ];
    const { json } = v5(events);
    expect(json.apiContext.source).toEqual({ v5Sessions: 2, derivedSessions: 0 });
    expect(json.apiContext.groups.dev).toMatchObject({
      by: "agent",
      sessions: 1,
      ctx0: { n: 1, p50: 20_000 },
      peakOver150k: 1,
      peakOver200k: 0,
      floor: { sessions: 1, tokens: 420_000, cacheRead: 2_000_000, pct: 21 },
    });
    expect(json.apiContext.groups.dev.buckets["1-20"]).toEqual({ n: 1, p50: 20_000, p90: 20_000 });
    expect(json.apiContext.groups.dev.buckets["21-50"]).toEqual({ n: 1, p50: 160_000, p90: 160_000 });
    // E entra empezada (api 160): su primera foto igual aporta el contexto de esa llamada; el turno aporta la siguiente.
    expect(json.apiContext.groups.qa.buckets["150+"]).toEqual({ n: 2, p50: 212_500, p90: 214_500 });
    expect(json.apiContext.groups.qa).toMatchObject({ peakOver150k: 1, peakOver200k: 1, floor: { sessions: 1, tokens: 30_000, cacheRead: 210_000, pct: 14.3 } });
  });
});

describe("v5 §18: corte de ventana de los tokens acumulados", () => {
  it("una sesión que entra empezada no aporta lo acumulado antes: total bruto, total en ventana y sesiones ajustadas", () => {
    const { json, md } = v5(tokFixtureV4());
    expect(json.windowCut.sessionsWithTok).toBe(3);
    expect(json.windowCut.adjustedSessions).toBe(2);
    expect(json.windowCut.raw).toEqual({ in: 130, out: 65, cr: 8_401_000, cw: 133_000, api: 121, total: 8_534_195 });
    expect(json.windowCut.inWindow).toEqual({ in: 30, out: 15, cr: 1_401_000, cw: 33_000, api: 31, total: 1_434_045 });
    expect(json.windowCut.misattributed).toEqual({ in: 100, out: 50, cr: 7_000_000, cw: 100_000, api: 90, total: 7_100_150 });
    expect(json.windowCut.adjusted.map((s: Ev) => s.session)).toEqual(["B", "C"]);
    expect(json.windowCut.adjusted[1].before).toEqual({ in: 0, out: 0, cr: 2_000_000, cw: 0, api: 30, total: 2_000_000 });
    expect(md.join("\n")).toContain("| cache read | 8.4 M | 1.4 M | 7 M |");
    expect(md.join("\n")).toContain("**ajustadas: 2**");
  });

  it("sin ventana no hay nada que recortar salvo las sesiones cuya primera foto ya trae más de 4 llamadas", () => {
    const { json } = analyzeV5(tokFixtureV4());
    // C ya no tiene foto «anterior»: su primera foto (api 30) pasa a ser la referencia.
    expect(json.windowCut.adjustedSessions).toBe(2);
    expect(json.windowCut.inWindow.cr).toBe(501_000 + 600_000 + 300_000);
  });

  it("v5: los eventos `turn` también son fotos, y un contador que retrocede no resta", () => {
    const events = [
      post(5, 10, "R", tok(3, 1000, 0, { ctx: 500, ctx0: 400 })),
      ev(5, 20, "R", { kind: "session", phase: "turn", tok: tok(6, 4000, 0, { ctx: 900, ctx0: 400 }) }),
      // transcript nuevo: el acumulado vuelve a empezar
      post(5, 30, "R", tok(2, 700, 0, { ctx: 350, ctx0: 400 })),
    ];
    const { json } = v5(events);
    expect(json.windowCut.adjustedSessions).toBe(0);
    expect(json.windowCut.inWindow).toMatchObject({ cr: 4700, api: 8 });
    expect(json.windowCut.raw).toEqual(json.windowCut.inWindow);
  });
});

describe("v5 §19: sesiones, issues y corridas", () => {
  it("v5: sesiones por agente, issues repetidos, corridas por sesión y cache read por ordinal de corrida", () => {
    const dev = { agent: "dev", issue: "X-1" };
    const qa = { agent: "qa" };
    const events = [
      post(5, 10, "s1", tok(2, 0), { ...dev, run: "r1" }),
      post(5, 20, "s1", tok(10, 6_000_000), { ...dev, run: "r1" }),
      post(5, 30, "s1", tok(20, 11_000_000), { ...dev, run: "r2" }),
      post(5, 40, "s2", tok(3, 1_000_000), { ...dev, run: "r3" }),
      ...["q1", "q2", "q3", "q4", "q5", "q6"].map((run, i) => ev(5, 50 + i, "s3", { ...qa, issue: "X-1", run, cmd: "git status" })),
      post(5, 70, "s4", tok(2, 25_000_000), { ...qa, issue: "X-2" }),
    ];
    const { json, md } = v5(events);
    const r = json.sessionsRuns;
    expect(r).toMatchObject({ hasAgent: true, hasRun: true, missing: [] });
    expect(r.byAgent).toEqual({
      dev: { sessions: 2, cacheRead: 12_000_000, ge10m: { sessions: 1, cacheRead: 11_000_000, pct: 91.7 }, ge20m: { sessions: 0, cacheRead: 0, pct: 0 } },
      qa: { sessions: 2, cacheRead: 25_000_000, ge10m: { sessions: 1, cacheRead: 25_000_000, pct: 100 }, ge20m: { sessions: 1, cacheRead: 25_000_000, pct: 100 } },
    });
    expect(r.issuesMultiSession).toEqual({ count: 1, extraSessions: 1, list: [{ issue: "X-1", agent: "dev", sessions: 2 }] });
    expect(r.runsPerSession).toEqual({ sessions: 3, runs: 9, p50: 2, p90: 5.2, max: 6, multiRun: 2 });
    expect(r.cacheReadByRunOrdinal).toEqual({
      "1": { runs: 3, cacheRead: 7_000_000, perRun: 2_333_333 },
      "2": { runs: 2, cacheRead: 5_000_000, perRun: 2_500_000 },
      "3": { runs: 1, cacheRead: 0, perRun: 0 },
      "4": { runs: 1, cacheRead: 0, perRun: 0 },
      "5+": { runs: 2, cacheRead: 0, perRun: 0 },
      unattributed: 25_000_000,
    });
    const text = md.join("\n");
    expect(text).toContain("| dev | 2 | 12 M | 1 | 91.7% | 0 | 0% |");
    expect(text).toContain("| 5.ª o más | 2 | 0 M | 0 M |");
    expect(text).not.toContain("no se puede calcular");
  });

  it("v4: sin `agent` ni `run` dice qué no puede calcular y conserva la participación por tamaño de sesión", () => {
    const events = [post(4, 10, "s1", tok(2, 12_000_000), { issue: "X-1" }), post(4, 20, "s2", tok(3, 4_000_000), { issue: "X-1" })];
    const { json, md } = v5(events);
    expect(json.sessionsRuns).toEqual({
      hasAgent: false,
      hasRun: false,
      missing: ["agent", "run"],
      byAgent: {
        "(sin agente)": { sessions: 2, cacheRead: 16_000_000, ge10m: { sessions: 1, cacheRead: 12_000_000, pct: 75 }, ge20m: { sessions: 0, cacheRead: 0, pct: 0 } },
      },
      issuesMultiSession: null,
      runsPerSession: null,
      cacheReadByRunOrdinal: null,
    });
    expect(md.join("\n")).toContain(
      "> Sin `agent`/`run` en los eventos de la ventana (anteriores a v5) no se puede calcular: sesiones por agente; issues con más de una sesión del mismo agente; corridas por sesión; cache read por ordinal de corrida.",
    );
  });
});

describe("v5 §20: después del aviso de sesión grande", () => {
  const bloat = (v: number, extra: Ev = {}) => [
    post(v, 10, "big", tok(2, 100), extra),
    post(v, 20, "big", tok(10, 1_000_000), { ...extra, inject: true, rule: "remediate.session-bloat" }),
    post(v, 30, "big", tok(15, 1_500_000), extra),
    post(v, 35, "big", tok(16, 1_600_000), { ...extra, inject: true, rule: "remediate.session-bloat" }),
    post(v, 40, "big", tok(20, 2_100_000), extra),
    post(v, 50, "small", tok(3, 900_000), extra),
  ];

  it("v4: cache read y llamadas posteriores al primer aviso, total y porcentaje de la ventana", () => {
    const { json, md } = v5(bloat(4));
    expect(json.afterBloat).toEqual({
      rule: "remediate.session-bloat",
      sessions: 1,
      cacheRead: 1_100_000,
      apiCalls: 10,
      pctCacheRead: 36.7,
      pctApiCalls: 43.5,
      list: [{ session: "big", agent: null, warnedAt: at(20), cacheRead: 1_100_000, apiCalls: 10 }],
    });
    expect(md.join("\n")).toContain("**1.1 M** de cache read (36.7% de la ventana) y 10 llamadas API (43.5%)");
  });

  it("v5: cuenta también lo que llega en eventos `turn`, y una regla solo observada no es un aviso", () => {
    const events = [
      ...bloat(5, { agent: "dev" }),
      ev(5, 45, "big", { kind: "session", phase: "turn", agent: "dev", tok: tok(22, 2_400_000) }),
      post(5, 60, "watched", tok(2, 500), { decision: "observe", rule: "remediate.session-bloat" }),
      post(5, 70, "watched", tok(9, 700_500)),
    ];
    const { json } = v5(events);
    expect(json.afterBloat).toMatchObject({ sessions: 1, cacheRead: 1_400_000, apiCalls: 12, pctCacheRead: 35 });
    expect(json.afterBloat.list[0]).toMatchObject({ session: "big", agent: "dev" });
  });

  it("sin avisos lo dice y deja los totales en cero", () => {
    const { json, md } = v5([post(4, 10, "s", tok(2, 100))]);
    expect(json.afterBloat).toMatchObject({ sessions: 0, cacheRead: 0, apiCalls: 0, pctCacheRead: 0 });
    expect(md.join("\n")).toContain("ninguna sesión recibió `remediate.session-bloat`");
  });
});

describe("v5 §21: gate por tipo y ship-runs", () => {
  const run = (sec: number, rest: Ev) => ({ v: 1, run_id: `g${sec}`, ts: at(sec), session: "s", total_ms: 1000, ...rest });

  it("filas viejas: clasifica la infraestructura por código de salida (75, 124) y el solapamiento entre corridas", () => {
    const gateRuns = [
      run(0, { ok: true, exit_code: 0, failed_stage: null, total_ms: 100_000 }),
      run(600, { ok: true, exit_code: 0, failed_stage: null, total_ms: 200_000 }),
      run(660, { ok: true, exit_code: 0, failed_stage: null, total_ms: 300_000 }),
      run(720, { ok: false, exit_code: 75, failed_stage: "lock", total_ms: 5000 }),
      run(3600, { ok: false, exit_code: 124, failed_stage: "test", total_ms: 900_000 }),
      run(7200, { ok: false, exit_code: 1, failed_stage: "typecheck", total_ms: 40_000 }),
      run(-3600, { ok: false, exit_code: 1, failed_stage: "build" }),
    ];
    const { json, md } = v5([], { gateRuns });
    expect(json.gateTypes).toEqual({
      available: true,
      runs: 6,
      green: 3,
      redInfra: 2,
      redCode: 1,
      infraByType: { deadline: 1, lock: 1 },
      infraPctOfRuns: 33.3,
      infraPctOfRed: 66.7,
      codeByStage: { typecheck: 1 },
      preflight: {},
      greenMs: { n: 3, p50: 200_000, p90: 280_000 },
      infraRedPct: 66.7,
      greenAloneMs: { n: 1, p50: 100_000, p90: 100_000 },
      greenSharedMs: { n: 2, p50: 250_000, p90: 290_000 },
      sharedSource: { holdersAtStart: 0, overlap: 3 },
      ship: null,
    });
    const text = md.join("\n");
    expect(text).toContain("| rojas de infraestructura | 2 | 33.3% |");
    expect(text).toContain("Verdes solas: p50 **100 s**, p90 100 s (n = 1) · verdes con otro gate en curso: p50 **250 s**, p90 290 s (n = 2)");
    expect(text).toContain("sin `ship-runs.jsonl`");
  });

  it("v5: prefiere `infra` y `holders_at_start`, separa preflight y resume ship-runs por outcome e intentos por issue", () => {
    const gateRuns = [
      run(0, { ok: true, exit_code: 0, infra: null, holders_at_start: 0, total_ms: 110_000 }),
      run(10, { ok: true, exit_code: 0, infra: null, holders_at_start: 1, total_ms: 310_000 }),
      run(20, { ok: false, exit_code: 1, infra: "rpc-timeout", rpc_timeout: true, failed_stage: "test" }),
      run(30, { ok: false, exit_code: 75, infra: "lock", failed_stage: "lock" }),
      // `infra: null` manda aunque el código de salida sea 124: la parte que captura ya decidió que es de código.
      run(40, { ok: false, exit_code: 124, infra: null, failed_stage: "test", failed_tests: 2 }),
      run(50, { ok: false, exit_code: 1, infra: null, failed_stage: "preflight:agents-md" }),
    ];
    const ship = (sec: number, outcome: string, rest: Ev) => ({ ts: at(sec), outcome, exit_code: outcome === "pr-created" ? 0 : 1, total_ms: 1000, ...rest });
    const shipRuns = [
      ship(100, "gate-red", { issue: "X-1", attempt: 1 }),
      ship(200, "gate-red", { issue: "X-1", attempt: 2 }),
      ship(300, "pr-created", { issue: "X-1", attempt: 3 }),
      ship(400, "pr-created", { issue: "X-2", attempt: 1 }),
      ship(500, "gate-red", { issue: null, branch: "chore/9-x" }),
      ship(-500, "pr-created", { issue: "X-0" }),
    ];
    const { json, md } = v5([], { gateRuns, shipRuns });
    expect(json.gateTypes).toMatchObject({
      runs: 6,
      green: 2,
      redInfra: 2,
      redCode: 2,
      infraByType: { lock: 1, "rpc-timeout": 1 },
      infraPctOfRuns: 33.3,
      infraPctOfRed: 50,
      codeByStage: { "preflight:agents-md": 1, test: 1 },
      preflight: { "agents-md": 1 },
      greenAloneMs: { n: 1, p50: 110_000, p90: 110_000 },
      greenSharedMs: { n: 1, p50: 310_000, p90: 310_000 },
      sharedSource: { holdersAtStart: 2, overlap: 0 },
    });
    expect(json.gateTypes.ship).toEqual({
      invocations: 5,
      byOutcome: { "gate-red": 3, "pr-created": 2 },
      attemptsPerIssue: { issues: 3, p50: 1, p90: 2.6, max: 3 },
      topIssues: [
        { issue: "X-1", attempts: 3 },
        { issue: "chore/9-x", attempts: 1 },
        { issue: "X-2", attempts: 1 },
      ],
    });
    expect(md.join("\n")).toContain("Invocaciones de ship: **5** · intentos por issue: p50 **1**, máx 3 (3 issues).");
  });

  it("sin gate-runs.jsonl lo dice en vez de inventar ceros", () => {
    const { json, md } = v5([]);
    expect(json.gateTypes).toEqual({ available: false, ship: null });
    expect(md.join("\n")).toContain("sin `gate-runs.jsonl`");
  });
});

describe("v5 §22: señales de fricción", () => {
  it("v5: ocurrencias y sesiones por señal, sin contar dos veces el pre y el post de una llamada", () => {
    const events = [
      ev(5, 10, "s1", { id: "x1", cmd: "a", signals: ["gate.exit-75"] }),
      ev(5, 11, "s1", { id: "x1", cmd: "a", phase: "post", orch: ["issue comment add"], signals: ["orch.plain-mention", "gate.exit-75"] }),
      // GOZS-1834 (O3): sin CLI de Multica en el comando, la señal orch.* no cuenta.
      ev(5, 12, "s1", { id: "x3", cmd: "grep -n multica-post SKILL.md", phase: "post", signals: ["orch.content-file-outside"] }),
      ev(5, 20, "s2", { id: "x1", cmd: "b", phase: "post", signals: ["gate.exit-75"] }),
      ev(5, 30, "s2", { id: "x2", cmd: "c", phase: "post", signals: [] }),
    ];
    const { json, md } = v5(events);
    expect(json.signals).toEqual({
      eventsWithField: 5,
      total: 3,
      bySignal: { "gate.exit-75": { count: 2, sessions: 2 }, "orch.plain-mention": { count: 1, sessions: 1 } },
    });
    expect(md.join("\n")).toContain("| gate.exit-75 | 2 | 2 |");
  });

  it("v4: sin `signals` lo dice", () => {
    const { json, md } = v5([ev(4, 10, "s1", { cmd: "git status" })]);
    expect(json.signals).toEqual({ eventsWithField: 0, total: 0, bySignal: {} });
    expect(md.join("\n")).toContain("ningún evento de la ventana trae `signals`");
  });
});

describe("v5 §23: orquestación", () => {
  it("v4: deriva el modo del wakeup y los subcomandos del texto del comando", () => {
    const cmds = [
      "multica issue wakeup create --issue 1 --until-pr checks",
      "multica issue wakeup create --every 30m && multica issue comment add 1 --content-file x.md",
      "multica chat wakeup create --kind at --after 10m",
      'multica issue wakeup create --cron "0 * * * *"',
      "multica issue wakeup create --event pr.merged",
      "multica issue wakeup list",
      "git log --after 2026-01-01 --every",
    ];
    const events = cmds.map((cmd, i) => ev(4, 10 + i, i < 4 ? "s1" : "s2", { cmd, id: `c${i}` }));
    const { json, md } = v5(events);
    expect(json.orchestration.source).toEqual({ wakeField: 0, wakeDerived: 5, orchField: 0, orchDerived: 6 });
    expect(json.orchestration.wakeups).toEqual({
      total: 5,
      byMode: { until: 1, every: 1, cron: 1, at: 1, event: 1, "(otro)": 0 },
      byScope: {},
    });
    expect(json.orchestration.orch).toEqual({
      total: 7,
      subcommands: {
        "issue wakeup create": { calls: 4, sessions: 2 },
        "chat wakeup create": { calls: 1, sessions: 1 },
        "issue comment add": { calls: 1, sessions: 1 },
        "issue wakeup list": { calls: 1, sessions: 1 },
      },
    });
    expect(md.join("\n")).toContain("Wakeups creados: **5** (campo `wake`: 0 · derivados del texto del comando: 5).");
  });

  it("v5: usa `wake` y `orch` (el post no vuelve a contar)", () => {
    const events = [
      ev(5, 10, "s1", { cmd: "…", id: "1", orch: ["issue wakeup create"], wake: { scope: "issue", mode: "until", cond: "pr-checks" } }),
      ev(5, 11, "s1", { cmd: "…", id: "1", phase: "post", orch: ["issue wakeup create"], wake: { scope: "issue", mode: "until" } }),
      ev(5, 20, "s1", { cmd: "…", id: "2", orch: ["issue comment add", "issue status"], wake: null }),
      ev(5, 30, "s2", { cmd: "…", id: "3", orch: ["chat wakeup create"], wake: { scope: "chat", mode: "every" } }),
      ev(5, 40, "s2", { cmd: "…", id: "4", orch: ["issue wakeup create"], wake: { scope: "issue", mode: "raro" } }),
    ];
    const { json } = v5(events);
    expect(json.orchestration.source).toEqual({ wakeField: 3, wakeDerived: 0, orchField: 4, orchDerived: 0 });
    expect(json.orchestration.wakeups).toEqual({
      total: 3,
      byMode: { until: 1, every: 1, cron: 0, at: 0, event: 0, "(otro)": 1 },
      byScope: { issue: 2, chat: 1 },
    });
    expect(json.orchestration.orch.subcommands["issue wakeup create"]).toEqual({ calls: 2, sessions: 2 });
    expect(json.orchestration.orch.total).toBe(5);
  });
});

/** Fixture v5 con todo lo que no es una acción: turnos, prompts, compactación y herramientas `kind: "other"`. */
function coverageFixtureV5(): Ev[] {
  return [
    ev(5, 10, "s1", { agent: "dev", cmd: "git status", cmdLen: 10, id: "1" }),
    post(5, 11, "s1", tok(2, 100, 0, { ctx: 50, ctx0: 50 }), { agent: "dev", cmd: "git status", id: "1" }),
    ev(5, 20, "s1", { agent: "dev", cmd: "x".repeat(1000), cmdLen: 2000, id: "2" }),
    ev(5, 30, "s1", { agent: "dev", kind: "other", tool: "mcp__x__y", cmd: "", id: "3" }),
    ev(5, 31, "s1", { agent: "dev", kind: "other", tool: "mcp__x__y", cmd: "", id: "3", phase: "post", ok: true, outBytes: 10 }),
    ev(5, 40, "s1", { agent: "dev", kind: "session", phase: "prompt", tool: undefined, chars: 120 }),
    ev(5, 41, "s1", { agent: "dev", kind: "session", phase: "turn", tool: undefined, tok: tok(3, 200, 0, { ctx: 60, ctx0: 50 }) }),
    ev(5, 42, "s1", { agent: "dev", kind: "session", phase: "prompt", tool: undefined, chars: 80 }),
    ev(5, 43, "s1", { agent: "dev", kind: "session", phase: "compact", tool: undefined, when: "pre", trigger: "auto" }),
    ev(5, 50, "s2", { kind: "read", tool: "Read", cmd: "AGENTS.md", id: "9" }),
  ];
}

describe("v5 §24: cobertura", () => {
  it("v5: eventos por kind (incluido other), sesiones sin agent o sin tok, turnos/prompts/compact y truncados", () => {
    const { json, md } = v5(coverageFixtureV5());
    expect(json.coverageV5).toEqual({
      events: 10,
      byKind: { session: 4, shell: 3, other: 2, read: 1 },
      bySchema: { "5": 10 },
      sessions: 2,
      sessionsWithoutAgent: 1,
      sessionsWithoutTok: 1,
      sessionEvents: { turn: 1, prompt: 2, compact: 1 },
      truncated: { shell: 2, truncated: 1, pct: 50 },
    });
    const text = md.join("\n");
    expect(text).toContain("| other | 2 | 20% |");
    expect(text).toContain("- Eventos de sesión: `turn` 1 · `prompt` 2 · `compact` 1.");
  });

  it("v4: todas las sesiones quedan sin agent y el truncado se infiere del límite del esquema", () => {
    const events = [
      ev(4, 10, "s1", { cmd: "x".repeat(1000), id: "1" }),
      ev(4, 20, "s1", { cmd: "git status", id: "2" }),
      ev(3, 30, "s2", { cmd: "git status", cmdLen: 10, id: "3" }),
      { ts: at(40), session: "s3", runtime: "codex", phase: "pre", tool: "x", decision: "allow", cmd: "y" },
    ];
    const { json } = v5(events);
    expect(json.coverageV5).toEqual({
      events: 4,
      byKind: { shell: 3, "(sin kind)": 1 },
      bySchema: { "4": 2, "(sin v)": 1, "3": 1 },
      sessions: 3,
      sessionsWithoutAgent: 3,
      sessionsWithoutTok: 3,
      sessionEvents: { turn: 0, prompt: 0, compact: 0 },
      truncated: { shell: 3, truncated: 1, pct: 33.3 },
    });
  });

  it("los eventos v5 que no son acciones quedan fuera del flujo de acciones de summarize y del análisis", () => {
    const fixture = coverageFixtureV5();
    expect(fixture.filter((e) => isNonActionEvent(e)).length).toBe(6);
    // Un `kind: "other"` anterior a v5 conserva su significado histórico.
    expect(isNonActionEvent({ v: 4, phase: "pre", kind: "other" })).toBe(false);
    expect(filterEvents(fixture).length).toBe(4);
    const s = summarize(fixture);
    expect(s.totalActions).toBe(3);
    expect(s.postEvents).toBe(1);
    const report = analyzeDeep(fixture, { ledgerPath: null });
    expect(report.crossCheck.matches).toBe(true);
    expect(report.json.coverage.actions).toBe(3);
    expect(report.json.coverageV5.events).toBe(10);
    expect(report.json.errors).toBeUndefined();
  });
});

describe("v5 §25: reglas en observe junto a las inyecciones", () => {
  const fixture = (v: number): Ev[] => [
    ev(v, 10, "s1", { cmd: "a", id: "1", decision: "observe", rule: "shell.x" }),
    ev(v, 20, "s1", { cmd: "b", id: "2", decision: "observe", rule: "shell.x" }),
    ev(v, 30, "s2", { cmd: "c", id: "3", decision: "observe", rule: "shell.x" }),
    ev(v, 40, "s1", { cmd: "d", id: "4", observed: ["shell.y"] }),
    ev(v, 41, "s1", { cmd: "d", id: "4", phase: "post", inject: true, rule: "remediate.z" }),
    ev(v, 50, "s1", { cmd: "e", id: "5", phase: "post", inject: true, rule: "remediate.z" }),
    ev(v, 60, "s3", { cmd: "f", id: "6" }),
  ];
  const expected = {
    sessions: 3,
    byRule: {
      "shell.x": {
        observeHits: 3,
        observeSessions: 2,
        hitsPerSession: { p50: 1.5, p90: 1.9, max: 2 },
        topSessions: [
          { session: "s1", hits: 2 },
          { session: "s2", hits: 1 },
        ],
        injections: 0,
        injectionSessions: 0,
      },
      "shell.y": {
        observeHits: 1,
        observeSessions: 1,
        hitsPerSession: { p50: 1, p90: 1, max: 1 },
        topSessions: [{ session: "s1", hits: 1 }],
        injections: 0,
        injectionSessions: 0,
      },
      "remediate.z": {
        observeHits: 0,
        observeSessions: 0,
        hitsPerSession: { p50: null, p90: null, max: null },
        topSessions: [],
        injections: 2,
        injectionSessions: 1,
      },
    },
  };

  it("v4: disparos por regla y por sesión, con las inyecciones al lado", () => {
    const { json, md } = v5(fixture(4));
    expect(json.observeRules).toEqual(expected);
    expect(md.join("\n")).toContain("| shell.x | 3 | 2 | 66.7% | 1.5 | 2 | 0 | 0 |");
  });

  it("v5: mismas cifras aunque haya turnos y herramientas `other` de por medio", () => {
    const events = [...fixture(5), ev(5, 70, "s3", { kind: "session", phase: "turn" }), ev(5, 80, "s3", { kind: "other", tool: "Agent", cmd: "" })];
    expect(v5(events).json.observeRules).toEqual(expected);
  });
});

describe("v5: integración con analyzeDeep, runDeepDive, --targets y el CLI", () => {
  it("analyzeDeep agrega las secciones 16–25 después de la 15 y las claves JSON nuevas", () => {
    const report = analyzeDeep(tokFixtureV4(), { since: SINCE, until: UNTIL, ledgerPath: null });
    const headings = report.markdown.split("\n").filter((l: string) => /^## (1[6-9]|2[0-5])\./.test(l));
    expect(headings.map((h: string) => h.slice(3, 5))).toEqual(["16", "17", "18", "19", "20", "21", "22", "23", "24", "25"]);
    for (const key of ["scriptAdoption", "apiContext", "windowCut", "sessionsRuns", "afterBloat", "gateTypes", "signals", "orchestration", "coverageV5", "observeRules"]) {
      expect(report.json[key], key).toBeDefined();
    }
    expect(report.json.windowCut.adjustedSessions).toBe(2);
    expect(report.json.errors).toBeUndefined();
  });

  it("las cifras nuevas se pueden usar desde --targets (resolveMetricValue / compareDeepReports)", () => {
    const json = analyzeDeep(tokFixtureV4(), { since: SINCE, until: UNTIL, ledgerPath: null }).json;
    expect(resolveMetricValue(json, { path: "windowCut.inWindow.cr" })).toBe(1_401_000);
    expect(resolveMetricValue(json, { path: 'apiContext.groups.m1.buckets["21-50"].p50' })).toBe(105_500);
    expect(resolveMetricValue(json, { numeratorPath: "windowCut.misattributed.cr", denominatorPath: "windowCut.raw.cr" })).toBe(83.32);
    const cmp = compareDeepReports(json, json, {
      metrics: [{ id: "adj", label: "Sesiones ajustadas", path: "windowCut.adjustedSessions", target: { type: "max", value: 2 } }],
    });
    expect(cmp.rows[0]).toMatchObject({ baseline: 2, candidate: 2, status: "cumplida" });
  });

  it("runDeepDive lee gate-runs.jsonl y ship-runs.jsonl junto al archivo de eventos, o los que se le indiquen", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "tel-v5-"));
    tempDirs.push(dir);
    const file = path.join(dir, "events.jsonl");
    writeFileSync(file, tokFixtureV4().map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
    const gateRow = (sec: number, rest: Ev) => JSON.stringify({ ts: at(sec), total_ms: 1000, ...rest });
    writeFileSync(path.join(dir, "gate-runs.jsonl"), [gateRow(1, { ok: true, exit_code: 0 }), gateRow(2, { ok: false, exit_code: 75, failed_stage: "lock" }), "no-json"].join("\n") + "\n", "utf8");
    writeFileSync(path.join(dir, "ship-runs.jsonl"), JSON.stringify({ ts: at(3), outcome: "pr-created", issue: "X-1" }) + "\n", "utf8");

    const out = path.join(dir, "out");
    const res = runDeepDive({ file, out, repoRoot: dir, since: SINCE, until: UNTIL, seals: [] });
    const written = JSON.parse(readFileSync(path.join(out, "deep-dive.json"), "utf8"));
    expect(written.gateTypes).toMatchObject({ available: true, runs: 2, green: 1, redInfra: 1, infraByType: { lock: 1 } });
    expect(written.gateTypes.ship).toMatchObject({ invocations: 1, byOutcome: { "pr-created": 1 } });
    expect(written.windowCut.misattributed.cr).toBe(7_000_000);
    expect(res.markdown).toContain("## 21. Gate por tipo de resultado");

    const other = path.join(dir, "otros-gates.jsonl");
    writeFileSync(other, [gateRow(1, { ok: true, exit_code: 0 }), gateRow(2, { ok: true, exit_code: 0 }), gateRow(3, { ok: true, exit_code: 0 })].join("\n"), "utf8");
    const res2 = runDeepDive({ file, out, repoRoot: dir, since: SINCE, until: UNTIL, seals: [], gateRunsFile: other });
    expect(res2.json.gateTypes).toMatchObject({ runs: 3, green: 3, redInfra: 0 });

    const alone = mkdtempSync(path.join(tmpdir(), "tel-v5-solo-"));
    tempDirs.push(alone);
    const lonely = path.join(alone, "events.jsonl");
    writeFileSync(lonely, JSON.stringify(ev(4, 1, "s", { cmd: "git status" })) + "\n", "utf8");
    expect(runDeepDive({ file: lonely, out: path.join(alone, "out"), repoRoot: alone, seals: [] }).json.gateTypes).toEqual({ available: false, ship: null });
  });

  it("el CLI acepta --gate-runs y --ship-runs", () => {
    const opts = parseCliArgs(["--deep", "--gate-runs", "a.jsonl", "--ship-runs=b.jsonl"]);
    expect(opts).toMatchObject({ deep: true, gateRuns: "a.jsonl", shipRuns: "b.jsonl" });
    expect(() => parseCliArgs(["--gate-runs"])).toThrow("Missing value for --gate-runs");
    expect(parseCliArgs(["--deep"])).toMatchObject({ gateRuns: null, shipRuns: null });
  });
});

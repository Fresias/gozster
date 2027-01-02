import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// @ts-expect-error — módulo .mjs sin tipos
import { SIGNALS } from "../core/guard/telemetry.mjs";
// @ts-expect-error — módulo .mjs sin tipos
import { analyzeV5, compareDeepReports } from "../core/lib/telemetry-deep.mjs";

// L-006 (GOZS-1904): apertura formal de la ventana. Las metas llevan `path` explícito para que
// `harness-telemetry.mjs --deep --compare` las resuelva sin «sin datos», y t0 queda igual en LEDGER e INDEX.

const here = path.dirname(fileURLToPath(import.meta.url));
const libraryDir = path.resolve(here, "..", "..", "docs", "harness-library");
const read = (name: string) => readFileSync(path.join(libraryDir, name), "utf8");
const readJson = (name: string) => JSON.parse(read(name));

// t0: fin del pre-checklist de GOZS-1904 (install --check, wakeups recurrentes y 2 smoke del gate).
const T0 = "2027-01-02T01:47:22Z";
const DAY = 86_400_000;

const targets = readJson("L-006-targets.json");
const byId = new Map<string, any>(targets.metrics.map((m: any) => [m.id, m]));
const l005 = readJson("L-005-targets.json");
const l005ById = new Map<string, any>(l005.metrics.map((m: any) => [m.id, m]));

describe("L-006: metas con path explícito", () => {
  it("GIVEN L-006-targets.json WHEN se lee THEN toda meta de metrics trae path explícito y las del gate apuntan a gateTypes", () => {
    for (const m of targets.metrics) {
      expect(Array.isArray(m.path) && m.path.length > 0, m.id).toBe(true);
      expect(m.offline, m.id).toBeUndefined();
    }
    expect(byId.get("gate_green_p50").path).toEqual(["gateTypes", "greenMs", "p50"]);
    expect(byId.get("gate_infra_red_pct").path).toEqual(["gateTypes", "infraRedPct"]);
  });

  it("GIVEN las metas propuestas en la issue WHEN se comparan THEN el umbral es el de la issue", () => {
    const expected: Record<string, unknown> = {
      gate_infra_red_pct: { type: "max", value: 10 },
      plain_mention: { type: "max", value: 3 },
      content_file_outside: { type: "max", value: 1 },
      c4_claude_code: { type: "max", value: 0.5 },
      cache_read_ge10m_fullstack: { type: "max", value: 55 },
      full_verif_ge3_pct: { type: "max", value: 20 },
      clean_refused: { type: "observe" },
      pm_sessions_ge10m: { type: "observe" },
    };
    for (const [id, target] of Object.entries(expected)) expect(byId.get(id)?.target, id).toEqual(target);
    const lost = targets.offlineMetrics.find((m: any) => m.id === "lost_blocks");
    expect(lost.target).toEqual({ type: "exact", value: 0 });
  });

  it("GIVEN gate_green_p50 WHEN se calibra THEN usa el p50 de las smoke del gate completo y no arrastra 179,5 s", () => {
    const gate = byId.get("gate_green_p50");
    expect(gate.target.type).toBe("max");
    expect(gate.target.value).not.toBe(179_500);
    expect(gate.target.value).toBe(targets.calibration.gate_green_p50.p50Ms);
    expect(targets.calibration.gate_green_p50.runs.length).toBeGreaterThanOrEqual(2);
  });

  it("GIVEN las metas que ya se midieron en L-005 WHEN se leen THEN usan la misma ruta que resolvió datos reales al cierre", () => {
    const same: Record<string, string> = {
      plain_mention: "plain_mention_per_session",
      content_file_outside: "content_file_outside",
      c4_claude_code: "c4_claude_code",
      cache_read_ge10m_fullstack: "spend_ge10m_fullstack",
      full_verif_ge3_pct: "full_verif_ge3_pct",
    };
    for (const [id, l005Id] of Object.entries(same)) expect(byId.get(id).path, id).toEqual(l005ById.get(l005Id).path);
    // Rutas nuevas: misma forma que las de arriba (señal registrada y sesiones ≥ 10 M por agente).
    expect(SIGNALS.map((s: { id: string }) => s.id)).toContain("clean.refused");
    expect(byId.get("clean_refused").path).toEqual(["signals", "bySignal", "clean.refused", "count"]);
    expect(byId.get("pm_sessions_ge10m").path).toEqual(["sessionsRuns", "byAgent", "pm-gozster", "ge10m", "sessions"]);
  });

  it("GIVEN deep-dives reales del analizador WHEN corre --compare con L-006-targets.json THEN el gate da números y las señales ausentes dan 0, sin «sin datos»", () => {
    const at = (sec: number) => new Date(Date.parse("2027-01-02T00:00:00Z") + sec * 1000).toISOString();
    const run = (sec: number, rest: object) => ({ v: 1, run_id: `g${sec}`, ts: at(sec), session: "s", total_ms: 1000, ...rest });
    const deep = (gateRuns: object[]) =>
      analyzeV5([], { since: "2027-01-02T00:00:00Z", until: "2027-01-09T00:00:00Z", gateRuns }).json;
    const base = deep([
      run(0, { ok: true, exit_code: 0, holders_at_start: 0, total_ms: 500_000 }),
      run(900, { ok: false, exit_code: 124, infra: "deadline", failed_stage: "test" }),
    ]);
    const cand = deep([
      run(0, { ok: true, exit_code: 0, holders_at_start: 0, total_ms: 180_000 }),
      run(600, { ok: true, exit_code: 0, holders_at_start: 1, total_ms: 520_000 }),
      run(1200, { ok: false, exit_code: 1, infra: null, failed_stage: "test" }),
    ]);
    const rows = new Map<string, any>(compareDeepReports(base, cand, targets).rows.map((r: any) => [r.id, r]));
    expect(rows.get("gate_green_p50").candidate).toBe(350_000);
    expect(rows.get("gate_infra_red_pct")).toMatchObject({ baseline: 100, candidate: 0, status: "cumplida" });
    for (const id of ["plain_mention", "content_file_outside", "clean_refused", "pm_sessions_ge10m"]) {
      expect(rows.get(id).candidate, id).toBe(0);
    }
    for (const r of rows.values()) if (r.candidate != null) expect(r.status, r.id).not.toBe("sin datos");
  });
});

describe("L-006: t0 en LEDGER e INDEX", () => {
  const ledger = readJson("LEDGER.json");
  const entry = ledger.entries.find((e: any) => e.id === "L-006");

  it("GIVEN el pre-checklist cumplido WHEN se abre la ventana THEN LEDGER registra t0 exacto, fin previsto a 7 d y tope a 14 d", () => {
    expect(entry).toBeDefined();
    expect(entry.targets).toBe("L-006-targets.json");
    expect(entry.status).toBe("blocked");
    expect(entry.closed_at).toBeUndefined();
    expect(entry.window.after.start).toBe(T0);
    expect(entry.window.after.end).toBeNull();
    const start = Date.parse(T0);
    expect(Date.parse(entry.window.after.plannedEnd) - start).toBe(targets.exitCriteria.duration.plannedDays * DAY);
    expect(Date.parse(entry.window.after.maxEnd) - start).toBe(14 * DAY);
    expect(entry.window.exitCriteria).toContain("L-006-targets.json#exitCriteria");
  });

  it("GIVEN L-005 cerrada WHEN se abre L-006 THEN t0 es posterior al cierre y la base es la ventana after de L-005", () => {
    const l005Entry = ledger.entries.find((e: any) => e.id === "L-005");
    expect(Date.parse(T0)).toBeGreaterThan(Date.parse(l005Entry.closed_at));
    expect(entry.window.before).toMatchObject({ start: l005Entry.window.after.start, end: l005Entry.window.after.end });
    expect(ledger.entries.at(-1).id).toBe("L-006");
  });

  it("GIVEN INDEX.md WHEN se lee THEN lista L-006 con el mismo t0", () => {
    const line = read("INDEX.md").split("\n").find((l) => l.includes("EXPERIENCE-L-006.md"));
    expect(line).toBeDefined();
    expect(line).toContain("L-006-targets.json");
    expect(line).toContain(T0);
  });
});

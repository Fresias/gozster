import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// L-005: el criterio de salida de la ventana se fija antes de after.start, decide solo con las metas firmadas con
// umbral y no toca esas metas (las aprobó Gabriel en GOZS-1731; QA las comparó en la PR de GOZS-1732).

const here = path.dirname(fileURLToPath(import.meta.url));
const libraryDir = path.resolve(here, "..", "..", "docs", "harness-library");
const readJson = (name: string) => JSON.parse(readFileSync(path.join(libraryDir, name), "utf8"));
// sha256 de JSON.stringify(metrics) en 6dfcc3fd (las metas firmadas tal cual las aprobó Gabriel).
const SIGNED_METRICS_SHA256 = "313471be669b9fff8437557694fb80233353d4790371eaa063878af37c3732a6";

describe("L-005: criterio de salida de la ventana", () => {
  const targets = readJson("L-005-targets.json");
  const byId = new Map<string, any>(targets.metrics.map((m: any) => [m.id, m]));

  it("GIVEN las metas firmadas WHEN se agrega el criterio de salida THEN siguen idénticas", () => {
    expect(createHash("sha256").update(JSON.stringify(targets.metrics)).digest("hex")).toBe(SIGNED_METRICS_SHA256);
  });

  it("GIVEN exitCriteria WHEN decide THEN usa todas las metas con umbral y ninguna observe", () => {
    const ec = targets.exitCriteria;
    const deciding = [...ec.decides.hypothesis, ...ec.decides.secondary, ...ec.decides.mustHold];
    expect(new Set(deciding).size).toBe(deciding.length);
    for (const id of deciding) {
      expect(byId.has(id), id).toBe(true);
      expect(byId.get(id).target.type, id).not.toBe("observe");
    }
    const withThreshold = targets.metrics.filter((m: any) => m.target.type !== "observe").map((m: any) => m.id);
    expect([...deciding].sort()).toEqual([...withThreshold].sort());
    expect(byId.get("lost_blocks").target).toEqual({ type: "exact", value: 0 });
  });

  it("GIVEN exitCriteria WHEN se lee THEN fija duración, volumen mínimo, tope y los cuatro resultados", () => {
    const ec = targets.exitCriteria;
    expect(ec.duration.plannedDays).toBe(7);
    expect(targets.protocol).toContain("--until <after.start + 7 d>");
    expect(ec.duration.minVolume.claudeCodeSessions).toBeGreaterThan(0);
    expect(ec.duration.minVolume.gateRuns).toBeGreaterThan(0);
    expect(ec.duration.extension).toMatch(/14 d/);
    expect(Object.keys(ec.outcomes).sort()).toEqual(["funciono", "inconcluso", "no_funciono", "parcial"]);
  });

  it("GIVEN el LEDGER WHEN se cierra la ventana de L-005 antes de los 7 d THEN remite al criterio y queda completed con el cierre anticipado de Gabriel", () => {
    const entry = readJson("LEDGER.json").entries.find((e: any) => e.id === "L-005");
    const targets = readJson("L-005-targets.json");
    expect(entry.window.exitCriteria).toContain("L-005-targets.json#exitCriteria");
    // GOZS-1805: after.start registrado al terminar la validación en el host; el cierre previsto era a los 7 d.
    const start = Date.parse(entry.window.after.start);
    expect(Number.isFinite(start), `after.start inválido: ${entry.window.after.start}`).toBe(true);
    expect(Date.parse(entry.window.after.plannedEnd) - start).toBe(targets.exitCriteria.duration.plannedDays * 86400000);
    // GOZS-1894: cierre anticipado por decisión de Gabriel, con fecha y hora, antes del plannedEnd.
    expect(entry.status).toBe("completed");
    expect(entry.closed_at).toBe("2027-01-01T17:56:06Z");
    expect(entry.window.after.end).toBe(entry.closed_at);
    expect(Date.parse(entry.closed_at)).toBeLessThan(Date.parse(entry.window.after.plannedEnd));
    expect(entry.window.after.earlyClose).toMatch(/Gabriel/);
    expect(entry.metrics.after.replay.lostBlocks).toBe(0);
    expect(entry.metrics.after.verdict).toMatch(/^parcial/);
    const goals = entry.metrics.after.goals;
    const hyp = targets.exitCriteria.decides.hypothesis;
    expect(Object.keys(goals).sort()).toEqual([...hyp, ...targets.exitCriteria.decides.secondary, "lost_blocks"].sort());
    // parcial = 0 perdidos y 3 o 4 de las 5 metas de la hipótesis.
    const met = hyp.filter((id: string) => goals[id].met).length;
    expect(met).toBeGreaterThanOrEqual(3);
    expect(met).toBeLessThanOrEqual(4);
    // El almacén ~/.harness se quitó (decisión de Gabriel): queda solo la línea que lo explica, no sus datos.
    expect(entry.metrics.observedByStore).toBeUndefined();
    expect(entry.metrics.before.outsideRepoStore).not.toMatch(/^Ver /);
  });
});

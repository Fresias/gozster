import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error - mjs module
import * as deep from "../core/lib/telemetry-deep.mjs";

// L-004: las metas quedan registradas, calibradas con datos reales, antes de `after.start` (la ventana, y
// con ella el congelamiento del arnés, empieza en un PR posterior de solo docs). Mientras quede una marca
// `__ALGO__` de la plantilla sin completar, este spec falla: la apertura no se puede sellar con metas sin
// calibrar.

const here = path.dirname(fileURLToPath(import.meta.url));
const libraryDir = path.resolve(here, "..", "..", "docs", "harness-library");
const PLACEHOLDER_RE = /__[A-Z][A-Z0-9_]*__/g;
const TARGET_TYPES = new Set(["observe", "max", "min", "exact", "rel_pct"]);

type Json = Record<string, any>;

function readText(name: string): string | null {
  const file = path.join(libraryDir, name);
  return existsSync(file) ? readFileSync(file, "utf8") : null;
}

function readJson(name: string): Json | null {
  const text = readText(name);
  if (text === null) return null;
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

function ledgerEntry(): Json | null {
  const ledger = readJson("LEDGER.json");
  const entries: Json[] = Array.isArray(ledger?.entries) ? ledger!.entries : [];
  return entries.find((e) => e?.id === "L-004") ?? null;
}

describe("L-004: apertura de la ventana en el LEDGER", () => {
  it("GIVEN el LEDGER WHEN se registra L-004 THEN tiene condición de inicio, metas y documento, y sin after.start sigue en blocked", () => {
    const entry = ledgerEntry();
    expect(entry, "falta la entrada L-004 en LEDGER.json").not.toBeNull();
    expect(String(entry!.start_condition)).toMatch(/GOZS-1537/);
    expect(entry!.targets).toBe("L-004-targets.json");
    expect(entry!.experience).toBe("EXPERIENCE-L-004.md");
    // Se valida el invariante y no el estado del momento (lección de GOZS-1304): mientras no haya
    // after.start no hay ventana abierta y harness-merge-check no congela nada; el PR posterior que
    // registra after.start no tiene que tocar este spec.
    const afterStart = entry!.window?.after?.start;
    if (afterStart === undefined) expect(entry!.status).toBe("blocked");
    else expect(Number.isFinite(Date.parse(String(afterStart))), `after.start inválido: ${String(afterStart)}`).toBe(true);
  });

  it("GIVEN la entrada L-004 WHEN se mira su línea base THEN es la ventana after de L-003B, con los 7 días completos", () => {
    const ledger = readJson("LEDGER.json");
    const entries: Json[] = Array.isArray(ledger?.entries) ? ledger!.entries : [];
    const prev = entries.find((e) => e?.id === "L-003B");
    const entry = ledgerEntry();
    expect(entry, "falta la entrada L-004 en LEDGER.json").not.toBeNull();
    expect(prev?.window?.after?.start).toBeTruthy();
    expect(entry!.window?.before?.start).toBe(prev!.window.after.start);
    expect(entry!.window?.before?.end).toBe(prev!.window.after.end);
    // Invariante GOZS-767: window.durationDays es el largo de la ventana before.
    const days = Math.round((Date.parse(entry!.window.before.end) - Date.parse(entry!.window.before.start)) / 86_400_000);
    expect(entry!.window.durationDays).toBe(days);
    expect(entry!.metrics?.before?.totalSessions).toBe(prev!.metrics.after.totalSessions);
    expect(entry!.metrics?.before?.byRuntime?.["claude-code"]?.sessions).toBe(
      prev!.metrics.after.byRuntime["claude-code"].sessions,
    );
  });

  it("GIVEN L-004-targets.json WHEN se lee THEN cada métrica tiene forma válida y compara L-003B contra L-004", () => {
    const targets = readJson("L-004-targets.json");
    expect(targets, "falta docs/harness-library/L-004-targets.json (o no es JSON válido)").not.toBeNull();
    expect(targets!.baselineLabel).toBe("L-003B");
    expect(targets!.candidateLabel).toBe("L-004");
    const metrics: Json[] = Array.isArray(targets!.metrics) ? targets!.metrics : [];
    expect(metrics.length).toBeGreaterThanOrEqual(4);
    const ids = metrics.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of metrics) {
      expect(typeof m.id === "string" && m.id.length > 0, `métrica sin id: ${JSON.stringify(m)}`).toBe(true);
      expect(typeof m.label === "string" && m.label.length > 0, `${m.id}: falta label`).toBe(true);
      expect(Array.isArray(m.path) && m.path.length > 0 && m.path.every((p: unknown) => typeof p === "string"), `${m.id}: path inválido`).toBe(true);
      expect(TARGET_TYPES.has(m.target?.type), `${m.id}: target.type inválido (${String(m.target?.type)})`).toBe(true);
    }
    // El comparador del kit acepta el archivo tal cual (una fila por métrica).
    const comparison = deep.compareDeepReports({}, {}, targets);
    expect(comparison.rows.length).toBe(metrics.length);
  });

  it("GIVEN las metas de L-004 WHEN se sella la apertura THEN al menos una métrica tiene meta y toda meta es un número medido", () => {
    const targets = readJson("L-004-targets.json");
    expect(targets, "falta docs/harness-library/L-004-targets.json (o no es JSON válido)").not.toBeNull();
    const metrics: Json[] = Array.isArray(targets!.metrics) ? targets!.metrics : [];
    const goals = metrics.filter((m) => m.target?.type !== "observe");
    expect(goals.length, "L-004 necesita al menos una meta que no sea observada").toBeGreaterThanOrEqual(1);
    for (const m of goals) {
      const value = m.target.type === "rel_pct" ? m.target.deltaPct : m.target.value;
      expect(typeof value === "number" && Number.isFinite(value), `${m.id}: la meta no es un número (${JSON.stringify(m.target)})`).toBe(true);
    }
    // Los límites de seguridad no se convierten en metas a relajar: se observan.
    for (const id of ["rm_rf", "git_repo_rewire"]) {
      const m = metrics.find((x) => x.id === id);
      expect(m, `falta la métrica ${id}`).toBeDefined();
      expect(m!.target.type).toBe("observe");
    }
  });

  it("GIVEN los tres archivos de la apertura WHEN se sella THEN no queda ninguna marca de la plantilla sin completar", () => {
    const pending: string[] = [];
    const entry = ledgerEntry();
    const sources: Array<[string, string | null]> = [
      ["LEDGER.json (entrada L-004)", entry ? JSON.stringify(entry) : null],
      ["L-004-targets.json", readText("L-004-targets.json")],
      ["EXPERIENCE-L-004.md", readText("EXPERIENCE-L-004.md")],
    ];
    for (const [name, text] of sources) {
      expect(text, `falta ${name}`).not.toBeNull();
      const marks = [...new Set(text!.match(PLACEHOLDER_RE) ?? [])];
      if (marks.length) pending.push(`${name}: ${marks.join(", ")}`);
    }
    const index = readText("INDEX.md") ?? "";
    const indexLine = index.split("\n").find((l) => l.includes("EXPERIENCE-L-004.md")) ?? "";
    expect(indexLine, "falta la línea de L-004 en INDEX.md").not.toBe("");
    const indexMarks = [...new Set(indexLine.match(PLACEHOLDER_RE) ?? [])];
    if (indexMarks.length) pending.push(`INDEX.md: ${indexMarks.join(", ")}`);
    expect(pending, `quedan marcas de la plantilla sin completar:\n- ${pending.join("\n- ")}`).toEqual([]);
  });
});

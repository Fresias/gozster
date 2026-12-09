// GOZS-1366: plan-usage.mjs carga el consumo de los planes en el deep-dive y, con --compare,
// la comparación de cierre tiene valor "después" en las filas planUsage.*.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error módulo .mjs sin tipos
import { computePlanUsage, main } from "../../docs/harness-library/scripts/plan-usage.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const targetsPath = path.resolve(here, "..", "..", "docs", "harness-library", "L-003B-targets.json");

const deep = (claude: number, antigravity: number) => ({
  sessions: {
    "claude-code": { sessions: claude },
    antigravity: { sessions: antigravity },
    "(todas)": { sessions: claude + antigravity },
  },
});
const row = (provider: string, date: string, output: number, cache = 0) => ({
  provider,
  date,
  output_tokens: output,
  cache_read_tokens: cache,
});

describe("computePlanUsage", () => {
  it("GIVEN días que la ventana cubre en parte THEN los prorratea por horas y excluye los de afuera", () => {
    const usage = computePlanUsage(
      deep(2, 0),
      [row("claude", "2026-12-08", 2400, 240), row("claude", "2026-12-09", 2400), row("claude", "2026-12-10", 9999)],
      { since: Date.parse("2026-12-08T18:00:00Z"), until: Date.parse("2026-12-09T06:00:00Z") },
    );
    // 6 h de cada día: 600 + 600; el 2026-12-10 queda afuera.
    expect(usage["claude-code"]).toMatchObject({ outputTokens: 1200, cacheReadTokens: 60, sessions: 2, outputTokensPerSession: 600, sharePct: 100 });
    expect(usage["(todas)"]).toMatchObject({ outputTokens: 1200, sessions: 2, outputTokensPerSession: 600 });
  });

  it("GIVEN un runtime con 0 sesiones THEN tokens por sesión es null y la participación se calcula igual", () => {
    const usage = computePlanUsage(deep(3, 0), [row("claude", "2026-12-09", 900), row("antigravity", "2026-12-09", 100)], {
      since: Date.parse("2026-12-09T00:00:00Z"),
      until: Date.parse("2026-12-10T00:00:00Z"),
    });
    expect(usage.antigravity.outputTokensPerSession).toBeNull();
    expect(usage.antigravity.sharePct).toBe(10);
    expect(usage["claude-code"].sharePct).toBe(90);
  });
});

describe("plan-usage CLI", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = "";
  });
  const write = (name: string, data: unknown) => {
    const p = path.join(dir, name);
    writeFileSync(p, JSON.stringify(data));
    return p;
  };

  it("GIVEN que falta --since THEN sale con 1 y muestra el uso", () => {
    dir = mkdtempSync(path.join(tmpdir(), "plan-usage-"));
    const errors: string[] = [];
    const code = main([write("d.json", deep(1, 0)), write("u.json", [])], { log: () => {}, error: (m: string) => errors.push(m) });
    expect(code).toBe(1);
    expect(errors.join("\n")).toMatch(/Uso: plan-usage\.mjs/);
  });

  it("GIVEN baseline y L-003B cargados WHEN corre con --compare y los targets THEN las filas planUsage.* tienen las dos columnas", () => {
    dir = mkdtempSync(path.join(tmpdir(), "plan-usage-"));
    const quiet = { log: () => {}, error: () => {} };
    const baseline = write("baseline.json", deep(4, 1));
    const candidate = write("candidate.json", deep(2, 1));
    const usage = write("usage.json", [row("claude", "2026-12-07", 8000), row("antigravity", "2026-12-07", 1000), row("claude", "2026-12-10", 3000), row("antigravity", "2026-12-10", 300)]);

    expect(main([baseline, "--since", "2026-12-07T00:00:00Z", "--until", "2026-12-08T00:00:00Z", usage], quiet)).toBe(0);
    expect(
      main([candidate, "--since", "2026-12-10T00:00:00Z", "--until", "2026-12-11T00:00:00Z", "--compare", baseline, "--targets", targetsPath, usage], quiet),
    ).toBe(0);

    const out = JSON.parse(readFileSync(candidate, "utf8"));
    const rows = (out.comparison.rows as Array<{ id: string; baseline: number | null; candidate: number | null }>).filter((r) => r.id.startsWith("plan_"));
    expect(rows.map((r) => r.id).sort()).toEqual([
      "plan_output_tokens_per_session",
      "plan_output_tokens_per_session_claude",
      "plan_output_tokens_per_session_gemini",
      "plan_share_pct_claude",
    ]);
    for (const r of rows) {
      expect(r.baseline, r.id).not.toBeNull();
      expect(r.candidate, r.id).not.toBeNull();
    }
    expect(rows.find((r) => r.id === "plan_output_tokens_per_session_claude")).toMatchObject({ baseline: 2000, candidate: 1500 });
    expect(readFileSync(path.join(dir, "deep-dive-comparison.md"), "utf8")).toContain("Tokens de output por sesión");
  });
});

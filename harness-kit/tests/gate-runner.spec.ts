import { mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { failureExcerpt, pruneLogs, splitGate, stageName, summarizeRuns } from "../core/scripts/harness-gate-runner.mjs";

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("splitGate: etapas = el mismo gate partido en sus `&&` de primer nivel", () => {
  it("parte el gate real del proyecto en tres etapas, en orden", () => {
    expect(splitGate("npm run typecheck && npm run build && npm test")).toEqual([
      "npm run typecheck",
      "npm run build",
      "npm test",
    ]);
  });

  it("no parte dentro de comillas, $(...) ni paréntesis", () => {
    expect(splitGate(`node -e "a && b" && echo 'x && y'`)).toEqual([`node -e "a && b"`, `echo 'x && y'`]);
    expect(splitGate("echo $(true && echo hi) && (cd x && ls)")).toEqual(["echo $(true && echo hi)", "(cd x && ls)"]);
  });

  it.each([
    ["a; b && c"],
    ["a || b && c"],
    ["a | b && c"],
    ["a & b"],
    ["a &&\nb\nc"],
    ['echo "sin cerrar && b'],
    ["cd web && npm test"],
    ["export CI=1 && npm test"],
    ["FOO=1 && npm test"],
    ["a && && b"],
  ])("devuelve el comando entero como una sola etapa cuando partir cambiaría el significado: %s", (cmd) => {
    expect(splitGate(cmd)).toEqual([cmd.trim()]);
  });

  it("un prefijo VAR=x de un comando es autocontenido y sí se parte", () => {
    expect(splitGate("CI=1 npm test && npm run build")).toEqual(["CI=1 npm test", "npm run build"]);
  });

  it("gate vacío -> sin etapas", () => {
    expect(splitGate("  ")).toEqual([]);
  });
});

describe("stageName", () => {
  it("nombra por el script de npm o el binario, y numera lo genérico", () => {
    const used = new Set<string>();
    expect(stageName("npm run typecheck", 0, used)).toBe("typecheck");
    expect(stageName("npm run build", 1, used)).toBe("build");
    expect(stageName("npm test", 2, used)).toBe("test");
    expect(stageName("npx vitest run --project unit", 3, used)).toBe("vitest");
    expect(stageName(`node -e "process.exit(0)"`, 4, used)).toBe("stage5");
  });

  it("no repite nombres dentro de una corrida", () => {
    const used = new Set<string>();
    expect(stageName("npm test", 0, used)).toBe("test");
    expect(stageName("npm test", 1, used)).toBe("test_2");
  });
});

describe("failureExcerpt", () => {
  it("una salida corta se devuelve entera", () => {
    expect(failureExcerpt("a\nb\n")).toEqual(["a", "b"]);
  });

  it("de una salida larga quedan las líneas de fallo y la cola, acotadas", () => {
    const lines = Array.from({ length: 500 }, (_, i) => `ok ${i}`);
    lines[100] = " FAIL  src/a.spec.ts > caso uno";
    lines[200] = "src/b.ts(3,1): error TS2322: Type 'x' is not assignable";
    const out = failureExcerpt(lines.join("\n"));
    expect(out).toContain(" FAIL  src/a.spec.ts > caso uno");
    expect(out).toContain("src/b.ts(3,1): error TS2322: Type 'x' is not assignable");
    expect(out).toContain("[...]");
    expect(out.at(-1)).toBe("ok 499");
    expect(out.length).toBeLessThanOrEqual(14 + 12 + 1);
  });

  it("corta las líneas kilométricas", () => {
    const out = failureExcerpt("x".repeat(5000));
    expect(out[0].length).toBeLessThanOrEqual(220);
  });
});

describe("pruneLogs", () => {
  it("conserva los N más nuevos y borra los más viejos que el límite de días", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "l004-logs-"));
    tempDirs.push(dir);
    const now = Date.now();
    for (let i = 0; i < 6; i++) {
      const file = path.join(dir, `run-${i}.log`);
      writeFileSync(file, "x");
      const t = new Date(now - i * 60_000);
      utimesSync(file, t, t);
    }
    const old = path.join(dir, "viejo.log");
    writeFileSync(old, "x");
    const longAgo = new Date(now - 30 * 86_400_000);
    utimesSync(old, longAgo, longAgo);
    mkdirSync(path.join(dir, "no-es-log"));
    expect(pruneLogs(dir, { maxFiles: 4, maxAgeDays: 14, now })).toBe(3);
    expect(readdirSync(dir).sort()).toEqual(["no-es-log", "run-0.log", "run-1.log", "run-2.log", "run-3.log"]);
  });

  it("un directorio inexistente no rompe", () => {
    expect(pruneLogs(path.join(tmpdir(), "no-existe-l004"))).toBe(0);
  });
});

describe("summarizeRuns: la entrada para calibrar objetivos por etapa con datos reales", () => {
  const row = (over: Record<string, unknown>) => ({
    v: 1,
    ts: "2027-01-10T10:00:00.000Z",
    ok: true,
    failed_stage: null,
    lock_wait_ms: 0,
    total_ms: 300_000,
    stages_ms: { typecheck: 60_000, build: 140_000, test: 100_000 },
    vitest: { projects: { unit: { span_ms: 20_000, sum_ms: 50_000 }, db: { span_ms: 80_000, sum_ms: 200_000 } } },
    ...over,
  });

  it("percentiles solo de corridas verdes; las rojas y las sin turno se cuentan aparte", () => {
    const rows = [
      row({}),
      row({ total_ms: 400_000, stages_ms: { typecheck: 70_000, build: 200_000, test: 130_000 }, lock_wait_ms: 30_000 }),
      row({ ok: false, failed_stage: "typecheck", total_ms: 5_000, stages_ms: { typecheck: 5_000 }, vitest: undefined }),
      row({ ok: false, failed_stage: "lock", total_ms: 120_000, stages_ms: {}, lock_wait_ms: 120_000, vitest: undefined }),
    ];
    const s = summarizeRuns(rows);
    expect(s).toMatchObject({ runs: 4, ran: 3, green: 2, red: 1, queueFull: 1, failedByStage: { typecheck: 1 }, waitedOver1s: 2 });
    expect(s.totalMs).toEqual({ n: 2, p50: 300_000, p90: 400_000, max: 400_000 });
    expect(s.stagesMs.build).toEqual({ n: 2, p50: 140_000, p90: 200_000, max: 200_000 });
    expect(s.stagesMs.typecheck.max).toBe(70_000);
    expect(s.vitestProjectsSpanMs.db.p50).toBe(80_000);
    expect(s.vitestProjectsSumMs.unit.n).toBe(2);
  });

  it("filtra por ventana [since, until)", () => {
    const rows = [row({ ts: "2027-01-01T00:00:00Z" }), row({ ts: "2027-01-05T00:00:00Z" }), row({ ts: "2027-01-09T00:00:00Z" })];
    expect(summarizeRuns(rows, { since: "2027-01-02", until: "2027-01-09" }).runs).toBe(1);
  });

  it("sin filas no inventa números", () => {
    const s = summarizeRuns([]);
    expect(s.runs).toBe(0);
    expect(s.totalMs).toEqual({ n: 0, p50: null, p90: null, max: null });
    expect(s.stagesMs).toEqual({});
  });
});

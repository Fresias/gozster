import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
// @ts-expect-error - mjs module
import { consolidateLessons, calculateDebt, analyzeFrictionAndPropose, markLessonsProcessed, readJsonLines, PROBLEM_KEY_REGEX, normalizeForDedup, readNegativeMemory, rejectCandidate } from "../core/scripts/harness-propose.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..");
const repoRoot = path.resolve(kitDir, "..");
const proposeScript = path.join(kitDir, "core", "scripts", "harness-propose.mjs");

describe("Harness² Proposer & Debt Controller (harness-propose)", () => {
  let tmpRepo: string;

  beforeEach(() => {
    tmpRepo = mkdtempSync(path.join(tmpdir(), "harness-propose-test-"));
    mkdirSync(path.join(tmpRepo, "harness", "experience"), { recursive: true });

    // Seed baseline experience_library.jsonl
    const baseline = [
      { id: "exp-base-1", task: "GOZS-100", lesson: "Baseline verified fact", verified: true, processed_by_proposer: true },
    ];
    writeFileSync(
      path.join(tmpRepo, "harness", "experience_library.jsonl"),
      baseline.map((e) => JSON.stringify(e)).join("\n") + "\n",
      "utf8"
    );
  });

  afterEach(() => {
    if (existsSync(tmpRepo)) {
      rmSync(tmpRepo, { recursive: true, force: true });
    }
  });

  it("GIVEN lecciones en harness/experience/*.jsonl WHEN se consolida THEN se sincronizan en experience_library.jsonl", () => {
    const l1 = { id: "exp-201", task: "GOZS-201", lesson: "Error en shell quoting en comandos gh api", tags: ["gh", "cli"] };
    const l2 = { id: "exp-202", task: "GOZS-202", lesson: "Falla por RLS en tabla alumnos", tags: ["db", "rls"] };

    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-201.jsonl"), JSON.stringify(l1) + "\n", "utf8");
    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-202.jsonl"), JSON.stringify(l2) + "\n", "utf8");

    const res = consolidateLessons(tmpRepo);
    expect(res.added).toBe(2);
    expect(res.total).toBe(3);

    const lib = readJsonLines(path.join(tmpRepo, "harness", "experience_library.jsonl"));
    expect(lib.length).toBe(3);
    const addedItem = lib.find((e: any) => e.task === "GOZS-201");
    expect(addedItem?.processed_by_proposer).toBe(false);

    // Idempotencia: segunda llamada no duplica
    const res2 = consolidateLessons(tmpRepo);
    expect(res2.added).toBe(0);
    expect(res2.total).toBe(3);
  });

  it("GIVEN lecciones sin procesar WHEN calculateDebt THEN reporta la deuda y deudaExcedida según umbral", () => {
    for (let i = 1; i <= 6; i++) {
      const item = { id: `exp-debt-${i}`, task: `GOZS-30${i}`, lesson: `Lección ${i}` };
      writeFileSync(path.join(tmpRepo, "harness", "experience", `GOZS-30${i}.jsonl`), JSON.stringify(item) + "\n", "utf8");
    }

    const debtThreshold5 = calculateDebt(tmpRepo, 5);
    expect(debtThreshold5.unprocessed).toBe(6);
    expect(debtThreshold5.debtExceeded).toBe(true);

    const debtThreshold10 = calculateDebt(tmpRepo, 10);
    expect(debtThreshold10.debtExceeded).toBe(false);
  });

  it("GIVEN deuda excedida WHEN se ejecuta CLI --check-debt THEN sale con código 1; con deuda <= umbral sale con 0", () => {
    for (let i = 1; i <= 6; i++) {
      const item = { id: `exp-cli-${i}`, task: `GOZS-40${i}`, lesson: `Fricción ${i}` };
      writeFileSync(path.join(tmpRepo, "harness", "experience", `GOZS-40${i}.jsonl`), JSON.stringify(item) + "\n", "utf8");
    }

    // Falla con límite 5
    expect(() => {
      execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--check-debt", "--max-debt", "5"], {
        stdio: "pipe",
      });
    }).toThrow();

    // Pasa con límite 10
    const out = execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--check-debt", "--max-debt", "10"], {
      encoding: "utf8",
    });
    expect(out).toContain("sin procesar: 6 (límite: 10)");
  });

  it("GIVEN fixture con lecciones sin procesar WHEN --check-debt o --post-merge THEN pureza estricta sin escrituras en harness/", () => {
    const libPath = path.join(tmpRepo, "harness", "experience_library.jsonl");
    const shaBefore = createHash("sha256").update(readFileSync(libPath)).digest("hex");
    const harnessFilesBefore = readdirSync(path.join(tmpRepo, "harness")).sort();

    for (let i = 1; i <= 6; i++) {
      const item = { id: `exp-pure-${i}`, task: `GOZS-80${i}`, lesson: `Fricción pura ${i}` };
      writeFileSync(path.join(tmpRepo, "harness", "experience", `GOZS-80${i}.jsonl`), JSON.stringify(item) + "\n", "utf8");
    }

    // 1. Con >5 lecciones sin procesar, --check-debt sale con 1, sha256 idéntico, no crea archivos en harness/
    let checkErr: any = null;
    try {
      execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--check-debt", "--max-debt", "5"], {
        encoding: "utf8",
        stdio: "pipe",
      });
    } catch (e: any) {
      checkErr = e;
    }

    expect(checkErr).not.toBeNull();
    expect(checkErr.status).toBe(1);
    const errOutput = (checkErr.stderr?.toString() || "") + (checkErr.stdout?.toString() || "");
    expect(errOutput).toContain("harness-debt-consolidacion");
    expect(errOutput).not.toContain("--generate");

    const shaAfterCheck = createHash("sha256").update(readFileSync(libPath)).digest("hex");
    expect(shaAfterCheck).toBe(shaBefore);
    expect(readdirSync(path.join(tmpRepo, "harness")).sort()).toEqual(harnessFilesBefore);

    // 2. Con 5 o menos (maxDebt 10), sale con 0 sin escrituras en harness/
    const okOut = execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--check-debt", "--max-debt", "10"], {
      encoding: "utf8",
      stdio: "pipe",
    });
    expect(okOut).toContain("sin procesar: 6 (límite: 10)");
    const shaAfterOk = createHash("sha256").update(readFileSync(libPath)).digest("hex");
    expect(shaAfterOk).toBe(shaBefore);
    expect(readdirSync(path.join(tmpRepo, "harness")).sort()).toEqual(harnessFilesBefore);

    // 3. --post-merge no modifica harness/experience_library.jsonl
    execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--post-merge"], {
      encoding: "utf8",
      stdio: "pipe",
    });
    const shaAfterPostMerge = createHash("sha256").update(readFileSync(libPath)).digest("hex");
    expect(shaAfterPostMerge).toBe(shaBefore);
    expect(readdirSync(path.join(tmpRepo, "harness")).sort()).toEqual(harnessFilesBefore);
  });

  it("GIVEN lecciones con patrones de fricción WHEN analyzeFrictionAndPropose THEN genera candidatos conformes al contrato", () => {
    const l1 = { id: "exp-gh", task: "GOZS-501", lesson: "Bypass en comando gh api por flags ambiguos", tags: ["cli"] };
    const l2 = { id: "exp-db", task: "GOZS-502", lesson: "Violación append-only en migrations de supabase", tags: ["db"] };
    const l3 = { id: "exp-mem", task: "GOZS-503", lesson: "Path traversal desde la ruta de memoria", tags: ["guard"] };

    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-501.jsonl"), JSON.stringify(l1) + "\n", "utf8");
    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-502.jsonl"), JSON.stringify(l2) + "\n", "utf8");
    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-503.jsonl"), JSON.stringify(l3) + "\n", "utf8");

    const { candidates, unanalyzedCount } = analyzeFrictionAndPropose(tmpRepo);
    expect(unanalyzedCount).toBe(3);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    expect(candidates.length).toBeLessThanOrEqual(3);

    for (const c of candidates) {
      expect(c.candidate_id).toMatch(/^c\d+-/);
      expect(["system_prompt", "guardrails", "memory", "tool_guidance", "subagents", "skills", "scripts", "plugins"]).toContain(
        c.target_component
      );
      expect(c.file.startsWith("harness/")).toBe(true);
      expect(["append", "replace"]).toContain(c.action);
      expect(c.rationale.length).toBeGreaterThan(10);
      expect(c.content.length).toBeGreaterThan(5);

      // Invariante inviolable: nunca tocar core/guard/ o archivos del hard core
      expect(c.file.includes("core/guard")).toBe(false);
      expect(c.file.includes("guard.sh")).toBe(false);
    }
  });

  it("GIVEN tareas procesadas WHEN markLessonsProcessed THEN actualiza processed_by_proposer: true", () => {
    const l1 = { id: "exp-mark-1", task: "GOZS-601", lesson: "Lección a marcar" };
    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-601.jsonl"), JSON.stringify(l1) + "\n", "utf8");

    consolidateLessons(tmpRepo);
    let debt = calculateDebt(tmpRepo, 5);
    expect(debt.unprocessed).toBe(1);

    markLessonsProcessed(tmpRepo, ["GOZS-601"]);
    debt = calculateDebt(tmpRepo, 5);
    expect(debt.unprocessed).toBe(0);
  });

  it("GIVEN CLI con --generate y --json WHEN se ejecuta THEN escribe .harness/candidates.json y emite JSON válido", () => {
    const l1 = { id: "exp-gen-1", task: "GOZS-701", lesson: "Error en shell quoting en comandos gh api" };
    writeFileSync(path.join(tmpRepo, "harness", "experience", "GOZS-701.jsonl"), JSON.stringify(l1) + "\n", "utf8");

    const stdout = execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--generate", "--json"], {
      encoding: "utf8",
    });

    const parsed = JSON.parse(stdout);
    expect(parsed.candidates).toBeDefined();
    expect(parsed.candidates.length).toBeGreaterThan(0);
    expect(existsSync(parsed.candidatesFile)).toBe(true);
  });

  it("GIVEN 1 lección normal y 1 línea caveat WHEN calculateDebt y consolidateLessons THEN devuelve unprocessed: 1 sin null y excluye caveat de experience_library.jsonl", () => {
    const validLesson = { id: "exp-901-1", task: "GOZS-901", lesson: "Lección válida de prueba sin caveat" };
    const caveatNote = { caveat: "registro PPC escrito a mano; no proviene de harness-compose (auditoría 14-nov)" };
    const emptyLesson = { id: "exp-901-empty", task: "GOZS-901", lesson: "   " };

    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-901.jsonl"),
      [validLesson, caveatNote, emptyLesson].map((e) => JSON.stringify(e)).join("\n") + "\n",
      "utf8"
    );

    const debt = calculateDebt(tmpRepo, 5);
    expect(debt.unprocessed).toBe(1);
    expect(debt.unanalyzedTasks).toEqual(["GOZS-901"]);
    expect(debt.unanalyzedTasks).not.toContain(null);
    expect(debt.unanalyzedTasks).not.toContain(undefined);

    const consolidated = consolidateLessons(tmpRepo, { write: true });
    expect(consolidated.added).toBe(1);
    expect(consolidated.total).toBe(2);

    const lib = readJsonLines(path.join(tmpRepo, "harness", "experience_library.jsonl"));
    expect(lib.length).toBe(2);
    expect(lib.some((e: any) => "caveat" in e && !e.lesson)).toBe(false);
    expect(lib.every((e: any) => typeof e.lesson === "string" && e.lesson.trim().length > 0)).toBe(true);
  });

  it("GIVEN rechazos en harness/experience/negative/ y rechazos con outcome: rejected WHEN calculateDebt THEN no cuenta rechazos", () => {
    mkdirSync(path.join(tmpRepo, "harness", "experience", "negative"), { recursive: true });
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "negative", "GOZS-910.jsonl"),
      JSON.stringify({
        id: "neg-1",
        task: "GOZS-910",
        outcome: "rejected",
        rejected_by: "contrast",
        problem_key: "cli.gh-api-quoting",
        ppc: { promoted: false },
      }) + "\n",
      "utf8",
    );
    // Defensa en profundidad: incluso un rechazo inyectado en experience/<ISSUE>.jsonl con campo lesson no suma deuda
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-911.jsonl"),
      JSON.stringify({
        id: "neg-inline",
        task: "GOZS-911",
        outcome: "rejected",
        lesson: "No debería contarse en deuda",
      }) + "\n",
      "utf8",
    );

    const debt = calculateDebt(tmpRepo, 5);
    expect(debt.unprocessed).toBe(0);
    expect(debt.debtExceeded).toBe(false);
    expect(debt.unanalyzedTasks).toEqual([]);
  });

  it("GIVEN unanalyzed.length === 0 WHEN analyzeFrictionAndPropose THEN devuelve 0 candidatos sin fallback slice(-10)", () => {
    const res = analyzeFrictionAndPropose(tmpRepo);
    expect(res.unanalyzedCount).toBe(0);
    expect(res.candidates).toEqual([]);
    expect(res.analyzedTasks).toEqual([]);
  });

  it("GIVEN patrones de fricción WHEN analyzeFrictionAndPropose THEN cada candidato incluye problem_key determinista válido y predicted_outcome", () => {
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-920.jsonl"),
      [
        { id: "e1", task: "GOZS-920", lesson: "Error de quoting en gh api" },
        { id: "e2", task: "GOZS-920", lesson: "Violación append-only en migration" },
        { id: "e3", task: "GOZS-920", lesson: "Path traversal en memoria" },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n") + "\n",
      "utf8",
    );

    const { candidates } = analyzeFrictionAndPropose(tmpRepo);
    expect(candidates.length).toBe(3);
    for (const c of candidates) {
      expect(typeof c.problem_key).toBe("string");
      expect(PROBLEM_KEY_REGEX.test(c.problem_key)).toBe(true);
      expect(typeof c.predicted_outcome).toBe("string");
      expect(c.predicted_outcome.length).toBeGreaterThan(10);
    }
  });

  it("GIVEN --reject vía CLI WHEN se ejecuta THEN guarda en negative/<ISSUE>.jsonl con rejected_by: operator sin lesson y omite el problem_key en futuras propuestas", () => {
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-930.jsonl"),
      JSON.stringify({ id: "e-cli", task: "GOZS-930", lesson: "Fricción de quoting en gh api" }) + "\n",
      "utf8",
    );

    // Antes del rechazo propone cli.gh-api-quoting
    const before = analyzeFrictionAndPropose(tmpRepo);
    expect(before.candidates.map((c: any) => c.problem_key)).toContain("cli.gh-api-quoting");

    // Ejecutar --reject por CLI
    const stdout = execFileSync(
      process.execPath,
      [
        proposeScript,
        "--workdir",
        tmpRepo,
        "--reject",
        "c1-tool_guidance",
        "--reason",
        "Ya cubierto por regla de guard",
        "--issue",
        "GOZS-930",
        "--problem-key",
        "cli.gh-api-quoting",
        "--json",
      ],
      { encoding: "utf8" },
    );
    const rejRes = JSON.parse(stdout);
    expect(rejRes.entry.outcome).toBe("rejected");
    expect(rejRes.entry.rejected_by).toBe("operator");
    expect("lesson" in rejRes.entry).toBe(false);
    expect(rejRes.entry.problem_key).toBe("cli.gh-api-quoting");
    expect(rejRes.entry.observed_outcome).toBe("Ya cubierto por regla de guard");
    expect(rejRes.entry.ppc.promoted).toBe(false);

    const negFile = path.join(tmpRepo, "harness", "experience", "negative", "GOZS-930.jsonl");
    expect(existsSync(negFile)).toBe(true);
    expect(readNegativeMemory(tmpRepo).length).toBe(1);

    // Después del rechazo global, el proposer devuelve 0 candidatos (sin fallback falso)
    const after = analyzeFrictionAndPropose(tmpRepo);
    expect(after.candidates).toEqual([]);
  });

  it("GIVEN rechazo negativo acotado a un model/runtime WHEN analyzeFrictionAndPropose THEN omite para ese model/runtime pero permite otro", () => {
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-935.jsonl"),
      JSON.stringify({ id: "e-scope", task: "GOZS-935", lesson: "Error de quoting en gh api" }) + "\n",
      "utf8",
    );

    rejectCandidate(tmpRepo, {
      candidateId: "c1-tool_guidance",
      reason: "Sin mejora en Gemini/AGY",
      issue: "GOZS-935",
      problemKey: "cli.gh-api-quoting",
      model: "gemini-2.5-pro",
      runtime: "antigravity",
    });

    const sameScope = analyzeFrictionAndPropose(tmpRepo, 3, {
      model: "gemini-2.5-pro",
      runtime: "antigravity",
    });
    expect(sameScope.candidates).toEqual([]);

    const otherScope = analyzeFrictionAndPropose(tmpRepo, 3, {
      model: "claude-opus-4-6",
      runtime: "claude-code",
    });
    expect(otherScope.candidates.map((c: any) => c.problem_key)).toContain("cli.gh-api-quoting");
  });

  it("GIVEN un problem_key ya promovido por PPC WHEN analyzeFrictionAndPropose THEN lo omite; una lección sin PPC no lo suprime", () => {
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-940.jsonl"),
      JSON.stringify({
        id: "exp-ppc-promoted",
        task: "GOZS-940",
        lesson: "c1 vs baseline: 1 tests fail→pass",
        problem_key: "db.migrations-append-only",
        ppc: { winner_id: "c1", probe_passed: true, promoted: true },
      }) + "\n",
      "utf8",
    );
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-941.jsonl"),
      JSON.stringify({
        id: "exp-unprocessed-db",
        task: "GOZS-941",
        lesson: "Error append-only en migration de supabase",
        problem_key: "db.migrations-append-only",
      }) + "\n",
      "utf8",
    );

    const res = analyzeFrictionAndPropose(tmpRepo);
    expect(res.candidates).toEqual([]);
  });

  it("GIVEN candidatos ya presentes en guardrails.local.md o LongTermMEMORY.md (con distinto prefijo verified/puntuación) WHEN analyzeFrictionAndPropose THEN devuelve 0 duplicados", () => {
    expect(
      normalizeForDedup("- [verified 2026-11-09 | src: PPC] Las rutas de memoria son escribibles, ¡sí!"),
    ).toBe("las rutas de memoria son escribibles sí");

    writeFileSync(
      path.join(tmpRepo, "harness", "guardrails.local.md"),
      "# Local Guardrails\n\n- MIGRACIONES SQL: verificar idempotencia y RLS antes de sella el gate\n",
      "utf8",
    );
    writeFileSync(
      path.join(tmpRepo, "harness", "LongTermMEMORY.md"),
      "# LongTermMEMORY\n\n- [verified 2026-01-01 | src: PPC] Las rutas de memoria son escribibles pero rechazan estrictamente .. y %2e!\n",
      "utf8",
    );
    writeFileSync(
      path.join(tmpRepo, "harness", "experience", "GOZS-950.jsonl"),
      [
        { id: "e-dup-db", task: "GOZS-950", lesson: "Revisar migration append-only" },
        { id: "e-dup-mem", task: "GOZS-950", lesson: "Revisar fs.protected en memoria" },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n") + "\n",
      "utf8",
    );

    const res = analyzeFrictionAndPropose(tmpRepo);
    expect(res.candidates).toEqual([]);
  });

  it("GIVEN --reject sin --reason o con --problem-key inválido WHEN se ejecuta CLI THEN falla con exit != 0", () => {
    expect(() => {
      execFileSync(process.execPath, [proposeScript, "--workdir", tmpRepo, "--reject", "c1"], { stdio: "pipe" });
    }).toThrow();

    expect(() => {
      execFileSync(
        process.execPath,
        [proposeScript, "--workdir", tmpRepo, "--reject", "c1", "--reason", "motivo", "--problem-key", "INVALID_KEY"],
        { stdio: "pipe" },
      );
    }).toThrow();
  });

  it("harness-proposer.md exige problem_key, predicted_outcome y documenta --reject", () => {
    const proposerDoc = readFileSync(path.join(kitDir, "core", "subagents", "harness-proposer.md"), "utf8");
    expect(proposerDoc).toContain("problem_key");
    expect(proposerDoc).toContain("predicted_outcome");
    expect(proposerDoc).toContain("--reject");
  });
});

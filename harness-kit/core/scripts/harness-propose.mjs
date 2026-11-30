#!/usr/bin/env node
// Analyzes accumulated lessons, clusters friction and proposes PPC candidate mutations (Harness²).
//
// Usage:
//   node core/scripts/harness-propose.mjs [--consolidate] [--check-debt] [--generate] [--probe] [--json]

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const kitDir = path.resolve(here, "..", "..");

export const PROBLEM_KEY_REGEX = /^[a-z0-9][a-z0-9.-]{2,63}$/;

export function isValidProblemKey(key) {
  return typeof key === "string" && PROBLEM_KEY_REGEX.test(key);
}

/** Normalizes text for duplicate detection (strips [verified ... | src: ...], lowercases, removes punctuation). */
export function normalizeForDedup(text) {
  return String(text || "")
    .replace(/^\s*[-*•]\s*/gm, "")
    .replace(/\[verified\b[^\]]*\|\s*src:[^\]]*\]/gi, " ")
    .replace(/\[verified\b[^\]]*\]/gi, " ")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function parseArgs(args) {
  const opts = {
    workdir: process.cwd(),
    consolidate: false,
    checkDebt: false,
    generate: false,
    probe: false,
    postMerge: false,
    markProcessed: false,
    maxDebt: 5,
    output: "",
    json: false,
    reject: "",
    reason: "",
    issue: "",
    problemKey: "",
    predictedOutcome: "",
    model: "",
    runtime: "",
    candidates: "",
  };

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--workdir" || a === "-w") opts.workdir = path.resolve(args[++i]);
    else if (a.startsWith("--workdir=")) opts.workdir = path.resolve(a.slice("--workdir=".length));
    else if (a === "--consolidate") opts.consolidate = true;
    else if (a === "--check-debt") opts.checkDebt = true;
    else if (a === "--generate" || a === "-g") opts.generate = true;
    else if (a === "--probe" || a === "-p") opts.probe = true;
    else if (a === "--post-merge") opts.postMerge = true;
    else if (a === "--mark-processed") opts.markProcessed = true;
    else if (a === "--max-debt") opts.maxDebt = parseInt(args[++i], 10);
    else if (a.startsWith("--max-debt=")) opts.maxDebt = parseInt(a.slice("--max-debt=".length), 10);
    else if (a === "--output" || a === "-o") opts.output = args[++i];
    else if (a.startsWith("--output=")) opts.output = a.slice("--output=".length);
    else if (a === "--reject") opts.reject = args[++i] || "";
    else if (a.startsWith("--reject=")) opts.reject = a.slice("--reject=".length);
    else if (a === "--reason") opts.reason = args[++i] || "";
    else if (a.startsWith("--reason=")) opts.reason = a.slice("--reason=".length);
    else if (a === "--issue" || a === "--task") opts.issue = args[++i] || "";
    else if (a.startsWith("--issue=")) opts.issue = a.slice("--issue=".length);
    else if (a.startsWith("--task=")) opts.issue = a.slice("--task=".length);
    else if (a === "--problem-key") opts.problemKey = args[++i] || "";
    else if (a.startsWith("--problem-key=")) opts.problemKey = a.slice("--problem-key=".length);
    else if (a === "--predicted-outcome") opts.predictedOutcome = args[++i] || "";
    else if (a.startsWith("--predicted-outcome=")) opts.predictedOutcome = a.slice("--predicted-outcome=".length);
    else if (a === "--model") opts.model = args[++i] || "";
    else if (a.startsWith("--model=")) opts.model = a.slice("--model=".length);
    else if (a === "--runtime") opts.runtime = args[++i] || "";
    else if (a.startsWith("--runtime=")) opts.runtime = a.slice("--runtime=".length);
    else if (a === "--candidates") opts.candidates = args[++i] || "";
    else if (a.startsWith("--candidates=")) opts.candidates = a.slice("--candidates=".length);
    else if (a === "--json") opts.json = true;
    else if (a === "--help" || a === "-h") {
      process.stdout.write(`harness-propose — Automated PPC Proposer & Experience Analyzer (Harness²)

Options:
  --check-debt                 Audit lesson backlog debt against threshold (exit 1 if exceeded)
  --consolidate                Consolidate experience/*.jsonl into experience_library.jsonl
  --generate, -g               Analyze friction and generate candidates.json
  --probe, -p                  Pipe generated candidates to harness-probe.mjs
  --post-merge                 Post-merge CI hook: consolidate and trigger proposals if debt threshold reached
  --mark-processed             Mark analyzed lessons as processed_by_proposer in experience_library.jsonl
  --reject <candidate_id>      Record an operator rejection in harness/experience/negative/<ISSUE>.jsonl
  --reason <text>              Mandatory reason when using --reject
  --issue <PROJ-n>             Optional issue id for --reject (inferred from branch if omitted)
  --problem-key <key>          Deterministic problem_key (^[a-z0-9][a-z0-9.-]{2,63}$)
  --predicted-outcome <text>   Optional predicted outcome for --reject
  --model <name>               Optional model scope for --reject or dedup filtering
  --runtime <name>             Optional runtime scope for --reject or dedup filtering
  --candidates <file>          Optional candidates JSON file to enrich --reject metadata
  --max-debt <n>               Maximum unprocessed lessons before debt is exceeded (default: 5)
  --output, -o <file>          File to save candidate mutations (default: .harness/candidates.json)
  --workdir, -w <dir>          Repository root directory (default: cwd)
  --json                       Output structured JSON to stdout
`);
      process.exit(0);
    }
  }

  return opts;
}

/** Reads all JSON lines from a file */
export function readJsonLines(filePath) {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean);
}

/** Returns true only for non-rejected entries with a non-empty string lesson */
export function isValidLesson(item) {
  return item?.outcome !== "rejected" && typeof item?.lesson === "string" && item.lesson.trim().length > 0;
}

/** Reads all negative memory entries from harness/experience/negative/*.jsonl */
export function readNegativeMemory(workdir) {
  const negDir = path.join(workdir, "harness", "experience", "negative");
  if (!existsSync(negDir)) return [];
  const entries = [];
  for (const f of readdirSync(negDir).filter((n) => n.endsWith(".jsonl")).sort()) {
    entries.push(...readJsonLines(path.join(negDir, f)));
  }
  return entries;
}

function normScope(v) {
  return typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null;
}

function negativeMatchesScope(entry, targetModel, targetRuntime) {
  const em = normScope(entry?.model);
  const er = normScope(entry?.runtime);
  const tm = normScope(targetModel);
  const tr = normScope(targetRuntime);
  // Global rejection (no model/runtime specified) always applies
  if (!em && !er) return true;
  const modelOk = !em || !tm || em === tm;
  const runtimeOk = !er || !tr || er === tr;
  return modelOk && runtimeOk;
}

function collectExistingNormalizedTexts(workdir, extraFiles = []) {
  const relFiles = new Set([
    "harness/guardrails.local.md",
    "harness/LongTermMEMORY.md",
    "harness/tool_guidance.local.md",
    ...extraFiles.filter(Boolean),
  ]);
  const normLines = new Set();
  const normFullParts = [];
  for (const rel of relFiles) {
    const abs = path.join(workdir, rel);
    if (!existsSync(abs)) continue;
    const raw = readFileSync(abs, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      if (/^\s*#/.test(line)) continue;
      const n = normalizeForDedup(line);
      if (n) {
        normLines.add(n);
        normFullParts.push(n);
      }
    }
  }
  return { normLines, normFull: normFullParts.join("\n") };
}

function isDuplicateContent(content, existing, negativeEntries, targetModel, targetRuntime) {
  const candLines = String(content || "")
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .map((l) => normalizeForDedup(l))
    .filter(Boolean);
  if (candLines.length === 0) return false;

  const allInFiles = candLines.every(
    (cl) => existing.normLines.has(cl) || (cl.length >= 12 && existing.normFull.includes(cl)),
  );
  if (allInFiles) return true;

  const candFull = normalizeForDedup(content);
  if (candFull) {
    for (const neg of negativeEntries) {
      if (neg?.outcome !== "rejected") continue;
      if (!negativeMatchesScope(neg, targetModel, targetRuntime)) continue;
      if (typeof neg.content === "string" && neg.content.trim()) {
        if (normalizeForDedup(neg.content) === candFull) return true;
      }
    }
  }

  return false;
}

function inferIssueFromWorkdir(workdir) {
  try {
    const projectPath = path.join(workdir, "harness", "project.json");
    if (!existsSync(projectPath)) return "";
    const prefix = String(JSON.parse(readFileSync(projectPath, "utf8"))?.issue_prefix || "").trim();
    if (!prefix) return "";
    const branch = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: workdir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const m = branch.match(/^[a-z]+\/(\d+)-/);
    return m ? `${prefix}-${m[1]}` : "";
  } catch {
    return "";
  }
}

/** Records an operator rejection in harness/experience/negative/<ISSUE>.jsonl (without a `lesson` field). */
export function rejectCandidate(
  workdir,
  {
    candidateId,
    reason,
    issue = "",
    problemKey = "",
    predictedOutcome = "",
    model = null,
    runtime = null,
    candidatesFile = "",
  } = {},
) {
  const cid = String(candidateId || "").trim();
  if (!cid) throw new Error("--reject requires a non-empty <candidate_id>.");
  const obsReason = String(reason || "").trim();
  if (!obsReason) throw new Error("--reject requires a non-empty --reason \"<text>\".");

  // Enrich from candidates.json if present
  let matchedCandidate = null;
  const candPath = candidatesFile
    ? path.resolve(workdir, candidatesFile)
    : path.join(workdir, ".harness", "candidates.json");
  if (existsSync(candPath)) {
    try {
      const parsed = JSON.parse(readFileSync(candPath, "utf8"));
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      matchedCandidate = arr.find((c) => c && c.candidate_id === cid) || null;
    } catch {}
  }

  const resolvedProblemKey = String(problemKey || matchedCandidate?.problem_key || "").trim() || null;
  if (resolvedProblemKey !== null && !isValidProblemKey(resolvedProblemKey)) {
    throw new Error(`Invalid --problem-key "${resolvedProblemKey}" (must match ${PROBLEM_KEY_REGEX}).`);
  }

  let resolvedIssue = String(issue || "").trim();
  if (resolvedIssue && !/^[A-Z][A-Z0-9]*-\d+$/.test(resolvedIssue)) {
    throw new Error(`Invalid --issue "${resolvedIssue}" (expected <PREFIX>-<N>).`);
  }
  if (!resolvedIssue) {
    resolvedIssue = inferIssueFromWorkdir(workdir) || "unassigned";
  }

  const resolvedPredictedOutcome = String(predictedOutcome || matchedCandidate?.predicted_outcome || "").trim() || null;
  const resolvedModel = typeof model === "string" && model.trim() ? model.trim() : null;
  const resolvedRuntime = typeof runtime === "string" && runtime.trim() ? runtime.trim() : null;

  const negFile = path.join(workdir, "harness", "experience", "negative", `${resolvedIssue}.jsonl`);
  mkdirSync(path.dirname(negFile), { recursive: true });

  const entry = {
    id: `neg-${Date.now().toString(36)}`,
    timestamp: new Date().toISOString(),
    task: resolvedIssue,
    candidate_id: cid,
    outcome: "rejected",
    rejected_by: "operator",
    problem_key: resolvedProblemKey,
    predicted_outcome: resolvedPredictedOutcome,
    observed_outcome: obsReason,
    model: resolvedModel,
    runtime: resolvedRuntime,
    ...(matchedCandidate?.target_component ? { proposal: matchedCandidate.target_component } : {}),
    ...(matchedCandidate?.content ? { content: matchedCandidate.content } : {}),
    ppc: {
      winner_id: null,
      probe_passed: false,
      promoted: false,
    },
  };

  const currentNeg = existsSync(negFile) ? readFileSync(negFile, "utf8") : "";
  const sep = currentNeg.endsWith("\n") || !currentNeg ? "" : "\n";
  writeFileSync(negFile, currentNeg + sep + JSON.stringify(entry) + "\n", "utf8");

  return { entry, file: negFile };
}

/** Consolidates individual task lessons from harness/experience/*.jsonl into harness/experience_library.jsonl */
export function consolidateLessons(workdir, { write = true } = {}) {
  const expDir = path.join(workdir, "harness", "experience");
  const libFile = path.join(workdir, "harness", "experience_library.jsonl");

  const existingLib = readJsonLines(libFile);
  const seenIds = new Set(existingLib.filter(isValidLesson).map((e) => e.id || `${e.task}:${e.lesson}`));

  let modified = false;
  for (const item of existingLib) {
    if (item.processed_by_proposer === undefined) {
      if (item.id?.startsWith("fact-") || item.ppc || (item.verified && !item.task?.startsWith("GOZS-4"))) {
        item.processed_by_proposer = true;
        modified = true;
      }
    }
  }

  let added = 0;
  if (existsSync(expDir)) {
    const files = readdirSync(expDir).filter((f) => f.endsWith(".jsonl"));
    for (const file of files) {
      const items = readJsonLines(path.join(expDir, file));
      for (const item of items) {
        if (!isValidLesson(item)) continue;
        const key = item.id || `${item.task}:${item.lesson}`;
        if (!seenIds.has(key)) {
          seenIds.add(key);
          const entry = {
            ...item,
            processed_by_proposer: item.processed_by_proposer ?? (Boolean(item.ppc) || false),
          };
          existingLib.push(entry);
          added++;
        }
      }
    }
  }

  if (write && (added > 0 || modified)) {
    const content = existingLib.map((e) => JSON.stringify(e)).join("\n") + "\n";
    writeFileSync(libFile, content, "utf8");
  }

  return { total: existingLib.length, added, lessons: existingLib };
}

/** Calculates lesson debt: count of lessons not yet processed by the proposer */
export function calculateDebt(workdir, maxDebt = 5) {
  const { lessons } = consolidateLessons(workdir, { write: false });
  const unanalyzed = lessons.filter((l) => isValidLesson(l) && !l.processed_by_proposer && !l.ppc);

  return {
    total: lessons.length,
    unprocessed: unanalyzed.length,
    maxDebt,
    debtExceeded: unanalyzed.length > maxDebt,
    unanalyzedTasks: [...new Set(unanalyzed.map((l) => l.task))],
  };
}

/** Analyzes friction patterns across lessons and proposes candidates */
export function analyzeFrictionAndPropose(
  workdir,
  maxCandidates = 3,
  { write = false, model = null, runtime = null } = {},
) {
  const { lessons } = consolidateLessons(workdir, { write });
  const unanalyzed = lessons.filter((l) => isValidLesson(l) && !l.processed_by_proposer && !l.ppc);

  // No fallback to lessons.slice(-10): when there are 0 unanalyzed lessons, propose 0 candidates.
  if (unanalyzed.length === 0) {
    return {
      candidates: [],
      unanalyzedCount: 0,
      analyzedTasks: [],
    };
  }

  const targetModel = model ?? process.env.HARNESS_MODEL ?? null;
  const targetRuntime = runtime ?? process.env.HARNESS_RUNTIME ?? null;

  const negativeEntries = readNegativeMemory(workdir);
  const rejectedProblemKeys = new Set();
  for (const neg of negativeEntries) {
    if (neg?.outcome !== "rejected") continue;
    if (!negativeMatchesScope(neg, targetModel, targetRuntime)) continue;
    if (typeof neg.problem_key === "string" && neg.problem_key.trim()) {
      rejectedProblemKeys.add(neg.problem_key.trim());
    }
    if (Array.isArray(neg.problem_keys)) {
      for (const k of neg.problem_keys) {
        if (typeof k === "string" && k.trim()) rejectedProblemKeys.add(k.trim());
      }
    }
  }

  const promotedProblemKeys = new Set();
  for (const l of lessons) {
    if (l?.outcome === "rejected") continue;
    const isPromoted = (l?.ppc && l.ppc.probe_passed === true && l.ppc.promoted !== false) || l?.promoted === true;
    if (isPromoted && typeof l.problem_key === "string" && l.problem_key.trim()) {
      promotedProblemKeys.add(l.problem_key.trim());
    }
  }

  const patterns = [
    {
      id: "friction-tool-guidance-cli",
      problem_key: "cli.gh-api-quoting",
      predicted_outcome: "Reduce errores de quoting y verbo HTTP ambiguo en comandos gh api y shell.",
      component: "tool_guidance",
      file: "harness/tool_guidance.local.md",
      regex: /(gh api|powershell|backtick|encoding|bom|utf-8|traversal|quoting)/i,
      rationale: "Fricción recurrente detectada en llamadas CLI, sintaxis de shell y manejo de encoding en lecciones recientes.",
      content: "\n- En comandos `gh api`, especificar método explícito (-X GET / -X POST) y evitar flags ambiguos que alteren el verbo HTTP.\n",
    },
    {
      id: "friction-guardrails-db-safety",
      problem_key: "db.migrations-append-only",
      predicted_outcome: "Previene violaciones append-only y omisiones de idempotencia o RLS en migraciones SQL.",
      component: "guardrails",
      file: "harness/guardrails.local.md",
      regex: /(append-only|migration|supabase|rls|db\.append-only)/i,
      rationale: "Refuerzo operacional de integridad en migraciones append-only y políticas RLS explicitadas en lecciones previas.",
      content: "\n- Migraciones SQL: verificar idempotencia y RLS antes de sella el gate.\n",
    },
    {
      id: "friction-memory-patterns",
      problem_key: "memory.path-traversal",
      predicted_outcome: "Evita regresiones de path traversal (.. y %2e) sobre rutas de memoria escribibles.",
      component: "memory",
      file: "harness/LongTermMEMORY.md",
      regex: /(memoria|memory|path traversal|fs\.protected)/i,
      rationale: "Registro de hechos verificados para evitar regresiones de path traversal y restricciones de sandbox.",
      content: `\n- [verified ${new Date().toISOString().slice(0, 10)} | src: harness-propose] Las rutas de memoria son escribibles pero rechazan estrictamente .. y %2e.\n`,
    },
  ];

  const existingTexts = collectExistingNormalizedTexts(
    workdir,
    patterns.map((p) => p.file),
  );

  const shouldSkipCandidate = (cand) => {
    if (cand.problem_key && (rejectedProblemKeys.has(cand.problem_key) || promotedProblemKeys.has(cand.problem_key))) {
      return true;
    }
    if (isDuplicateContent(cand.content, existingTexts, negativeEntries, targetModel, targetRuntime)) {
      return true;
    }
    return false;
  };

  const matched = [];
  let anyPatternHit = false;
  for (const p of patterns) {
    const hits = unanalyzed.filter((l) => p.regex.test(l.lesson || "") || (l.tags || []).some((t) => p.regex.test(t)));
    if (hits.length > 0) {
      anyPatternHit = true;
      const cand = {
        candidate_id: `c${matched.length + 1}-${p.component}`,
        problem_key: p.problem_key,
        predicted_outcome: p.predicted_outcome,
        target_component: p.component,
        file: p.file,
        rationale: `${p.rationale} (Detectado en ${hits.length} lección/es: ${hits.slice(0, 3).map((h) => h.task).join(", ")})`,
        action: "append",
        content: p.content,
      };
      if (!shouldSkipCandidate(cand)) {
        matched.push(cand);
        if (matched.length >= maxCandidates) break;
      }
    }
  }

  // Fallback solo si hubo lecciones nuevas pero ningún cluster específico hizo match (y tampoco está duplicado/rechazado)
  if (!anyPatternHit && matched.length === 0) {
    const fallbackCand = {
      candidate_id: "c1-tool-guidance-review",
      problem_key: "tool-guidance.bounded-reads",
      predicted_outcome: "Reduce lecturas no acotadas y consumo de contexto al inspeccionar archivos extensos.",
      target_component: "tool_guidance",
      file: "harness/tool_guidance.local.md",
      rationale: "Optimización preventiva de inspección quirúrgica para reducir consumo de contexto.",
      action: "append",
      content: "\n- Limitar inspección previa a rangos acotados (StartLine/EndLine <= 300) y evitar comandos cat no acotados.\n",
    };
    if (!shouldSkipCandidate(fallbackCand)) {
      matched.push(fallbackCand);
    }
  }

  return {
    candidates: matched,
    unanalyzedCount: unanalyzed.length,
    analyzedTasks: [...new Set(unanalyzed.map((l) => l.task))],
  };
}

/** Mark lessons as processed by proposer */
export function markLessonsProcessed(workdir, tasks = []) {
  const libFile = path.join(workdir, "harness", "experience_library.jsonl");
  const lessons = readJsonLines(libFile);
  const taskSet = new Set(tasks);

  let updated = 0;
  for (const l of lessons) {
    if (taskSet.size === 0 || taskSet.has(l.task)) {
      if (!l.processed_by_proposer) {
        l.processed_by_proposer = true;
        updated++;
      }
    }
  }

  if (updated > 0) {
    writeFileSync(libFile, lessons.map((e) => JSON.stringify(e)).join("\n") + "\n", "utf8");
  }

  return { updated };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));

  // 0. Rechazo explícito por operador (memoria negativa)
  if (opts.reject) {
    try {
      const res = rejectCandidate(opts.workdir, {
        candidateId: opts.reject,
        reason: opts.reason,
        issue: opts.issue,
        problemKey: opts.problemKey,
        predictedOutcome: opts.predictedOutcome,
        model: opts.model || null,
        runtime: opts.runtime || null,
        candidatesFile: opts.candidates,
      });
      if (opts.json) {
        process.stdout.write(JSON.stringify(res, null, 2) + "\n");
      } else {
        process.stdout.write(
          `[harness-propose REJECTED] Candidate "${res.entry.candidate_id}" recorded in ${res.file} (problem_key: ${res.entry.problem_key || "none"})\n`,
        );
      }
      process.exit(0);
    } catch (err) {
      process.stderr.write(`[harness-propose ERROR] ${err.message}\n`);
      process.exit(1);
    }
  }

  // 1. Chequeo de Deuda (Candado de Gate)
  if (opts.checkDebt) {
    const debt = calculateDebt(opts.workdir, opts.maxDebt);
    if (opts.json) {
      process.stdout.write(JSON.stringify(debt, null, 2) + "\n");
    } else {
      process.stdout.write(`[harness-propose] Lecciones totales: ${debt.total}, sin procesar: ${debt.unprocessed} (límite: ${debt.maxDebt})\n`);
    }
    if (debt.debtExceeded) {
      process.stderr.write(`[harness-propose ERROR] Deuda de arnés excedida: ${debt.unprocessed} lecciones sin procesar (${debt.unanalyzedTasks.join(", ")}). Abrir un PR chore/<#>-harness-debt-consolidacion con etiqueta harness-authorized (PM).\n`);
      process.exit(1);
    }
    process.exit(0);
  }

  // 2. Consolidación explícita
  if (opts.consolidate) {
    const res = consolidateLessons(opts.workdir, { write: true });
    if (opts.json) process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    else process.stdout.write(`[harness-propose] Consolidación completada: ${res.added} lecciones agregadas, ${res.total} en total.\n`);
    process.exit(0);
  }

  // 3. Post-merge hook
  if (opts.postMerge) {
    const debt = calculateDebt(opts.workdir, opts.maxDebt);
    process.stdout.write(`[harness-propose post-merge] Lecciones sin procesar: ${debt.unprocessed}/${debt.maxDebt}\n`);
    if (debt.unprocessed >= 3) {
      process.stdout.write(`[harness-propose post-merge] Umbral alcanzado. Generando candidatos...\n`);
      const { candidates } = analyzeFrictionAndPropose(opts.workdir, 3, {
        write: false,
        model: opts.model || null,
        runtime: opts.runtime || null,
      });
      const outPath = path.join(opts.workdir, ".harness", "candidates.json");
      mkdirSync(path.dirname(outPath), { recursive: true });
      writeFileSync(outPath, JSON.stringify(candidates, null, 2), "utf8");
      process.stdout.write(`[harness-propose post-merge] ${candidates.length} candidato(s) guardados en ${outPath}.\n`);
    }
    process.exit(0);
  }

  // 4. Modo Generación (por defecto si no se especifican otros modos)
  const analysis = analyzeFrictionAndPropose(opts.workdir, 3, {
    write: false,
    model: opts.model || null,
    runtime: opts.runtime || null,
  });
  const outPath = opts.output || path.join(opts.workdir, ".harness", "candidates.json");

  mkdirSync(path.dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(analysis.candidates, null, 2), "utf8");

  if (opts.json) {
    process.stdout.write(JSON.stringify({ ...analysis, candidatesFile: outPath }, null, 2) + "\n");
  } else {
    process.stdout.write(`[harness-propose] Generados ${analysis.candidates.length} candidato(s) en ${outPath} a partir de ${analysis.analyzedTasks.length} tareas analizadas.\n`);
  }

  // Marcar lecciones analizadas como procesadas si se solicitó explícitamente
  if (opts.markProcessed) {
    const markRes = markLessonsProcessed(opts.workdir, analysis.analyzedTasks);
    if (!opts.json) {
      process.stdout.write(`[harness-propose] Marcadas ${markRes.updated} lección(es) como procesadas.\n`);
    }
  }

  // 5. Encadenamiento opcional con Probe
  if (opts.probe) {
    process.stdout.write(`[harness-propose] Encadenando con harness-probe.mjs...\n`);
    const probeScript = path.join(kitDir, "core", "scripts", "harness-probe.mjs");
    const probeRes = spawnSync(process.execPath, [probeScript, "--batch", outPath, "--json"], {
      cwd: opts.workdir,
      encoding: "utf8",
    });

    if (probeRes.status === 0) {
      process.stdout.write(`[harness-propose probe OK] Probe ejecutado exitosamente.\n`);
      process.stdout.write(probeRes.stdout);
      // Marcar lecciones analizadas como procesadas
      markLessonsProcessed(opts.workdir, analysis.analyzedTasks);
    } else {
      process.stderr.write(`[harness-propose probe FALLIDO] ${probeRes.stderr || probeRes.stdout}\n`);
      process.exit(probeRes.status || 1);
    }
  }

  process.exit(0);
}

// Direct execution
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main();
}

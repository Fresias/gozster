#!/usr/bin/env node
// L-003B: suma el consumo de tokens de los planes (Claude Max, Gemini) a un deep-dive.json
// para que `--targets` lo compare como una métrica más (`planUsage.*`).
//
// Uso:
//   node docs/harness-library/scripts/plan-usage.mjs <deep-dive.json> --since <ISO> [--until <ISO>]
//     [--compare <deep-dive baseline> --targets <targets.json>] <usage.json>...
//
// Cada <usage.json> es la salida de `multica runtime usage <runtime-id> --days N --output json`,
// un archivo por runtime (dos archivos del mismo runtime se suman).
// Multica da tokens por día: los días que la ventana cubre en parte se prorratean por horas.
// Con --compare, recalcula la comparación con el planUsage ya cargado: `harness-telemetry --compare`
// rearma el reporte desde la telemetría y no ve lo que agrega este script.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { compareDeepReports, formatComparisonMarkdown } from "../../../harness-kit/core/lib/telemetry-deep.mjs";

const PROVIDER_RUNTIME = { claude: "claude-code", antigravity: "antigravity" };
const DAY_MS = 86_400_000;

/** planUsage de una ventana [since, until) a partir de las filas diarias de `multica runtime usage`. */
export function computePlanUsage(deep, usageRows, { since, until }) {
  const byRuntime = {};
  for (const row of usageRows) {
    const runtime = PROVIDER_RUNTIME[row.provider] ?? row.provider;
    const dayStart = Date.parse(`${row.date}T00:00:00Z`);
    const overlap = Math.min(until, dayStart + DAY_MS) - Math.max(since, dayStart);
    if (overlap <= 0) continue;
    const r = (byRuntime[runtime] ??= { outputTokens: 0, cacheReadTokens: 0 });
    r.outputTokens += (row.output_tokens ?? 0) * (overlap / DAY_MS);
    r.cacheReadTokens += (row.cache_read_tokens ?? 0) * (overlap / DAY_MS);
  }

  const totalOutput = Object.values(byRuntime).reduce((s, r) => s + r.outputTokens, 0);
  const planUsage = { window: { since: new Date(since).toISOString(), until: new Date(until).toISOString() } };
  for (const [runtime, r] of Object.entries(byRuntime)) {
    const sessions = deep.sessions?.[runtime]?.sessions ?? 0;
    planUsage[runtime] = {
      outputTokens: Math.round(r.outputTokens),
      cacheReadTokens: Math.round(r.cacheReadTokens),
      sessions,
      outputTokensPerSession: sessions ? Math.round(r.outputTokens / sessions) : null,
      sharePct: totalOutput ? Math.round((r.outputTokens / totalOutput) * 1000) / 10 : null,
    };
  }
  const allSessions = deep.sessions?.["(todas)"]?.sessions ?? 0;
  planUsage["(todas)"] = {
    outputTokens: Math.round(totalOutput),
    sessions: allSessions,
    outputTokensPerSession: allSessions ? Math.round(totalOutput / allSessions) : null,
  };
  return planUsage;
}

/** CLI: escribe planUsage (y, con --compare, la comparación) en el deep-dive. Devuelve el código de salida. */
export function main(argv, { log = console.log, error = console.error } = {}) {
  const args = [...argv];
  const opt = (name) => {
    const i = args.indexOf(name);
    if (i < 0) return null;
    const v = args[i + 1];
    args.splice(i, 2);
    return v;
  };
  const since = Date.parse(opt("--since") ?? "");
  const untilArg = opt("--until");
  const until = untilArg ? Date.parse(untilArg) : Date.now();
  const comparePath = opt("--compare");
  const targetsPath = opt("--targets");
  const [deepPath, ...usageFiles] = args;
  if (!deepPath || usageFiles.length === 0 || Number.isNaN(since) || Number.isNaN(until) || (targetsPath && !comparePath)) {
    error("Uso: plan-usage.mjs <deep-dive.json> --since <ISO> [--until <ISO>] [--compare <baseline.json> --targets <targets.json>] <usage.json>...");
    return 1;
  }

  const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
  const deep = readJson(deepPath);
  const rows = usageFiles.flatMap((f) => readJson(f));
  deep.planUsage = computePlanUsage(deep, rows, { since, until });

  let markdown = "";
  if (comparePath) {
    deep.comparison = compareDeepReports(readJson(comparePath), deep, targetsPath ? readJson(targetsPath) : null);
    markdown = formatComparisonMarkdown(deep.comparison);
    // La tabla de cierre queda al lado del json (deep-dive.md es el de harness-telemetry, sin planUsage).
    const mdPath = path.join(path.dirname(deepPath), "deep-dive-comparison.md");
    writeFileSync(mdPath, `${markdown}\n`, "utf8");
  }

  writeFileSync(deepPath, JSON.stringify(deep, null, 2) + "\n");
  log(markdown || JSON.stringify(deep.planUsage, null, 2));
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}

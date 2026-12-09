#!/usr/bin/env node
// L-003B: suma el consumo de tokens de los planes (Claude Max, Gemini) a un deep-dive.json
// para que `--targets` lo compare como una métrica más (`planUsage.*`).
//
// Uso:
//   node docs/harness-library/scripts/plan-usage.mjs <deep-dive.json> --since <ISO> [--until <ISO>] <usage.json>...
//
// Cada <usage.json> es la salida de `multica runtime usage <runtime-id> --days N --output json`.
// Multica da tokens por día: los días que la ventana cubre en parte se prorratean por horas.
import { readFileSync, writeFileSync } from "node:fs";

const PROVIDER_RUNTIME = { claude: "claude-code", antigravity: "antigravity" };
const DAY_MS = 86_400_000;

const args = process.argv.slice(2);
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
const [deepPath, ...usageFiles] = args;
if (!deepPath || usageFiles.length === 0 || Number.isNaN(since) || Number.isNaN(until)) {
  console.error("Uso: plan-usage.mjs <deep-dive.json> --since <ISO> [--until <ISO>] <usage.json>...");
  process.exit(1);
}

const round = (n) => Math.round(n);
const deep = JSON.parse(readFileSync(deepPath, "utf8"));
const byRuntime = {};
for (const file of usageFiles) {
  for (const row of JSON.parse(readFileSync(file, "utf8"))) {
    const runtime = PROVIDER_RUNTIME[row.provider] ?? row.provider;
    const dayStart = Date.parse(`${row.date}T00:00:00Z`);
    const overlap = Math.min(until, dayStart + DAY_MS) - Math.max(since, dayStart);
    if (overlap <= 0) continue;
    const r = (byRuntime[runtime] ??= { outputTokens: 0, cacheReadTokens: 0 });
    r.outputTokens += (row.output_tokens ?? 0) * (overlap / DAY_MS);
    r.cacheReadTokens += (row.cache_read_tokens ?? 0) * (overlap / DAY_MS);
  }
}

const totalOutput = Object.values(byRuntime).reduce((s, r) => s + r.outputTokens, 0);
const planUsage = { window: { since: new Date(since).toISOString(), until: new Date(until).toISOString() } };
for (const [runtime, r] of Object.entries(byRuntime)) {
  const sessions = deep.sessions?.[runtime]?.sessions ?? 0;
  planUsage[runtime] = {
    outputTokens: round(r.outputTokens),
    cacheReadTokens: round(r.cacheReadTokens),
    sessions,
    outputTokensPerSession: sessions ? round(r.outputTokens / sessions) : null,
    sharePct: totalOutput ? Math.round((r.outputTokens / totalOutput) * 1000) / 10 : null,
  };
}
const allSessions = deep.sessions?.["(todas)"]?.sessions ?? 0;
planUsage["(todas)"] = {
  outputTokens: round(totalOutput),
  sessions: allSessions,
  outputTokensPerSession: allSessions ? round(totalOutput / allSessions) : null,
};

deep.planUsage = planUsage;
writeFileSync(deepPath, JSON.stringify(deep, null, 2) + "\n");
console.log(JSON.stringify(planUsage, null, 2));

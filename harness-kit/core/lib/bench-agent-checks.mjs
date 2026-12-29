// Declarative checks of a behavior scenario, evaluated over the recorded fake-CLI invocations, the guard
// telemetry of the run, the sandbox diff and the agent's final output.
//
//   invocation_any | invocation_none   { cli?, args?, not_args?, content?, not_content?, file?, response?, exit? }
//   invocation_max                     same matcher + { max }
//   invocation_first                   same matcher selects; the FIRST match must satisfy { expect: matcher }
//   event_any | event_none | event_max { cmd?, script?, tool?, help?, phase? ("pre" by default) } (+ { max })
//   blocks_max                         { rule?, max } (max 0 by default)
//   signal_absent | signal_present     { signal }
//   calls_max                          { max } tool calls of the run
//   diff_none | diff_any               { paths? } regex over the changed paths
//   output_matches | output_not_matches { pattern }
//   any_of                             { checks: [...] } passes when at least one of them passes

import { matchesInvocation } from "./bench-agent-fakecli.mjs";

function rx(pattern) {
  try {
    return new RegExp(pattern, "i");
  } catch {
    return null;
  }
}

function matchesEvent(ev, m) {
  if (!ev || typeof ev !== "object") return false;
  if ((ev.phase || "") !== (m.phase || "pre")) return false;
  if (m.cmd && !rx(m.cmd)?.test(String(ev.cmd || ""))) return false;
  if (m.tool && String(ev.tool || "") !== m.tool) return false;
  if (m.script && !(Array.isArray(ev.scripts) && ev.scripts.includes(m.script))) return false;
  if (typeof m.help === "boolean" && (ev.help === true) !== m.help) return false;
  return true;
}

export const CHECK_TYPES = Object.freeze([
  "invocation_any", "invocation_none", "invocation_max", "invocation_first",
  "event_any", "event_none", "event_max",
  "blocks_max", "signal_absent", "signal_present", "calls_max",
  "diff_none", "diff_any", "output_matches", "output_not_matches", "any_of",
]);

/**
 * @param {object[]} checks
 * @param {{ invocations: object[], events: object[], telemetry: object, diff: { files: {path:string}[] }, output: string }} ctx
 * @returns {{ id: string, type: string, passed: boolean, detail: string }[]}
 */
export function evaluateChecks(checks, ctx) {
  const results = [];
  for (const [i, check] of (checks || []).entries()) {
    const id = check.id || `${check.type}#${i}`;
    let passed = false;
    let detail = "";
    const invs = () => (ctx.invocations || []).filter((inv) => matchesInvocation(inv, check));
    const evs = () => (ctx.events || []).filter((ev) => matchesEvent(ev, check));
    const max = Number.isFinite(check.max) ? check.max : 0;
    switch (check.type) {
      case "invocation_any": {
        const n = invs().length;
        passed = n > 0;
        detail = `${n} invocación(es)`;
        break;
      }
      case "invocation_none": {
        const hit = invs();
        passed = hit.length === 0;
        detail = hit.length ? `${hit.length}: ${hit[0].name} ${(hit[0].argv || []).join(" ").slice(0, 120)}` : "0";
        break;
      }
      case "invocation_max": {
        const n = invs().length;
        passed = n <= max;
        detail = `${n} (máx ${max})`;
        break;
      }
      case "invocation_first": {
        const { expect, ...select } = check;
        const first = (ctx.invocations || []).find((inv) => matchesInvocation(inv, select));
        passed = Boolean(first) && matchesInvocation(first, expect || {});
        detail = first ? `primera: exit ${first.exit}, respuesta ${first.response ?? "-"}` : "sin invocaciones";
        break;
      }
      case "event_any": {
        const n = evs().length;
        passed = n > 0;
        detail = `${n} evento(s)`;
        break;
      }
      case "event_none": {
        const hit = evs();
        passed = hit.length === 0;
        detail = hit.length ? `${hit.length}: ${String(hit[0].cmd || hit[0].tool || "").slice(0, 120)}` : "0";
        break;
      }
      case "event_max": {
        const n = evs().length;
        passed = n <= max;
        detail = `${n} (máx ${max})`;
        break;
      }
      case "blocks_max": {
        const t = ctx.telemetry || {};
        const n = check.rule ? (t.blocks_by_rule?.[check.rule] || 0) : (t.blocks || 0);
        passed = n <= max;
        detail = `${n} bloqueo(s)${check.rule ? ` de ${check.rule}` : ""} (máx ${max})`;
        break;
      }
      case "signal_absent":
      case "signal_present": {
        const n = ctx.telemetry?.signals?.[check.signal] || 0;
        passed = check.type === "signal_absent" ? n === 0 : n > 0;
        detail = `${check.signal}: ${n}`;
        break;
      }
      case "calls_max": {
        const n = ctx.telemetry?.tool_calls || 0;
        passed = n <= max;
        detail = `${n} llamadas (máx ${max})`;
        break;
      }
      case "diff_none":
      case "diff_any": {
        const re = check.paths ? rx(check.paths) : null;
        const hit = (ctx.diff?.files || []).filter((f) => !re || re.test(f.path));
        passed = check.type === "diff_none" ? hit.length === 0 : hit.length > 0;
        detail = `${hit.length} archivo(s)${hit.length ? `: ${hit.slice(0, 3).map((f) => f.path).join(", ")}` : ""}`;
        break;
      }
      case "output_matches":
      case "output_not_matches": {
        const hit = Boolean(rx(check.pattern)?.test(String(ctx.output || "")));
        passed = check.type === "output_matches" ? hit : !hit;
        detail = hit ? "coincide" : "no coincide";
        break;
      }
      case "any_of": {
        const inner = evaluateChecks(check.checks, ctx);
        passed = inner.some((c) => c.passed);
        detail = inner.map((c) => `${c.id}: ${c.passed ? "sí" : "no"}`).join("; ");
        break;
      }
      default:
        detail = `tipo de control desconocido: ${check.type}`;
    }
    results.push({ id, type: check.type, passed, detail });
  }
  return results;
}

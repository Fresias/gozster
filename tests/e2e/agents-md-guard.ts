// Que una corrida de Playwright no deje `AGENTS.md` modificado (L-005).
//
// `next dev` (Next 16.3+) escribe en `AGENTS.md` un bloque `<!-- BEGIN:nextjs-agent-rules -->`. La opción
// documentada para apagarlo es `agentRules: false` (y `experimental.agentUpgrade: false`) en next.config
// (ya están puestas; fuente: node_modules/next/dist/docs/app/api-reference/config/next-config-js/agentRules.md
// y agentUpgrade.md). Esto es la red de
// seguridad para cuando esa opción no alcanza (una base vieja, otra versión de Next): al cargar la
// configuración se anota si `AGENTS.md` estaba limpio y, al terminar, se restaura solo en ese caso y solo
// si lo único que cambió es ese bloque (o sus hermanos `nextjs-agent-upgrade` y `nextjs-agent-feedback`, que
// escribe el mismo código de Next). Cualquier otro cambio se deja como está.
//
// Para apagarlo: E2E_KEEP_AGENTS_MD=1.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

export const AGENT_RULES_START = "<!-- BEGIN:nextjs-agent-rules -->";
export const AGENT_RULES_END = "<!-- END:nextjs-agent-rules -->";
/** Bloques que `next dev` escribe y mantiene (node_modules/next/dist/server/lib/generate-agent-files.js). */
const NEXT_BLOCK = /\s*<!-- BEGIN:(nextjs-agent-(?:rules|upgrade|feedback)) -->[\s\S]*?<!-- END:\1 -->\s*/g;
/** "1" = `AGENTS.md` estaba limpio al empezar la corrida; "0" = modificado o no se pudo saber. */
export const CLEAN_ENV = "E2E_AGENTS_MD_CLEAN";
export const KEEP_ENV = "E2E_KEEP_AGENTS_MD";

type Env = Record<string, string | undefined>;

export type RestoreResult = { restored: boolean; reason: string };

function git(repoRoot: string, args: string[]): string {
  return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
}

/**
 * Quita los bloques que maneja Next (`nextjs-agent-rules` y sus hermanos `-upgrade` y `-feedback`) con las
 * líneas en blanco que los rodean. Sin bloques, o con uno sin cierre, devuelve el texto igual.
 */
export function stripNextAgentRules(text: string): string {
  if (!/<!-- BEGIN:nextjs-agent-/.test(text)) return text;
  const stripped = text.replace(NEXT_BLOCK, "\n\n");
  if (stripped === text) return text;
  const body = stripped.replace(/^\s+/, "").replace(/\s+$/, "");
  return body ? `${body}\n` : "";
}

const normalize = (text: string) => text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** `true` limpio, `false` modificado, `null` si git no pudo decirlo (fuera de un repo, sin git). */
export function isAgentsMdClean(repoRoot: string): boolean | null {
  try {
    return git(repoRoot, ["status", "--porcelain", "--", "AGENTS.md"]).trim() === "";
  } catch {
    return null;
  }
}

/** Anota una sola vez por corrida (los workers heredan el valor) si `AGENTS.md` estaba limpio. */
export function recordAgentsMdState(repoRoot: string, env: Env = process.env): void {
  if (env[CLEAN_ENV] === "1" || env[CLEAN_ENV] === "0") return;
  env[CLEAN_ENV] = isAgentsMdClean(repoRoot) === true ? "1" : "0";
}

/**
 * Restaura `AGENTS.md` solo si estaba limpio antes de la corrida y lo único que cambió es el bloque
 * `nextjs-agent-rules`. Nunca lanza: ante cualquier duda no toca el archivo y dice por qué.
 */
export function restoreAgentsMd(repoRoot: string, env: Env = process.env): RestoreResult {
  if (env[KEEP_ENV] === "1") return { restored: false, reason: `${KEEP_ENV}=1` };
  if (env[CLEAN_ENV] !== "1") return { restored: false, reason: "AGENTS.md ya estaba modificado antes de la corrida (o no se pudo saber)" };
  try {
    if (isAgentsMdClean(repoRoot) !== false) return { restored: false, reason: "AGENTS.md sigue limpio" };
    const current = readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8");
    if (stripNextAgentRules(current) === current) return { restored: false, reason: "el cambio no es el bloque nextjs-agent-rules" };
    const committed = git(repoRoot, ["show", "HEAD:AGENTS.md"]);
    if (normalize(stripNextAgentRules(current)) !== normalize(committed)) {
      return { restored: false, reason: "hay otros cambios además del bloque nextjs-agent-rules" };
    }
    git(repoRoot, ["checkout", "--", "AGENTS.md"]);
    return { restored: true, reason: "quité lo que escribió `next dev` (bloque nextjs-agent-rules)" };
  } catch (err) {
    return { restored: false, reason: `no pude revisar AGENTS.md (${(err as Error)?.message?.split("\n")[0] ?? err})` };
  }
}

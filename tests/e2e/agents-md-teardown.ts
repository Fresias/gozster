// Teardown global de Playwright: deja `AGENTS.md` como estaba si `next dev` le agregó su bloque (ver agents-md-guard.ts).
import path from "node:path";
import { restoreAgentsMd } from "./agents-md-guard";

export default function globalTeardown(): void {
  const repoRoot = path.resolve(__dirname, "..", "..");
  const result = restoreAgentsMd(repoRoot);
  if (result.restored) console.log(`[e2e] AGENTS.md restaurado: ${result.reason}.`);
  else if (/otros cambios|no pude/.test(result.reason)) console.log(`[e2e] AGENTS.md quedó modificado y no lo toqué: ${result.reason}.`);
}

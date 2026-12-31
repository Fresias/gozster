import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  AGENT_RULES_END,
  AGENT_RULES_START,
  CLEAN_ENV,
  KEEP_ENV,
  isAgentsMdClean,
  recordAgentsMdState,
  restoreAgentsMd,
  stripNextAgentRules,
} from "../../tests/e2e/agents-md-guard";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const COMMITTED = "# Proyecto — Agentes\n\n- Regla uno.\n- Regla dos.\n";
// What `next dev` appends (node_modules/next/dist/server/lib/generate-agent-files.js).
const NEXT_BLOCK = `${AGENT_RULES_START}\n\n## This is NOT the Next.js you know\n\nThis version has breaking changes.\n\n${AGENT_RULES_END}\n`;

let repo = "";
const agentsPath = () => path.join(repo, "AGENTS.md");
const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const read = () => readFileSync(agentsPath(), "utf8");

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "e2e-agents-md-"));
  tempDirs.push(repo);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test Bot");
  git("config", "core.autocrlf", "false");
  writeFileSync(agentsPath(), COMMITTED);
  git("add", ".");
  git("commit", "-q", "-m", "init");
});

/** A Playwright run: record the state when the config loads, something writes AGENTS.md, then the global teardown. */
function runWith(before: (() => void) | null, during: () => void, extraEnv: Record<string, string> = {}) {
  const env: Record<string, string | undefined> = { ...extraEnv };
  before?.();
  recordAgentsMdState(repo, env);
  during();
  return { env, result: restoreAgentsMd(repo, env) };
}

describe("AGENTS.md tras una corrida de Playwright (L-005)", () => {
  it("limpio antes + `next dev` agrega su bloque → el teardown lo restaura", () => {
    const { env, result } = runWith(null, () => writeFileSync(agentsPath(), `${COMMITTED}\n${NEXT_BLOCK}`));
    expect(env[CLEAN_ENV]).toBe("1");
    expect(result.restored).toBe(true);
    expect(read()).toBe(COMMITTED);
    expect(isAgentsMdClean(repo)).toBe(true);
  });

  it("también cuando Next pone el bloque al principio o con CRLF", () => {
    for (const dirty of [`${NEXT_BLOCK}\n${COMMITTED}`, `${COMMITTED}\n${NEXT_BLOCK}`.replace(/\n/g, "\r\n")]) {
      const { result } = runWith(null, () => writeFileSync(agentsPath(), dirty));
      expect(result.restored).toBe(true);
      expect(read()).toBe(COMMITTED);
    }
  });

  it("también con el bloque hermano `nextjs-agent-upgrade` que Next escribe junto al de reglas", () => {
    const upgrade = "<!-- BEGIN:nextjs-agent-upgrade -->\n\n## Next.js upgrade reminders\n\n<!-- END:nextjs-agent-upgrade -->\n";
    const { result } = runWith(null, () => writeFileSync(agentsPath(), `${COMMITTED}\n${upgrade}\n${NEXT_BLOCK}`));
    expect(result.restored).toBe(true);
    expect(read()).toBe(COMMITTED);
  });

  it("sucio antes (cambios propios del agente) → no se restaura aunque Next agregue el bloque", () => {
    const mine = `${COMMITTED}- Regla tres, sin commitear.\n`;
    const after = `${mine}\n${NEXT_BLOCK}`;
    const { env, result } = runWith(
      () => writeFileSync(agentsPath(), mine),
      () => writeFileSync(agentsPath(), after),
    );
    expect(env[CLEAN_ENV]).toBe("0");
    expect(result.restored).toBe(false);
    expect(read()).toBe(after);
  });

  it("sucio antes solo con el bloque (quedó de una corrida anterior) → tampoco se toca", () => {
    const dirty = `${COMMITTED}\n${NEXT_BLOCK}`;
    const { result } = runWith(() => writeFileSync(agentsPath(), dirty), () => {});
    expect(result.restored).toBe(false);
    expect(read()).toBe(dirty);
  });

  it("limpio antes + un cambio distinto del bloque → no se restaura", () => {
    const other = `${COMMITTED}- Regla agregada durante la corrida.\n`;
    const { result } = runWith(null, () => writeFileSync(agentsPath(), other));
    expect(result).toEqual({ restored: false, reason: "el cambio no es el bloque nextjs-agent-rules" });
    expect(read()).toBe(other);
  });

  it("limpio antes + el bloque y además otro cambio → no se restaura (no se pierde el otro cambio)", () => {
    const both = `${COMMITTED.replace("Regla dos", "Regla DOS")}\n${NEXT_BLOCK}`;
    const { result } = runWith(null, () => writeFileSync(agentsPath(), both));
    expect(result.restored).toBe(false);
    expect(result.reason).toContain("otros cambios");
    expect(read()).toBe(both);
  });

  it("sin cambios no hace nada; E2E_KEEP_AGENTS_MD=1 lo apaga; fuera de un repo no rompe", () => {
    expect(runWith(null, () => {}).result).toEqual({ restored: false, reason: "AGENTS.md sigue limpio" });

    const dirty = `${COMMITTED}\n${NEXT_BLOCK}`;
    const kept = runWith(null, () => writeFileSync(agentsPath(), dirty), { [KEEP_ENV]: "1" });
    expect(kept.result.restored).toBe(false);
    expect(read()).toBe(dirty);

    const outside = mkdtempSync(path.join(tmpdir(), "e2e-agents-md-nogit-"));
    tempDirs.push(outside);
    const env: Record<string, string | undefined> = { GIT_CEILING_DIRECTORIES: outside };
    expect(isAgentsMdClean(path.join(outside, "no-existe"))).toBe(null);
    recordAgentsMdState(path.join(outside, "no-existe"), env);
    expect(env[CLEAN_ENV]).toBe("0");
    expect(restoreAgentsMd(path.join(outside, "no-existe"), env).restored).toBe(false);
  });

  it("el estado se anota una sola vez por corrida: un worker que recarga la config no lo pisa", () => {
    const env: Record<string, string | undefined> = {};
    recordAgentsMdState(repo, env);
    writeFileSync(agentsPath(), `${COMMITTED}\n${NEXT_BLOCK}`);
    recordAgentsMdState(repo, env); // worker: the file is already dirty
    expect(env[CLEAN_ENV]).toBe("1");
    expect(restoreAgentsMd(repo, env).restored).toBe(true);
  });

  it("stripNextAgentRules quita solo el bloque", () => {
    expect(stripNextAgentRules(COMMITTED)).toBe(COMMITTED);
    expect(stripNextAgentRules(`${COMMITTED}\n${NEXT_BLOCK}`)).toBe(COMMITTED);
    expect(stripNextAgentRules(`${NEXT_BLOCK}\n${COMMITTED}`)).toBe(COMMITTED);
    expect(stripNextAgentRules(`# A\n\n${NEXT_BLOCK}\n# B\n`)).toBe("# A\n\n# B\n");
    expect(stripNextAgentRules(`${COMMITTED}\n${AGENT_RULES_START}\nsin cierre`)).toContain(AGENT_RULES_START);
  });
});

describe("Cableado en el proyecto (L-005)", () => {
  it("next.config.ts apaga la escritura con la opción documentada `agentRules` y deja un interruptor", () => {
    const config = readFileSync(path.join(repoRoot, "next.config.ts"), "utf8");
    expect(config).toContain('const nextAgentRules = process.env.NEXT_AGENT_RULES === "1";');
    expect(config).toMatch(/^\s*agentRules: nextAgentRules,$/m);
    // The sibling upgrade block is switched off with its own documented option.
    expect(config).toContain("...(nextAgentRules ? {} : { agentUpgrade: false as const }),");
  });

  it("playwright.config.ts anota el estado al cargar y registra el teardown global", () => {
    const config = readFileSync(path.join(repoRoot, "playwright.config.ts"), "utf8");
    expect(config).toContain('globalTeardown: "./tests/e2e/agents-md-teardown.ts"');
    expect(config).toMatch(/^recordAgentsMdState\(/m);
    // Recorded before the config (and so the web servers) is created.
    expect(config.indexOf("\nrecordAgentsMdState(")).toBeLessThan(config.indexOf("export default createPlaywrightConfig"));
  });

  it("el AGENTS.md del repo no trae el bloque de Next", () => {
    expect(readFileSync(path.join(repoRoot, "AGENTS.md"), "utf8")).not.toContain(AGENT_RULES_START);
  });
});

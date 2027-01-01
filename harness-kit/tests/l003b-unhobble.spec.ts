import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules } from "../core/guard/guard-core.mjs";

// GOZS-1302 (L-003B): unhobbling del arnés. Criterios de aceptación del issue.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const read = (rel: string) => readFileSync(path.join(repoRoot, rel), "utf8").replace(/\r\n/g, "\n");
const shell = (command: string, extra: Record<string, unknown> = {}) => ({ kind: "shell", command, ...extra });

describe("GOZS-1302 F10: reglas de direccionamiento en observe", () => {
  it("GIVEN el arnés del repo WHEN un agente Claude lee con grep/cat o consulta gh pr view THEN el guard no bloquea (a lo sumo observa)", () => {
    const session = { runtime: "claude-code", raw: { session_id: `l003b-${process.pid}-${Date.now()}` } };
    // L-005: shell.native-read y remediate.native-read quedaron en `off` (harness/rules.local.json). Lo que se
    // protege es que leer por Bash no se bloquee, esté la regla apagada o de vuelta en observe.
    for (const command of ["cat src/a.ts", "grep -n foo src/a.ts"]) {
      expect(evaluateRules(shell(command, session), { repoRoot }).allowed, command).toBe(true);
    }
    // Las reglas que siguen en observe. `gh pr checks` ya no va acá: en L-005 tiene regla propia en enforce
    // (gh.prefer-pr-checks, cubierta en guard-l005.spec.ts).
    for (const [command, rule] of [["gh pr view 12 --json state", "gh.prefer-pr-status"]] as const) {
      const res = evaluateRules(shell(command, session), { repoRoot });
      expect(res, command).toMatchObject({ allowed: true, observe: true, ruleId: rule });
    }
    // GOZS-1896: multica.agent-list se eliminó; `multica agent list` pasa sin regla.
    const list = evaluateRules(shell("multica agent list --output json", session), { repoRoot });
    expect(list.allowed).toBe(true);
    expect(list.ruleId).toBeUndefined();
  });

  it("GIVEN los límites de seguridad THEN siguen bloqueando", () => {
    for (const [command, rule] of [
      ["git push --force origin main", "git.force-push"],
      ["git reset --hard HEAD~1", "git.reset-hard"],
    ] as const) {
      expect(evaluateRules(shell(command), { repoRoot }), command).toMatchObject({ allowed: false, ruleId: rule });
    }
  });
});

describe("GOZS-1302: AGENTS.md renderizado", () => {
  const agents = read("AGENTS.md");

  it("GIVEN AGENTS.md WHEN se lee THEN no exige multica-ctx ni la ruta de multica-post y deja el CLI directo como camino normal", () => {
    expect(agents).not.toMatch(/Use `multica-ctx\.mjs`/);
    // GOZS-1366: CLI directo con cotas. L-005: comentar va por `multica-post`, nombrado sin la ruta del script
    // (el detalle vive en la skill harness-tools).
    expect(agents).toMatch(/## CLI de Multica[\s\S]*--limit` ≤ 15/);
    expect(agents).not.toContain("multica-post.mjs");
  });

  it("GIVEN AGENTS.md WHEN se lee THEN el gate sellado corre una sola vez, no en crudo antes (F3)", () => {
    expect(agents).toContain("El gate sellado corre una vez");
    expect(agents).not.toContain("Run project gate before declaring task done");
  });

  it("GIVEN una corrida desatendida THEN Ask First pide comentar al PM y seguir con lo independiente (F12)", () => {
    expect(agents).toMatch(/## Consultar antes[\s\S]*En corridas desatendidas, preguntá al PM en un comentario y seguí/);
  });
});

describe("GOZS-1302 F4: review-selection reparte niveles entre QA y merge-check", () => {
  it("GIVEN review-selection.md THEN QA juzga 2 a 4 y no re-corre el gate con sello vigente y CI verde", () => {
    const doc = read("harness-kit/core/templates/review-selection.md");
    expect(doc).toContain("QA juzga los niveles 2 a 4");
    expect(doc).toContain("Los niveles 1, 5 y 6 los verifica la máquina");
    expect(doc).toContain("no vuelve a correr el gate si el sello vale para el head y CI está en verde");
  });
});

describe("GOZS-1302 F3: la skill verify no apila el gate antes de harness-ship", () => {
  it("GIVEN verify/SKILL.md THEN delega el gate de la PR en harness-ship", () => {
    const doc = read("harness-kit/core/skills/verify/SKILL.md");
    expect(doc).toContain("una sola vez");
    expect(doc).toMatch(/harness-ship\.mjs` corre el gate después de commitear la lección/);
  });
});

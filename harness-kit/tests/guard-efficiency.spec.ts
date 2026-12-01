import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, loadRules, mergeRulesById } from "../core/guard/guard-core.mjs";

// GOZS-993 (L-003 #7): intervenciones de eficiencia. Cada una tiene su `ruleId` y su `mode` propio;
// en `rules.json` arrancan en `observe` y aquí se ejercitan también en `enforce` vía override.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

type Call = Record<string, unknown>;

function withModes(modes: Record<string, "observe" | "enforce">) {
  return mergeRulesById(
    loadRules({ repoRoot }),
    Object.entries(modes).map(([id, mode]) => ({ id, mode })),
  );
}

const enforce = (id: string) => withModes({ [id]: "enforce" });
const shell = (command: string, extra: Call = {}): Call => ({ kind: "shell", command, ...extra });

describe("GOZS-993 commit 1: multica.agent-list / multica.prefer-ctx (posición de comando)", () => {
  it("GIVEN `multica agent list` en enforce THEN bloquea y apunta a multica-ctx --agents", () => {
    for (const command of [
      "multica agent list --output json",
      '& "$env:MULTICA_CLI_PATH" agent list --output json',
      '"$MULTICA_CLI_PATH" agent list',
      "cd gozster && multica agent list",
      "FOO=1 multica.exe agent list",
    ]) {
      const res = evaluateRules(shell(command), { repoRoot, rules: enforce("multica.agent-list") });
      expect(res, command).toMatchObject({ allowed: false, ruleId: "multica.agent-list" });
      expect(res.reason).toContain("multica-ctx.mjs --agents");
    }
  });

  it("GIVEN el texto `multica agent list` fuera de posición de comando THEN no dispara", () => {
    for (const command of [
      'echo "multica agent list"',
      "rg -n 'multica agent list' AGENTS.md",
      "git commit -m 'evitar multica agent list'",
      "multica issue list --limit 5 --output json",
    ]) {
      const res = evaluateRules(shell(command), { repoRoot, rules: enforce("multica.agent-list") });
      expect(res.ruleId, command).not.toBe("multica.agent-list");
    }
  });

  it("GIVEN issue get / comment list / children crudos en Antigravity THEN multica.prefer-ctx; en Claude Code no", () => {
    const rules = enforce("multica.prefer-ctx");
    for (const command of [
      "multica issue get GOZS-1 --output json",
      "multica issue children GOZS-1 --output json",
      "multica issue comment list GOZS-1 --roots-only --summary --compact --output json",
    ]) {
      const agy = evaluateRules(shell(command, { runtime: "antigravity" }), { repoRoot, rules });
      expect(agy, command).toMatchObject({ allowed: false, ruleId: "multica.prefer-ctx" });
      expect(agy.reason).toContain("multica-ctx.mjs <ISSUE>");
      const cc = evaluateRules(shell(command, { runtime: "claude-code" }), { repoRoot, rules });
      expect(cc.ruleId, command).not.toBe("multica.prefer-ctx");
    }
    const write = evaluateRules(shell("multica issue status GOZS-1 in_review", { runtime: "antigravity" }), { repoRoot, rules });
    expect(write.ruleId).not.toBe("multica.prefer-ctx");
  });

  it("GIVEN rules.json del repo THEN ambas arrancan en observe (no actúan, quedan registradas)", () => {
    const a = evaluateRules(shell("multica agent list"), { repoRoot });
    expect(a).toMatchObject({ allowed: true, observe: true, ruleId: "multica.agent-list" });
    const b = evaluateRules(shell("multica issue get GOZS-1", { runtime: "antigravity" }), { repoRoot });
    expect(b).toMatchObject({ allowed: true, observe: true, ruleId: "multica.prefer-ctx" });
  });

  it("GIVEN una regla de seguridad en la misma llamada THEN la eficiencia nunca la tapa", () => {
    const res = evaluateRules(shell("multica agent list && git push --force"), { repoRoot, rules: enforce("multica.agent-list") });
    expect(res).toMatchObject({ allowed: false, ruleId: "git.force-push" });
  });
});

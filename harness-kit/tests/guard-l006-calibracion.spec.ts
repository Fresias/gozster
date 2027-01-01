import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, loadRules } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { normalize } from "../core/guard/normalize.mjs";

// GOZS-1896 (L-006 PR 1, punto 4): calibración de reglas con la evidencia de L-005.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const tmp = mkdtempSync(path.join(tmpdir(), "gozs-1896-cal-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

type Call = Record<string, unknown>;
const shell = (command: string, extra: Call = {}): Call => ({ phase: "pre", kind: "shell", runtime: "claude-code", command, raw: {}, ...extra });
const run = (call: Call) => evaluateRules(call, { repoRoot });

describe("shell.env-leak: `.env` dentro del texto libre de un flag no es una lectura", () => {
  it("GIVEN `--lesson` que menciona .env THEN permite", () => {
    const res = run(shell('node harness-kit/core/scripts/harness-ship.mjs --lesson "no leer .env con cat"'));
    expect(res.ruleId).not.toBe("shell.env-leak");
    expect(res.allowed).toBe(true);
  });

  it("GIVEN `git commit -m` o `--title`/`--body` que mencionan .env.local THEN permite", () => {
    for (const command of [
      'git commit -m "docs: cat .env.local no se usa"',
      "git commit -m 'fix: ignore .env'",
      'gh pr create --title "Quitar cat .env del README" --body "ver .env.local"',
      'multica issue create --title "x" --description "el .env no se lee"',
    ]) {
      const res = run(shell(command));
      expect(res.ruleId, command).not.toBe("shell.env-leak");
    }
  });

  it("GIVEN una lectura real de .env (con o sin comillas) THEN sigue bloqueando", () => {
    for (const command of ['cat ".env"', "cat '.env.local'", "cat .env", 'Get-Content ".env"', 'git commit -m "x" && cat .env']) {
      expect(run(shell(command)), command).toMatchObject({ allowed: false, ruleId: "shell.env-leak" });
    }
  });

  it("GIVEN una sustitución de comando dentro del valor del flag THEN no se considera texto libre y bloquea", () => {
    expect(run(shell('gh pr create --title "$(cat .env)"'))).toMatchObject({ allowed: false, ruleId: "shell.env-leak" });
  });
});

describe("shell.redundant-cd en enforce con las reglas del repo", () => {
  const cwd = path.join(tmp, "proyecto");
  mkdirSync(cwd);

  it("GIVEN `cd proyecto && git status` parado en .../proyecto THEN reescribe a `git status`", () => {
    const res = run(shell("cd proyecto && git status", { cwd }));
    expect(res).toMatchObject({ allowed: true, ruleId: "shell.redundant-cd", rewrite: { command: "git status" } });
    expect(res.observe).toBeFalsy();
  });

  it("GIVEN gh.prefer-pr-status THEN sigue en observe", () => {
    const rule = loadRules({ repoRoot }).find((r: { id: string }) => r.id === "gh.prefer-pr-status");
    expect(rule?.mode).toBe("observe");
  });
});

describe("read.oversize: umbral de archivo 500 líneas, rango por lectura 300", () => {
  const medium = path.join(tmp, "medio.txt");
  const big = path.join(tmp, "grande.txt");
  writeFileSync(medium, "x\n".repeat(450));
  writeFileSync(big, "x\n".repeat(501));

  it("GIVEN un archivo de 450 líneas sin rango THEN permite", () => {
    expect(run({ phase: "pre", kind: "read", runtime: "claude-code", filePath: medium })).toMatchObject({ allowed: true });
    expect(run(shell(`cat ${medium}`)).ruleId).not.toBe("shell.oversize-cat");
  });

  it("GIVEN un archivo de 501 líneas sin rango THEN bloquea y el mensaje separa umbral (500) y máximo por lectura (300)", () => {
    const res = run({ phase: "pre", kind: "read", runtime: "claude-code", filePath: big });
    expect(res).toMatchObject({ allowed: false, ruleId: "read.oversize" });
    expect(res.reason).toContain("500");
    expect(res.reason).toContain("300");
    expect(run(shell(`cat ${big}`))).toMatchObject({ allowed: false, ruleId: "shell.oversize-cat" });
  });

  it("GIVEN el mismo archivo con rango de 300 líneas THEN permite; con 301 bloquea", () => {
    const read = (limit: number) => run(normalize({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: big, offset: 1, limit } }));
    expect(read(300)).toMatchObject({ allowed: true });
    expect(read(301)).toMatchObject({ allowed: false, ruleId: "read.oversize" });
  });
});

describe("reglas eliminadas: multica.agent-list y shell.covert-wait", () => {
  it("GIVEN las reglas cargadas THEN no existen", () => {
    const ids = loadRules({ repoRoot }).map((r: { id: string }) => r.id);
    expect(ids).not.toContain("multica.agent-list");
    expect(ids).not.toContain("shell.covert-wait");
  });

  it("GIVEN `multica agent list` o `Wait-Process` THEN ninguna de esas reglas responde", () => {
    for (const command of ["multica agent list --output json", "Wait-Process -Id 1234"]) {
      const res = run(shell(command));
      expect(["multica.agent-list", "shell.covert-wait"], command).not.toContain(res.ruleId);
    }
  });
});

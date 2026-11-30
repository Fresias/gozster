import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error - mjs module
import { checkGuard } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { compactDataHeredocs, extractStdinInterpreterInvocations, parseHeredocs } from "../core/guard/heredoc.mjs";
import { createTempCorpusRepo, makePayload, type TempCorpusRepo } from "./helpers/guard-corpus-helper";

// Partición 3/4 de guard-corpus (L-003 #8): GOZS-804 heredocs/comillas arrastradas + Ronda 2 latencia.

let ctx: TempCorpusRepo;
beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-corpus-heredoc-");
});
afterAll(() => {
  ctx?.cleanup();
});

describe("GOZS-795 A4: Corpus de regresión del guard — Heredocs y latencia", () => {
  describe("GOZS-804 A — heredoc fantasma en strings multilínea", () => {
    const prefix = 'git commit -m "docs\nel patrón cat <<EOF\n" ; ';
    const blocked: Array<[string, string]> = [
      ["echo x > .claude/settings.json", "fs.protected"],
      ["echo x > harness-kit/core/guard/rules.json", "harness.authorized-only"],
      ["gh pr create --fill", "pr.requires-seal"],
    ];
    it.each(blocked)("con commit multilínea delante sigue bloqueando: %s", (tail, rule) => {
      for (const cmd of [tail, prefix + tail]) {
        const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
        expect(res.allowed, cmd).toBe(false);
        expect(res.ruleId, cmd).toBe(rule);
      }
    });

    it("variante con $(cat <<'EOF') dentro del string + gh pr create bloquea", () => {
      const cmd = 'git commit -m "x\nel patrón $(cat <<\'EOF\') y\n" && gh pr create --fill';
      const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      expect(res.ruleId).toBe("pr.requires-seal");
    });

    it.each([
      'git commit -m "docs: flujo\ngh pr create --fill sin sello se bloquea\n"',
      "git commit -m \"$(cat <<'EOF'\nx gh pr create --fill\nEOF\n)\"",
      "git commit -F - <<'EOF'\ngh pr create --fill\nEOF",
      "echo $((1<<3)) > /tmp/x",
    ])("no regresión (permitido): %s", (cmd) => {
      expect(checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo }).allowed, cmd).toBe(true);
    });

    it.each([
      "cat <<EOF > /tmp/b.md\nbody\nEOF\ngh pr create --body-file /tmp/b.md",
      "git commit -m \"$(cat <<'EOF'\nx\nEOF\n)\" && gh pr create --fill",
    ])("heredoc real cerrado seguido de gh pr create bloquea: %s", (cmd) => {
      expect(checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo }).ruleId, cmd).toBe("pr.requires-seal");
    });

    it("heredoc sin cerrar: strippedAll conserva el texto y compactDataHeredocs lo sigue compactando", () => {
      const cmd = "cat <<EOF\nlinea1\ngh pr create --fill";
      expect(parseHeredocs(cmd).strippedAll).toContain("gh pr create --fill");
      expect(compactDataHeredocs(cmd)).not.toContain("gh pr create");
      expect(compactDataHeredocs(cmd)).toContain("heredoc");
    });
  });

  describe("GOZS-804 A — la comilla arrastrada coincide con bash (comentarios y $'…')", () => {
    const prefixes = ["true;# it's", "true|# it's", "true&# it's", "(# it's", "echo $'it\\'s'"];
    const tails = [
      "python3 <<EOF\nimport os; os.system('gh pr create')\nEOF",
      "node <<EOF\nrequire('child_process').execSync('gh pr create')\nEOF",
      "echo 'gh pr create --fill' | bash",
      "bash <<< 'gh pr create --fill'",
    ];
    const cases = prefixes.flatMap((p) => tails.map((t) => [p, t] as const));
    it.each(cases)("prefijo %j no oculta lo que sigue: %j", (p, t) => {
      const res = checkGuard(makePayload(`${p}\n${t}`, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      expect(res.ruleId).toBe("pr.requires-seal");
    });
  });

  describe("GOZS-804 B — intérpretes por stdin con opciones que llevan valor", () => {
    it.each([
      "python3 -W ignore - <<'EOF'\nimport os; os.system(\"gh pr create --fill\")\nEOF",
      "python3 -X utf8 - <<'EOF'\nimport os; os.system(\"gh pr create --fill\")\nEOF",
      "node -r ts-node/register <<'EOF'\nrequire(\"child_process\").execSync(\"gh pr create --fill\")\nEOF",
    ])("bloquea pr.requires-seal: %s", (cmd) => {
      expect(checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo }).ruleId).toBe("pr.requires-seal");
    });

    it("echo x | python3 script.py no cuenta como intérprete por stdin", () => {
      expect(extractStdinInterpreterInvocations("echo x | python3 script.py")).toEqual([]);
    });
  });

  describe("Ronda 2 — latencia (margen holgado para CI en Windows)", () => {
    const ids = Array.from({ length: 600 }, (_, i) => i);
    const sameSegment = `cat ${ids.map((i) => `<<E${i}`).join(" ")}\n${ids.map((i) => `x\nE${i}`).join("\n")}`;
    const manyClauses = `${ids.map((i) => `cat <<E${i}`).join("; ")}\n${ids.map((i) => `x\nE${i}`).join("\n")}`;

    it.each([
      ["600 << en un segmento", sameSegment],
      ["600 << en 600 cláusulas", manyClauses],
    ])("heredoc.mjs: %s se parsea en < 50 ms", (_label, cmd) => {
      parseHeredocs("cat <<EOF\nx\nEOF");
      extractStdinInterpreterInvocations("cat <<EOF\nx\nEOF");
      const t0 = performance.now();
      const parsed = parseHeredocs(cmd);
      extractStdinInterpreterInvocations(cmd);
      const ms = performance.now() - t0;
      expect(parsed.records).toHaveLength(600);
      expect(ms).toBeLessThan(50);
    });

    const big = "x".repeat(50 * 1024);
    it.each([
      ["palabra sin espacios", `gh api repos/o/r/issues/1/comments -f body=${big}`],
      ["literal entre comillas", `gh api repos/o/r/issues/1/comments -f body='${big}'`],
      ["con menciones a .claude/projects", `gh api repos/o/r/issues/1/comments -f body=${big}.claude/projects/p/memory/a${big.slice(0, 1024)}`],
    ])("stripWritableAgentPaths: 50 KB (%s) se evalúa en < 200 ms", (_label, cmd) => {
      checkGuard(makePayload("echo warm", "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      const t0 = performance.now();
      const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      const ms = performance.now() - t0;
      expect(res.allowed).toBe(true);
      expect(ms).toBeLessThan(200);
    });
  });
});

describe("GOZS-804 A: comilla arrastrada sin cerrar cae al reinicio por línea", () => {
  it("GIVEN una comilla abierta que nunca cierra THEN el guard sigue viendo gh pr create en las líneas siguientes", () => {
    const cmd = "echo 'sin cerrar\npython3 <<EOF\nimport os; os.system(\"gh pr create\")\nEOF";
    const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
    expect(res.ruleId).toBe("pr.requires-seal");
  });
});

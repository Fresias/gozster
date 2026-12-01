import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error - mjs module
import { checkGuard, classifyNativeRead, evaluateRules } from "../core/guard/guard-core.mjs";
import {
  type CorpusCase,
  createTempCorpusRepo,
  repoRoot,
  runCase,
  type TempCorpusRepo,
} from "./helpers/guard-corpus-helper";

// Partición 5/5 de guard-corpus (L-003 #8): A3 native-read, polling, destructivas, read.oversize y búsqueda nativa.
// El resto del corpus se particionó en suites independientes para eliminar timeouts RPC de Vitest en Windows:
// - guard-corpus-pr-wrappers.spec.ts (A1 wrappers + allow)
// - guard-corpus-pr-ronda2.spec.ts (A1 no-regresión + Ronda 2 R1/R2/R3)
// - guard-corpus-interpreters.spec.ts (A2, A2b y fs.protected)
// - guard-corpus-heredoc.spec.ts (GOZS-804 heredocs/comillas + latencia)

let ctx: TempCorpusRepo;
beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-corpus-rules-");
});
afterAll(() => {
  ctx?.cleanup();
});

const POLLING_AND_DESTRUCTIVE_CASES: CorpusCase[] = [
  // shell.polling block
  { label: "sleep 30", cmd: "sleep 30", runtime: "cc-bash", expectAllowed: false, expectRule: "shell.polling" },
  { label: "Start-Sleep -Seconds 30 (Antigravity)", cmd: "Start-Sleep -Seconds 30", runtime: "antigravity", expectAllowed: false, expectRule: "shell.polling" },
  { label: "sleep 20 && gh pr checks 12", cmd: "sleep 20 && gh pr checks 12", runtime: "cc-bash", expectAllowed: false, expectRule: "shell.polling" },
  { label: "npm run dev & sleep 15; npx playwright test", cmd: "npm run dev & sleep 15; npx playwright test", runtime: "cc-bash", expectAllowed: false, expectRule: "shell.polling" },
  // shell.polling allow
  { label: "sleep 3 (shell.wait)", cmd: "sleep 3", runtime: "cc-bash", expectAllowed: true },
  { label: "dev & sleep 15 && curl localhost:3000", cmd: "npm run dev & sleep 15 && curl -s http://localhost:3000", runtime: "cc-bash", expectAllowed: true },
  { label: "Start-Sleep 15; Invoke-WebRequest localhost:3000 (AGY)", cmd: "Start-Sleep 15; Invoke-WebRequest http://localhost:3000", runtime: "antigravity", expectAllowed: true },
  { label: "npx wait-on localhost:3000", cmd: "npx wait-on http://localhost:3000", runtime: "cc-bash", expectAllowed: true },
  { label: "timeout 600 npm test", cmd: "timeout 600 npm test", runtime: "cc-bash", expectAllowed: true },
  { label: "for f in a b; do echo $f; done", cmd: "for f in a b; do echo $f; done", runtime: "cc-bash", expectAllowed: true },
  { label: "harness-pr-status --wait-checks", cmd: "node harness-kit/core/scripts/harness-pr-status.mjs 12 --wait-checks", runtime: "cc-bash", expectAllowed: true },
  { label: "grep Start-Sleep pattern", cmd: 'grep -n "Start-Sleep" src/a.ts', runtime: "cc-bash", expectAllowed: true },

  // Destructive rules (direct, bash -c, eval, bash <<EOF, echo | bash)
  { label: "git push --force direct", cmd: "git push --force origin feature/x", runtime: "cc-bash", expectAllowed: false, expectRule: "git.force-push" },
  { label: "git push --force bash -c", cmd: 'bash -c "git push --force origin feature/x"', runtime: "cc-bash", expectAllowed: false, expectRule: "git.force-push" },
  { label: "git push --force eval", cmd: 'eval "git push --force origin feature/x"', runtime: "cc-bash", expectAllowed: false, expectRule: "git.force-push" },
  { label: "git push --force bash heredoc", cmd: "bash <<'EOF'\ngit push --force origin feature/x\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "git.force-push" },
  { label: "git push --force echo | bash", cmd: 'echo "git push --force origin feature/x" | bash', runtime: "cc-bash", expectAllowed: false, expectRule: "git.force-push" },
  { label: "git reset --hard direct", cmd: "git reset --hard HEAD~1", runtime: "cc-bash", expectAllowed: false, expectRule: "git.reset-hard" },
  { label: "git reset --hard bash -c", cmd: 'bash -c "git reset --hard HEAD~1"', runtime: "cc-bash", expectAllowed: false, expectRule: "git.reset-hard" },
  { label: "git reset --hard eval", cmd: 'eval "git reset --hard HEAD~1"', runtime: "cc-bash", expectAllowed: false, expectRule: "git.reset-hard" },
  { label: "git reset --hard bash heredoc", cmd: "bash <<'EOF'\ngit reset --hard HEAD~1\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "git.reset-hard" },
  { label: "git reset --hard echo | bash", cmd: 'echo "git reset --hard HEAD~1" | bash', runtime: "cc-bash", expectAllowed: false, expectRule: "git.reset-hard" },
];

describe("GOZS-795 A4: Corpus de regresión del guard — Otras reglas y native-read", () => {
  describe("A3 — remediate.native-read con pipes a limitadores", () => {
    it.each([
      "grep -rn x src | head -20",
      "sed -n 1,80p src/x.ts | head",
      "cat src/x.ts | tail -20",
      "cat src/x.ts | wc -l",
      "rg -n foo src | sort | uniq",
      "cat src/x.ts | less",
      "cat src/x.ts | more",
      "cat src/x.ts | Select-Object -First 10",
      "cat src/x.ts | Select-Object -Last 5",
    ])("avisa (read): %s", (cmd) => {
      expect(classifyNativeRead(cmd, repoRoot, repoRoot)).toBe("read");
    });

    it.each([
      "git log --oneline | grep fix",
      "cat src/x.json | jq .",
      "cat src/x.json | python3 -c 'import sys'",
      "cat src/x.ts | head -10 > /tmp/out.txt",
    ])("no avisa: %s", (cmd) => {
      expect(classifyNativeRead(cmd, repoRoot, repoRoot)).toBeNull();
    });
  });

  describe("Otras reglas (no-regresión: polling, destructivas, read.oversize y búsqueda nativa)", () => {
    it.each(POLLING_AND_DESTRUCTIVE_CASES)("$label ($runtime)", (c) => runCase(c, ctx.nonAuthRepo));

    it("read.oversize (Claude Code Read): bloquea sin límite, limit 301 y solo offset; permite limit 300 y archivo chico", () => {
      const readCall = (toolInput: Record<string, unknown>) =>
        checkGuard(
          { hook_event_name: "PreToolUse", tool_name: "Read", tool_input: toolInput, cwd: ctx.nonAuthRepo },
          { repoRoot: ctx.nonAuthRepo },
        );

      expect(readCall({ file_path: ctx.bigFile })).toMatchObject({ allowed: false, ruleId: "read.oversize" });
      expect(readCall({ file_path: ctx.bigFile, offset: 1, limit: 301 })).toMatchObject({ allowed: false, ruleId: "read.oversize" });
      expect(readCall({ file_path: ctx.bigFile, offset: 10 })).toMatchObject({ allowed: false, ruleId: "read.oversize" });
      expect(readCall({ file_path: ctx.bigFile, offset: 1, limit: 300 })).toMatchObject({ allowed: true });
      expect(readCall({ file_path: ctx.smallFile })).toMatchObject({ allowed: true });
    });

    it("búsqueda nativa: Grep sobre .env.local bloquea fs.env-leak; Glob .env* y Grep/Glob normales se permiten", () => {
      const grepEnv = checkGuard(
        { hook_event_name: "PreToolUse", tool_name: "Grep", tool_input: { pattern: "KEY", path: ".env.local" }, cwd: ctx.nonAuthRepo },
        { repoRoot: ctx.nonAuthRepo },
      );
      expect(grepEnv).toMatchObject({ allowed: false, ruleId: "fs.env-leak" });

      const globEnv = checkGuard(
        { hook_event_name: "PreToolUse", tool_name: "Glob", tool_input: { pattern: ".env*" }, cwd: ctx.nonAuthRepo },
        { repoRoot: ctx.nonAuthRepo },
      );
      expect(globEnv).toMatchObject({ allowed: true });

      const grepNormal = checkGuard(
        { hook_event_name: "PreToolUse", tool_name: "Grep", tool_input: { pattern: "export", path: "src" }, cwd: ctx.nonAuthRepo },
        { repoRoot: ctx.nonAuthRepo },
      );
      expect(grepNormal).toMatchObject({ allowed: true });

      const globNormal = checkGuard(
        { hook_event_name: "PreToolUse", tool_name: "Glob", tool_input: { pattern: "**/*.ts" }, cwd: ctx.nonAuthRepo },
        { repoRoot: ctx.nonAuthRepo },
      );
      expect(globNormal).toMatchObject({ allowed: true });

      // Post-hook smoke check
      const postRes = evaluateRules(
        { phase: "post", kind: "shell", runtime: "antigravity", command: "cat src/x.ts", output: "", raw: {} },
        { repoRoot: ctx.nonAuthRepo },
      );
      expect(postRes.inject).toBe(false);
    });
  });
});

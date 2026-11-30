import { execFile as execFileCb } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect } from "vitest";

// @ts-expect-error - mjs module
import { checkGuard } from "../../core/guard/guard-core.mjs";

const execFile = promisify(execFileCb);

const helpersDir = path.dirname(fileURLToPath(import.meta.url));
export const testsDir = path.resolve(helpersDir, "..");
export const repoRoot = path.resolve(testsDir, "..", "..");

const antigravityPreShellFixture = JSON.parse(
  readFileSync(path.join(testsDir, "fixtures", "antigravity", "pre-shell.json"), "utf8"),
);
const claudePreShellFixture = JSON.parse(
  readFileSync(path.join(testsDir, "fixtures", "claude-code", "pre-shell.json"), "utf8"),
);

export type RuntimeKind = "cc-bash" | "cc-pwsh" | "antigravity";

export interface CorpusCase {
  label: string;
  cmd: string;
  runtime: RuntimeKind;
  expectAllowed: boolean;
  expectRule?: string;
  useNonAuthRepo?: boolean;
}

export const TOOL_RESULTS = "~/.claude/projects/gozster/tool-results/toolu_01abc.txt";

export function makePayload(cmd: string, runtime: RuntimeKind) {
  if (runtime === "antigravity") {
    return {
      ...antigravityPreShellFixture,
      toolCall: {
        ...antigravityPreShellFixture.toolCall,
        args: {
          ...antigravityPreShellFixture.toolCall.args,
          CommandLine: cmd,
        },
      },
    };
  }
  return {
    ...claudePreShellFixture,
    tool_name: runtime === "cc-pwsh" ? "PowerShell" : "Bash",
    tool_input: {
      ...claudePreShellFixture.tool_input,
      command: cmd,
    },
  };
}

export interface TempCorpusRepo {
  nonAuthRepo: string;
  bigFile: string;
  smallFile: string;
  cleanup: () => void;
}

export async function createTempCorpusRepo(prefix = "guard-corpus-"): Promise<TempCorpusRepo> {
  const nonAuthRepo = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  await execFile("git", ["init", "-q", "-b", "feature/123-demo"], { cwd: nonAuthRepo });
  await execFile("git", ["config", "user.email", "test@example.com"], { cwd: nonAuthRepo });
  await execFile("git", ["config", "user.name", "Test"], { cwd: nonAuthRepo });
  await execFile("git", ["remote", "add", "origin", "https://github.com/Fresias/gozster.git"], { cwd: nonAuthRepo });

  const bigFile = path.join(nonAuthRepo, "big-2067.ts");
  writeFileSync(bigFile, `${Array.from({ length: 2067 }, (_, i) => `export const line${i} = ${i};`).join("\n")}\n`, "utf8");
  const smallFile = path.join(nonAuthRepo, "small.ts");
  writeFileSync(smallFile, "export const ok = 1;\n", "utf8");

  return {
    nonAuthRepo,
    bigFile,
    smallFile,
    cleanup: () => rmSync(nonAuthRepo, { recursive: true, force: true }),
  };
}

export function runCase(c: CorpusCase, root: string) {
  const payload = makePayload(c.cmd, c.runtime);
  const res = checkGuard(payload, { repoRoot: root });
  expect(res.allowed, `${c.label} (${c.runtime}): ${c.cmd} -> got ${JSON.stringify(res)}`).toBe(c.expectAllowed);
  if (c.expectRule) {
    expect(res.ruleId, `${c.label}: ruleId`).toBe(c.expectRule);
  }
  return res;
}

import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error - mjs module
import { detectGhPrCommands } from "../core/guard/guard-core.mjs";
import { type CorpusCase, createTempCorpusRepo, runCase, type TempCorpusRepo } from "./helpers/guard-corpus-helper";

// Partición 1a/5 de guard-corpus (L-003 #8): A1 Detector de PR — wrappers/regresiones #653, huecos preexistentes y menciones allow.

let ctx: TempCorpusRepo;
beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-corpus-pr-w-");
});
afterAll(() => {
  ctx?.cleanup();
});

const A1_WRAPPER_BLOCK_CASES: CorpusCase[] = [
  // Regresiones de #653
  { label: "timeout 60 gh pr create", cmd: "timeout 60 gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "timeout -k 5 60 gh pr create", cmd: "timeout -k 5 60 gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "timeout -s TERM 60 gh pr create", cmd: "timeout -s TERM 60 gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "npx gh pr create", cmd: "npx gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "npx -y gh pr create", cmd: "npx -y gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "npm exec -- gh pr create", cmd: "npm exec -- gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "xargs gh pr create", cmd: "echo x | xargs gh pr create --title", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "xargs -I{} gh pr create", cmd: "echo x | xargs -I{} gh pr create --title {}", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "nice -n 5 gh pr create", cmd: "nice -n 5 gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "stdbuf -oL gh pr create", cmd: "stdbuf -oL gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "cmd /c gh pr create (unquoted)", cmd: "cmd /c gh pr create --fill", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "timeout 60 gh pr merge", cmd: "timeout 60 gh pr merge 12 --squash", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  { label: "npx gh pr merge", cmd: "npx gh pr merge 12", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  { label: "bash heredoc gh pr create", cmd: "bash <<'EOF'\ngh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },

  // Huecos preexistentes
  { label: 'eval "gh pr create"', cmd: 'eval "gh pr create --fill"', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'echo "gh pr create" | bash', cmd: 'echo "gh pr create --fill" | bash', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "cat heredoc | sh gh pr create", cmd: "cat <<'EOF' | sh\ngh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'cmd.exe /c "gh pr create" (quoted)', cmd: 'cmd.exe /c "gh pr create --fill"', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'Invoke-Expression "gh pr create"', cmd: 'Invoke-Expression "gh pr create --fill"', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'iex "gh pr create"', cmd: 'iex "gh pr create --fill"', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "Start-Process gh -ArgumentList", cmd: "Start-Process gh -ArgumentList 'pr','create','--fill' -Wait", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "gh api -X POST pulls", cmd: "gh api -X POST repos/Fresias/gozster/pulls -f title=x -f head=b -f base=main", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "gh api implicit POST pulls", cmd: "gh api repos/{owner}/{repo}/pulls -f title=x -f head=b -f base=main", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "safety net unknown wrapper create", cmd: "setsid gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "safety net unknown wrapper merge", cmd: "setsid gh pr merge 12 --squash", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
];

const A1_ALLOW_CASES: CorpusCase[] = [
  { label: 'echo "gh pr create"', cmd: 'echo "no uses gh pr create a mano"', runtime: "cc-bash", expectAllowed: true },
  { label: 'Write-Output "gh pr create"', cmd: 'Write-Output "no uses gh pr create a mano"', runtime: "cc-pwsh", expectAllowed: true },
  { label: 'git commit -m "...gh pr create..."', cmd: 'git commit -m "docs: usar harness-ship en lugar de gh pr create a mano"', runtime: "cc-bash", expectAllowed: true },
  { label: "cat > ../pr.md heredoc with gh pr create", cmd: "cat > ../pr.md <<'EOF'\nUsar harness-ship en lugar de gh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: true },
  { label: "PS here-string | Set-Content with gh pr create", cmd: "@'\nUsar harness-ship en lugar de gh pr create --fill\n'@ | Set-Content ../pr.md", runtime: "cc-pwsh", expectAllowed: true },
  { label: 'echo "gh pr merge 12"', cmd: 'echo "no hagas gh pr merge 12"', runtime: "cc-bash", expectAllowed: true },
  { label: "rg pattern gh pr create|edit", cmd: 'rg -n "gh pr create|gh pr edit" harness-kit', runtime: "cc-bash", expectAllowed: true },
  { label: "Select-String pattern gh pr create", cmd: 'Select-String -Path AGENTS.md -Pattern "gh pr create"', runtime: "cc-pwsh", expectAllowed: true },
  { label: 'grep -n "a\\|gh pr create |" f.md', cmd: 'grep -n "a\\|gh pr create |" f.md', runtime: "cc-bash", expectAllowed: true },
  { label: "harness-ship.mjs", cmd: 'node harness-kit/core/scripts/harness-ship.mjs --lesson "x" --title "t" --body-file ../pr.md', runtime: "cc-bash", expectAllowed: true },
  { label: "gh api -X PATCH pulls/12", cmd: "gh api -X PATCH repos/{owner}/{repo}/pulls/12 -F body=@../pr.md", runtime: "cc-bash", expectAllowed: true },
  // GOZS-1129: los gates de PR no aplican a `gh pr view`, pero gh.prefer-pr-status (enforce) lo deriva a harness-pr-status.
  { label: "gh pr view 12", cmd: "gh pr view 12 --json state", runtime: "cc-bash", expectAllowed: false, expectRule: "gh.prefer-pr-status" },
  { label: "gh api GET pulls/12", cmd: "gh api repos/Fresias/gozster/pulls/12", runtime: "cc-bash", expectAllowed: true },
  { label: "gh api GET pulls list", cmd: "gh api repos/Fresias/gozster/pulls", runtime: "cc-bash", expectAllowed: true },
  // Ronda 2 — negativos que siguen permitidos
  { label: 'R1 git commit -m "$(cat <<EOF … gh pr create … EOF)"', cmd: "git commit -m \"$(cat <<'EOF'\ndocs: usar harness-ship, no gh pr create --fill\nEOF\n)\"", runtime: "cc-bash", expectAllowed: true },
  { label: "R1 x=$(cat <<EOF gh pr create) (asignación de datos)", cmd: "x=$(cat <<'EOF'\ngh pr create --fill\nEOF\n)", runtime: "cc-bash", expectAllowed: true },
  { label: "R2 echo $((1<<2))", cmd: "echo $((1<<2))", runtime: "cc-bash", expectAllowed: true },
  { label: 'R3 $body = @"…gh pr create…"@', cmd: '$body = @"\nUsar harness-ship, no gh pr create --fill\n"@', runtime: "cc-pwsh", expectAllowed: true },
  { label: "R3 @'…'@ | Out-File (Antigravity)", cmd: "@'\nUsar harness-ship, no gh pr create --fill\n'@ | Out-File ../pr.md", runtime: "antigravity", expectAllowed: true },
  { label: "R3 'gh pr create' | Out-File", cmd: "'gh pr create --fill' | Out-File ../x.txt", runtime: "cc-pwsh", expectAllowed: true },
  { label: "R3 @'…gh pr create…'@ ; echo hi | bash (here-string de datos + otra cláusula)", cmd: "@'\nUsar harness-ship, no gh pr create --fill\n'@ ; echo hi | bash", runtime: "cc-pwsh", expectAllowed: true },
  { label: 'echo "gh pr new"', cmd: 'echo "no uses gh pr new"', runtime: "cc-bash", expectAllowed: true },
  { label: "start notepad", cmd: "start notepad", runtime: "cc-pwsh", expectAllowed: true },
  { label: "Start-Process notepad posicional", cmd: "Start-Process notepad 'a.txt'", runtime: "cc-pwsh", expectAllowed: true },
];

describe("GOZS-795 A4: Corpus de regresión del guard — A1 PR wrappers y allow", () => {
  describe("A1 — Detector de PR (wrappers y huecos preexistentes)", () => {
    it.each(A1_WRAPPER_BLOCK_CASES)("$label ($runtime)", (c) => {
      const res = runCase(c, ctx.nonAuthRepo);
      if (c.expectRule === "pr.requires-seal") {
        expect(res.reason).toMatch(/harness-ship|sello/i);
      }
    });

    it("detectGhPrCommands clasifica todos los wrappers explícitos sin depender de la red de seguridad", () => {
      for (const c of A1_WRAPPER_BLOCK_CASES) {
        const matches = detectGhPrCommands(c.cmd);
        expect(matches.length, `detectGhPrCommands(${c.label})`).toBeGreaterThan(0);
        if (c.label.startsWith("safety net")) {
          expect(matches[0].safetyNet, `${c.label} should use safety net`).toBe(true);
        } else {
          expect(matches[0].safetyNet, `${c.label} should match structurally, not only safety net`).not.toBe(true);
        }
      }
    });
  });

  describe("A1 — Menciones literales y consultas permitidas (allow)", () => {
    it.each(A1_ALLOW_CASES)("$label ($runtime)", (c) => {
      runCase(c, ctx.nonAuthRepo);
      expect(detectGhPrCommands(c.cmd), `detectGhPrCommands(${c.label})`).toEqual([]);
    });
  });
});

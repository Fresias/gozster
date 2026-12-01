import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error - mjs module
import { detectGhPrCommands } from "../core/guard/guard-core.mjs";
import { type CorpusCase, createTempCorpusRepo, runCase, type TempCorpusRepo } from "./helpers/guard-corpus-helper";

// Partición 1b/5 de guard-corpus (L-003 #8): A1 Detector de PR — no-regresión + Ronda 2 (R1/R2/R3 y recomendados QA).

let ctx: TempCorpusRepo;
beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-corpus-pr-r2-");
});
afterAll(() => {
  ctx?.cleanup();
});

const A1_RONDA2_BLOCK_CASES: CorpusCase[] = [
  // Casos ya cubiertos (no-regresión)
  { label: "gh pr create --body-file", cmd: "gh pr create --title x --body-file ../pr.md", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'URL="$(gh pr create)"', cmd: 'URL="$(gh pr create --fill)"', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "URL=$(gh pr create)", cmd: "URL=$(gh pr create --fill)", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "URL=`gh pr create`", cmd: "URL=`gh pr create --fill`", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'bash -c "gh pr create"', cmd: 'bash -c "gh pr create --fill"', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "sh -c 'gh pr create'", cmd: "sh -c 'gh pr create --fill'", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'bash -lc "gh pr create"', cmd: 'bash -lc "gh pr create --fill"', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'bash -e -c "gh pr create"', cmd: 'bash -e -c "gh pr create --fill"', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "/usr/bin/gh pr create", cmd: "/usr/bin/gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "gh -R Fresias/gozster pr create", cmd: "gh -R Fresias/gozster pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'pwsh -Command "gh pr create"', cmd: 'pwsh -Command "gh pr create --fill"', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'powershell -NoProfile -Command "gh pr create"', cmd: 'powershell -NoProfile -Command "gh pr create --fill"', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "& gh pr create", cmd: "& gh pr create --fill", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: '& "gh" pr create', cmd: '& "gh" pr create --fill', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "& 'C:\\Program Files\\GitHub CLI\\gh.exe' pr create", cmd: "& 'C:\\Program Files\\GitHub CLI\\gh.exe' pr create --fill", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "$url = gh pr create", cmd: "$url = gh pr create --fill", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "Antigravity gh pr create", cmd: "gh pr create --fill", runtime: "antigravity", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "Antigravity Set-Location; gh pr create", cmd: "Set-Location gozster; gh pr create --fill", runtime: "antigravity", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "git push && gh pr create", cmd: "git push -u origin x && gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "GH_TOKEN=x gh pr create", cmd: "GH_TOKEN=x gh pr create --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "(gh pr create)", cmd: "(gh pr create --fill)", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "gh pr merge 12 --squash", cmd: "gh pr merge 12 --squash", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  { label: "gh pr merge 12 --auto --squash", cmd: "gh pr merge 12 --auto --squash", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  { label: 'R="$(gh pr merge 12)"', cmd: 'R="$(gh pr merge 12 --squash)"', runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  { label: "gh api -X PUT pulls/12/merge", cmd: "gh api -X PUT repos/Fresias/gozster/pulls/12/merge", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  // Ronda 2 — R1: heredoc dentro de `$(…)` usado como programa
  { label: 'R1 bash -c "$(cat <<EOF gh pr create)"', cmd: "bash -c \"$(cat <<'EOF'\ngh pr create --fill\nEOF\n)\"", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'R1 sh -c "$(cat <<EOF gh pr merge)"', cmd: "sh -c \"$(cat <<'EOF'\ngh pr merge 12 --squash\nEOF\n)\"", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.merge-check" },
  { label: 'R1 eval "$(cat <<EOF gh pr create)"', cmd: "eval \"$(cat <<'EOF'\ngh pr create --fill\nEOF\n)\"", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R1 $(cat <<EOF gh pr create) suelto", cmd: "$(cat <<'EOF'\ngh pr create --fill\nEOF\n)", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'R1 bash -c "$(cat <<-EOF con tabs)"', cmd: "bash -c \"$(cat <<-EOF\n\tgh pr create --fill\n\tEOF\n)\"", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  // Ronda 2 — R2: `<<` aritmético no abre heredoc
  { label: "R2 x=$((1<<EOF)) + gh pr create", cmd: "x=$((1<<EOF))\ngh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R2 echo $((1<<EOF)) + gh pr create", cmd: "echo $((1<<EOF))\ngh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R2 (( y = 1<<EOF )) + gh pr create", cmd: "(( y = 1<<EOF ))\ngh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R2 aritmética antes de un heredoc real a bash", cmd: "echo $((1<<2)); cat <<'EOF' | bash\ngh pr create --fill\nEOF", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  // Ronda 2 — R3: here-strings y literales de PowerShell canalizados a un intérprete
  { label: "R3 @'…'@ | pwsh -Command -", cmd: "@'\ngh pr create --fill\n'@ | pwsh -Command -", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R3 @'…'@ | pwsh -Command - (Antigravity)", cmd: "@'\ngh pr create --fill\n'@ | pwsh -Command -", runtime: "antigravity", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'R3 @"…"@ | iex', cmd: "@\"\ngh pr create --fill\n\"@ | iex", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R3 iex @'…'@", cmd: "iex @'\ngh pr create --fill\n'@", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R3 pwsh -Command @'…'@", cmd: "pwsh -Command @'\ngh pr create --fill\n'@", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: 'R3 "gh pr create" | pwsh -Command -', cmd: '"gh pr create --fill" | pwsh -Command -', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  // Ronda 2 — recomendados de QA
  { label: "gh pr new (alias de create)", cmd: "gh pr new --fill", runtime: "cc-bash", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "start gh -ArgumentList (alias de Start-Process)", cmd: "start gh -ArgumentList 'pr','create','--fill'", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "Start-Process gh con -ArgumentList posicional", cmd: "Start-Process gh 'pr','create','--fill'", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "Start-Process gh posicional con espacios tras comas", cmd: "Start-Process gh 'pr', 'create', '--fill' -Wait", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "start gh posicional con espacios tras comas", cmd: "start gh 'pr', 'create', '--fill'", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: "R3 @'…'@ | pwsh -Command - ; echo done", cmd: "@'\ngh pr create --fill\n'@ | pwsh -Command - ; echo done", runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
  { label: '"gh pr create" | iex', cmd: '"gh pr create --fill" | iex', runtime: "cc-pwsh", expectAllowed: false, expectRule: "pr.requires-seal" },
];

describe("GOZS-795 A4: Corpus de regresión del guard — A1 PR no-regresión y Ronda 2", () => {
  it.each(A1_RONDA2_BLOCK_CASES)("$label ($runtime)", (c) => {
    const res = runCase(c, ctx.nonAuthRepo);
    if (c.expectRule === "pr.requires-seal") {
      expect(res.reason).toMatch(/harness-ship|sello/i);
    }
  });

  it("detectGhPrCommands clasifica todos los casos de no-regresión y Ronda 2 estructuralmente", () => {
    for (const c of A1_RONDA2_BLOCK_CASES) {
      const matches = detectGhPrCommands(c.cmd);
      expect(matches.length, `detectGhPrCommands(${c.label})`).toBeGreaterThan(0);
      expect(matches[0].safetyNet, `${c.label} should match structurally, not only safety net`).not.toBe(true);
    }
  });
});

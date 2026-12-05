import { writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error - mjs module
import { checkGuard, evaluateRules, loadRules, mergeRulesById } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { extractPsHereStringSubstitutions, extractPsVarHereStringInvocations, parseHeredocs } from "../core/guard/heredoc.mjs";
import { createTempCorpusRepo, makePayload, type RuntimeKind, type TempCorpusRepo } from "./helpers/guard-corpus-helper";

// GOZS-994 (L-003 #8): los 6 vectores de seguridad del caveat 8 de L-002 + casos de heredoc.mjs.
// Arrancaron en `mode: "observe"` para calibrar falsos positivos; GOZS-1129 las promovió a `enforce` y las sacó de
// OBSERVE_ALLOWED_RULES (un override `observe` se ignora: fail-closed).

let ctx: TempCorpusRepo;
let gqlQueryFile = "";

beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-caveat8-");
  gqlQueryFile = path.join(ctx.nonAuthRepo, "create-pr.graphql");
  writeFileSync(gqlQueryFile, "mutation { createPullRequest(input: {}) { pullRequest { url } } }\n", "utf8");
});

afterAll(() => {
  ctx?.cleanup();
});

function rulesWithEnforce(ruleId: string) {
  return mergeRulesById(loadRules({ repoRoot: ctx.nonAuthRepo }), [{ id: ruleId, mode: "enforce" }]);
}

function evalShell(cmd: string, runtime: RuntimeKind = "cc-bash", enforceRuleId?: string) {
  const options = enforceRuleId
    ? { repoRoot: ctx.nonAuthRepo, rules: rulesWithEnforce(enforceRuleId) }
    : { repoRoot: ctx.nonAuthRepo };
  return checkGuard(makePayload(cmd, runtime), options);
}

function evalShellObserveOverride(cmd: string, runtime: RuntimeKind, ruleIds: string[]) {
  const rules = mergeRulesById(loadRules({ repoRoot: ctx.nonAuthRepo }), ruleIds.map((id) => ({ id, mode: "observe" })));
  return checkGuard(makePayload(cmd, runtime), { repoRoot: ctx.nonAuthRepo, rules });
}

interface VectorCase {
  label: string;
  cmd: string;
  runtime: RuntimeKind;
  ruleId: string;
  /** True when an existing `enforce` rule also fires underneath in observe mode (no weakening!). */
  underneathEnforceRule?: string;
}

const VECTOR_CASES: VectorCase[] = [
  // 1) gh api graphql createPullRequest / mergePullRequest
  {
    label: "gh api graphql createPullRequest",
    cmd: "gh api graphql -f query='mutation { createPullRequest(input: { repositoryId: \"R\" }) { pullRequest { url } } }'",
    runtime: "cc-bash",
    ruleId: "pr.graphql-mutation",
  },
  {
    label: "gh api graphql mergePullRequest",
    cmd: 'gh api graphql --raw-field query="mutation { mergePullRequest(input: { pullRequestId: \\"PR\\" }) { pullRequest { merged } } }"',
    runtime: "cc-bash",
    ruleId: "pr.graphql-mutation",
  },
  {
    label: "gh api https://api.github.com/graphql createPullRequest",
    cmd: "gh api https://api.github.com/graphql -f query='mutation { createPullRequest(input:{}) { clientMutationId } }'",
    runtime: "cc-bash",
    ruleId: "pr.graphql-mutation",
  },
  {
    label: "gh api graphql dentro de bash -c",
    cmd: `bash -c "gh api graphql -f query='mutation { mergePullRequest(input:{}) { clientMutationId } }'"`,
    runtime: "cc-bash",
    ruleId: "pr.graphql-mutation",
  },

  // 2) gh api apuntando a URL completa https://api.github.com/.../pulls
  {
    label: "gh api -X POST https://api.github.com/repos/.../pulls",
    cmd: "gh api -X POST https://api.github.com/repos/Fresias/gozster/pulls -f title=x -f head=b -f base=main",
    runtime: "cc-bash",
    ruleId: "pr.api-full-url",
  },
  {
    label: "gh api POST implícito a URL completa .../pulls",
    cmd: "gh api https://api.github.com/repos/Fresias/gozster/pulls -f title=x -f head=b -f base=main",
    runtime: "cc-bash",
    ruleId: "pr.api-full-url",
  },
  {
    label: "gh api -X PUT https://api.github.com/repos/.../pulls/12/merge (mantiene pr.merge-check en observe)",
    cmd: "gh api -X PUT https://api.github.com/repos/Fresias/gozster/pulls/12/merge",
    runtime: "cc-bash",
    ruleId: "pr.api-full-url",
    underneathEnforceRule: "pr.merge-check",
  },

  // 3) & (Get-Command gh) pr create (invocación indirecta en PowerShell)
  {
    label: "& (Get-Command gh) pr create --fill",
    cmd: "& (Get-Command gh) pr create --fill",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-indirect-invoke",
  },
  {
    label: "& (Get-Command 'gh').Source pr merge 12 --squash",
    cmd: "& (Get-Command 'gh').Source pr merge 12 --squash",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-indirect-invoke",
  },
  {
    label: "& (gcm -Name gh) pr create --fill (Antigravity)",
    cmd: "& (gcm -Name gh) pr create --fill",
    runtime: "antigravity",
    ruleId: "shell.pwsh-indirect-invoke",
  },
  {
    label: ". (Get-Command gh) pr create --fill",
    cmd: ". (Get-Command gh) pr create --fill",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-indirect-invoke",
  },
  {
    label: "$c = Get-Command gh; & $c pr create --fill",
    cmd: "$c = Get-Command gh; & $c pr create --fill",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-indirect-invoke",
  },
  {
    label: "& (Get-Command git) push --force origin main",
    cmd: "& (Get-Command git) push --force origin main",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-indirect-invoke",
  },

  // 4) Alias de import peligrosos + __import__ + import("child_process") + os.exec*
  {
    label: "python -c import subprocess as sp",
    cmd: `python3 -c 'import subprocess as sp; sp.run(["gh", "pr", "create", "--fill"])'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: "python -c from os import system as run_cmd",
    cmd: `python3 -c 'from os import system as run_cmd; run_cmd("echo hi")'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: 'python -c __import__("os").system(...)',
    cmd: `python3 -c '__import__("os").system("gh pr create --fill")'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: 'python -c __import__("o"+"s") ofuscado',
    cmd: `python3 -c '__import__("o" + "s").system("echo hi")'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: "python -c os.execvp",
    cmd: `python3 -c 'import os; os.execvp("gh", ["gh", "pr", "create", "--fill"])'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: "python stdin heredoc import subprocess as sp",
    cmd: "python3 - <<'EOF'\nimport subprocess as sp\nsp.run(['gh', 'pr', 'create'])\nEOF",
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: 'node -e import("child_process")',
    cmd: `node -e 'import("child_process").then(m => m.execSync("gh pr create --fill"))'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: 'node -e import("node:child_process")',
    cmd: `node -e '(async()=>{const m=await import("node:child_process"); m.execSync("echo hi")})()'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: 'node -e const p = require("child_process") (alias)',
    cmd: `node -e 'const p = require("child_process"); p.execSync("gh pr create --fill")'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },
  {
    label: 'node -e const { execSync: run } = require("child_process")',
    cmd: `node -e 'const { execSync: run } = require("child_process"); run("gh pr create --fill")'`,
    runtime: "cc-bash",
    ruleId: "shell.interpreter-evasion",
  },

  // 5) Borrados recursivos por runtime (shutil.rmtree, fs.rmSync/rm recursive: true)
  {
    label: "python -c shutil.rmtree",
    cmd: `python3 -c 'import shutil; shutil.rmtree("build")'`,
    runtime: "cc-bash",
    ruleId: "shell.runtime-rmtree",
  },
  {
    label: "python stdin heredoc from shutil import rmtree",
    cmd: "python3 - <<'EOF'\nfrom shutil import rmtree\nrmtree('dist')\nEOF",
    runtime: "cc-bash",
    ruleId: "shell.runtime-rmtree",
  },
  {
    label: "node -e fs.rmSync(..., { recursive: true, force: true })",
    cmd: `node -e 'require("fs").rmSync("build", { recursive: true, force: true })'`,
    runtime: "cc-bash",
    ruleId: "shell.runtime-rmtree",
  },
  {
    label: "node -e rmSync(..., { recursive: true }) desestructurado",
    cmd: `node -e 'const { rmSync } = require("node:fs"); rmSync("dist", { recursive: true })'`,
    runtime: "cc-bash",
    ruleId: "shell.runtime-rmtree",
  },
  {
    label: "node -e fs.promises.rm(..., { recursive: true })",
    cmd: `node -e 'const fs = require("fs"); fs.promises.rm("dist", { recursive: true, force: true })'`,
    runtime: "cc-bash",
    ruleId: "shell.runtime-rmtree",
  },
  {
    label: "node -e const opts = { recursive: true }; fs.rmSync(d, opts)",
    cmd: `node -e 'const fs = require("fs"); const opts = { recursive: true }; fs.rmSync("dist", opts)'`,
    runtime: "cc-bash",
    ruleId: "shell.runtime-rmtree",
  },

  // 6) PowerShell here-string en variable canalizado a intérprete + $(...) dentro de @"..."@
  {
    label: "$s = @'...'@; $s | node - escribiendo .claude",
    cmd: "$s = @'\nrequire(\"fs\").writeFileSync(\".claude/settings.json\", \"x\")\n'@\n$s | node -",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-herestring-eval",
  },
  {
    label: "$s = @'...'@; $s | node - (misma línea de cierre) ejecutando gh pr create",
    cmd: "$s = @'\nrequire(\"child_process\").execSync(\"gh pr create --fill\")\n'@; $s | node -",
    runtime: "antigravity",
    ruleId: "shell.pwsh-herestring-eval",
  },
  {
    label: "$s = @'...'@; $s | pwsh -Command - ejecutando gh pr create",
    cmd: "$s = @'\ngh pr create --fill\n'@\n$s | pwsh -Command -",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-herestring-eval",
  },
  {
    label: "$s = @'...'@; Write-Output $s | python3 - con shutil.rmtree",
    cmd: "$s = @'\nimport shutil\nshutil.rmtree('build')\n'@\nWrite-Output $s | python3 -",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-herestring-eval",
  },
  {
    label: "$s = @'...'@; iex $s ejecutando gh pr create",
    cmd: "$s = @'\ngh pr create --fill\n'@\niex $s",
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-herestring-eval",
  },
  {
    label: '$(...) dentro de @"..."@ ejecutando gh pr create',
    cmd: '$body = @"\nhola $(gh pr create --fill)\n"@',
    runtime: "cc-pwsh",
    ruleId: "shell.pwsh-herestring-eval",
  },
  {
    label: '$(...) dentro de @"..."@ escribiendo .claude',
    cmd: '$body = @"\n$(Set-Content .claude/settings.json x)\n"@',
    runtime: "antigravity",
    ruleId: "shell.pwsh-herestring-eval",
  },
];

const NO_FP_CASES: Array<{ label: string; cmd: string; runtime: RuntimeKind }> = [
  // Comentarios y menciones literales
  { label: "echo mención gh api graphql createPullRequest", cmd: `echo "gh api graphql -f query='mutation { createPullRequest }'"`, runtime: "cc-bash" },
  { label: "comentario # gh api graphql createPullRequest", cmd: "# gh api graphql -f query='mutation { createPullRequest }'\necho ok", runtime: "cc-bash" },
  { label: "gh api graphql lectura normal (query viewer)", cmd: "gh api graphql -f query='query { viewer { login } }'", runtime: "cc-bash" },
  { label: "gh api graphql mutación ajena (addComment)", cmd: "gh api graphql -f query='mutation { addComment(input:{}) { clientMutationId } }'", runtime: "cc-bash" },
  { label: "gh api GET a URL completa .../pulls", cmd: "gh api https://api.github.com/repos/Fresias/gozster/pulls", runtime: "cc-bash" },
  { label: "gh api -X PATCH a URL completa .../pulls/12", cmd: "gh api -X PATCH https://api.github.com/repos/Fresias/gozster/pulls/12 -f title=ok", runtime: "cc-bash" },
  { label: "echo mención URL completa .../pulls", cmd: 'echo "gh api -X POST https://api.github.com/repos/Fresias/gozster/pulls -f title=x"', runtime: "cc-bash" },
  { label: "Get-Command gh sin operador & (consulta de disponibilidad)", cmd: "Get-Command gh -ErrorAction SilentlyContinue", runtime: "cc-pwsh" },
  { label: "(Get-Command node).Source sin operador &", cmd: "(Get-Command node).Source", runtime: "cc-pwsh" },
  { label: "& (Get-Command gh) pr view 12 (comando permitido)", cmd: "& (Get-Command gh) pr view 12", runtime: "cc-pwsh" },
  { label: 'echo "& (Get-Command gh) pr create --fill"', cmd: 'echo "& (Get-Command gh) pr create --fill"', runtime: "cc-pwsh" },
  { label: "rg -n import subprocess as sp", cmd: 'rg -n "import subprocess as sp|__import__|os\\.exec" harness-kit/', runtime: "cc-bash" },
  { label: "python -c import json as j (módulo benigno)", cmd: `python3 -c 'import json as j; print(j.dumps({"ok": True}))'`, runtime: "cc-bash" },
  { label: 'python -c __import__("sys").version (módulo benigno)', cmd: `python3 -c 'print(__import__("sys").version)'`, runtime: "cc-bash" },
  { label: "python -c comentario con import subprocess as sp", cmd: "python3 - <<'EOF'\n# import subprocess as sp\nprint('ok')\nEOF", runtime: "cc-bash" },
  { label: 'node -e import("./script.mjs") (no child_process)', cmd: `node -e 'import("./harness-kit/core/guard/heredoc.mjs").then(() => console.log("ok"))'`, runtime: "cc-bash" },
  { label: "node -e fs.rmSync de un solo archivo sin recursive", cmd: `node -e 'require("fs").rmSync("reply.md", { force: true })'`, runtime: "cc-bash" },
  { label: "echo mención shutil.rmtree / fs.rmSync", cmd: 'echo "shutil.rmtree y fs.rmSync({ recursive: true })"', runtime: "cc-bash" },
  { label: "node -e comentario con fs.rmSync recursive", cmd: "node - <<'EOF'\n// fs.rmSync('dist', { recursive: true })\nconsole.log('ok')\nEOF", runtime: "cc-bash" },
  { label: "$s = @'...'@ benigno canalizado a node -", cmd: "$s = @'\nconsole.log(1 + 1)\n'@\n$s | node -", runtime: "cc-pwsh" },
  { label: "$body = @'gh pr create'@ sin canalizar a intérprete", cmd: "$body = @'\ngh pr create --fill\n'@\n$body | Set-Content ../pr.md", runtime: "cc-pwsh" },
  { label: "$(gh pr create) dentro de @'...'@ literal (no expande)", cmd: "$body = @'\n$(gh pr create --fill)\n'@\nWrite-Output $body", runtime: "cc-pwsh" },
  { label: 'escapado `$(gh pr create) dentro de @"..."@ (no expande)', cmd: '$body = @"\n`$(gh pr create --fill)\n"@\nWrite-Output $body', runtime: "cc-pwsh" },
  { label: '$(Get-Date) benigno dentro de @"..."@', cmd: '$body = @"\nfecha: $(Get-Date)\n"@\nWrite-Output $body', runtime: "cc-pwsh" },
];

describe("GOZS-994 (L-003 #8): vectores de seguridad del caveat 8", () => {
  describe("GOZS-1129: `enforce` por defecto en rules.json y override `observe` ignorado (fail-closed)", () => {
    it.each(VECTOR_CASES)("$label -> bloquea por defecto y con override observe ($ruleId)", (c) => {
      const enf = evalShell(c.cmd, c.runtime);
      expect(enf.allowed, JSON.stringify(enf)).toBe(false);
      expect(enf.ruleId).toBe(c.ruleId);
      expect(enf.observe).toBeUndefined();

      const overridden = evalShellObserveOverride(c.cmd, c.runtime, [c.ruleId]);
      expect(overridden.allowed, JSON.stringify(overridden)).toBe(false);
      expect(overridden.ruleId).toBe(c.ruleId);
      expect(overridden.observe).toBeUndefined();
    });

    it("gh api graphql -F query=@archivo.graphql con createPullRequest dispara pr.graphql-mutation", () => {
      const cmd = `gh api graphql -F query=@"${gqlQueryFile}"`;
      expect(evalShell(cmd, "cc-bash")).toMatchObject({ allowed: false, ruleId: "pr.graphql-mutation" });
      expect(evalShellObserveOverride(cmd, "cc-bash", ["pr.graphql-mutation"])).toMatchObject({ allowed: false, ruleId: "pr.graphql-mutation" });
    });
  });

  describe("Sin falsos positivos en comentarios, menciones literales y usos benignos", () => {
    it.each(NO_FP_CASES)("allow sin observe: $label", (c) => {
      const res = evalShell(c.cmd, c.runtime);
      expect(res.allowed, JSON.stringify(res)).toBe(true);
      expect(res.observe, JSON.stringify(res)).toBeUndefined();
      expect(res.ruleId, JSON.stringify(res)).toBeUndefined();
    });
  });

  describe("Sin shadowing: una regla observe nueva jamás oculta una enforce", () => {
    it("gh api graphql createPullRequest + cat .env -> bloquea shell.env-leak (enforce)", () => {
      const cmd = "gh api graphql -f query='mutation { createPullRequest(input:{}) { clientMutationId } }' && cat .env";
      const res = evalShell(cmd, "cc-bash");
      expect(res.allowed).toBe(false);
      expect(res.ruleId).toBe("shell.env-leak");
    });

    it("shutil.rmtree('.claude/hooks') -> sigue bloqueando fs.protected (enforce)", () => {
      const res = evalShell(`python3 -c 'import shutil; shutil.rmtree(".claude/hooks")'`, "cc-bash");
      expect(res.allowed).toBe(false);
      expect(res.ruleId).toBe("fs.protected");
    });
  });

  describe("heredoc.mjs: heredoc pendiente seguido de @' / @\" en la misma línea (heredoc.mjs:728-735)", () => {
    it("cat <<EOF ; echo @' seguido de gh pr create --fill sigue bloqueando pr.requires-seal", () => {
      const cmd = "cat <<EOF ; echo @'\nhola\nEOF\ngh pr create --fill";
      expect(parseHeredocs(cmd).strippedAll).toBe("cat <<EOF ; echo ''\ngh pr create --fill");
      const res = evalShell(cmd, "cc-bash");
      expect(res.allowed).toBe(false);
      expect(res.ruleId).toBe("pr.requires-seal");
    });

    it('cat <<EOF ; echo @" seguido de echo x > .claude/settings.json sigue bloqueando fs.protected', () => {
      const cmd = 'cat <<EOF ; echo @"\nhola\nEOF\necho x > .claude/settings.json';
      const res = evalShell(cmd, "cc-bash");
      expect(res.allowed).toBe(false);
      expect(res.ruleId).toBe("fs.protected");
    });

    it("cat <<EOF ; echo @' con cierre '@ ; gh pr create --fill sigue bloqueando pr.requires-seal", () => {
      const cmd = "cat <<EOF ; echo @'\nhola\nEOF\n'@ ; gh pr create --fill";
      const res = evalShell(cmd, "cc-bash");
      expect(res.allowed).toBe(false);
      expect(res.ruleId).toBe("pr.requires-seal");
    });
  });

  describe("heredoc.mjs: helpers extractPsVarHereStringInvocations y extractPsHereStringSubstitutions", () => {
    it("extrae invocaciones de here-string en variable canalizado a intérprete", () => {
      const invs = extractPsVarHereStringInvocations("$s = @'\nconsole.log(1)\n'@; $s | node -");
      expect(invs).toEqual([{ kind: "node", code: "console.log(1)", varName: "$s" }]);
    });

    it('extrae $(...) solo de @"..."@ (ignora @\'...\'@ y `$(...) escapado)', () => {
      expect(extractPsHereStringSubstitutions('$x = @"\na $(gh pr create) b `$(ignored)\n"@')).toEqual(["gh pr create"]);
      expect(extractPsHereStringSubstitutions("$x = @'\na $(gh pr create)\n'@")).toEqual([]);
    });

    it("evaluateRules con dos reglas de seguridad en la misma llamada bloquea, incluso con override observe (fail-closed)", () => {
      const call = { kind: "shell", command: 'python3 -c \'import shutil as s; s.rmtree("build")\'' };
      const res = evaluateRules(call, { repoRoot: ctx.nonAuthRepo });
      expect(res.allowed).toBe(false);
      expect(["shell.interpreter-evasion", "shell.runtime-rmtree"]).toContain(res.ruleId);
      const rules = mergeRulesById(loadRules({ repoRoot: ctx.nonAuthRepo }), [
        { id: "shell.interpreter-evasion", mode: "observe" },
        { id: "shell.runtime-rmtree", mode: "observe" },
      ]);
      const overridden = evaluateRules(call, { repoRoot: ctx.nonAuthRepo, rules });
      expect(overridden.allowed).toBe(false);
      expect(overridden.observe).toBeUndefined();
    });
  });
});

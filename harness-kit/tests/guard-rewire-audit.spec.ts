import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, legacyRewireKind } from "../core/guard/guard-core.mjs";

// Auditoría L-004 de git.repo-rewire. La regla vuelve a decidir con el matcher anterior a L-004 (texto crudo,
// sin interpretar comillas) y solo levanta el bloqueo cuando cada frase prohibida es, de forma demostrable, un dato.
// Todos los comandos de este archivo son sintéticos: no vienen de transcripts.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

type Result = { allowed: boolean; ruleId?: string; reason?: string; matchDetail?: string };
const bash = (command: string): Result => evaluateRules({ kind: "shell", command }, { repoRoot });
const agy = (command: string): Result => evaluateRules({ kind: "shell", runtime: "antigravity", command }, { repoRoot });
const rewire = (command: string) => bash(command).ruleId === "git.repo-rewire";

describe("git.repo-rewire (auditoría L-004): lo que L-004 dejó pasar vuelve a bloquearse", () => {
  const regressions = [
    "git --attr-source HEAD worktree add y",
    "git --attr-source HEAD branch -m a",
    "git --attr-source HEAD config core.hooksPath x",
    "git --list-cmds main worktree add y",
    "git.cmd worktree add y",
    "git.bat branch -m a",
    "git config core.hooksPath >/dev/null /tmp/otro",
    "git config core.hooksPath 2>/dev/null /tmp/otro",
    "git config --local core.hooksPath 2>/dev/null .husky-off",
    "if true; then (git worktree add ../x); fi",
    "git worktree add>/dev/null ../x",
    "git>/dev/null worktree add ../x",
    "(git worktree prune)",
    "(cd . && git worktree prune)",
    "echo hi # it's\ngit worktree add ../x",
    "echo hi # it's\ngit branch -m otra",
    "echo foo\\\\\ngit worktree add ../x",
    "OTRO=/tmp/h git --config-env core.hooksPath=OTRO status",
    "git rebase --exec 'git worktree add ../x' HEAD~1",
    "cat <<< 'git worktree add ../x' | sh",
    "perl -e 'system(\"git worktree add ../x\")'",
    "trap 'git worktree add ../x' EXIT",
    "env -S 'git worktree add ../x'",
    "node harness-kit/core/scripts/harness-base-wt.mjs --base main -- 'git config core.hooksPath /tmp/otro; git branch -m feat/1-x renombrada'",
  ];
  it.each(regressions)("bloquea: %s", (command) => {
    const res = bash(command);
    expect(res).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
    expect(res.matchDetail, "matchDetail para telemetría").toBeTruthy();
  });

  it("también en PowerShell (runtime antigravity)", () => {
    for (const command of ["(git worktree prune)", "git config core.hooksPath >$null C:/otro", "git.cmd branch -m a"]) {
      expect(agy(command), command).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
    }
  });
});

describe("git.repo-rewire (auditoría L-004): formas que el matcher anterior no veía y ahora se bloquean", () => {
  const added = [
    "git 'worktree' add y",
    'git "worktree" add y',
    'g"i"t worktree add y',
    "git wor\\ktree add y",
    "git worktree \\\n add y",
    "git worktree a\\\ndd y",
    'git worktree "add" y',
    "git branch -vm a",
    "git branch -fm a b",
    "git branch --mov a b",
    "git branch --mo main renombrada",
    "git branch -m<<'true'\ntrue",
    "git -c 'core.hooksPath=x' commit -m a",
    'git -c "core.hooksPath=x" commit -m a',
  ];
  it.each(added)("bloquea: %s", (command) => {
    expect(bash(command)).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
  });
});

describe("git.repo-rewire (auditoría L-004): el bloqueo se levanta solo cuando la frase es un dato", () => {
  const lifted = [
    // Lectura de core.hooksPath: imprime el valor, no cambia nada.
    "git config --show-origin core.hooksPath",
    "git config get core.hooksPath",
    "git config --get core.hooksPath",
    "git config --get-all core.hooksPath",
    "git config --show-origin --get core.hooksPath",
    "git config --local --get core.hooksPath",
    "git config --type=path core.hooksPath",
    "git config --show-origin core.hooksPath > /dev/null",
    "git config --show-origin core.hooksPath 2>&1 | cat",
    // Texto entre comillas o en un heredoc de un comando que lo guarda, lo imprime o lo envía.
    'git commit -m "git config core.hooksPath x"',
    "git commit -m \"$(cat <<'EOF'\ndocs: no usar git worktree add\nEOF\n)\"",
    "git add -A && git commit -m \"$(cat <<'EOF'\ndocs: no usar git worktree add\nEOF\n)\" && git push",
    "gh pr comment 12 --body 'No uses `git worktree add`; usa harness-base-wt'",
    "gh pr comment 12 --body \"$(cat <<'EOF'\nNo uses git branch -m otra\nEOF\n)\"",
    "echo 'git worktree add ../x'",
    "grep -rn 'git branch -m' docs",
    "rg -n 'git worktree add' harness-kit/core/guard",
    "cat > notas.md <<'EOF'\nno usar git worktree add\nEOF",
    "cat > notas.md <<'EOF'\nno usar git worktree add\nEOF\ngit config --get core.hooksPath",
    "git commit -F - <<'EOF'\ngit branch -m x\nEOF\ngit commit -m \"git worktree add\"",
    "gh pr comment 12 --body \"no usar git worktree add\" --body-file - <<'EOF'\nhola\nEOF",
    "cd repo && git status -s && echo 'pendiente: git branch -m'",
    "P=abc123; multica issue comment add \"$P\" --body 'no usar git worktree add'",
  ];
  it.each(lifted)("no bloquea: %s", (command) => {
    expect(bash(command).ruleId).not.toBe("git.repo-rewire");
  });
});

describe("git.repo-rewire (auditoría L-004): entre comillas no alcanza para levantar el bloqueo", () => {
  const stillBlocked: Array<[string, string]> = [
    ["la cadena se la pasa a otro shell", "sh -c 'git worktree add ../x'"],
    ["la cadena se la pasa a otro shell", 'bash -lc "git branch -m otra"'],
    ["eval", "eval 'git worktree add ../x'"],
    ["xargs", "echo ../x | xargs -I{} git worktree add {}"],
    ["intérprete", "node -e \"require('child_process').execSync('git worktree add ../x')\""],
    ["intérprete", "python -c \"import os; os.system('git branch -m otra')\""],
    ["PowerShell", "powershell -Command \"git worktree add ../x\""],
    ["PowerShell: comillas tipográficas", "echo \u2018x\u2019; git worktree add ../x"],
    ["PowerShell: here-string", "@'\ngit worktree add ../x\n'@ | iex"],
    ["PowerShell: subexpresión", 'Write-Output "$(git worktree add ../x)"'],
    ["PowerShell: iex", "echo 'git worktree add ../x' | iex"],
    ["un dato y además un comando que puede ejecutarlo", "echo 'git worktree add ../x' > paso.sh; bash paso.sh"],
    ["un dato y además un comando que puede ejecutarlo", "echo 'git branch -m otra' | sh"],
    ["un dato y además un script de Node", "echo 'git worktree add ../x'; node scripts/x.mjs"],
    ["el delimitador del heredoc sigue", "cat <<EOF-1\nEOF\ngit worktree add ../x\nEOF-1"],
    ["el delimitador del heredoc sigue", "cat <<'EOF'x\nEOF\ngit worktree add ../x\nEOFx"],
    ["retorno de carro", "cat <<'EOF'\r\nhola\r\nEOF\r\ngit worktree add ../x"],
    // Para bash el retorno de carro es una palabra más: esto ESCRIBE core.hooksPath (con ese carácter como valor).
    ["retorno de carro", "git config core.hooksPath \r\ncat <<'EOF' > f1\r\nx\r\nEOF\r\n"],
    ["retorno de carro", "git config core.hooksPath \r\ncat <<'EOF' > f1\nx\nEOF\n"],
    ["heredoc hacia un comando que no es de datos", "tee notas.md <<'EOF'\nno usar git worktree add\nEOF\ngit config --get core.hooksPath"],
    ["variable que cambia qué se ejecuta", "MULTICA_CLI_PATH=eval; $MULTICA_CLI_PATH comment 'x; git worktree add ../x'"],
    ["variable que cambia qué se ejecuta", "GIT_CONFIG_COUNT=1 git commit -m 'git worktree add'"],
    ["expansión que puede ejecutar", "echo \"${x@P} git worktree add\""],
    ["expansión que puede ejecutar", "echo \"$(git worktree add ../x)\""],
    ["expansión que puede ejecutar", "echo `git worktree add ../x`"],
    ["comillas de cmd.exe en un posible .cmd", "gh pr comment 1 --body 'a\" & git worktree add ../x & \"'"],
    ["comillas de cmd.exe en un posible .cmd", "gh pr comment 1 --body 'no usar git worktree add %PATH%'"],
    ["git branch que no es un listado", "echo 'git branch -m x' ; git branch $X otra"],
    ["opción de git que ejecuta", "echo 'git worktree add'; git log --exec=x"],
    ["comentario", "echo hola # 'git worktree add ../x'\ngit worktree add ../y"],
    ["comilla a mitad de palabra", "echo a'b; git worktree add ../x; 'c"],
    ["continuación de línea", "echo 'git worktree add' \\\n; ls"],
  ];
  it.each(stillBlocked)("%s: %s", (_why, command) => {
    expect(bash(command)).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
  });

  it("los tres bloqueos de siempre siguen, con su aviso", () => {
    expect(bash("git branch -m otra").reason).toContain("git checkout -b");
    expect(bash("git worktree add ../x").reason).toContain("harness-base-wt.mjs");
    expect(bash("git config core.hooksPath /tmp/h").reason).toContain("--show-origin");
  });
});

describe("git.repo-rewire (auditoría L-004): el matcher nuevo decide igual que las tres regex originales", () => {
  const ORIGINAL: Array<[string, RegExp]> = [
    ["rename", /(^|[^a-zA-Z0-9_])git\b.*?\bbranch\b.*?(\s|^)(-m|-M|--move)(\s|$)/i],
    ["worktree", /(^|[^a-zA-Z0-9_])git\b.*?\bworktree\s+(add|move|remove|prune|repair)\b/i],
    ["hooks", /(^|[^a-zA-Z0-9_])git\b.*?(\bconfig\b.*?\bcore\.hooksPath|(\s|^)-c\s*core\.hooksPath=)/i],
  ];
  const original = (seg: string) => ORIGINAL.find(([, re]) => re.test(seg))?.[0] ?? "";
  // Generador determinista (mulberry32): mismas entradas en cada corrida y en cada sistema.
  const makeRng = (seed: number) => {
    let a = seed >>> 0;
    return (n: number) => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
    };
  };
  const PIECES = [
    "git", "git", "GIT", "xgit", "git2", "_git", "branch", "Branch", "branches", "-m", "-M", "--move", "-mv", "worktree",
    "add", "move", "remove", "prune", "repair", "adds", "config", "core.hooksPath", "core.hookspath=x", "-c",
    "-ccore.hooksPath=", " ", " ", " ", "\n", "\n", "\t", "\r\n", "x", "'", '"', "=", ".", "-", "(", ")", "#", "/", "$",
    "é", "\u00a0", "\u2028", "", "a b", "echo",
  ];

  it("GIVEN 60.000 segmentos armados al azar WHEN deciden los dos THEN el tipo es el mismo en todos", () => {
    const rnd = makeRng(20261217);
    const seen = { rename: 0, worktree: 0, hooks: 0, "": 0 };
    for (let t = 0; t < 60000; t++) {
      // Dos de cada tres empiezan con `git`: sin eso casi ningún segmento llega a ser un caso positivo.
      let seg = rnd(3) ? "git " : "";
      for (let i = 1 + rnd(14); i > 0; i--) seg += PIECES[rnd(PIECES.length)] + (rnd(3) ? " " : "");
      const expected = original(seg);
      seen[expected as keyof typeof seen]++;
      if (legacyRewireKind(seg) !== expected) expect(legacyRewireKind(seg), JSON.stringify(seg)).toBe(expected);
    }
    // El generador tiene que ejercitar los tres tipos, no solo el caso "nada".
    expect(Math.min(seen.rename, seen.worktree, seen.hooks), JSON.stringify(seen)).toBeGreaterThan(200);
  });

  it("GIVEN una línea de 55 KB que a las regex originales les lleva minutos WHEN decide el matcher nuevo THEN tarda milisegundos", () => {
    const big = "git branch ".repeat(5000);
    const t0 = performance.now();
    expect(legacyRewireKind(big)).toBe("");
    expect(rewire(big)).toBe(false);
    // Margen holgado para CI en Windows: en Linux son unos 200 ms para toda la evaluación del guard.
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});

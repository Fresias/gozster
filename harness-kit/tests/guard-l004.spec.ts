import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, loadRules, mergeRulesById } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { normalize } from "../core/guard/normalize.mjs";
// @ts-expect-error - mjs module
import { buildEvent } from "../core/guard/telemetry.mjs";

// Calibración del guard para L-004 (PR 2). Los comandos de abajo son los que el guard bloqueó de verdad en
// L-003B, recortados (sin ids, sin rutas de máquina). Este spec no importa módulos nuevos: sobre la base
// falla por aserción (es el spec trampa del probe).

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

type Result = { allowed: boolean; ruleId?: string; reason?: string; matchDetail?: string; observe?: boolean; inject?: boolean; context?: string };
const bash = (command: string): Result => evaluateRules({ kind: "shell", command }, { repoRoot });
const agy = (command: string): Result => evaluateRules({ kind: "shell", runtime: "antigravity", command }, { repoRoot });

// Marcas de sesión aisladas por corrida: HARNESS_TELEMETRY_DIR propio (harness-probe y la CI fijan uno compartido,
// y una marca "una vez por sesión" de una corrida anterior haría fallar la siguiente).
const telemetryDir = mkdtempSync(path.join(tmpdir(), "l004-telemetry-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;

const tempDirs: string[] = [telemetryDir];
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("git.repo-rewire (L-004): corrección quirúrgica sobre los 27 bloqueos reales", () => {
  const renames = [
    'git branch -m fix/1285-registrar-serie && grep -n "issue_prefix" harness/project.json',
    "cd repo; git branch -m agent/fullstack-eng/PROJ-1379-alta 2>&1; git log --oneline -3",
    "git branch -m feat/1412-entrenador-auxiliar; grep -rln \"puedeVerMontos\" --include=*.ts . | sort",
    "git branch -m fix/1423-cobros-vencimiento && git status -s | head",
    'git branch -m chore/1433-sync-main-develop && timeout 590 node harness-kit/core/scripts/harness-ship.mjs --issue PROJ-1433 --base develop --title "chore: sync"',
    "git branch -m chore/PROJ-1449-code-splitting; npm ci --no-audit --no-fund 2>&1 | tail -3",
    "git branch -m fix/1487-superseries-por-dia && cat >> src/lib/x.ts <<'EOF'\nexport const a = 1;\nEOF\ngit status -s",
    "git checkout -- AGENTS.md; git status -s; git branch -m feat/1496-periodo-cobros; node harness-kit/core/scripts/harness-ship.mjs --help 2>&1 | head -40",
    'Set-Location repo; git branch -m chore/1546-harness-merge-main; & "C:\\Program Files\\Git\\bin\\bash.exe" harness-kit/core/scripts/harness-gate.sh --base origin/main',
    "git branch -m perf/1545-dieta-js && git branch --show-current",
  ];
  const worktrees = [
    "cd .. && git -C repo worktree add -f ../base-1117 abc1234def >/dev/null 2>&1; cd base-1117 && npm ci >/dev/null 2>&1",
    'git worktree add -q ../base353 abc1234def 2>&1 | tail -1; cmd //c mklink /J "..\\\\base353\\\\node_modules" "node_modules" > /dev/null',
    "mkdir -p ../wt; for b in fs-r1 fs-r2; do git worktree add -q --detach ../wt/$b origin/eval/1117-$b; done; ls ../wt",
    "git commit -q -F - <<'EOF'\ntest: caso nuevo\nEOF\ngit log --oneline -1; git worktree add -q ../base-1299 origin/develop && cp tests/e2e/x.e2e.ts ../base-1299/tests/e2e/",
    "cd ..; git -C repo worktree add -q --detach qa-base-1409 origin/main 2>&1 | tail -2; cd qa-base-1409 && npx vitest run harness-kit/tests/claim-check.spec.ts",
    'git worktree list | head -3; T=$(mktemp -d); git worktree add -q --detach "$T" origin/perf/1408-carga && cd "$T" && git merge --no-commit --no-ff origin/develop',
    "set -e; W=../wt-develop; git worktree add -q --detach $W origin/develop; cp scripts/limpiar.* $W/scripts/",
    "git fetch -q origin main; git worktree add -q --detach ../_main_check origin/main 2>&1 | tail -1; cd ../_main_check && node x.mjs --check; cd - >/dev/null; git worktree remove --force ../_main_check",
  ];

  it.each(renames)("sigue bloqueado renombrar la rama, y el aviso dice qué hacer en su lugar: %s", (command) => {
    const res = bash(command);
    expect(res).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
    expect(res.reason).toContain("Recablear el repo (worktrees, renombrar ramas, hooksPath) está prohibido para agentes");
    expect(res.reason).toContain("git checkout -b <tipo>/<n>-<slug>");
    expect(res.reason).toContain("harness-ship.mjs --issue");
    expect(res.matchDetail).toMatch(/^git branch -m \S+/);
  });

  it.each(worktrees)("sigue bloqueado crear o quitar worktrees a mano, y el aviso apunta a harness-base-wt: %s", (command) => {
    const res = bash(command);
    expect(res).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
    expect(res.reason).toContain("harness-base-wt.mjs");
    expect(res.matchDetail).toMatch(/worktree (add|remove)/);
  });

  it("falso positivo real: el texto dentro de un argumento entre comillas no es un comando", () => {
    const real =
      'cd "../trabajo" && P=abc123; ME=def456 "$MULTICA_CLI_PATH" issue create --title "[FEAT]: pestañas (no usar git branch -m ni git worktree add)" --description-file subs/b.md --parent $P --output json | grep -o \'"identifier":"[^"]*"\'';
    expect(bash(real).ruleId).not.toBe("git.repo-rewire");
    for (const command of [
      'git commit -m "docs: por qué no usamos git worktree add"',
      "rg -n 'git branch -m' harness-kit/core/guard",
      'echo "git config core.hooksPath .husky"',
      "gh pr comment 12 --body 'probé git branch -M main y falla'",
    ]) {
      expect(bash(command).ruleId, command).not.toBe("git.repo-rewire");
    }
  });

  it("bloqueo real en Antigravity: leer el hooksPath no es recablear", () => {
    const real = "Set-Location repo; git config --show-origin core.hooksPath; Get-ChildItem .husky -ErrorAction SilentlyContinue";
    expect(agy(real).ruleId).not.toBe("git.repo-rewire");
    for (const command of [
      "git config --show-origin core.hooksPath",
      "git config --get core.hooksPath",
      "git config get core.hooksPath",
      "git config --local --show-origin --show-scope core.hooksPath 2>/dev/null",
      "git config core.hooksPath",
    ]) {
      expect(bash(command).ruleId, command).not.toBe("git.repo-rewire");
    }
  });

  it.each([
    "git config core.hooksPath .husky",
    "git config --local core.hooksPath /dev/null",
    "git config --unset core.hooksPath",
    "git config set core.hooksPath x",
    "git config --show-origin core.hooksPath nuevo-valor",
    "git -c core.hooksPath=/dev/null commit -m x",
    'git -c "core.hooksPath=/dev/null" commit -m x',
    "git config --global --add core.hooksPath x",
  ])("cambiar o saltear el hooksPath sigue bloqueado: %s", (command) => {
    const res = bash(command);
    expect(res).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
    expect(res.reason).toContain("git config --show-origin core.hooksPath");
  });

  it.each([
    'bash -c "git worktree add ../x origin/main"',
    "echo $(git branch -m otra)",
    "eval 'git branch -m otra'",
    'powershell -Command "git branch -M main"',
    "git worktree prune",
    "git branch -fM main",
    "git branch --move vieja nueva",
    "FOO=1 git worktree move a b",
    '"/c/Program Files/Git/bin/git.exe" branch -m otra',
  ])("lo que puede ejecutar el texto citado, y las variantes, siguen bloqueadas (fail-closed): %s", (command) => {
    expect(bash(command)).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
  });

  it.each([
    'git work""tree add ../x',
    "git work''tree add ../x",
    'g"i"t worktree add ../x',
    "g''it worktree add ../x",
    'git br""anch -m x',
    "git b'r'anch -M x",
    'git config core.hooks""Path .x',
    "git -c core.hooks''Path=/x commit",
  ])("una palabra partida con comillas no saltea el tokenizador (GOZS-1602, QA): %s", (command) => {
    expect(bash(command)).toMatchObject({ allowed: false, ruleId: "git.repo-rewire" });
  });

  it("lo que ya estaba permitido sigue permitido", () => {
    for (const command of ['git commit -m "fix worktree add docs"', "git config --show-origin core.hooksPath", "git worktree list", "git branch -a", "git branch --merged", "git checkout -b fix/12-algo", "git config user.email"]) {
      expect(bash(command).ruleId, command).not.toBe("git.repo-rewire");
    }
  });
});

describe("shell.rm-rf (L-004): sigue 100 % bloqueado; cambia el aviso y la telemetría", () => {
  const realBash = [
    "rm -rf test-results playwright-report",
    "rm -rf test-results && npx playwright test tests/e2e/x.e2e.ts",
    "cd repo && rm -rf pkg && mkdir pkg",
    "rm -rf ../capturas-1406 ../qa-tmp",
    "rm -rf node_modules && npm ci",
    "rm -rf src/__tests__/tmp1445",
    "rm -fr scratch bench",
    "rm -r -f probe",
    "rm --recursive --force .next",
    "ls; rm -rf reply.md pr-body.md ship.log",
  ];
  const realPwsh = [
    "Remove-Item -Recurse -Force pkg",
    "Remove-Item -Recurse -Force .next -ErrorAction SilentlyContinue",
    "Remove-Item .harness\\probes -Recurse -Force",
    "Remove-Item reply.md; Remove-Item -Recurse -Force -Confirm:$false capturas, evidencia",
    'Remove-Item -Recurse -Force "$w\\paquete"',
    'Remove-Item -Recurse -Force "..\\trz"',
  ];

  it.each(realBash)("bash: bloquea, apunta a harness-clean y registra el fragmento: %s", (command) => {
    const res = bash(command);
    expect(res).toMatchObject({ allowed: false, ruleId: "shell.rm-rf" });
    expect(res.reason).toContain("Recursive force delete");
    expect(res.reason).toContain("node harness-kit/core/scripts/harness-clean.mjs");
    expect(res.matchDetail).toMatch(/^rm\s/);
    expect(res.matchDetail).not.toContain("&&");
  });

  it.each(realPwsh)("PowerShell: bloquea, apunta a harness-clean y registra el fragmento: %s", (command) => {
    const res = agy(command);
    expect(res).toMatchObject({ allowed: false, ruleId: "shell.rm-rf" });
    expect(res.reason).toContain("node harness-kit/core/scripts/harness-clean.mjs");
    expect(res.matchDetail).toMatch(/Remove-Item .*-Recurse/);
  });

  it("no hay lista de rutas permitidas en el guard: ni los temporales más obvios pasan", () => {
    for (const command of ["rm -rf .next", "rm -rf test-results", "rm -rf /tmp/x", "rm -rf ./node_modules/.cache"]) {
      expect(bash(command), command).toMatchObject({ allowed: false, ruleId: "shell.rm-rf" });
    }
  });

  it("el evento de telemetría del bloqueo lleva reason y match (v4)", () => {
    const call = normalize({ tool_name: "Bash", tool_input: { command: "cd x && rm -rf pkg && ls" }, session_id: "s-l004" });
    const ev = buildEvent(call, evaluateRules(call, { repoRoot }));
    expect(ev).toMatchObject({ decision: "block", rule: "shell.rm-rf", match: "rm -rf pkg" });
    expect(ev.reason).toContain("harness-clean.mjs");
  });

  it("el script al que apunta el aviso no queda bloqueado por el guard", () => {
    expect(bash("node harness-kit/core/scripts/harness-clean.mjs test-results pkg ../capturas").allowed).toBe(true);
    expect(bash("node harness-kit/core/scripts/harness-base-wt.mjs --base main --copy src/a.spec.ts -- npx vitest run src/a.spec.ts").allowed).toBe(true);
  });
});

describe("db.append-only (L-004): mismo criterio que el gate, contra origin/main", () => {
  let repo = "";
  const edit = (file: string): Result =>
    evaluateRules(normalize({ tool_name: "Edit", tool_input: { file_path: file, old_string: "a", new_string: "b" } }), { repoRoot: repo });
  const mig = (name: string) => path.join(repo, "supabase", "migrations", name);

  beforeAll(() => {
    repo = temp("l004-append-");
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
    git("init", "-b", "main");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test Bot");
    mkdirSync(path.join(repo, "supabase", "migrations"), { recursive: true });
    writeFileSync(mig("20270101000000_en_produccion.sql"), "-- a\n");
    git("add", ".");
    git("commit", "-m", "init");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    git("checkout", "-b", "feature/9-migracion");
    writeFileSync(mig("20270102000000_de_esta_rama.sql"), "-- a\n");
    git("add", ".");
    git("commit", "-m", "feat: migracion nueva");
    writeFileSync(mig("20270103000000_sin_commitear.sql"), "-- a\n");
  });

  it("una migración que ya está en origin/main no se toca", () => {
    const res = edit(mig("20270101000000_en_produccion.sql"));
    expect(res).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    expect(res.reason).toContain("Modifying existing migrations in supabase/migrations/ is forbidden");
  });

  it("con otra capitalización de la ruta tampoco (NTFS/APFS llegan al mismo archivo)", () => {
    writeFileSync(mig("20270101000000_EN_PRODUCCION.sql"), "-- a\n");
    expect(edit(mig("20270101000000_EN_PRODUCCION.sql")).ruleId).toBe("db.append-only");
  });

  it("una migración creada en esta rama se puede corregir, commiteada o no", () => {
    expect(edit(mig("20270102000000_de_esta_rama.sql")).ruleId).not.toBe("db.append-only");
    expect(edit(mig("20270103000000_sin_commitear.sql")).ruleId).not.toBe("db.append-only");
  });

  it("un archivo nuevo siempre se puede crear", () => {
    const res = evaluateRules(normalize({ tool_name: "Write", tool_input: { file_path: mig("20270104000000_nueva.sql"), content: "-- x" } }), { repoRoot: repo });
    expect(res.ruleId).not.toBe("db.append-only");
  });

  it("sin una referencia de producción para comparar, todo archivo existente queda congelado (fail-closed)", () => {
    const bare = temp("l004-append-nogit-");
    mkdirSync(path.join(bare, "supabase", "migrations"), { recursive: true });
    const file = path.join(bare, "supabase", "migrations", "20270101000000_x.sql");
    writeFileSync(file, "-- a\n");
    const res = evaluateRules(normalize({ tool_name: "Edit", tool_input: { file_path: file, old_string: "a", new_string: "b" } }), { repoRoot: bare });
    expect(res).toMatchObject({ allowed: false, ruleId: "db.append-only" });
  });
});

describe("multica.prefer-ctx (L-004): en observe, deja de bloquear y sigue contando; L-005: apagada en el proyecto", () => {
  it("Antigravity con `multica issue get` crudo: pasa; en observe queda registrado y apagada no deja rastro", () => {
    const off = agy("multica issue get PROJ-1 --output json");
    expect(off.allowed).toBe(true);
    expect(off.ruleId).toBeUndefined();
    const res = evaluateRules(
      { kind: "shell", runtime: "antigravity", command: "multica issue get PROJ-1 --output json" },
      { repoRoot, rules: mergeRulesById(loadRules({ repoRoot }), [{ id: "multica.prefer-ctx", mode: "observe" }]) },
    );
    expect(res).toMatchObject({ allowed: true, observe: true, ruleId: "multica.prefer-ctx" });
  });
});

// L-005: con `ctx` disponible la regla dispara por contexto (guard-l005.spec.ts). Estas líneas son de subagente
// (`isSidechain`), que no mueven `ctx`: ejercitan la caída a los umbrales acumulados de L-004.
describe("remediate.session-bloat (L-004, sin ctx): aviso a 10 M de cache_read o 90 llamadas, aviso fuerte a 20 M", () => {
  const line = (id: string, cacheRead: number, tools = 0) =>
    JSON.stringify({
      type: "assistant",
      isSidechain: true,
      message: {
        id,
        content: Array.from({ length: tools }, (_, i) => ({ type: "tool_use", id: `${id}-t${i}`, name: "Bash", input: {} })),
        usage: { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: cacheRead },
      },
    }) + "\n";

  function session(name: string) {
    const dir = temp("l004-bloat-");
    const transcript = path.join(dir, `${name}.jsonl`);
    writeFileSync(transcript, "");
    const post = (rules?: unknown): Result =>
      evaluateRules(
        { phase: "post", kind: "shell", runtime: "claude-code", command: "echo hi", output: "hi", raw: { session_id: name, transcript_path: transcript } },
        { repoRoot: dir, ...(rules ? { rules } : {}) },
      );
    const add = (text: string) => writeFileSync(transcript, text, { flag: "a" });
    return { dir, post, add };
  }

  it("debajo de los umbrales no dice nada", () => {
    const s = session("s-chica");
    s.add(line("m1", 9_999_999, 89));
    expect(s.post().ruleId).not.toBe("remediate.session-bloat");
  });

  it("al pasar 10 M avisa una vez; al pasar 20 M avisa fuerte una vez; después calla", () => {
    const s = session("s-crece");
    s.add(line("m1", 6_000_000));
    expect(s.post().ruleId).toBeUndefined();
    s.add(line("m2", 4_500_000));
    const first = s.post();
    expect(first).toMatchObject({ allowed: true, inject: true, ruleId: "remediate.session-bloat" });
    expect(first.context).toContain("10.5 M de cache_read");
    expect(first.context).toContain(".harness/progress.md");
    expect(first.context).not.toContain("No relances suites");
    expect(first.matchDetail).toBe("nivel 1: cache_read 10500000, llamadas 0");
    s.add(line("m3", 1_000_000));
    expect(s.post().ruleId).toBeUndefined();
    s.add(line("m4", 9_000_000));
    const second = s.post();
    expect(second).toMatchObject({ inject: true, ruleId: "remediate.session-bloat" });
    expect(second.context).toContain("Contexto muy grande: 20.5 M de cache_read");
    expect(second.context).toContain("No relances suites");
    expect(second.context).not.toContain("cerrá la sesión");
    s.add(line("m5", 30_000_000));
    expect(s.post().ruleId).toBeUndefined();
  });

  it("90 llamadas a herramientas disparan el primer aviso aunque el cache_read sea bajo", () => {
    const s = session("s-llamadas");
    s.add(line("m1", 1_000, 89));
    expect(s.post().ruleId).toBeUndefined();
    s.add(line("m2", 1_000, 1));
    const res = s.post();
    expect(res).toMatchObject({ inject: true, ruleId: "remediate.session-bloat" });
    expect(res.context).toContain("90 llamadas a herramientas");
  });

  it("una sesión que salta directo a 20 M recibe solo el aviso fuerte", () => {
    const s = session("s-salto");
    s.add(line("m1", 25_000_000));
    expect(s.post().context).toContain("Contexto muy grande");
    expect(s.post().ruleId).toBeUndefined();
  });

  it("los umbrales salen de rules.json y un override local los cambia sin tocar código", () => {
    const declared = (loadRules({ repoRoot }) as Array<Record<string, unknown>>).find((r) => r.id === "remediate.session-bloat");
    expect(declared).toMatchObject({ phase: "post", cacheReadWarn: 10_000_000, callsWarn: 90, cacheReadStrong: 20_000_000 });
    const s = session("s-override");
    s.add(line("m1", 2_000_000));
    expect(s.post().ruleId).toBeUndefined();
    const rules = mergeRulesById(loadRules({ repoRoot }), [{ id: "remediate.session-bloat", cacheReadWarn: 1_000_000 }]);
    expect(s.post(rules).ruleId).toBe("remediate.session-bloat");
  });

  it("solo Claude Code: sin transcript (otros runtimes) no hay aviso ni error", () => {
    const dir = temp("l004-bloat-agy-");
    const res = evaluateRules(
      { phase: "post", kind: "shell", runtime: "antigravity", command: "echo hi", output: "hi", raw: { conversationId: "c1" } },
      { repoRoot: dir },
    );
    expect(res.ruleId).not.toBe("remediate.session-bloat");
    const noTranscript = evaluateRules(
      { phase: "post", kind: "shell", runtime: "claude-code", command: "echo hi", output: "hi", raw: { session_id: "s-x" } },
      { repoRoot: dir },
    );
    expect(noTranscript.ruleId).not.toBe("remediate.session-bloat");
  });

  it("el aviso queda en telemetría con su nivel en `match`", () => {
    const s = session("s-tel");
    s.add(line("m1", 12_000_000));
    const call = { phase: "post", kind: "shell", runtime: "claude-code", command: "echo hi", output: "hi", raw: { session_id: "s-tel2" } };
    const ev = buildEvent(call, s.post());
    expect(ev).toMatchObject({ rule: "remediate.session-bloat", match: "nivel 1: cache_read 12000000, llamadas 0" });
  });
});

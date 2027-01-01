import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, isObserveAllowed, loadRules, mergeRulesById, observeViolations, ruleMode, wakeupEveryMinutes } from "../core/guard/guard-core.mjs";

// L-005 (parte guard): modo `off`, remediate.session-bloat por contexto, multica.prefer-until,
// gh.pr-checkout-detach (reescritura) y gh.prefer-pr-checks.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");

type Result = Record<string, any>;
type Mode = "observe" | "enforce" | "off";

const telemetryDir = mkdtempSync(path.join(tmpdir(), "l005-telemetry-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
const temps: string[] = [telemetryDir];
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});
const temp = (prefix: string) => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  temps.push(dir);
  return dir;
};

const withModes = (modes: Record<string, Mode>) =>
  mergeRulesById(loadRules({ repoRoot }), Object.entries(modes).map(([id, mode]) => ({ id, mode })));
const run = (command: string, rules?: unknown, runtime = "claude-code"): Result =>
  evaluateRules({ kind: "shell", phase: "pre", runtime, command, cwd: repoRoot }, { repoRoot, ...(rules ? { rules } : {}) });

const FORCE_PUSH = "git push --force";

describe("modo off: interruptor sin revertir código (solo reglas de la lista cerrada)", () => {
  it("off vale para la lista cerrada y queda en enforce (fail-closed) para reglas de seguridad", () => {
    expect(ruleMode("shell.native-read", [{ id: "shell.native-read", mode: "off" }])).toBe("off");
    expect(ruleMode("git.force-push", [{ id: "git.force-push", mode: "off" }])).toBe("enforce");
    expect(observeViolations([{ id: "git.force-push", mode: "off" }, { id: "shell.native-read", mode: "off" }])).toEqual(["git.force-push"]);
    for (const id of ["multica.prefer-until", "gh.pr-checkout-detach", "gh.prefer-pr-checks"]) expect(isObserveAllowed(id), id).toBe(true);
  });

  it("una regla de seguridad con mode off sigue bloqueando", () => {
    const res = run(`${FORCE_PUSH} origin main`, withModes({ "git.force-push": "off" }));
    expect(res).toMatchObject({ allowed: false, ruleId: "git.force-push" });
  });

  it("una regla apagada no bloquea, no se registra como observe y no tapa una regla de seguridad posterior", () => {
    const rules = withModes({ "gh.prefer-pr-status": "off" });
    const res = run("gh pr view 12", rules);
    expect(res.allowed).toBe(true);
    expect(res.observe).toBeFalsy();
    expect(res.ruleId).toBeUndefined();
    expect(res.observed ?? []).not.toContain("gh.prefer-pr-status");
    expect(run(`gh pr view 12 && ${FORCE_PUSH}`, rules)).toMatchObject({ allowed: false, ruleId: "git.force-push" });
  });

  it("rules.local.json del proyecto apaga shell.native-read, remediate.native-read y multica.prefer-ctx", () => {
    const loaded = loadRules({ repoRoot });
    for (const id of ["shell.native-read", "remediate.native-read", "multica.prefer-ctx"]) expect(ruleMode(id, loaded), id).toBe("off");
    const session = `l005-off-${process.pid}-${Date.now()}`;
    const pre = evaluateRules(
      { kind: "shell", phase: "pre", runtime: "claude-code", command: "cat package.json", cwd: repoRoot, raw: { session_id: session } },
      { repoRoot },
    );
    expect(pre.allowed).toBe(true);
    expect(pre.ruleId).toBeUndefined();
    const post = evaluateRules(
      { kind: "shell", phase: "post", runtime: "claude-code", command: "cat package.json", cwd: repoRoot, output: "{}", raw: { session_id: session } },
      { repoRoot },
    );
    expect(post.ruleId).not.toBe("remediate.native-read");
    expect(post.observed ?? []).not.toContain("remediate.native-read");
    const agy = run("multica issue get PROJ-1 --output json", undefined, "antigravity");
    expect(agy.allowed).toBe(true);
    expect(agy.ruleId).toBeUndefined();
  });

  it("el código sigue ahí: con mode enforce vuelven a actuar", () => {
    const agy = run("multica issue get PROJ-1 --output json", withModes({ "multica.prefer-ctx": "enforce" }), "antigravity");
    expect(agy).toMatchObject({ allowed: false, ruleId: "multica.prefer-ctx" });
  });
});

describe("remediate.session-bloat (L-005): dispara por contexto de la última llamada", () => {
  const line = (id: string, ctx: number, extra: Record<string, unknown> = {}, tools = 0) =>
    JSON.stringify({
      type: "assistant",
      ...extra,
      message: {
        id,
        content: Array.from({ length: tools }, (_, i) => ({ type: "tool_use", id: `${id}-t${i}`, name: "Bash", input: {} })),
        usage: { input_tokens: 0, output_tokens: 1, cache_read_input_tokens: ctx },
      },
    }) + "\n";

  function session(name: string) {
    const dir = temp("l005-bloat-");
    const transcript = path.join(dir, `${name}.jsonl`);
    writeFileSync(transcript, "");
    const post = (rules?: unknown): Result =>
      evaluateRules(
        { phase: "post", kind: "shell", runtime: "claude-code", command: "echo hi", output: "hi", raw: { session_id: name, transcript_path: transcript } },
        { repoRoot: dir, ...(rules ? { rules } : {}) },
      );
    const add = (text: string) => writeFileSync(transcript, text, { flag: "a" });
    return { post, add };
  }

  it("los umbrales por defecto (L-006: ctxStrong 185000 y callsStrongDelta 60) salen de rules.json", () => {
    const declared = (loadRules({ repoRoot }) as Array<Record<string, unknown>>).find((r) => r.id === "remediate.session-bloat");
    expect(declared).toMatchObject({ ctxWarn: 150_000, ctxStrong: 185_000, cacheReadWarn: 10_000_000, callsWarn: 90, cacheReadStrong: 20_000_000, callsStrongDelta: 60 });
  });

  it("L-006: el nivel 2 dispara 60 llamadas después del nivel 1 aunque el contexto baje (compactación / turno reanudado)", () => {
    const s = session("ctx-delta");
    s.add(line("m1", 150_000, {}, 10));
    const first = s.post();
    expect(first.matchDetail).toBe("nivel 1: ctx 150000, cache_read 150000, llamadas 10");
    for (let i = 0; i < 59; i++) s.add(line(`a${i}`, 90_000, {}, 1));
    expect(s.post().ruleId).toBeUndefined();
    s.add(line("a59", 90_000, {}, 1));
    const second = s.post();
    expect(second).toMatchObject({ allowed: true, inject: true, ruleId: "remediate.session-bloat" });
    expect(second.context).toContain("Contexto muy grande");
    expect(second.matchDetail).toContain("nivel 2 (por delta de 60 llamadas)");
    expect(second.matchDetail).toContain("llamadas 70");
    s.add(line("b1", 90_000, {}, 100));
    expect(s.post().ruleId).toBeUndefined();
  });

  it("nivel 1 a 150 K y nivel 2 a 185 K, una vez cada uno; nunca pide cerrar la sesión ni bloquea", () => {
    const s = session("ctx-crece");
    s.add(line("m1", 149_999));
    expect(s.post().ruleId).toBeUndefined();
    s.add(line("m2", 150_000));
    const first = s.post();
    expect(first).toMatchObject({ allowed: true, inject: true, ruleId: "remediate.session-bloat" });
    expect(first.context).toContain("Contexto grande: 150 K tokens de contexto");
    expect(first.context).toContain("terminá el paso en curso");
    expect(first.context).toContain(".harness/progress.md (hecho, pendiente y próximo comando; 20 líneas como mucho)");
    expect(first.context).toContain("no abras trabajo nuevo");
    expect(first.context).toContain("se compacta solo y ese estado se reinyecta");
    expect(first.context).not.toContain("No relances suites");
    expect(first.matchDetail).toBe("nivel 1: ctx 150000, cache_read 299999, llamadas 0");
    s.add(line("m3", 180_000));
    expect(s.post().ruleId).toBeUndefined();
    s.add(line("m4", 220_000));
    const second = s.post();
    expect(second).toMatchObject({ allowed: true, inject: true, ruleId: "remediate.session-bloat" });
    expect(second.context).toContain("Contexto muy grande: 220 K tokens de contexto");
    expect(second.context).toContain("No relances suites ni hagas relecturas amplias: entregá o comentá lo que haya");
    expect(second.context).toContain(".harness/progress.md");
    s.add(line("m5", 400_000));
    expect(s.post().ruleId).toBeUndefined();
    for (const text of [first.context, second.context]) {
      expect(text).not.toMatch(/cerrá la sesión|sesión nueva|Pará acá/);
      expect(text).toContain("No cierres la sesión");
    }
  });

  it("con ctx disponible manda el contexto: 30 M acumulados y 300 llamadas con contexto chico no avisan", () => {
    const s = session("ctx-chico");
    for (let i = 0; i < 300; i++) s.add(line(`m${i}`, 100_000, {}, 1));
    expect(s.post().ruleId).toBeUndefined();
  });

  it("un salto directo a ctxStrong da solo el aviso fuerte", () => {
    const s = session("ctx-salto");
    s.add(line("m1", 300_000));
    expect(s.post().context).toContain("Contexto muy grande");
    expect(s.post().ruleId).toBeUndefined();
  });

  it("ctxWarn / ctxStrong se cambian desde la entrada de la regla", () => {
    const s = session("ctx-override");
    s.add(line("m1", 60_000));
    expect(s.post().ruleId).toBeUndefined();
    const rules = mergeRulesById(loadRules({ repoRoot }), [{ id: "remediate.session-bloat", ctxWarn: 50_000, ctxStrong: 55_000 }]);
    expect(s.post(rules).context).toContain("Contexto muy grande");
  });

  it("sin ctx (solo llamadas de subagente) cae a los umbrales acumulados: 10 M, 90 llamadas y 20 M", () => {
    const side = { isSidechain: true };
    const s = session("sin-ctx");
    s.add(line("m1", 6_000_000, side) + line("m2", 4_500_000, side));
    const first = s.post();
    expect(first).toMatchObject({ inject: true, ruleId: "remediate.session-bloat" });
    expect(first.context).toContain("Contexto grande: 10.5 M de cache_read");
    expect(first.matchDetail).toBe("nivel 1: cache_read 10500000, llamadas 0");
    s.add(line("m4", 10_000_000, side));
    const second = s.post();
    expect(second.context).toContain("Contexto muy grande: 20.5 M de cache_read");
    expect(second.context).not.toMatch(/cerrá la sesión|sesión nueva/);
    const calls = session("sin-ctx-llamadas");
    calls.add(line("m1", 1_000, side, 90));
    expect(calls.post().context).toContain("90 llamadas a herramientas");
  });

  it("interruptores: off calla; observe registra sin inyectar", () => {
    const s = session("ctx-modos");
    s.add(line("m1", 200_000));
    const off = mergeRulesById(loadRules({ repoRoot }), [{ id: "remediate.session-bloat", mode: "off" }]);
    expect(s.post(off).ruleId).toBeUndefined();
    const observe = mergeRulesById(loadRules({ repoRoot }), [{ id: "remediate.session-bloat", mode: "observe" }]);
    expect(s.post(observe)).toMatchObject({ allowed: true, inject: false, observe: true, ruleId: "remediate.session-bloat" });
    expect(s.post()).toMatchObject({ inject: true, ruleId: "remediate.session-bloat" });
  });
});

describe("multica.prefer-until: wakeups por intervalo corto o cron -> wakeups por condición", () => {
  it("lee intervalos de --every", () => {
    expect(wakeupEveryMinutes("10m")).toBe(10);
    expect(wakeupEveryMinutes("1h")).toBe(60);
    expect(wakeupEveryMinutes("1h30m")).toBe(90);
    expect(wakeupEveryMinutes("90s")).toBe(1.5);
    expect(wakeupEveryMinutes("15")).toBe(15);
    expect(wakeupEveryMinutes("$INTERVALO")).toBeNull();
  });

  it("bloquea --every < 60 min y --cron, también encadenados y vía MULTICA_CLI_PATH", () => {
    for (const [command, scope] of [
      ["multica issue wakeup create GOZS-1 --every 10m --message 'revisar aprobación'", "issue"],
      ["multica issue wakeup create GOZS-1 --every=59m", "issue"],
      ["multica issue wakeup create GOZS-1 --cron '*/10 * * * *'", "issue"],
      ["multica chat wakeup create --every 30m --message hola", "chat"],
      ['cd x && git status -s && "$MULTICA_CLI_PATH" chat wakeup create --every 10m --message "ver PR"', "chat"],
      ['cd x && "$MULTICA_CLI_PATH" issue wakeup create GOZS-9 --cron "0 * * * *"', "issue"],
      ["git fetch -q; multica.exe issue wakeup create GOZS-1 --every 5m", "issue"],
      ["multica issue wakeup create GOZS-1 --kind every --every 45s", "issue"],
    ] as const) {
      const res = run(command);
      expect(res, command).toMatchObject({ allowed: false, ruleId: "multica.prefer-until" });
      expect(res.reason, command).toContain(`multica ${scope} wakeup create`);
      expect(res.reason, command).toContain("un wakeup sin novedad termina sin comentar");
    }
  });

  it("el mensaje da los equivalentes reales de la CLI para issue y para chat", () => {
    const issue = run("multica issue wakeup create GOZS-1 --every 10m").reason as string;
    for (const text of [
      "--until-pr checks|merged|conflicts",
      "--until-issue <ISSUE> [--until-issue-state done|ended|in_review|blocked]",
      "--until-children-done [--stage N]",
      "--until-status <KEY>",
      "--event task.completed --filter-agent-id <uuid>",
    ]) {
      expect(issue).toContain(text);
    }
    expect(issue).not.toContain("--until-reply");
    const chat = run("multica chat wakeup create --cron '*/5 * * * *'").reason as string;
    for (const text of [
      "--until-pr <owner/repo#N>[:merged|closed|checks]",
      "--until-issue <ISSUE>",
      "--until-issues <A,B>",
      "--until-children-done <ISSUE>",
      "--until-reply <ISSUE> [--from <user>]",
      "--until-run <TASK_ID>",
    ]) {
      expect(chat).toContain(text);
    }
    expect(chat).not.toContain("--until-status");
  });

  it("no bloquea help, one-shots, eventos, condiciones, intervalos largos ni texto", () => {
    for (const command of [
      "multica issue wakeup create --help",
      "multica chat wakeup create -h",
      "multica issue wakeup create GOZS-1 --kind at --at 2026-12-26T09:00:00Z",
      // L-006 (GOZS-1896): `--after` menor a 60m ya bloquea; el one-shot de 60m o más pasa.
      "multica issue wakeup create GOZS-1 --after 60m",
      "multica chat wakeup create --at 2026-12-26T09:00:00Z --message hola",
      "multica issue wakeup create GOZS-1 --event task.completed --filter-agent-id 123e4567",
      "multica issue wakeup create GOZS-1 --until-pr checks",
      "multica issue wakeup create GOZS-1 --until-children-done --stage 2",
      "multica chat wakeup create --until-reply GOZS-1 --from gabriel",
      'cd x && "$MULTICA_CLI_PATH" chat wakeup create --until-pr Fresias/gozster#12:merged',
      "multica issue wakeup create GOZS-1 --every 60m",
      "multica issue wakeup create GOZS-1 --every 2h",
      "multica issue wakeup create GOZS-1 --every $INTERVALO",
      "multica issue wakeup list GOZS-1",
      "multica issue wakeup delete GOZS-1 --every 10m",
      "echo 'multica issue wakeup create GOZS-1 --every 10m'",
      'rg -n "multica chat wakeup create --every 10m" harness-kit',
      "git commit -m \"docs: no usar multica issue wakeup create --cron '* * * * *'\"",
      "cat > nota.md <<'EOF'\nmultica issue wakeup create GOZS-1 --every 10m\nEOF",
      'multica issue comment add GOZS-1 --content "probé multica chat wakeup create --every 10m"',
    ]) {
      expect(run(command).ruleId, command).not.toBe("multica.prefer-until");
    }
  });

  it("interruptores: observe registra y deja pasar; off no deja rastro; enforce es el modo por defecto", () => {
    const command = 'cd x && "$MULTICA_CLI_PATH" chat wakeup create --every 10m --message hola';
    expect(ruleMode("multica.prefer-until", loadRules({ repoRoot }))).toBe("enforce");
    expect(run(command, withModes({ "multica.prefer-until": "observe" }))).toMatchObject({ allowed: true, observe: true, ruleId: "multica.prefer-until" });
    const off = run(command, withModes({ "multica.prefer-until": "off" }));
    expect(off.allowed).toBe(true);
    expect(off.ruleId).toBeUndefined();
  });

  it("no tapa una regla de seguridad del mismo comando", () => {
    expect(run(`multica issue wakeup create GOZS-1 --every 10m && ${FORCE_PUSH}`)).toMatchObject({ allowed: false, ruleId: "git.force-push" });
  });
});

describe("gh.pr-checkout-detach: reescritura de `gh pr checkout <n>`", () => {
  const DETACH = (n: number | string) => `git fetch origin pull/${n}/head && git checkout --detach FETCH_HEAD`;

  it("reescribe solo la cláusula exacta y deja el resto igual", () => {
    for (const [command, rewritten] of [
      ["gh pr checkout 123", DETACH(123)],
      ["  gh  pr  checkout  7 ", `  ${DETACH(7)} `],
      ["cd x && gh pr checkout 123 && npm ci && npx vitest run a.spec.ts", `cd x && ${DETACH(123)} && npm ci && npx vitest run a.spec.ts`],
      ["git stash; gh pr checkout 45; git log --oneline -3", `git stash; ${DETACH(45)}; git log --oneline -3`],
      ["git status -s\ngh pr checkout 9\nnpx vitest run a.spec.ts", `git status -s\n${DETACH(9)}\nnpx vitest run a.spec.ts`],
      ["gh pr checkout 12 || echo 'no se pudo'", `${DETACH(12)} || echo 'no se pudo'`],
      ["gh pr checkout 1 && echo 'gh pr view 2'", `${DETACH(1)} && echo 'gh pr view 2'`],
      // Formas reales de L-004 (la mayoría de los ~60 usos): con redirección y con un filtro de salida.
      // `cd repo` y no el nombre del checkout: con shell.redundant-cd en enforce (GOZS-1896) ese `cd` se quitaría.
      ["gh pr checkout 123 2>&1", `{ ${DETACH(123)}; } 2>&1`],
      ["cd repo && gh pr checkout 1152 2>&1 | tail -2 && git log --oneline -3", `cd repo && { ${DETACH(1152)}; } 2>&1 | tail -2 && git log --oneline -3`],
      ["cd repo; gh pr checkout 1176 2>/dev/null; git log --oneline -15", `cd repo; { ${DETACH(1176)}; } 2>/dev/null; git log --oneline -15`],
      ["gh pr checkout 9 | head -n 5", `{ ${DETACH(9)}; } | head -n 5`],
    ] as const) {
      const res = run(command);
      expect(res, command).toMatchObject({ allowed: true, ruleId: "gh.pr-checkout-detach", rewrite: { command: rewritten } });
      expect(res.reason, command).toContain("git checkout --detach FETCH_HEAD");
    }
    expect(run("gh pr checkout 123", undefined, "antigravity")).toMatchObject({ ruleId: "gh.pr-checkout-detach", rewrite: { command: DETACH(123) } });
  });

  it("con flags, sin número, en pipe, tras ||, con prefijo o como texto no toca nada", () => {
    for (const command of [
      "gh pr checkout 123 --force",
      "gh pr checkout --detach 123",
      "gh pr checkout 123 -b revision",
      "gh -R Fresias/gozster pr checkout 123",
      "gh pr checkout feat/123-rama",
      "gh pr checkout https://github.com/Fresias/gozster/pull/123",
      "gh pr checkout",
      "gh pr checkout 123 456",
      "gh pr checkout 123 | tee salida.log",
      "gh pr checkout 123 2>&1 | awk '{print $1}'",
      "gh pr checkout 123 > salida.log",
      "git checkout main || gh pr checkout 123",
      "GH_TOKEN=x gh pr checkout 123",
      "echo 'gh pr checkout 123'",
      'rg -n "gh pr checkout 123" docs',
      "cat > nota.md <<'EOF'\ngh pr checkout 123\nEOF",
      "gh pr checkout 5 && echo 'x; gh pr checkout 6; y'",
      "gh pr checkout --help",
      "gh pr list --limit 5",
    ]) {
      const res = run(command);
      expect(res.rewrite, command).toBeUndefined();
      expect(res.ruleId, command).not.toBe("gh.pr-checkout-detach");
    }
  });

  it("runtimes sin soporte de reescritura quedan igual", () => {
    for (const runtime of ["gemini-cli", "opencode", "codex"]) {
      expect(run("gh pr checkout 123", undefined, runtime).rewrite, runtime).toBeUndefined();
    }
  });

  it("interruptores: off pasa sin cambios; observe registra sin reescribir", () => {
    const off = run("cd x && gh pr checkout 123 && npm ci", withModes({ "gh.pr-checkout-detach": "off" }));
    expect(off.allowed).toBe(true);
    expect(off.rewrite).toBeUndefined();
    expect(off.ruleId).toBeUndefined();
    const observe = run("gh pr checkout 123", withModes({ "gh.pr-checkout-detach": "observe" }));
    expect(observe).toMatchObject({ allowed: true, observe: true, ruleId: "gh.pr-checkout-detach" });
    expect(observe.rewrite).toBeUndefined();
  });

  it("convive con shell.redundant-cd: en enforce se pliegan las dos; en observe el cd se registra y queda", () => {
    const command = `cd "${repoRoot}" && gh pr checkout 123 && git log -1`;
    const both = run(command, withModes({ "shell.redundant-cd": "enforce" }));
    expect(both).toMatchObject({ ruleId: "gh.pr-checkout-detach", rewrite: { command: `${DETACH(123)} && git log -1` } });
    const observed = run(command, withModes({ "shell.redundant-cd": "observe" }));
    expect(observed).toMatchObject({ ruleId: "gh.pr-checkout-detach", rewrite: { command: `cd "${repoRoot}" && ${DETACH(123)} && git log -1` } });
    expect(observed.observed).toContain("shell.redundant-cd");
  });

  it("una regla que bloquea en el mismo comando gana sobre la reescritura", () => {
    expect(run(`gh pr checkout 123 && ${FORCE_PUSH}`)).toMatchObject({ allowed: false, ruleId: "git.force-push" });
    expect(run("gh pr checkout 123 && gh pr checks 123", withModes({ "gh.prefer-pr-checks": "enforce" }))).toMatchObject({
      allowed: false,
      ruleId: "gh.prefer-pr-checks",
    });
  });
});

describe("gh.prefer-pr-checks: regla propia para `gh pr checks`; `gh pr view` sigue en observe", () => {
  it("el proyecto la tiene apagada en L-005 (el replay de L-004 dio 65 bloqueos por semana sin ahorro demostrado)", () => {
    const res = run("gh pr checks 762");
    expect(res.allowed).toBe(true);
    expect(res.ruleId).toBeUndefined();
  });

  it("con la regla en enforce, gh pr checks bloquea y apunta a harness-pr-status con --wait-checks", () => {
    for (const [command, n] of [
      ["gh pr checks 762", "762"],
      ["gh -R Fresias/gozster pr checks 762", "762"],
      ["cd x && git fetch -q && gh pr checks", "<n>"],
    ] as const) {
      const res = run(command, withModes({ "gh.prefer-pr-checks": "enforce" }));
      expect(res, command).toMatchObject({ allowed: false, ruleId: "gh.prefer-pr-checks" });
      expect(res.reason, command).toContain(`node harness-kit/core/scripts/harness-pr-status.mjs ${n} [--wait-checks]`);
    }
  });

  it("gh pr view queda en observe con su regla de siempre", () => {
    expect(run("gh pr view 762 --json state")).toMatchObject({ allowed: true, observe: true, ruleId: "gh.prefer-pr-status" });
  });

  it("no dispara con --watch, help, texto ni otros subcomandos", () => {
    for (const command of ["gh pr checks 1 --watch --interval 30", "gh pr checks --help", "echo 'gh pr checks 1'", "gh run view 5", "gh pr list --limit 5"]) {
      expect(run(command).ruleId, command).not.toBe("gh.prefer-pr-checks");
    }
  });

  it("interruptores independientes de gh.prefer-pr-status", () => {
    expect(run("gh pr checks 1", withModes({ "gh.prefer-pr-checks": "observe" }))).toMatchObject({ allowed: true, observe: true, ruleId: "gh.prefer-pr-checks" });
    const off = run("gh pr checks 1", withModes({ "gh.prefer-pr-checks": "off", "gh.prefer-pr-status": "enforce" }));
    expect(off.allowed).toBe(true);
    expect(off.ruleId).toBeUndefined();
    const mixed = run("gh pr view 1 && gh pr checks 1", withModes({ "gh.prefer-pr-status": "off", "gh.prefer-pr-checks": "enforce" }));
    expect(mixed).toMatchObject({ allowed: false, ruleId: "gh.prefer-pr-checks" });
  });

  it("el polling con gh pr checks + sleep sigue siendo shell.polling", () => {
    expect(run("gh pr checks 1; sleep 30").ruleId).toBe("shell.polling");
  });
});

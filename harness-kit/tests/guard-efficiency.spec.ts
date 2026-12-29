import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules, loadRules, mergeRulesById } from "../core/guard/guard-core.mjs";

// GOZS-993 (L-003 #7): intervenciones de eficiencia. Cada una tiene su `ruleId` y su `mode` propio;
// en `rules.json` arrancan en `observe` y aquí se ejercitan también en `enforce` vía override.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const guardCli = path.resolve(here, "..", "core", "guard", "guard-cli.mjs");

type Call = Record<string, unknown>;

// Marcas de sesión aisladas por corrida: HARNESS_TELEMETRY_DIR propio (harness-probe y la CI pueden fijar uno
// compartido) y sesiones con sufijo único, para que una corrida previa nunca consuma la marca de esta.
const telemetryDir = mkdtempSync(path.join(tmpdir(), "gozs-993-telemetry-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  rmSync(telemetryDir, { recursive: true, force: true });
});
const RUN = `${process.pid}-${Date.now()}`;
const sid = (name: string) => `${name}-${RUN}`;

function withModes(modes: Record<string, "observe" | "enforce" | "off">) {
  return mergeRulesById(
    loadRules({ repoRoot }),
    Object.entries(modes).map(([id, mode]) => ({ id, mode })),
  );
}

const enforce = (id: string) => withModes({ [id]: "enforce" });
const shell = (command: string, extra: Call = {}): Call => ({ kind: "shell", command, ...extra });

describe("GOZS-993 commit 1: multica.agent-list / multica.prefer-ctx (posición de comando)", () => {
  it("GIVEN `multica agent list` en enforce THEN bloquea y apunta a multica-ctx --agents", () => {
    for (const command of [
      "multica agent list --output json",
      '& "$env:MULTICA_CLI_PATH" agent list --output json',
      '"$MULTICA_CLI_PATH" agent list',
      "cd gozster && multica agent list",
      "FOO=1 multica.exe agent list",
    ]) {
      const res = evaluateRules(shell(command), { repoRoot, rules: enforce("multica.agent-list") });
      expect(res, command).toMatchObject({ allowed: false, ruleId: "multica.agent-list" });
      expect(res.reason).toContain("multica-ctx.mjs --agents");
    }
  });

  it("GIVEN el texto `multica agent list` fuera de posición de comando THEN no dispara", () => {
    for (const command of [
      'echo "multica agent list"',
      "rg -n 'multica agent list' AGENTS.md",
      "git commit -m 'evitar multica agent list'",
      "multica issue list --limit 5 --output json",
    ]) {
      const res = evaluateRules(shell(command), { repoRoot, rules: enforce("multica.agent-list") });
      expect(res.ruleId, command).not.toBe("multica.agent-list");
    }
  });

  it("GIVEN issue get / comment list / children crudos en Antigravity THEN multica.prefer-ctx; en Claude Code no", () => {
    const rules = enforce("multica.prefer-ctx");
    for (const command of [
      "multica issue get GOZS-1 --output json",
      "multica issue children GOZS-1 --output json",
      "multica issue comment list GOZS-1 --roots-only --summary --compact --output json",
    ]) {
      const agy = evaluateRules(shell(command, { runtime: "antigravity" }), { repoRoot, rules });
      expect(agy, command).toMatchObject({ allowed: false, ruleId: "multica.prefer-ctx" });
      expect(agy.reason).toContain("multica-ctx.mjs <ISSUE>");
      const cc = evaluateRules(shell(command, { runtime: "claude-code" }), { repoRoot, rules });
      expect(cc.ruleId, command).not.toBe("multica.prefer-ctx");
    }
    const write = evaluateRules(shell("multica issue status GOZS-1 in_review", { runtime: "antigravity" }), { repoRoot, rules });
    expect(write.ruleId).not.toBe("multica.prefer-ctx");
  });

  it("GIVEN las reglas del repo (agent-list en observe desde GOZS-1302; L-005: prefer-ctx apagada en rules.local.json) THEN ninguna bloquea; en observe prefer-ctx queda registrada", () => {
    const a = evaluateRules(shell("multica agent list"), { repoRoot });
    expect(a).toMatchObject({ allowed: true, observe: true, ruleId: "multica.agent-list" });
    const off = evaluateRules(shell("multica issue get GOZS-1", { runtime: "antigravity" }), { repoRoot });
    expect(off.allowed).toBe(true);
    expect(off.ruleId).toBeUndefined();
    const b = evaluateRules(shell("multica issue get GOZS-1", { runtime: "antigravity" }), { repoRoot, rules: withModes({ "multica.prefer-ctx": "observe" }) });
    expect(b).toMatchObject({ allowed: true, observe: true, ruleId: "multica.prefer-ctx" });
    // En enforce (override local) el mensaje sigue apuntando a los helpers.
    const c = evaluateRules(shell("multica issue get GOZS-1", { runtime: "antigravity" }), { repoRoot, rules: enforce("multica.prefer-ctx") });
    expect(c).toMatchObject({ allowed: false, ruleId: "multica.prefer-ctx" });
    expect(c.reason).toContain("--batch");
    expect(c.reason).toContain("multica-post.mjs");
  });

  it("GIVEN override observe en rules.local THEN ambas vuelven a solo registrar (siguen en la allowlist)", () => {
    const rules = withModes({ "multica.agent-list": "observe", "multica.prefer-ctx": "observe" });
    expect(evaluateRules(shell("multica agent list"), { repoRoot, rules })).toMatchObject({ allowed: true, observe: true, ruleId: "multica.agent-list" });
    expect(evaluateRules(shell("multica issue get GOZS-1", { runtime: "antigravity" }), { repoRoot, rules })).toMatchObject({
      allowed: true,
      observe: true,
      ruleId: "multica.prefer-ctx",
    });
  });

  it("GIVEN una regla de seguridad en la misma llamada THEN la eficiencia nunca la tapa", () => {
    const res = evaluateRules(shell("multica agent list && git push --force"), { repoRoot, rules: enforce("multica.agent-list") });
    expect(res).toMatchObject({ allowed: false, ruleId: "git.force-push" });
  });
});

describe("GOZS-993 commit 3: shell.native-read en PreToolUse (solo Claude Code)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "gozs-993-nr-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  let n = 0;
  const pre = (command: string, opts: { runtime?: string; session?: string; rules?: unknown } = {}) =>
    evaluateRules(
      shell(command, { runtime: opts.runtime ?? "claude-code", raw: { session_id: opts.session ?? sid(`nr-${n++}`) } }),
      { repoRoot: dir, rules: opts.rules ?? enforce("shell.native-read") },
    );

  it("GIVEN la primera lectura pura de la sesión en enforce THEN bloquea con `Read <archivo>`; la segunda pasa", () => {
    const first = pre("cat src/a.ts", { session: sid("nr-same") });
    expect(first).toMatchObject({ allowed: false, ruleId: "shell.native-read" });
    expect(first.reason).toContain("`Read src/a.ts` con offset/limit");
    expect(pre("sed -n 1,40p src/b.ts", { session: sid("nr-same") }).ruleId).not.toBe("shell.native-read");
    expect(pre("grep -n foo src/a.ts | head -5").reason).toContain("`Grep`");
  });

  it("GIVEN pipes no limitadores, heredoc writes, rutas fuera del repo o no lecturas THEN no dispara", () => {
    for (const command of [
      "cat package.json | jq .scripts",
      "cat data.json | node -e 'x'",
      "cat data.json | python -c 'x'",
      "Get-Content x.json | ConvertFrom-Json",
      "cat > notes.md <<'EOF'\nhola\nEOF",
      "cat ~/.bashrc",
      "sed -i 's/a/b/' src/a.ts",
      "git status",
    ]) {
      expect(pre(command).ruleId, command).not.toBe("shell.native-read");
    }
  });

  it("GIVEN otros runtimes THEN no dispara (el aviso post sigue siendo exclusivo de Claude Code)", () => {
    for (const runtime of ["antigravity", "gemini-cli", "opencode"]) {
      expect(pre("cat src/a.ts", { runtime }).ruleId).not.toBe("shell.native-read");
    }
  });

  it("GIVEN override observe THEN cada lectura pura se registra sin bloquear ni escribir marca de sesión", () => {
    const observe = withModes({ "shell.native-read": "observe" });
    for (let i = 0; i < 2; i++) {
      expect(pre("cat src/a.ts", { session: sid("nr-observe"), rules: observe })).toMatchObject({
        allowed: true,
        observe: true,
        ruleId: "shell.native-read",
      });
    }
    // Al pasar a enforce, la primera lectura de esa sesión sigue sin marca previa: bloquea.
    expect(pre("cat src/a.ts", { session: sid("nr-observe") }).allowed).toBe(false);
  });

  it("GIVEN las reglas del repo (L-005: apagada en rules.local.json) THEN ninguna lectura pura se bloquea ni se registra; en observe se registra", () => {
    const session = sid("nr-default");
    for (let i = 0; i < 2; i++) {
      const res = pre("cat src/a.ts", { session, rules: withModes({}) });
      expect(res.allowed).toBe(true);
      expect(res.ruleId).toBeUndefined();
      expect(pre("cat src/a.ts", { session, rules: withModes({ "shell.native-read": "observe" }) })).toMatchObject({ allowed: true, observe: true, ruleId: "shell.native-read" });
    }
  });
});

describe("GOZS-993 commit 4: gh.prefer-pr-status (posición de comando)", () => {
  const rules = enforce("gh.prefer-pr-status");

  it("GIVEN gh pr view / gh pr checks THEN apunta a harness-pr-status.mjs <n> (L-005: checks con su propia regla gh.prefer-pr-checks)", () => {
    for (const [command, n, ruleId] of [
      ["gh pr view 762 --json state,mergeable", "762", "gh.prefer-pr-status"],
      ["gh -R Fresias/gozster pr checks 762", "762", "gh.prefer-pr-checks"],
      ["git fetch -q; gh pr view", "<n>", "gh.prefer-pr-status"],
    ] as const) {
      // Cada fila con su regla en enforce: el modo del proyecto puede tener `gh.prefer-pr-checks` apagada (L-005).
      const res = evaluateRules(shell(command), { repoRoot, rules: ruleId === "gh.prefer-pr-status" ? rules : enforce(ruleId) });
      expect(res, command).toMatchObject({ allowed: false, ruleId });
      expect(res.reason).toContain(`harness-pr-status.mjs ${n}`);
    }
  });

  it("GIVEN texto entre comillas u otros subcomandos de gh THEN no dispara", () => {
    for (const command of [
      "echo 'gh pr view 1'",
      "rg -n \"gh pr checks\" harness-kit",
      "gh pr list --limit 5",
      "gh run view 123",
      "gh issue view 5",
    ]) {
      expect(evaluateRules(shell(command), { repoRoot, rules }).ruleId, command).not.toBe("gh.prefer-pr-status");
    }
  });

  it("GIVEN polling con gh pr checks + sleep THEN gana shell.polling (seguridad primero)", () => {
    expect(evaluateRules(shell("gh pr checks 1; sleep 30"), { repoRoot, rules }).ruleId).toBe("shell.polling");
  });

  it("GIVEN rules.json del repo (GOZS-1302: vuelve a observe) THEN solo registra; en enforce apunta a --body/--files", () => {
    expect(evaluateRules(shell("gh pr view 1 --json body"), { repoRoot })).toMatchObject({ allowed: true, observe: true, ruleId: "gh.prefer-pr-status" });
    const res = evaluateRules(shell("gh pr view 1 --json body"), { repoRoot, rules });
    expect(res).toMatchObject({ allowed: false, ruleId: "gh.prefer-pr-status" });
    expect(res.reason).toContain("--body");
  });
});

describe("GOZS-1129 (8): remediate.workdir-abs retirada (Claude Code pide rutas absolutas)", () => {
  const workdir = mkdtempSync(path.join(tmpdir(), "gozs-1129-wd-"));
  const repo = path.join(workdir, "gozster");
  mkdirSync(repo);
  afterAll(() => rmSync(workdir, { recursive: true, force: true }));

  it("GIVEN la ruta absoluta del repo o del workdir en Claude Code THEN no inyecta ni registra remediate.workdir-abs", () => {
    const post = (command: string) =>
      evaluateRules({ phase: "post", kind: "shell", runtime: "claude-code", command, output: "", raw: { session_id: sid("wd-retired") } }, { repoRoot: repo });
    for (const command of [`git -C "${repo}" status`, `ls "${workdir}"`]) {
      const res = post(command);
      expect(res.ruleId, command).not.toBe("remediate.workdir-abs");
      expect(res.inject, command).toBeFalsy();
    }
  });

  it("GIVEN las reglas cargadas THEN ya no existe la regla remediate.workdir-abs", () => {
    const loaded = loadRules({ repoRoot }) as Array<{ id: string }>;
    expect(loaded.some((r) => r.id === "remediate.workdir-abs")).toBe(false);
  });
});

describe("GOZS-993: cada intervención se activa/desactiva de forma independiente (AC)", () => {
  const ids = ["multica.agent-list", "multica.prefer-ctx", "shell.redundant-cd", "shell.native-read", "gh.prefer-pr-status"];

  it("GIVEN las reglas del repo (GOZS-1302 + L-004 + L-005) THEN ninguna de las 5 actúa: 3 en observe y 2 apagadas en rules.local.json", () => {
    const loaded = loadRules({ repoRoot }) as Array<{ id: string; mode?: string }>;
    const off = ["multica.prefer-ctx", "shell.native-read"];
    for (const id of ids) {
      expect(loaded.some((r) => r.id === id), id).toBe(true);
      expect(loaded.find((r) => r.id === id)?.mode, id).toBe(off.includes(id) ? "off" : "observe");
    }
  });

  it("GIVEN una sola regla en enforce THEN solo esa actúa; las demás siguen en observe", () => {
    const rules = withModes({ "gh.prefer-pr-status": "enforce", "multica.agent-list": "observe" });
    expect(evaluateRules(shell("gh pr view 1"), { repoRoot, rules }).allowed).toBe(false);
    expect(evaluateRules(shell("multica agent list"), { repoRoot, rules })).toMatchObject({ allowed: true, observe: true });
    const off = withModes({ "multica.agent-list": "enforce", "gh.prefer-pr-status": "observe" });
    expect(evaluateRules(shell("gh pr view 1"), { repoRoot, rules: off })).toMatchObject({ allowed: true, observe: true });
    expect(evaluateRules(shell("multica agent list"), { repoRoot, rules: off }).allowed).toBe(false);
  });
});

describe("GOZS-993 commit 2: shell.redundant-cd (única reescritura) + remediate.cwd-lost 1 vez por sesión", () => {
  const base = mkdtempSync(path.join(tmpdir(), "gozs-993-cd-"));
  const cwd = path.join(base, "gozster");
  mkdirSync(cwd);
  writeFileSync(path.join(base, "package.json"), "{}");
  mkdirSync(path.join(base, "harness"));
  writeFileSync(path.join(base, "harness", "rules.local.json"), JSON.stringify([{ id: "shell.redundant-cd", mode: "enforce" }]));
  afterAll(() => rmSync(base, { recursive: true, force: true }));

  const rules = enforce("shell.redundant-cd");
  const cc = (command: string, dir = cwd) => evaluateRules(shell(command, { runtime: "claude-code", cwd: dir }), { repoRoot, rules });

  it("GIVEN `cd gozster && git status` con cwd .../gozster sin gozster/gozster THEN reescribe a `git status`", () => {
    expect(cc("cd gozster && git status")).toMatchObject({
      allowed: true,
      ruleId: "shell.redundant-cd",
      rewrite: { command: "git status" },
    });
    expect(cc("Set-Location gozster; git status").rewrite).toEqual({ command: "git status" });
    expect(cc('cd "gozster" && npm test -- --run').rewrite).toEqual({ command: "npm test -- --run" });
  });

  it("GIVEN cualquier otro caso THEN no reescribe (acotado estrictamente)", () => {
    mkdirSync(path.join(base, "other"), { recursive: true });
    for (const [command, dir] of [
      ["cd src && git status", cwd], // basename distinto
      ["cd gozster", cwd], // sin resto
      ["cd gozster/src && ls", cwd], // ruta con separador
      ["cd .. && ls", cwd],
      ["git status && cd gozster && ls", cwd], // no es prefijo
      ["cd gozster && git status", path.join(base, "other")], // cwd no coincide
    ] as const) {
      expect(cc(command, dir).rewrite, command).toBeUndefined();
    }
    mkdirSync(path.join(cwd, "gozster"));
    try {
      expect(cc("cd gozster && git status").rewrite).toBeUndefined(); // <cwd>/<dir> existe: el cd es real
    } finally {
      rmSync(path.join(cwd, "gozster"), { recursive: true, force: true });
    }
  });

  it("GIVEN Antigravity THEN usa toolCall.args.Cwd; en gemini-cli/opencode nunca reescribe", () => {
    const agy = evaluateRules(
      { kind: "shell", runtime: "antigravity", command: "cd gozster && git status", cwd: base, raw: { toolCall: { args: { Cwd: cwd } } } },
      { repoRoot, rules },
    );
    expect(agy.rewrite).toEqual({ command: "git status" });
    for (const runtime of ["gemini-cli", "opencode"]) {
      expect(evaluateRules(shell("cd gozster && git status", { runtime, cwd }), { repoRoot, rules }).rewrite).toBeUndefined();
    }
  });

  it("GIVEN el resto peligroso THEN gana la regla de seguridad (la reescritura nunca lo habilita)", () => {
    expect(cc("cd gozster && git push --force")).toMatchObject({ allowed: false, ruleId: "git.force-push" });
  });

  it("GIVEN rules.json del repo (observe) THEN no reescribe y queda registrada", () => {
    const res = evaluateRules(shell("cd gozster && git status", { runtime: "claude-code", cwd }), { repoRoot });
    expect(res).toMatchObject({ allowed: true, observe: true, ruleId: "shell.redundant-cd" });
    expect(res.rewrite).toBeUndefined();
  });

  it("GIVEN guard-cli (AC) THEN devuelve updatedInput en Claude Code y overwrite en Antigravity, 0 bloqueos", () => {
    const run = (payload: unknown, runtime: string) =>
      execFileSync(process.execPath, [guardCli, "--runtime", runtime], { cwd: base, input: JSON.stringify(payload), encoding: "utf8" });
    const ccOut = JSON.parse(
      run({ session_id: "s-993", tool_name: "Bash", cwd, tool_input: { command: "cd gozster && git status", description: "d" } }, "claude-code"),
    );
    expect(ccOut.hookSpecificOutput).toMatchObject({
      hookEventName: "PreToolUse",
      permissionDecision: "allow",
      updatedInput: { command: "git status", description: "d" },
    });
    const agyOut = JSON.parse(
      run(
        { conversationId: "c-993", workspacePaths: [base], toolCall: { name: "run_command", args: { CommandLine: "cd gozster && git status", Cwd: cwd } } },
        "antigravity",
      ),
    );
    expect(agyOut).toEqual({ decision: "allow", overwrite: { CommandLine: "git status" } });
  });

  it("GIVEN 2 cd fallidos en la misma sesión THEN remediate.cwd-lost inyecta solo la primera vez", () => {
    const prev = process.env.HARNESS_TELEMETRY_DIR;
    process.env.HARNESS_TELEMETRY_DIR = path.join(base, "telemetry");
    try {
      const post = (session: string) =>
        evaluateRules(
          {
            phase: "post",
            kind: "shell",
            runtime: "claude-code",
            command: "cd gozster && ls",
            output: "bash: cd: gozster: No such file or directory",
            raw: { session_id: session },
          },
          { repoRoot },
        );
      expect(post(sid("s-a"))).toMatchObject({ inject: true, ruleId: "remediate.cwd-lost", cwdLost: true });
      const second = post(sid("s-a"));
      expect(second.inject).toBeFalsy();
      expect(second.cwdLost).toBe(true); // la telemetría sigue viendo el cwd perdido
      expect(post(sid("s-b"))).toMatchObject({ inject: true, ruleId: "remediate.cwd-lost" });
    } finally {
      if (prev === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
      else process.env.HARNESS_TELEMETRY_DIR = prev;
    }
  });
});

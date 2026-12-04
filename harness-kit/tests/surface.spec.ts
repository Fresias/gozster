import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// H-06 / H-08 — Documentación y verificación de superficie de runtimes
// Criterio de aceptación:
// GIVEN un runtime unsupported THEN no se genera post-hook y surface.spec.ts lo documenta.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const runtimesDir = path.resolve(here, "..", "core", "runtimes");

const gitBashWin = "C:\\Program Files\\Git\\bin\\bash.exe";
const bashEnv =
  process.platform === "win32" && existsSync(gitBashWin)
    ? {
        ...process.env,
        PATH: `C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\usr\\bin;${process.env.PATH ?? ""}`,
      }
    : process.env;

describe("H-06: Superficie de hooks y soporte de flecha result (post-hook)", () => {
  it("documenta en antigravity.json que post es 'unsupported' sin inventar workarounds", () => {
    const agPath = path.join(runtimesDir, "antigravity.json");
    const ag = JSON.parse(readFileSync(agPath, "utf8"));

    expect(ag.hooks.post).toBe("unsupported");
    expect(ag.hooks.post_detail).toContain("PostToolUse existe y recibe toolCall (+ error), pero su stdout debe ser {}");
  });

  it("verifica que .agents/hooks.json generado para Antigravity incluye PostToolUse solo de telemetría (--phase post) y devuelve {} sin inyección", () => {
    const agHooksPath = path.join(repoRoot, ".agents", "hooks.json");
    const agHooks = JSON.parse(readFileSync(agHooksPath, "utf8"));

    const hookEntry = agHooks["gozster-guard"];
    expect(hookEntry).toBeDefined();
    expect(hookEntry.PreToolUse).toBeDefined();
    expect(hookEntry.PostToolUse).toBeDefined();
    expect(hookEntry.PostToolUse[0].hooks[0].command).toContain("--runtime antigravity --phase post");
    expect(hookEntry.AfterTool).toBeUndefined();

    const payload = JSON.stringify({
      hookEventName: "PostToolUse",
      error: "",
      toolCall: { id: "call_s1", name: "run_command", args: { CommandLine: "git push origin main" } },
    });
    const out = execSync(hookEntry.PostToolUse[0].hooks[0].command, {
      cwd: path.join(repoRoot, ".agents"),
      input: payload,
      encoding: "utf8",
      env: bashEnv,
    });
    expect(JSON.parse(out)).toEqual({});
  });

  it("documenta que claude-code soporta post con PostToolUse y additionalContext", () => {
    const claudePath = path.join(runtimesDir, "claude-code.json");
    const claude = JSON.parse(readFileSync(claudePath, "utf8"));

    expect(claude.hooks.post.event).toBe("PostToolUse");
    expect(claude.hooks.post.inject.stdout.hookSpecificOutput.additionalContext).toBeDefined();

    const settingsPath = path.join(repoRoot, ".claude", "settings.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    expect(settings.hooks.PostToolUse).toBeDefined();
    expect(settings.hooks.PostToolUse[0].hooks[0].command).toBe("bash .claude/hooks/guard.sh");
  });

  it("documenta que gemini-cli soporta post con AfterTool y additionalContext", () => {
    const geminiPath = path.join(runtimesDir, "gemini-cli.json");
    const gemini = JSON.parse(readFileSync(geminiPath, "utf8"));

    expect(gemini.hooks.post.event).toBe("AfterTool");
    expect(gemini.hooks.post.inject.stdout.hookSpecificOutput.additionalContext).toBeDefined();

    const settingsPath = path.join(repoRoot, ".gemini", "settings.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
    expect(settings.hooks.AfterTool).toBeDefined();
    expect(settings.hooks.AfterTool[0].hooks[0].command).toBe("bash .claude/hooks/guard.sh --runtime gemini-cli");
  });

  it("documenta que opencode soporta post mutando output.output (plugin en proceso)", () => {
    const opencodePath = path.join(runtimesDir, "opencode.json");
    const opencode = JSON.parse(readFileSync(opencodePath, "utf8"));

    // OpenCode no tiene hooks de shell: inyecta en proceso mutando output.output.
    expect(opencode.hooks.post.event).toBe("tool.execute.after");
    expect(opencode.hooks.post.inject_verified).toBe(true);
    expect(opencode.hooks.post.inject).toContain("output.output");
  });
});

// H-08 — Verificación de superficie: matriz reglas (§4.4/§4.5) × runtimes.
// Criterio de aceptación:
// GIVEN la matriz de §4.4/§4.5 × runtimes THEN cada celda tiene un test o está
// marcada `unsupported` con evidencia.
//
// Cada fila declara, por runtime, dónde se verifica la flecha pre (§4.4) y la
// flecha result/post (§4.5). Las celdas `unsupported` apuntan a la evidencia
// documental en el propio runtime config. Las celdas soportadas apuntan al
// spec que las ejercita; el test exige que ese spec exista en disco.
describe("H-08: Matriz reglas (§4.4 pre / §4.5 post) × runtimes", () => {
  interface Cell {
    /** `true` si el runtime soporta la flecha; `false` => debe haber evidencia unsupported. */
    supported: boolean;
    /** Spec que ejercita la celda (soportada) — debe existir en disco. */
    evidenceSpec?: string;
    /** Clave en el runtime config que justifica `unsupported`. */
    unsupportedEvidence?: string;
    /** Artefacto generado que conecta la celda al runtime (C8) — debe existir en disco. */
    generated?: string;
  }

  const matrix: Record<string, { pre: Cell; post: Cell }> = {
    "antigravity": {
      pre: { supported: true, evidenceSpec: "guard-core.spec.ts" },
      post: { supported: false, unsupportedEvidence: "post_detail" },
    },
    "claude-code": {
      pre: { supported: true, evidenceSpec: "guard-cli.contract.spec.ts" },
      post: { supported: true, evidenceSpec: "guard-cli.contract.spec.ts" },
    },
    "gemini-cli": {
      pre: { supported: true, evidenceSpec: "guard-core.spec.ts" },
      post: { supported: true, evidenceSpec: "guard-cli.contract.spec.ts" },
    },
    "opencode": {
      pre: { supported: true, evidenceSpec: "opencode-plugin.spec.ts", generated: ".opencode/plugins/harness-guard.ts" },
      post: { supported: true, evidenceSpec: "opencode-plugin.spec.ts", generated: ".opencode/plugins/harness-guard.ts" },
    },
  };

  const runtimes = Object.keys(matrix);

  it("cubre exactamente los 4 runtimes con un config en core/runtimes", () => {
    for (const rt of runtimes) {
      const cfgPath = path.join(runtimesDir, `${rt}.json`);
      const cfg = JSON.parse(readFileSync(cfgPath, "utf8"));
      expect(cfg.runtime).toBe(rt);
    }
  });

  for (const [rt, row] of Object.entries(matrix)) {
    describe(`runtime: ${rt}`, () => {
      const cfg = JSON.parse(
        readFileSync(path.join(runtimesDir, `${rt}.json`), "utf8"),
      );

      it("celda §4.4 (pre): soportada con spec existente en disco", () => {
        const cell = row.pre;
        // La flecha pre es universal: todos los runtimes la soportan.
        expect(cell.supported).toBe(true);
        expect(cfg.hooks.pre).toBeDefined();
        const specPath = path.join(here, cell.evidenceSpec!);
        expect(readFileSync(specPath, "utf8").length).toBeGreaterThan(0);
        if (cell.generated) expect(existsSync(path.join(repoRoot, cell.generated)), cell.generated).toBe(true);
      });

      it("celda §4.5 (post): test o `unsupported` con evidencia", () => {
        const cell = row.post;
        if (cell.supported) {
          expect(cfg.hooks.post).not.toBe("unsupported");
          const specPath = path.join(here, cell.evidenceSpec!);
          expect(readFileSync(specPath, "utf8").length).toBeGreaterThan(0);
          if (cell.generated) expect(existsSync(path.join(repoRoot, cell.generated)), cell.generated).toBe(true);
        } else {
          // Celda unsupported: debe estar marcada Y tener evidencia documental.
          expect(cfg.hooks.post).toBe("unsupported");
          const evidence = cfg.hooks[cell.unsupportedEvidence!];
          expect(typeof evidence).toBe("string");
          expect(evidence.length).toBeGreaterThan(0);
        }
      });
    });
  }
});

// GOZS-82 — OpenCode registra como plugin cada función exportada: el archivo
// generado debe exportar exactamente 1 (HarnessPlugin), igual que el módulo fuente.
describe("GOZS-82: plugin de OpenCode generado", () => {
  it(".opencode/plugins/harness-guard.ts exporta exactamente 1 función (HarnessPlugin)", async () => {
    const mod = await import("../../.opencode/plugins/harness-guard");
    expect(Object.keys(mod)).toEqual(["HarnessPlugin"]);
    expect(typeof mod.HarnessPlugin).toBe("function");
  });
});

// GOZS-81 — Los matchers generados cubren las tools de core/runtimes/<rt>.json
// (shell, read y write en pre; shell y write en post) y el hook de Antigravity
// corre desde su cwd (.agents/).
describe("GOZS-81: matchers generados ⊇ tools de core/runtimes", () => {
  const readJson = (...p: string[]) => JSON.parse(readFileSync(path.join(...p), "utf8"));
  const names = (rt: string, kinds: string[]): string[] => {
    const { tools } = readJson(runtimesDir, `${rt}.json`);
    return kinds.flatMap((k) => tools[k] ?? []).map((t: { name: string }) => t.name);
  };
  const claude = readJson(repoRoot, ".claude", "settings.json").hooks;
  const gemini = readJson(repoRoot, ".gemini", "settings.json").hooks;
  const ag = readJson(repoRoot, ".agents", "hooks.json")["gozster-guard"];

  const cases: Array<[string, string, string, string[]]> = [
    ["claude-code", "pre", claude.PreToolUse[0].matcher, ["shell", "read", "search", "write", "skill"]],
    ["claude-code", "post", claude.PostToolUse[0].matcher, ["shell", "read", "search", "write", "skill"]],
    ["claude-code", "post-failure", claude.PostToolUseFailure[0].matcher, ["shell", "read", "search", "write", "skill"]],
    ["gemini-cli", "pre", gemini.BeforeTool[0].matcher, ["shell", "read", "read_many", "write"]],
    ["gemini-cli", "post", gemini.AfterTool[0].matcher, ["shell", "read", "read_many", "write"]],
    ["antigravity", "pre", ag.PreToolUse[0].matcher, ["shell", "read", "write"]],
    ["antigravity", "post", ag.PostToolUse[0].matcher, ["shell", "read", "write"]],
  ];

  for (const [rt, arrow, matcher, kinds] of cases) {
    it(`${rt} ${arrow}: el matcher cubre ${kinds.join("/")}`, () => {
      const re = new RegExp(`^(?:${matcher})$`);
      for (const name of names(rt, kinds)) expect(name, `${rt} ${arrow} ${matcher}`).toMatch(re);
    });
  }

  it("antigravity: con cwd .agents/ el hook deniega replace_file_content sobre una migración existente", () => {
    const payload = JSON.stringify({
      toolCall: {
        name: "replace_file_content",
        args: {
          TargetFile: path.join(repoRoot, "supabase", "migrations", "20261016000000_initial_schema_rls.sql"),
          TargetContent: "a",
          ReplacementContent: "b",
        },
      },
    });
    // execSync usa `sh -c` / `cmd /c`, igual que Antigravity (runtimes/antigravity.json).
    const out = execSync(ag.PreToolUse[0].hooks[0].command, {
      cwd: path.join(repoRoot, ".agents"),
      input: payload,
      encoding: "utf8",
      env: bashEnv,
    });
    expect(JSON.parse(out)).toMatchObject({ decision: "deny" });
  });
});

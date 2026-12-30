import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  PROJECTS_ENV,
  changedFiles,
  pathMatches,
  selectProjects,
  // @ts-expect-error - mjs module
} from "../core/scripts/harness-gate-runner.mjs";

// L-005 (1): el gate corre los proyectos de test que el diff contra la base necesita. Las rutas viven en
// harness/project.json (`gate_projects`); ante cualquier duda (sin base, rama de arnés, --all) corre todo.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const runner = path.resolve(here, "..", "core", "scripts", "harness-gate-runner.mjs");
const realConfig = JSON.parse(readFileSync(path.join(repoRoot, "harness", "project.json"), "utf8")).gate_projects;

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const diffOf = (...files: (string | [string, string])[]) => ({
  ok: true,
  files: files.map((f) => (Array.isArray(f) ? { status: f[0], path: f[1] } : { status: "M", path: f })),
});

describe("L-005: selección de proyectos de test por diff (configuración real de harness/project.json)", () => {
  const select = (diff: object, extra: object = {}) => selectProjects({ config: realConfig, diff, branch: "feat/12-algo", ...extra });

  it("GIVEN un diff de producto THEN corre solo unit y dice qué omite", () => {
    const plan = select(diffOf("src/components/coach/Panel.tsx", "src/__tests__/panel.spec.tsx", "docs/nota.md"));
    expect(plan).toMatchObject({ selected: ["unit"], skipped: ["harness", "db"], why: "diff" });
  });

  it.each([
    "harness/project.json",
    "harness-kit/core/lib/gate-lock.mjs",
    ".claude/rules/e2e.md",
    ".agents/skills/verify/SKILL.md",
    ".github/workflows/ci.yml",
    "AGENTS.md",
    "CLAUDE.md",
    "vitest.config.ts",
    "package.json",
    "package-lock.json",
    "tests/harness-guard.test.ts",
  ])("GIVEN un diff que toca %s (arnés o infraestructura de tests) THEN corre harness", (file) => {
    const plan = select(diffOf("src/app/page.tsx", file));
    expect(plan.selected).toEqual(["unit", "harness"]);
    expect(plan.skipped).toEqual(["db"]);
    expect(plan.triggers.harness).toBe(file);
  });

  it("GIVEN un diff con una migración o un spec .db.spec. THEN corre db (y no harness)", () => {
    expect(select(diffOf(["A", "supabase/migrations/20261225120000_x.sql"]))).toMatchObject({ selected: ["unit", "db"], skipped: ["harness"] });
    expect(select(diffOf("src/__tests__/vista-pagos.db.spec.ts"))).toMatchObject({ selected: ["unit", "db"], skipped: ["harness"] });
  });

  // Lo que más importan de src/ los specs db (conteo de GOZS-1732, sobre 173 specs): helpers/ 167, lib/ 21, types/ 12,
  // store/ 10, services/ 7. La cobertura completa la verifica el test que recorre los specs, más abajo.
  it.each([
    "src/__tests__/helpers/pglite-migrada.ts",
    "src/lib/rutinas/guardar.ts",
    "src/types/database.types.ts",
    "src/store/athlete-store.ts",
    "src/services/pagos.ts",
  ])("GIVEN un diff que toca %s (código que importan los specs db) THEN corre db", (file) => {
    const plan = select(diffOf(file));
    expect(plan.selected).toEqual(["unit", "db"]);
    expect(plan.triggers.db).toBe(file);
  });

  it("GIVEN los specs db reales WHEN se resuelven sus imports de src/ THEN cada archivo importado cae en on_paths.db", () => {
    const dbRe = new RegExp(realConfig.on_spec_content.db);
    const specs: string[] = [];
    const walk = (rel: string) => {
      for (const e of readdirSync(path.join(repoRoot, rel), { withFileTypes: true })) {
        const child = `${rel}/${e.name}`;
        if (e.isDirectory()) {
          if (child !== "harness-kit/tests/fixtures") walk(child);
        } else if (/\.(test|spec)\.tsx?$/.test(e.name) && dbRe.test(readFileSync(path.join(repoRoot, child), "utf8"))) {
          specs.push(child);
        }
      }
    };
    for (const root of ["src", "tests", "harness-kit/tests"]) if (existsSync(path.join(repoRoot, root))) walk(root);
    expect(specs.length).toBeGreaterThan(100);

    const resolveSrc = (from: string, spec: string): string | null => {
      const base = spec.startsWith("@/") ? `src/${spec.slice(2)}` : spec.startsWith(".") ? path.posix.join(path.posix.dirname(from), spec) : null;
      if (!base || !base.startsWith("src/")) return null;
      for (const ext of ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"]) {
        const cand = base + ext;
        if (existsSync(path.join(repoRoot, cand)) && statSync(path.join(repoRoot, cand)).isFile()) return cand;
      }
      return base;
    };
    const uncovered = new Set<string>();
    for (const spec of specs) {
      const src = readFileSync(path.join(repoRoot, spec), "utf8");
      for (const m of src.matchAll(/(?:from\s+|import\(\s*|vi\.mock\(\s*)["']([^"']+)["']/g)) {
        const file = resolveSrc(spec, m[1] ?? "");
        if (file && !realConfig.on_paths.db.some((p: string) => pathMatches(p, file))) uncovered.add(`${file} (de ${spec})`);
      }
    }
    expect([...uncovered].sort()).toEqual([]);
  });

  // GOZS-1836: harness-ship exige la lección harness/experience/<ISSUE>.jsonl, y `harness/` la tomaba como cambio de
  // arnés: el proyecto harness (~60 % del tiempo-worker de la etapa test) corría en todos los PR y GOZS-1835 se
  // cortaba por plazo (124). Trampa: este es el diff real de GOZS-1835; sin ignore_paths selecciona harness.
  it("GIVEN un diff de scripts SQL y docs con su lección (GOZS-1835) THEN no corre harness", () => {
    const plan = select(
      diffOf(
        ["A", "docs/operations/pase-multi-org-prod.md"],
        ["A", "harness/experience/GOZS-1835.jsonl"],
        ["A", "scripts/pase-multi-org/1-precheck-prod.sql"],
        ["A", "scripts/pase-multi-org/4-roles-solo-alumnos.sql"],
        ["A", "src/__tests__/pase-prod-multi-org-gozs-1835.db.spec.ts"],
      ),
      { readSpec: () => 'import { PGlite } from "@electric-sql/pglite";' },
    );
    expect(plan).toMatchObject({ selected: ["unit", "db"], skipped: ["harness"], why: "diff" });
    expect(select(diffOf(["A", "harness/experience/GOZS-1835.jsonl"], "docs/nota.md"))).toMatchObject({
      selected: ["unit"],
      skipped: ["harness", "db"],
    });
  });

  it("GIVEN la lección junto a un cambio de harness-kit/ o del resto de harness/ THEN harness sigue corriendo", () => {
    for (const file of ["harness-kit/core/scripts/harness-ship.mjs", "harness/project.json", "harness/experience_library.jsonl"]) {
      const plan = select(diffOf(["A", "harness/experience/GOZS-1836.jsonl"], file));
      expect(plan.selected).toEqual(["unit", "harness"]);
      expect(plan.triggers.harness).toBe(file);
    }
    expect(realConfig.ignore_paths).toEqual(["harness/experience/"]);
  });

  it("GIVEN un diff que toca arnés y base de datos THEN no filtra nada (selected null)", () => {
    expect(select(diffOf("harness-kit/VERSION", "supabase/config.toml"))).toMatchObject({ selected: null, skipped: [], why: "diff" });
  });

  it("GIVEN una base que no se puede calcular THEN corre todo", () => {
    expect(select({ ok: false, files: [] })).toMatchObject({ selected: null, skipped: [], why: "no-diff" });
  });

  it("GIVEN una rama de arnés THEN corre todo aunque el diff sea chico", () => {
    expect(select(diffOf("docs/nota.md"), { branch: "chore/0-harness-l005-gate" })).toMatchObject({ selected: null, why: "all-branch" });
  });

  it("GIVEN --all o HARNESS_GATE_ALL=1 THEN corre todo", () => {
    expect(select(diffOf("docs/nota.md"), { all: true })).toMatchObject({ selected: null, why: "all-flag" });
  });

  it("GIVEN un spec nuevo que por su contenido cae en db o harness THEN ese proyecto corre aunque la ruta no lo diga", () => {
    const readSpec = (file: string) => (file.includes("rls") ? 'import { PGlite } from "@electric-sql/pglite";' : 'import { spawnSync } from "node:child_process";');
    expect(select(diffOf(["A", "src/__tests__/pagos-rls.spec.ts"]), { readSpec }).selected).toEqual(["unit", "db"]);
    expect(select(diffOf(["A", "src/__tests__/stub-cli.spec.ts"]), { readSpec }).selected).toEqual(["unit", "harness"]);
    // Un spec borrado no se puede leer y uno ilegible no es motivo para omitir su proyecto.
    expect(select(diffOf(["D", "src/__tests__/pagos-rls.spec.ts"]), { readSpec }).selected).toEqual(["unit"]);
    const broken = () => {
      throw new Error("EACCES");
    };
    expect(select(diffOf("src/__tests__/x.spec.ts"), { readSpec: broken }).selected).toBeNull();
  });

  it("sin `gate_projects` (o mal formado) no filtra: el interruptor es no declararlo", () => {
    expect(selectProjects({ config: undefined, diff: diffOf("a.ts") })).toMatchObject({ selected: null, why: "no-config" });
    expect(selectProjects({ config: { always: [] }, diff: diffOf("a.ts") })).toMatchObject({ selected: null, why: "no-config" });
  });

  it("los marcadores de contenido de project.json son los mismos con que vitest.config.ts reparte los specs", () => {
    const config = readFileSync(path.join(repoRoot, "vitest.config.ts"), "utf8");
    expect(config).toContain(`/${realConfig.on_spec_content.db}/.test(src)`);
    expect(config).toContain(`/${realConfig.on_spec_content.harness}/.test(src)`);
    expect(Object.keys(realConfig.on_paths).sort()).toEqual(["db", "harness"]);
    expect(realConfig.always).toEqual(["unit"]);
  });

  it("pathMatches: `dir/` es prefijo, `*` es cualquier cosa y sin comodín es la ruta exacta", () => {
    expect(pathMatches("harness/", "harness/project.json")).toBe(true);
    expect(pathMatches("harness/", "harness-kit/x.mjs")).toBe(false);
    expect(pathMatches("AGENTS.md", "AGENTS.md")).toBe(true);
    expect(pathMatches("AGENTS.md", "docs/AGENTS.md")).toBe(false);
    expect(pathMatches("package.json", "package.json.bak")).toBe(false);
    expect(pathMatches("tests/harness*", "tests/harness-guard.test.ts")).toBe(true);
    expect(pathMatches("*.db.spec.*", "src/__tests__/a.db.spec.ts")).toBe(true);
    expect(pathMatches("*.db.spec.*", "src/__tests__/adb.spec.ts")).toBe(false);
    expect(pathMatches("src/app/(coach)/studio/", "src/app/(coach)/studio/page.tsx")).toBe(true);
  });
});

/** Temp repo on `feat/12-algo` with an `origin/main` ref and `gate_projects`; the gate writes what it was told to run. */
function repo(options: { branch?: string; originMain?: boolean } = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "gate-proj-"));
  tempDirs.push(dir);
  const git = (args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git(["init", "-b", "main"]);
  git(["config", "user.email", "test@example.com"]);
  git(["config", "user.name", "Test Bot"]);
  mkdirSync(path.join(dir, "harness"));
  mkdirSync(path.join(dir, "src"));
  const gate = `node -e "require('fs').writeFileSync('.ran', process.env.${PROJECTS_ENV} || 'TODO')"`;
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify({ name: "t", runtimes: [], issue_prefix: "PROJ", gate, gate_projects: realConfig }));
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\n.ran\n");
  writeFileSync(path.join(dir, "src", "a.ts"), "export const a = 1;\n");
  git(["add", "."]);
  git(["commit", "-m", "init"]);
  if (options.originMain !== false) git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
  git(["checkout", "-b", options.branch || "feat/12-algo"]);
  const telemetryDir = path.join(dir, ".git", "harness", "telemetry");
  const commit = (file: string, content = "x\n") => {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), content);
    git(["add", "."]);
    git(["commit", "-m", `toca ${file}`]);
  };
  const run = (args: string[] = [], env: Record<string, string> = {}) => {
    // `undefined` quita la variable del proceso hijo: nada de esto se hereda del entorno de quien corre los tests.
    const inherited = { ...process.env, HARNESS_GATE_ALL: undefined, HARNESS_BASE_REF: undefined, [PROJECTS_ENV]: undefined };
    const res = spawnSync(process.execPath, [runner, "--repo", dir, ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, ...inherited, HARNESS_TELEMETRY: "1", HARNESS_TELEMETRY_DIR: telemetryDir, HARNESS_GATE_SLOTS: "0", ...env },
    });
    const rows = readFileSync(path.join(telemetryDir, "gate-runs.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    return { code: res.status ?? -1, out: (res.stdout || "") + (res.stderr || ""), row: rows.at(-1), ran: readFileSync(path.join(dir, ".ran"), "utf8") };
  };
  return { dir, git, commit, run };
}

describe("L-005: el runner pasa la selección a la etapa de test y la deja registrada", () => {
  it("GIVEN un diff de producto contra origin/main THEN la etapa recibe solo unit, la fila dice qué omitió y la salida lo cuenta", () => {
    const r = repo();
    r.commit("src/a.ts", "export const a = 2;\n");
    const res = r.run();
    expect(res.code, res.out).toBe(0);
    expect(res.ran).toBe("unit");
    expect(res.row).toMatchObject({ ok: true, projects_selected: ["unit"], projects_skipped: ["harness", "db"], projects_why: "diff", diff_base: "origin/main", diff_files: 1 });
    expect(res.out).toContain("Tests por diff (base origin/main, 1 archivo(s)): corre unit; omite harness, db");
    expect(res.out).toContain("Para correr todo: --all o HARNESS_GATE_ALL=1");
  });

  it("GIVEN un diff de arnés THEN suma harness; GIVEN una migración sin commitear THEN suma db", () => {
    const r = repo();
    r.commit("harness-kit/core/x.mjs");
    expect(r.run().ran).toBe("unit,harness");
    mkdirSync(path.join(r.dir, "supabase", "migrations"), { recursive: true });
    writeFileSync(path.join(r.dir, "supabase", "migrations", "20261225120000_x.sql"), "select 1;\n");
    const res = r.run();
    // Toca todo: no hay nada que omitir, así que no se filtra.
    expect(res.ran).toBe("TODO");
    expect(res.row).toMatchObject({ projects_selected: null, projects_skipped: [], projects_why: "diff" });
    expect(res.out).toContain("corren todos los proyectos (el diff toca las rutas de todos)");
  });

  it("GIVEN un repo sin base calculable (ni --base válido ni origin/main ni main alcanzable) THEN corre todo y lo dice", () => {
    const r = repo();
    r.commit("src/a.ts", "export const a = 3;\n");
    const res = r.run(["--base", "origin/no-existe"]);
    expect(res.code, res.out).toBe(0);
    expect(res.ran).toBe("TODO");
    expect(res.row).toMatchObject({ projects_selected: null, projects_why: "no-diff", diff_base: null, diff_files: null });
    expect(res.out).toContain("corren todos los proyectos (no se pudo calcular el diff contra la base)");
  });

  it("GIVEN una rama de arnés, --all o HARNESS_GATE_ALL=1 THEN corre todo", () => {
    const harness = repo({ branch: "chore/9-harness-x" });
    harness.commit("src/a.ts", "export const a = 4;\n");
    expect(harness.run()).toMatchObject({ ran: "TODO", row: { projects_why: "all-branch" } });
    const r = repo();
    r.commit("src/a.ts", "export const a = 5;\n");
    expect(r.run(["--all"])).toMatchObject({ ran: "TODO", row: { projects_why: "all-flag" } });
    expect(r.run([], { HARNESS_GATE_ALL: "1" })).toMatchObject({ ran: "TODO", row: { projects_why: "all-flag" } });
    expect(r.run().ran).toBe("unit");
  });

  it("GIVEN un project.json sin gate_projects THEN nada cambia: no hay variable ni mensaje", () => {
    const r = repo();
    const file = path.join(r.dir, "harness", "project.json");
    const { gate_projects: _omit, ...rest } = JSON.parse(readFileSync(file, "utf8"));
    writeFileSync(file, JSON.stringify(rest));
    const res = r.run();
    expect(res.ran).toBe("TODO");
    expect(res.row).toMatchObject({ projects_selected: null, projects_skipped: [], projects_why: "no-config" });
    expect(res.out).not.toContain("Tests");
  });

  it("changedFiles: junta commits, árbol de trabajo y sin seguimiento, y marca los agregados", () => {
    const r = repo();
    r.commit("src/nuevo.ts");
    writeFileSync(path.join(r.dir, "src", "a.ts"), "export const a = 9;\n");
    writeFileSync(path.join(r.dir, "src", "suelto.ts"), "x\n");
    const diff = changedFiles(r.dir, { env: {} });
    expect(diff).toMatchObject({ ok: true, base: "origin/main" });
    expect(diff.files).toEqual([
      { status: "M", path: "src/a.ts" },
      { status: "A", path: "src/nuevo.ts" },
      { status: "A", path: "src/suelto.ts" },
    ]);
    expect(changedFiles(r.dir, { base: "origin/no-existe", env: {} })).toMatchObject({ ok: false, files: [] });
  });
});

describe("L-005: vitest.config.ts filtra `projects` con HARNESS_GATE_PROJECTS", () => {
  const saved = process.env[PROJECTS_ENV];
  afterEach(() => {
    if (saved === undefined) delete process.env[PROJECTS_ENV];
    else process.env[PROJECTS_ENV] = saved;
  });
  const namesWith = async (value: string | undefined) => {
    if (value === undefined) delete process.env[PROJECTS_ENV];
    else process.env[PROJECTS_ENV] = value;
    vi.resetModules();
    const config = (await import("../../vitest.config")).default as { test?: { projects?: { test?: { name?: string } }[] } };
    return (config.test?.projects || []).map((p) => p.test?.name);
  };

  it("sin la variable (CI, uso manual) corren los tres proyectos; con ella, solo los pedidos", async () => {
    expect(await namesWith(undefined)).toEqual(["unit", "db", "harness"]);
    expect(await namesWith("")).toEqual(["unit", "db", "harness"]);
    expect(await namesWith("unit")).toEqual(["unit"]);
    expect(await namesWith("unit, harness")).toEqual(["unit", "harness"]);
    // Un valor que no nombra ningún proyecto no deja una corrida vacía.
    expect(await namesWith("no-existe")).toEqual(["unit", "db", "harness"]);
  });
});

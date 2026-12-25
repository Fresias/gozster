// GOZS-1366: AGENTS.md al día (squad fullstack, un solo idioma) y reglas por ruta en .claude/rules.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const renderScript = path.join(repoRoot, "harness-kit", "core", "scripts", "harness-render.mjs");
const read = (rel: string) => readFileSync(path.join(repoRoot, rel), "utf8").replace(/\r\n/g, "\n");

/** Glob mínimo (`**` y `*`), suficiente para los `paths:` de las reglas. */
function globToRegExp(glob: string): RegExp {
  const src = glob
    .split("**")
    .map((part) => part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
    .join(".*");
  return new RegExp(`^${src}$`);
}

/** Lista `paths:` del frontmatter de una regla. */
function rulePaths(content: string): string[] {
  const fm = content.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? "";
  const block = fm.match(/^paths:\s*\n((?:[ \t]+- .+\n?)+)/m)?.[1] ?? "";
  return [...block.matchAll(/- "?([^"\n]+)"?/g)].map((m) => m[1]!.trim());
}

const loadedFor = (file: string) =>
  readdirSync(path.join(repoRoot, ".claude", "rules"))
    .filter((f) => rulePaths(read(`.claude/rules/${f}`)).some((g) => globToRegExp(g).test(file)))
    .sort();

describe("GOZS-1366: roster y un solo idioma", () => {
  const agents = read("AGENTS.md");
  const systemPrompt = read("harness/systemprompt.md");

  it("GIVEN el render THEN AGENTS.md y systemprompt.md nombran a fullstack-eng y no a backend-eng ni frontend-eng", () => {
    for (const doc of [agents, systemPrompt]) {
      expect(doc).toContain("@fullstack-eng");
      expect(doc).toContain("@qa-eng");
      expect(doc).toContain("@UI/UX & Art Director");
      expect(doc).not.toMatch(/backend-eng|frontend-eng/);
    }
  });

  it("GIVEN AGENTS.md THEN tiene menos de 87 líneas y no nombra multica-ctx (multica-post sí: en L-005 es el camino para comentar)", () => {
    expect(agents.trimEnd().split("\n").length).toBeLessThan(87);
    expect(agents).not.toMatch(/multica-ctx/);
  });

  it("GIVEN AGENTS.md THEN cada ruleId que nombraba antes sigue nombrado", () => {
    for (const id of [
      "git.force-push",
      "fs.env-leak",
      "fs.bloatware",
      "read.oversize",
      "fs.protected",
      "pr.requires-seal",
      "multica.daemon-protect",
      "db.append-only",
    ]) {
      expect(agents, id).toContain(`\`${id}\``);
    }
  });

  it("GIVEN AGENTS.md THEN los encabezados y las reglas están en español", () => {
    for (const en of ["## Always", "## Ask First", "## Never", "Tool Guidance", "Core Guardrails", "load the ", "- When "]) {
      expect(agents, en).not.toContain(en);
    }
    expect(agents).toMatch(/^## Skills\n\n(- Cuando .+, cargá la skill [\w-]+\.\n)+/m);
  });

  it("GIVEN AGENTS.md THEN lista verify entre las skills y explica cuándo usar schema-inspector y trace-auditor", () => {
    expect(agents).toMatch(/^- Cuando .+, cargá la skill verify\.$/m);
    expect(agents).toMatch(/^- `schema-inspector`: antes de .+$/m);
    expect(agents).toMatch(/^- `trace-auditor`: cuando .+$/m);
  });
});

describe("GOZS-1366: reglas por ruta en .claude/rules", () => {
  it("GIVEN harness/rules THEN el render las publica en .claude/rules y quedan en harness.lock", () => {
    const sources = readdirSync(path.join(repoRoot, "harness", "rules")).filter((f) => f.endsWith(".md")).sort();
    expect(sources).toEqual(["arquitectura-ultraligera.md", "e2e.md", "hojas.md", "migraciones.md", "pwa.md"]);
    const lock = JSON.parse(read("harness/harness.lock")) as { artifacts: Record<string, string> };
    for (const f of sources) {
      expect(read(`.claude/rules/${f}`)).toBe(read(`harness/rules/${f}`));
      expect(lock.artifacts[`.claude/rules/${f}`]).toMatch(/^sha256:[a-f0-9]{64}$/);
    }
  });

  it("GIVEN un agente que edita supabase/migrations/x.sql THEN carga la regla de migraciones; si solo edita src/ no", () => {
    expect(loadedFor("supabase/migrations/x.sql")).toEqual(["arquitectura-ultraligera.md", "migraciones.md"]);
    expect(loadedFor("src/lib/utils.ts")).toEqual([]);
    expect(read(".claude/rules/migraciones.md")).toContain("`db.append-only`");
  });

  it("GIVEN las demás reglas THEN cada una se carga solo para su ruta", () => {
    expect(loadedFor("tests/e2e/login.e2e.ts")).toEqual(["e2e.md"]);
    expect(loadedFor("playwright.config.ts")).toEqual(["e2e.md"]);
    expect(loadedFor("public/sw.js")).toEqual(["pwa.md"]);
    expect(loadedFor("src/components/athlete/athlete-sheet.tsx")).toEqual(["hojas.md"]);
  });

  it("GIVEN AGENTS.md THEN conserva una línea que apunta a .claude/rules y ya no copia esas reglas", () => {
    const agents = read("AGENTS.md");
    expect(agents).toContain("`.claude/rules/`");
    for (const moved of ["useAtraparFocoEnHoja", "E2E_STUB_URL", "apple-mobile-web-app-capable", "restaurar_filas_respaldo"]) {
      expect(agents, moved).not.toContain(moved);
    }
  });
});

describe("GOZS-1366: render de harness/rules", () => {
  let tmp = "";
  afterEach(() => {
    if (tmp) rmSync(tmp, { recursive: true, force: true });
    tmp = "";
  });

  function workspace(rule: string): string {
    tmp = mkdtempSync(path.join(tmpdir(), "gozs-1366-"));
    const overlay = path.join(tmp, "harness");
    mkdirSync(path.join(overlay, "rules"), { recursive: true });
    writeFileSync(path.join(overlay, "harness.json"), JSON.stringify({ kit: "harness-kit", version: "2.1.0", out: ".harness" }));
    writeFileSync(path.join(overlay, "project.json"), JSON.stringify({ name: "t", runtimes: ["claude-code"], gate: "npm test" }));
    writeFileSync(path.join(overlay, "rules", "r.md"), rule);
    return overlay;
  }

  it("GIVEN una regla sin paths: WHEN corre el render THEN falla, porque se cargaría en todas las sesiones", () => {
    const overlay = workspace("# Regla\n\n- algo\n");
    expect(() => execFileSync(process.execPath, [renderScript, overlay], { cwd: tmp, stdio: "pipe" })).toThrow(/paths:/);
  });

  it("GIVEN una regla con paths: WHEN corre el render THEN la publica tal cual en .claude/rules", () => {
    const rule = '---\npaths:\n  - "db/**"\n---\n\n# Regla\n';
    const overlay = workspace(rule);
    execFileSync(process.execPath, [renderScript, overlay], { cwd: tmp, stdio: "pipe" });
    const out = path.join(tmp, ".claude", "rules", "r.md");
    expect(existsSync(out)).toBe(true);
    expect(readFileSync(out, "utf8")).toBe(rule);
  });
});

describe("GOZS-1546: ADR-007 arquitectura-ultraligera y Next.js 16.5", () => {
  it("GIVEN AGENTS.md y harness/systemprompt.md THEN reflejan Next.js 16.5 y no Next.js 15", () => {
    for (const doc of [read("AGENTS.md"), read("harness/systemprompt.md")]) {
      expect(doc).toContain("sobre Next.js 16.5");
      expect(doc).not.toContain("sobre Next.js 15");
    }
  });

  it("GIVEN .claude/rules/arquitectura-ultraligera.md THEN se carga para rutas de studio, athlete, coach, studio-* y migraciones y no para src/lib/utils.ts", () => {
    expect(loadedFor("src/app/(coach)/studio/page.tsx")).toContain("arquitectura-ultraligera.md");
    expect(loadedFor("src/app/(athlete)/athlete/page.tsx")).toContain("arquitectura-ultraligera.md");
    expect(loadedFor("src/components/coach/studio-shell.tsx")).toContain("arquitectura-ultraligera.md");
    expect(loadedFor("src/lib/studio-cache.ts")).toContain("arquitectura-ultraligera.md");
    expect(loadedFor("supabase/migrations/20261228_test.sql")).toContain("arquitectura-ultraligera.md");
    expect(loadedFor("src/lib/utils.ts")).toEqual([]);
  });

  it("GIVEN .claude/rules/arquitectura-ultraligera.md THEN contiene las 6 invariantes de ADR-007 sin la nota de instalación", () => {
    const rule = read(".claude/rules/arquitectura-ultraligera.md");
    for (const term of [
      "Shell estático puro",
      "Un solo viaje en arranque",
      "LATERAL",
      "userId",
      "Server Actions",
      "Realtime diferido",
    ]) {
      expect(rule, term).toContain(term);
    }
    expect(rule).not.toContain("Instalación (vía rama de arnés separada)");
  });
});

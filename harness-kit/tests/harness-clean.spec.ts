import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { EXIT_REFUSED, PROTECTED_TOP, REPO_TEMP, WORKDIR_TEMP, classifyTarget, main, matchesAny, removeTree } from "../core/scripts/harness-clean.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "..", "core", "scripts", "harness-clean.mjs");

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

// Layout: <work>/repo is a git repo with tracked files; <work> is the agent workdir (the repo's parent).
let work = "";
let repo = "";
const inRepo = (...p: string[]) => path.join(repo, ...p);
const inWork = (...p: string[]) => path.join(work, ...p);
const file = (p: string, text = "x\n") => {
  mkdirSync(path.dirname(p), { recursive: true });
  writeFileSync(p, text);
};

beforeEach(() => {
  work = mkdtempSync(path.join(tmpdir(), "hclean-"));
  tempDirs.push(work);
  repo = path.join(work, "repo");
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "ignore" });
  git("init", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test Bot");
  file(inRepo("src", "a.ts"));
  file(inRepo("harness", "project.json"), "{}\n");
  file(inRepo("pkg", "LEEME.md")); // a tracked directory whose name is on the temporaries list
  file(inRepo("docs", "capturas", "uno.png"));
  git("add", ".");
  git("commit", "-m", "init");
});

// `ownRoot` stands for "the repo the script is installed in": the CLI takes it from its own location.
function run(args: string[], cwd = repo, ownRoot = repo) {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(args, { cwd, ownRoot, stdout: (s: string) => out.push(s), stderr: (s: string) => err.push(s) });
  return { code, out: out.join(""), err: err.join("") };
}

/** Copies the script where it lives in a real repo and returns its path. */
function installScript(root: string) {
  const dest = path.join(root, "harness-kit", "core", "scripts", "harness-clean.mjs");
  mkdirSync(path.dirname(dest), { recursive: true });
  copyFileSync(script, dest);
  return dest;
}

function gitInit(dir: string) {
  mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, stdio: "ignore" });
  git("init", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test Bot");
  return git;
}

describe("harness-clean: lo que borra", () => {
  it("borra temporales del repo sin archivos versionados, con todo su contenido", () => {
    file(inRepo("test-results", "a", "b", "trace.zip"));
    file(inRepo(".next", "cache", "x.pack"));
    file(inRepo("ship.log"));
    const res = run(["test-results", ".next", "ship.log"]);
    expect(res.code).toBe(0);
    expect(existsSync(inRepo("test-results"))).toBe(false);
    expect(existsSync(inRepo(".next"))).toBe(false);
    expect(existsSync(inRepo("ship.log"))).toBe(false);
    expect(res.out).toContain("borrado test-results");
  });

  it("borra temporales anidados (p. ej. un scratch dentro de src) si no tienen nada versionado", () => {
    file(inRepo("src", "__tests__", "tmp1445", "x.ts"));
    expect(run(["src/__tests__/tmp1445"]).code).toBe(0);
    expect(existsSync(inRepo("src", "__tests__", "tmp1445"))).toBe(false);
    expect(existsSync(inRepo("src", "a.ts"))).toBe(true);
  });

  it("borra temporales del directorio de trabajo (el padre del repo), con ruta relativa o absoluta", () => {
    file(inWork("capturas-1406", "a.png"));
    file(inWork("reply.md"));
    file(inWork("qa-tmp", "x.txt"));
    const res = run(["../capturas-1406", "../reply.md", inWork("qa-tmp")]);
    expect(res.code).toBe(0);
    expect(existsSync(inWork("capturas-1406"))).toBe(false);
    expect(existsSync(inWork("reply.md"))).toBe(false);
    expect(existsSync(inWork("qa-tmp"))).toBe(false);
  });

  it("lo que ya no existe no es un error", () => {
    const res = run(["test-results", "../no-esta.log"]);
    expect(res.code).toBe(0);
    expect(res.out).toContain("no existe");
  });

  it("--dry-run cuenta y no toca nada", () => {
    file(inRepo("coverage", "lcov.info"), "12345");
    const res = run(["coverage", "--dry-run", "--json"]);
    expect(res.code).toBe(0);
    expect(existsSync(inRepo("coverage", "lcov.info"))).toBe(true);
    expect(JSON.parse(res.out)).toMatchObject({ dryRun: true, results: [{ target: "coverage", action: "would-delete", files: 1, bytes: 5 }] });
  });

  it("funciona desde un subdirectorio del repo", () => {
    file(inRepo("src", "scratch", "x.ts"));
    expect(run(["scratch"], inRepo("src")).code).toBe(0);
    expect(existsSync(inRepo("src", "scratch"))).toBe(false);
  });

  it("los nombres extra del proyecto (harness/project.json -> clean) se suman a la lista", () => {
    file(inRepo("mi-salida", "x"));
    expect(run(["mi-salida"]).code).toBe(EXIT_REFUSED);
    writeFileSync(inRepo("harness", "project.json"), JSON.stringify({ clean: { repo: ["mi-salida", "../fuera", 7], workdir: ["otra-*"] } }));
    expect(run(["mi-salida"]).code).toBe(0);
    file(inWork("otra-cosa", "x"));
    expect(run(["../otra-cosa"]).code).toBe(0);
    expect(run(["--list"]).out).toContain("mi-salida");
  });

  it("un nombre extra demasiado amplio, o que calza con una ruta protegida, se ignora", () => {
    writeFileSync(inRepo("harness", "project.json"), JSON.stringify({ clean: { repo: ["*", "s*", "*.json", "??", "har*"], workdir: ["*", "*.*", "re*"] } }));
    const listed = run(["--list"]).out;
    // Token a token: `q-*.json` o `q[0-9]*.*` (GOZS-1896) contienen `*.json`/`*.*` como substring y son válidos.
    const tokens = listed.split(/\s+/);
    for (const glob of ["*", "s*", "*.json", "??", "har*", "*.*"]) expect(tokens, glob).not.toContain(glob);
    file(inRepo("cosa", "x"));
    expect(run(["cosa"]).code).toBe(EXIT_REFUSED);
    file(inWork("resto", "x"));
    expect(run(["../resto"]).code).toBe(EXIT_REFUSED);
    expect(existsSync(inWork("resto", "x"))).toBe(true);
  });

  it("parado en el directorio de trabajo (fuera de todo repo) borra un temporal de ahí", () => {
    file(inWork("tmp-x", "a"));
    expect(run(["tmp-x"], work).code).toBe(0);
    expect(existsSync(inWork("tmp-x"))).toBe(false);
  });
});

describe("harness-clean: temporales del proyecto observados en L-004 (harness/project.json -> clean)", () => {
  const projectClean = JSON.parse(readFileSync(path.resolve(here, "..", "..", "harness", "project.json"), "utf8")).clean as {
    repo: string[];
    workdir: string[];
  };
  const useProjectClean = () => writeFileSync(inRepo("harness", "project.json"), JSON.stringify({ clean: projectClean }));

  it("la clave clean del proyecto declara los nombres observados", () => {
    expect(projectClean.repo).toEqual(expect.arrayContaining(["pack", ".harness-*.txt", ".harness-*.log", "pw.log", "tmp-*"]));
    expect(projectClean.workdir).toEqual(
      expect.arrayContaining([
        "att", "reply.md", "final.md", "relevo*.md", "pr-body.md", "pr-*.md", "ship*.log", "base*.log", "npmci.log",
        "wk.md", "wake.md", "rl.md", "wi.md", "r.json",
      ]),
    );
  });

  it("borra en el repo: pack, .harness-*.txt, .harness-*.log, pw.log y tmp-*", () => {
    useProjectClean();
    const names = ["pack", ".harness-gate.txt", ".harness-ship.log", "pw.log", "tmp-evidencia"];
    file(inRepo("pack", "a", "b.tgz"));
    file(inRepo("tmp-evidencia", "x.png"));
    for (const n of names.slice(1, 4)) file(inRepo(n));
    const res = run(names);
    expect(res.err).toBe("");
    expect(res.code).toBe(0);
    for (const n of names) expect(existsSync(inRepo(n)), n).toBe(false);
  });

  it("borra en el directorio de trabajo los entregables y logs de una corrida", () => {
    useProjectClean();
    const names = [
      "att", "reply.md", "final.md", "relevo.md", "relevo-2.md", "pr-body.md", "pr-1231.md", "ship.log", "ship-2.log",
      "base.log", "base-tsc.log", "npmci.log", "wk.md", "wake.md", "rl.md", "wi.md", "r.json",
    ];
    file(inWork("att", "captura.png"));
    for (const n of names.slice(1)) file(inWork(n));
    const res = run(names.map((n) => `../${n}`));
    expect(res.err).toBe("");
    expect(res.code).toBe(0);
    for (const n of names) expect(existsSync(inWork(n)), n).toBe(false);
  });

  it("las protecciones siguen: nombres parecidos, rutas protegidas y `dl` (menos de tres caracteres) no se borran", () => {
    useProjectClean();
    // `dl` was observed too, but a two-letter name is below the script's own floor for project extras.
    expect(projectClean.workdir).not.toContain("dl");
    for (const n of ["dl", "notas.md", "datos.json", "plan.md", "wk.txt"]) {
      file(inWork(n));
      expect(run([`../${n}`]).code, n).toBe(EXIT_REFUSED);
      expect(existsSync(inWork(n)), n).toBe(true);
    }
    file(inRepo("packages", "x.ts"));
    file(inRepo(".harness-notas.md"));
    file(inRepo("AGENTS.md"));
    for (const n of ["packages", ".harness-notas.md", "src", "harness", "AGENTS.md"]) {
      expect(run([n]).code, n).toBe(EXIT_REFUSED);
    }
    expect(existsSync(inRepo("src", "a.ts"))).toBe(true);
    expect(existsSync(inRepo("AGENTS.md"))).toBe(true);
    // A listed name with tracked files inside stays protected.
    file(inRepo("pack", "LEEME.md"));
    execFileSync("git", ["add", "pack"], { cwd: repo, stdio: "ignore" });
    expect(run(["pack"]).code).toBe(EXIT_REFUSED);
    expect(existsSync(inRepo("pack", "LEEME.md"))).toBe(true);
  });
});

describe("harness-clean: lo que se niega a borrar", () => {
  const refused = (args: string[], cwd = repo) => {
    const res = run(args, cwd);
    expect(res.code).toBe(EXIT_REFUSED);
    expect(res.err).toContain("NO borro");
    return res.err;
  };

  it("rutas protegidas del repo", () => {
    for (const dir of ["harness-kit", "supabase", ".claude", ".github/workflows"]) mkdirSync(inRepo(dir), { recursive: true });
    file(inRepo("package.json"), "{}\n");
    for (const target of ["src", "harness", "harness-kit", ".git", "supabase", "package.json", ".claude", ".github/workflows"]) {
      refused([target]);
    }
    expect(existsSync(inRepo("src", "a.ts"))).toBe(true);
    expect(existsSync(inRepo(".git", "HEAD"))).toBe(true);
  });

  it("la raíz del repo, sus ancestros, y cualquier cosa dentro de .git", () => {
    refused(["."]);
    refused([repo]);
    refused([".."]);
    refused([work]);
    refused([".git/hooks"]);
    refused(["../repo"]);
    expect(existsSync(inRepo("src", "a.ts"))).toBe(true);
  });

  it("un nombre de la lista que contiene archivos versionados", () => {
    const err = refused(["pkg"]);
    expect(err).toContain("versionado");
    expect(err).toContain("git rm");
    expect(existsSync(inRepo("pkg", "LEEME.md"))).toBe(true);
    refused(["docs/capturas"]);
    expect(existsSync(inRepo("docs", "capturas", "uno.png"))).toBe(true);
  });

  it("un nombre que no está en la lista, aunque no esté versionado", () => {
    file(inRepo("mis-notas", "x.md"));
    const err = refused(["mis-notas"]);
    expect(err).toContain("no está en la lista de temporales");
    expect(existsSync(inRepo("mis-notas", "x.md"))).toBe(true);
  });

  it("otro clon o worktree en el directorio de trabajo, aunque el nombre calce", () => {
    mkdirSync(inWork("base-1299", ".git"), { recursive: true });
    file(inWork("base-1299", "src", "a.ts"));
    expect(refused(["../base-1299"])).toContain("git worktree remove");
    writeFileSync(inWork("wt-x"), ""); // a plain file with a worktree-ish name is fine
    expect(run(["../wt-x"]).code).toBe(0);
    mkdirSync(inWork("wt-y"));
    writeFileSync(inWork("wt-y", ".git"), "gitdir: /otro/lado\n"); // linked worktree: .git is a file
    refused(["../wt-y"]);
    expect(existsSync(inWork("base-1299", "src", "a.ts"))).toBe(true);
  });

  it("rutas fuera del repo y de su padre, y nietos del directorio de trabajo", () => {
    const outside = mkdtempSync(path.join(tmpdir(), "hclean-fuera-"));
    tempDirs.push(outside);
    file(path.join(outside, "tmp1", "x"));
    expect(refused([path.join(outside, "tmp1")])).toContain("fuera del repo");
    file(inWork("otro-proyecto", "tmp", "x"));
    refused(["../otro-proyecto/tmp"]);
    expect(existsSync(path.join(outside, "tmp1", "x"))).toBe(true);
  });

  it("comodines sin expandir", () => {
    file(inRepo("tmp1", "x"));
    expect(refused(["tmp*"])).toContain("comodín");
    expect(existsSync(inRepo("tmp1", "x"))).toBe(true);
  });

  it("un pedido mixto borra lo permitido, deja lo demás y sale con 2", () => {
    file(inRepo("test-results", "x"));
    const res = run(["test-results", "src", "--json"]);
    expect(res.code).toBe(EXIT_REFUSED);
    expect(existsSync(inRepo("test-results"))).toBe(false);
    expect(existsSync(inRepo("src", "a.ts"))).toBe(true);
    const parsed = JSON.parse(res.out);
    expect(parsed.results.map((r: { action: string }) => r.action)).toEqual(["deleted", "refused"]);
  });

  it("opciones desconocidas y pedidos vacíos: uso, exit 1, nada borrado", () => {
    expect(run(["--force", "src"]).code).toBe(1);
    expect(run([]).code).toBe(1);
    expect(existsSync(inRepo("src", "a.ts"))).toBe(true);
  });

  it("fuera de un repo git no hace nada", () => {
    const bare = mkdtempSync(path.join(tmpdir(), "hclean-nogit-"));
    tempDirs.push(bare);
    file(path.join(bare, "test-results", "x"));
    // The script installed outside a repo: usage error.
    const res = run(["test-results"], bare, bare);
    expect(res.code).toBe(1);
    expect(res.err).toContain("no está instalado en un repo git");
    // The script in its repo, run from a directory that belongs to none: the target is outside, refused.
    expect(refused(["test-results"], bare)).toContain("fuera del repo");
    expect(existsSync(path.join(bare, "test-results", "x"))).toBe(true);
  });
});

describe("harness-clean: el repo es el del script, no el del directorio actual (auditoría L-004)", () => {
  it("desde un repo anidado en un temporal no borra nada: ni archivos versionados del repo ni vecinos", () => {
    file(inRepo("package.json"), "{}\n");
    file(inRepo("README.md"));
    execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "mas"], { cwd: repo, stdio: "ignore" });
    const nested = inRepo("tmp-anidado");
    gitInit(nested);
    file(inRepo("notas.md"));
    const res = run(["../package.json", "../README.md", "../notas.md", "../pkg"], nested);
    expect(res.code).toBe(1);
    expect(res.err).toContain("otro repo git");
    for (const kept of ["package.json", "README.md", "notas.md", path.join("pkg", "LEEME.md")]) expect(existsSync(inRepo(kept)), kept).toBe(true);
  });

  it("el mismo intento por CLI, con el script instalado en el repo", () => {
    file(inRepo("package.json"), "{}\n");
    execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "mas"], { cwd: repo, stdio: "ignore" });
    const installed = installScript(repo);
    const nested = inRepo("tmp-anidado");
    gitInit(nested);
    const res = spawnSync(process.execPath, [installed, "../package.json", "../pkg"], { cwd: nested, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "0" } });
    expect(res.status).toBe(1);
    expect(res.stderr).toContain("otro repo git");
    expect(existsSync(inRepo("package.json"))).toBe(true);
    expect(existsSync(inRepo("pkg", "LEEME.md"))).toBe(true);
  });

  it("desde otro checkout vecino tampoco", () => {
    const other = inWork("otro");
    gitInit(other);
    file(inRepo("test-results", "x"));
    const res = run([inRepo("test-results")], other);
    expect(res.code).toBe(1);
    expect(existsSync(inRepo("test-results", "x"))).toBe(true);
  });

  it("GIT_DIR y GIT_WORK_TREE no cambian de repo: lo versionado sigue protegido", () => {
    const decoy = inWork("senuelo");
    gitInit(decoy);
    const saved = { dir: process.env.GIT_DIR, tree: process.env.GIT_WORK_TREE };
    process.env.GIT_DIR = path.join(decoy, ".git");
    process.env.GIT_WORK_TREE = repo;
    try {
      const res = run(["pkg"]);
      expect(res.code).toBe(EXIT_REFUSED);
      expect(res.err).toContain("versionado");
    } finally {
      if (saved.dir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved.dir;
      if (saved.tree === undefined) delete process.env.GIT_WORK_TREE;
      else process.env.GIT_WORK_TREE = saved.tree;
    }
    expect(existsSync(inRepo("pkg", "LEEME.md"))).toBe(true);
  });

  it("si el padre del repo está dentro de otro repo, no borra vecinos (pueden ser archivos versionados de ese repo)", () => {
    const outer = mkdtempSync(path.join(tmpdir(), "hclean-outer-"));
    tempDirs.push(outer);
    const git = gitInit(outer);
    file(path.join(outer, "tmp-datos", "valioso.txt"));
    git("add", ".");
    git("commit", "-m", "init");
    const inner = path.join(outer, "repo");
    gitInit(inner);
    file(path.join(outer, "tmp-suelto", "x"));
    const res = run(["../tmp-datos", "../tmp-suelto"], inner, inner);
    expect(res.code).toBe(EXIT_REFUSED);
    expect(res.err).toContain("dentro de otro repo git");
    expect(existsSync(path.join(outer, "tmp-datos", "valioso.txt"))).toBe(true);
    expect(existsSync(path.join(outer, "tmp-suelto", "x"))).toBe(true);
  });

  it("en el directorio de trabajo ya no borra por extensión: solo nombres de temporales", () => {
    for (const name of ["notas.md", "datos.json", "apuntes.txt", "foto.png"]) {
      file(inWork(name));
      expect(run([`../${name}`]).code, name).toBe(EXIT_REFUSED);
      expect(existsSync(inWork(name)), name).toBe(true);
    }
    for (const name of ["notas.md", "datos.json", "apuntes.txt", "foto.png", "package.json", "README.md"]) expect(matchesAny(name, WORKDIR_TEMP), name).toBe(false);
  });

  it("un nombre que solo difiere en mayúsculas de una ruta versionada se trata como esa ruta", () => {
    // En NTFS/APFS `PKG` ES `pkg`. En un disco que sí distingue, la negativa es la respuesta prudente.
    file(inRepo("PKG", "x"));
    const res = run(["PKG"]);
    if (existsSync(inRepo("pkg", "x"))) {
      // Disco sin distinción de mayúsculas: PKG y pkg son el mismo directorio, con LEEME.md versionado.
      expect(res.code).toBe(EXIT_REFUSED);
    } else {
      expect(res.code).toBe(EXIT_REFUSED);
      expect(res.err).toContain("versionado");
    }
    expect(existsSync(inRepo("pkg", "LEEME.md"))).toBe(true);
  });
});

describe("harness-clean: nunca sigue enlaces", () => {
  it.skipIf(process.platform === "win32")("un enlace dentro de lo borrado se quita como enlace; el destino queda intacto", () => { // harness-allow: symlink sin privilegios no disponible en Windows; el caso se cubre en CI Linux
    file(inRepo("node_modules", "real", "index.js"));
    mkdirSync(inRepo("test-results"));
    symlinkSync(inRepo("src"), inRepo("test-results", "enlace-a-src"), "dir");
    symlinkSync(inRepo("src", "a.ts"), inRepo("test-results", "enlace-a-archivo"));
    expect(run(["test-results"]).code).toBe(0);
    expect(existsSync(inRepo("test-results"))).toBe(false);
    expect(readFileSync(inRepo("src", "a.ts"), "utf8")).toBe("x\n");
  });

  it.skipIf(process.platform === "win32")("un enlace como objetivo se quita él, no su destino (el node_modules enlazado de un worktree)", () => { // harness-allow: symlink sin privilegios no disponible en Windows; el caso se cubre en CI Linux
    file(inWork("modulos-reales", "pkg", "index.js"));
    symlinkSync(inWork("modulos-reales"), inRepo("node_modules"), "dir");
    expect(run(["node_modules"]).code).toBe(0);
    expect(existsSync(inRepo("node_modules"))).toBe(false);
    expect(existsSync(inWork("modulos-reales", "pkg", "index.js"))).toBe(true);
  });

  it.skipIf(process.platform === "win32")("un enlace en el medio de la ruta no saca el borrado del repo", () => { // harness-allow: symlink sin privilegios no disponible en Windows; el caso se cubre en CI Linux
    const outside = mkdtempSync(path.join(tmpdir(), "hclean-dest-"));
    tempDirs.push(outside);
    file(path.join(outside, "tmp1", "valioso.txt"));
    symlinkSync(outside, inRepo("scratch"), "dir");
    // repo/scratch/tmp1 resolves outside the repo: refused. The link itself (repo/scratch) may go.
    expect(run(["scratch/tmp1"]).code).toBe(EXIT_REFUSED);
    expect(existsSync(path.join(outside, "tmp1", "valioso.txt"))).toBe(true);
    expect(run(["scratch"]).code).toBe(0);
    expect(existsSync(path.join(outside, "tmp1", "valioso.txt"))).toBe(true);
  });

  it("removeTree cuenta archivos, directorios y bytes", () => {
    file(inRepo("tmp-a", "x", "1.txt"), "123");
    file(inRepo("tmp-a", "2.txt"), "45");
    expect(removeTree(inRepo("tmp-a"), { dryRun: true })).toEqual({ files: 2, dirs: 2, bytes: 5 });
    expect(existsSync(inRepo("tmp-a"))).toBe(true);
    removeTree(inRepo("tmp-a"));
    expect(existsSync(inRepo("tmp-a"))).toBe(false);
  });
});

describe("harness-clean: listas y clasificación", () => {
  it("las listas cubren los nombres que el guard bloqueó en L-003B y ninguna ruta protegida", () => {
    for (const name of ["test-results", "playwright-report", ".next", ".next-e2e", "node_modules", "pkg", "paquete-1445", "ship.log", "pr-body.md"]) {
      expect(matchesAny(name, REPO_TEMP), name).toBe(true);
    }
    for (const name of ["capturas-1406", "qa-tmp", "base-1117", "base353", "wt", ".tmp-wt-123", "reply.md", "trz.zip"]) {
      expect(matchesAny(name, WORKDIR_TEMP), name).toBe(true);
    }
    for (const name of PROTECTED_TOP) expect(matchesAny(name, REPO_TEMP), name).toBe(false);
    expect(matchesAny("src", WORKDIR_TEMP)).toBe(false);
    expect(matchesAny("repo", WORKDIR_TEMP)).toBe(false);
  });

  it("si git no puede decir qué está versionado, se niega (fail-closed)", () => {
    file(inRepo("test-results", "x"));
    const verdict = classifyTarget("test-results", { repoRoot: repo, cwd: repo, tracked: () => null });
    expect(verdict).toMatchObject({ ok: false, where: "repo" });
    expect(verdict.reason).toContain("git");
  });

  it("corre como CLI, instalado en su repo, y devuelve el exit code", () => {
    const installed = installScript(repo);
    file(inRepo("test-results", "x"));
    const ok = spawnSync(process.execPath, [installed, "test-results"], { cwd: repo, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "0" } });
    expect(ok.status).toBe(0);
    expect(existsSync(inRepo("test-results"))).toBe(false);
    const no = spawnSync(process.execPath, [installed, "src"], { cwd: repo, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "0" } });
    expect(no.status).toBe(EXIT_REFUSED);
    expect(no.stderr).toContain("NO borro src");
  });

  it("el script del kit, corrido desde otro repo, se niega (exit 1) y no toca nada", () => {
    file(inRepo("test-results", "x"));
    const res = spawnSync(process.execPath, [script, "test-results"], { cwd: repo, encoding: "utf8", env: { ...process.env, HARNESS_TELEMETRY: "0" } });
    expect(res.status).toBe(1);
    expect(existsSync(inRepo("test-results", "x"))).toBe(true);
  });
});

describe("harness-clean: temporales observados en L-005 (GOZS-1896)", () => {
  const repoNew = [".tmp-x", ".tmp", "q-1.json", "q-resp.md", "q1.json", "q20.md", "wake.md", "zz-notas.md", "zz-dir", "a.ts.rej", "a.ts.orig"];
  const workNew = ["ci-logs", "ci-logs-1896", "diag", "diag-gate.txt", "tele-1.jsonl", "aside", "att1", "att23", "out.err", "cfg.bak"];

  it("cada patrón nuevo del repo se acepta y se borra", () => {
    for (const name of repoNew) expect(matchesAny(name, REPO_TEMP), name).toBe(true);
    for (const name of repoNew) file(inRepo(name));
    const res = run(repoNew);
    expect(res.code).toBe(0);
    for (const name of repoNew) expect(existsSync(inRepo(name)), name).toBe(false);
  });

  it("cada patrón nuevo del directorio de trabajo se acepta y se borra", () => {
    for (const name of workNew) expect(matchesAny(name, WORKDIR_TEMP), name).toBe(true);
    for (const name of workNew) file(inWork(name));
    const res = run(workNew.map((n) => `../${n}`));
    expect(res.code).toBe(0);
    for (const name of workNew) expect(existsSync(inWork(name)), name).toBe(false);
  });

  it("q-/q<n> exigen la forma exacta: `q.json`, `qa.md` o `query.txt` no son temporales del repo", () => {
    for (const name of ["q.json", "q-x.txt", "quick.md", "query.txt"]) expect(matchesAny(name, REPO_TEMP), name).toBe(false);
  });

  it("un archivo versionado que calza con un patrón nuevo se niega y queda intacto", () => {
    file(inRepo("zz-fixture.md"));
    file(inRepo("src", "a.ts.orig"));
    execFileSync("git", ["add", "."], { cwd: repo, stdio: "ignore" });
    execFileSync("git", ["commit", "-m", "tracked"], { cwd: repo, stdio: "ignore" });
    expect(run(["zz-fixture.md"]).code).toBe(EXIT_REFUSED);
    expect(run(["src/a.ts.orig"]).code).toBe(EXIT_REFUSED);
    expect(existsSync(inRepo("zz-fixture.md"))).toBe(true);
    expect(existsSync(inRepo("src", "a.ts.orig"))).toBe(true);
  });

  it("en el directorio de trabajo sigue sin aceptar un `.json` o `.html` genérico", () => {
    for (const name of ["x.json", "datos.json", "reporte.html"]) expect(matchesAny(name, WORKDIR_TEMP), name).toBe(false);
    file(inWork("x.json"));
    expect(run(["../x.json"]).code).toBe(EXIT_REFUSED);
    expect(existsSync(inWork("x.json"))).toBe(true);
  });
});

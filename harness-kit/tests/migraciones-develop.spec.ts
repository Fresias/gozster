import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { normalize } from "../core/guard/normalize.mjs";

// db.append-only: una migración queda congelada cuando llega a la rama de integración del proyecto
// (`default_base_branch`, acá develop) y no recién cuando llega a main. El guard y el gate usan el mismo criterio.
// Este spec no importa módulos nuevos: sobre la base falla por aserción (es el spec trampa del probe).

const here = path.dirname(fileURLToPath(import.meta.url));
const gateScript = path.resolve(here, "..", "core", "scripts", "harness-gate.sh").replace(/\\/g, "/");

const gitBashWin = "C:\\Program Files\\Git\\bin\\bash.exe";
const bashBin = process.platform === "win32" && existsSync(gitBashWin) ? gitBashWin : "bash";
const bashEnv =
  process.platform === "win32" && existsSync(gitBashWin)
    ? { ...process.env, PATH: `C:\\Program Files\\Git\\bin;C:\\Program Files\\Git\\usr\\bin;${process.env.PATH ?? ""}` }
    : process.env;

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

type Repo = { dir: string; git: (...args: string[]) => string; mig: (name: string) => string };

const PROD = "20270101000000_en_produccion.sql";
const DEV = "20270201000000_en_develop.sql";

/**
 * Repo temporal: main y origin/main con una migración; develop y origin/develop con una más (si `develop`);
 * queda parado en una rama de trabajo que sale de develop (o de main). `integration` es el valor de
 * `default_base_branch` en harness/project.json (undefined = el proyecto integra en main).
 */
function makeRepo(opts: { integration?: string; develop?: boolean } = {}): Repo {
  const dir = mkdtempSync(path.join(tmpdir(), "mig-develop-"));
  tempDirs.push(dir);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  const mig = (name: string) => path.join(dir, "supabase", "migrations", name);

  git("init", "-b", "main");
  git("config", "user.name", "Tester");
  git("config", "user.email", "tester@users.noreply.github.com");
  writeFileSync(path.join(dir, ".gitignore"), ".harness/\nnode_modules/\n");
  mkdirSync(path.join(dir, "supabase", "migrations"), { recursive: true });
  writeFileSync(mig(PROD), "-- produccion\n");
  mkdirSync(path.join(dir, "harness"), { recursive: true });
  const project: Record<string, unknown> = {
    name: "testproject",
    runtimes: ["antigravity", "claude-code", "gemini-cli", "opencode"],
    gate: "node -e 'process.exit(0)'",
  };
  if (opts.integration !== undefined) project.default_base_branch = opts.integration;
  writeFileSync(path.join(dir, "harness", "project.json"), JSON.stringify(project, null, 2));
  git("add", ".");
  git("commit", "-m", "initial commit");
  git("update-ref", "refs/remotes/origin/main", "HEAD");

  if (opts.develop !== false) {
    git("checkout", "-b", "develop");
    writeFileSync(mig(DEV), "-- develop\n");
    git("add", ".");
    git("commit", "-m", "migracion mergeada a develop");
    git("update-ref", "refs/remotes/origin/develop", "HEAD");
  }
  git("checkout", "-b", "feat/9-trabajo");
  return { dir, git, mig };
}

function gate(repo: Repo, args: string[] = ["--base", "origin/develop"]): { code: number; out: string } {
  try {
    const stdout = execFileSync(bashBin, [gateScript, ...args], { cwd: repo.dir, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env: bashEnv });
    return { code: 0, out: stdout };
  } catch (err) {
    const e = err as { status?: number | null; stdout?: Buffer | string; stderr?: Buffer | string };
    return { code: typeof e.status === "number" ? e.status : 1, out: `${e.stdout ?? ""}\n${e.stderr ?? ""}` };
  }
}

type Result = { allowed: boolean; ruleId?: string; reason?: string };
const edit = (repo: Repo, file: string): Result =>
  evaluateRules(normalize({ tool_name: "Edit", tool_input: { file_path: file, old_string: "a", new_string: "b" } }), { repoRoot: repo.dir });

/** Simula el squash merge de la rama actual a develop: develop recibe los mismos archivos en un commit sin parentesco. */
function squashIntoDevelop(repo: Repo, files: Record<string, string>): void {
  const branch = repo.git("rev-parse", "--abbrev-ref", "HEAD").trim();
  repo.git("checkout", "-q", "develop");
  for (const [name, content] of Object.entries(files)) writeFileSync(repo.mig(name), content);
  repo.git("add", ".");
  repo.git("commit", "-m", "squash de la rama");
  repo.git("update-ref", "refs/remotes/origin/develop", "HEAD");
  repo.git("checkout", "-q", branch);
}

describe("guard db.append-only: congela lo que ya está en la rama de integración", () => {
  it("GIVEN default_base_branch develop WHEN se edita una migración que ya está en develop THEN se bloquea y dice dónde está", () => {
    const repo = makeRepo({ integration: "develop" });
    const res = edit(repo, repo.mig(DEV));
    expect(res).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    expect(res.reason).toContain("Modifying existing migrations in supabase/migrations/ is forbidden");
    expect(res.reason).toContain("origin/develop");
  });

  it("GIVEN default_base_branch develop WHEN se edita una migración de main THEN se bloquea igual que antes", () => {
    const repo = makeRepo({ integration: "develop" });
    const res = edit(repo, repo.mig(PROD));
    expect(res).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    expect(res.reason).toContain("origin/main");
  });

  it("GIVEN default_base_branch develop WHEN la migración existe solo en la rama de trabajo THEN se puede corregir, commiteada o no", () => {
    const repo = makeRepo({ integration: "develop" });
    writeFileSync(repo.mig("20270301000000_de_esta_rama.sql"), "-- a\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "feat: migracion nueva");
    writeFileSync(repo.mig("20270302000000_sin_commitear.sql"), "-- a\n");
    expect(edit(repo, repo.mig("20270301000000_de_esta_rama.sql")).ruleId).not.toBe("db.append-only");
    expect(edit(repo, repo.mig("20270302000000_sin_commitear.sql")).ruleId).not.toBe("db.append-only");
  });

  it("GIVEN una migración que llegó a develop por squash merge WHEN la misma rama la edita THEN se bloquea", () => {
    const repo = makeRepo({ integration: "develop" });
    writeFileSync(repo.mig("20270301000000_squash.sql"), "-- a\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "feat: migracion nueva");
    expect(edit(repo, repo.mig("20270301000000_squash.sql")).ruleId).not.toBe("db.append-only");
    squashIntoDevelop(repo, { "20270301000000_squash.sql": "-- a\n" });
    const res = edit(repo, repo.mig("20270301000000_squash.sql"));
    expect(res).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    expect(res.reason).toContain("origin/develop");
  });

  it("GIVEN solo la rama local develop (sin origin/develop) THEN también congela", () => {
    const repo = makeRepo({ integration: "develop" });
    repo.git("update-ref", "-d", "refs/remotes/origin/develop");
    expect(edit(repo, repo.mig(DEV))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
  });

  it("GIVEN un proyecto que integra en main (sin default_base_branch) THEN el criterio es el de antes: solo main congela", () => {
    const repo = makeRepo({});
    expect(edit(repo, repo.mig(DEV)).ruleId).not.toBe("db.append-only");
    expect(edit(repo, repo.mig(PROD))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
  });

  it("GIVEN default_base_branch develop pero el repo no tiene esa rama THEN no congela de más ni de menos", () => {
    const repo = makeRepo({ integration: "develop", develop: false });
    writeFileSync(repo.mig("20270301000000_de_esta_rama.sql"), "-- a\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "feat: migracion nueva");
    expect(edit(repo, repo.mig("20270301000000_de_esta_rama.sql")).ruleId).not.toBe("db.append-only");
    expect(edit(repo, repo.mig(PROD))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
  });

  it("GIVEN un default_base_branch que no es un nombre de rama simple THEN se ignora y no llega a git", () => {
    const repo = makeRepo({ integration: "--upload-pack=x" });
    expect(edit(repo, repo.mig(DEV)).ruleId).not.toBe("db.append-only");
    expect(edit(repo, repo.mig(PROD))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
  });
});

describe("harness-gate.sh: append-only también contra la rama de integración", () => {
  it("GIVEN default_base_branch develop WHEN una rama renombra, edita o borra una migración que ya está en develop THEN exit 1 listándola", () => {
    const repo = makeRepo({ integration: "develop" });

    // Renombre con git mv: en el índice y después commiteado
    repo.git("mv", `supabase/migrations/${DEV}`, "supabase/migrations/20270201000100_en_develop.sql");
    const staged = gate(repo);
    expect(staged.code).toBe(1);
    expect(staged.out).toContain("Migrations are strictly append-only");
    expect(staged.out).toContain(DEV);
    expect(staged.out).toContain("develop");
    repo.git("commit", "-m", "rename de una migracion de develop");
    expect(gate(repo).code).toBe(1);

    // Edición sin commitear
    repo.git("checkout", "-q", "-b", "feat/10-edita", "develop");
    writeFileSync(repo.mig(DEV), "-- cambiada\n");
    const edited = gate(repo);
    expect(edited.code).toBe(1);
    expect(edited.out).toContain(DEV);

    // Borrado commiteado
    repo.git("checkout", "-q", "--", `supabase/migrations/${DEV}`);
    repo.git("checkout", "-q", "-b", "feat/11-borra", "develop");
    repo.git("rm", "-q", `supabase/migrations/${DEV}`);
    repo.git("commit", "-m", "borra una migracion de develop");
    const deleted = gate(repo);
    expect(deleted.code).toBe(1);
    expect(deleted.out).toContain(DEV);
  });

  it("GIVEN default_base_branch develop WHEN la rama crea una migración y después la corrige o la renombra THEN pasa exit 0", () => {
    const repo = makeRepo({ integration: "develop" });
    writeFileSync(repo.mig("20270301000000_de_esta_rama.sql"), "-- a\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "feat: migracion nueva");
    writeFileSync(repo.mig("20270301000000_de_esta_rama.sql"), "-- corregida\n");
    expect(gate(repo).code).toBe(0);
    repo.git("add", ".");
    repo.git("commit", "-m", "fix: corrige la migracion de la rama");
    repo.git("mv", "supabase/migrations/20270301000000_de_esta_rama.sql", "supabase/migrations/20270301000100_de_esta_rama.sql");
    repo.git("commit", "-m", "fix: renombra la migracion de la rama");
    expect(gate(repo).code).toBe(0);
  });

  it("GIVEN una migración que llegó a develop por squash merge WHEN la rama (sin actualizar) la edita THEN exit 1; sin tocarla, exit 0", () => {
    const repo = makeRepo({ integration: "develop" });
    writeFileSync(repo.mig("20270301000000_squash.sql"), "-- a\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "feat: migracion nueva");
    // develop recibe además otra migración que esta rama todavía no tiene: no es un cambio de esta rama
    squashIntoDevelop(repo, { "20270301000000_squash.sql": "-- a\n", "20270305000000_de_otro_pr.sql": "-- otro\n" });
    expect(gate(repo).code).toBe(0);

    writeFileSync(repo.mig("20270301000000_squash.sql"), "-- cambiada despues del merge\n");
    const res = gate(repo);
    expect(res.code).toBe(1);
    expect(res.out).toContain("20270301000000_squash.sql");
    expect(res.out).not.toContain("20270305000000_de_otro_pr.sql");
  });

  it("GIVEN un hotfix en origin/main que develop todavía no tiene WHEN la rama agrega una migración THEN no hay falso positivo", () => {
    const repo = makeRepo({ integration: "develop" });
    repo.git("checkout", "-q", "main");
    writeFileSync(repo.mig("20270210000000_hotfix_prod.sql"), "-- hotfix\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "hotfix en produccion");
    repo.git("update-ref", "refs/remotes/origin/main", "HEAD");
    repo.git("checkout", "-q", "feat/9-trabajo");
    writeFileSync(repo.mig("20270301000000_de_esta_rama.sql"), "-- a\n");
    repo.git("add", ".");
    repo.git("commit", "-m", "feat: migracion nueva");
    expect(gate(repo).code).toBe(0);
  });

  it("GIVEN default_base_branch develop WHEN se toca una migración de main THEN exit 1 como antes", () => {
    const repo = makeRepo({ integration: "develop" });
    writeFileSync(repo.mig(PROD), "-- cambiada\n");
    const res = gate(repo);
    expect(res.code).toBe(1);
    expect(res.out).toContain(PROD);
  });

  it("GIVEN un proyecto que integra en main (sin default_base_branch) WHEN se renombra una migración que solo está en develop THEN pasa como antes", () => {
    const repo = makeRepo({});
    repo.git("mv", `supabase/migrations/${DEV}`, "supabase/migrations/20270201000100_en_develop.sql");
    repo.git("commit", "-m", "rename de una migracion que solo esta en develop");
    expect(gate(repo).code).toBe(0);
  });
});

// GOZS-1816: excepción única (`migration_append_only_exceptions` en project.json) para corregir en su lugar una
// migración de develop que no corrió en ningún entorno. Vale solo mientras develop (y main, si la tiene) guarda
// exactamente el blob congelado: mergeado el fix, el blob cambia y la migración vuelve a quedar congelada.
describe("db.append-only: excepción única fijada al blob congelado (guard y gate)", () => {
  function conExcepcion(repo: Repo, file: string, blob: string): void {
    const p = path.join(repo.dir, "harness", "project.json");
    const cfg = JSON.parse(readFileSync(p, "utf8"));
    cfg.migration_append_only_exceptions = [{ file: `supabase/migrations/${file}`, frozen_blob: blob, issue: "GOZS-1816" }];
    writeFileSync(p, JSON.stringify(cfg, null, 2));
  }
  const blobEnDevelop = (repo: Repo, file: string) => repo.git("rev-parse", `origin/develop:supabase/migrations/${file}`).trim();

  it("GIVEN la excepción con el blob de develop WHEN se edita esa migración THEN el guard lo permite y el gate pasa", () => {
    const repo = makeRepo({ integration: "develop" });
    conExcepcion(repo, DEV, blobEnDevelop(repo, DEV));
    expect(edit(repo, repo.mig(DEV)).ruleId).not.toBe("db.append-only");
    writeFileSync(repo.mig(DEV), "-- develop\n-- corregida\n");
    const res = gate(repo);
    expect(res.code).toBe(0);
  });

  it("GIVEN la excepción WHEN se toca otra migración congelada o se borra la exceptuada THEN se bloquea igual", () => {
    const repo = makeRepo({ integration: "develop" });
    conExcepcion(repo, DEV, blobEnDevelop(repo, DEV));
    expect(edit(repo, repo.mig(PROD))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    writeFileSync(repo.mig(PROD), "-- cambiada\n");
    expect(gate(repo).code).toBe(1);
    repo.git("checkout", "-q", "--", `supabase/migrations/${PROD}`);
    repo.git("rm", "-q", `supabase/migrations/${DEV}`);
    const res = gate(repo);
    expect(res.code).toBe(1);
    expect(res.out).toContain(DEV);
  });

  it("GIVEN el fix ya mergeado a develop (blob distinto) WHEN se vuelve a editar THEN guard y gate la congelan otra vez", () => {
    const repo = makeRepo({ integration: "develop" });
    const blob = blobEnDevelop(repo, DEV);
    squashIntoDevelop(repo, { [DEV]: "-- develop\n-- corregida\n" });
    repo.git("checkout", "-q", "-b", "feat/12-otra-vez", "develop");
    conExcepcion(repo, DEV, blob);
    expect(edit(repo, repo.mig(DEV))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    writeFileSync(repo.mig(DEV), "-- develop\n-- corregida dos veces\n");
    expect(gate(repo).code).toBe(1);
  });

  it("GIVEN una excepción con un blob que no coincide THEN no exceptúa nada", () => {
    const repo = makeRepo({ integration: "develop" });
    conExcepcion(repo, DEV, "0".repeat(40));
    expect(edit(repo, repo.mig(DEV))).toMatchObject({ allowed: false, ruleId: "db.append-only" });
    writeFileSync(repo.mig(DEV), "-- cambiada\n");
    expect(gate(repo).code).toBe(1);
  });
});

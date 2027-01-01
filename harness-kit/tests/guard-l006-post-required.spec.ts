import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { evaluateRules } from "../core/guard/guard-core.mjs";

// GOZS-1896 (L-006 PR 1, punto 2): multica.post-required sigue los `cd` previos y revisa el cuerpo que genera el mismo comando.

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const telemetryDir = mkdtempSync(path.join(tmpdir(), "l006-post-telemetry-"));
const prevTelemetryDir = process.env.HARNESS_TELEMETRY_DIR;
process.env.HARNESS_TELEMETRY_DIR = telemetryDir;
const temps: string[] = [telemetryDir];
afterAll(() => {
  if (prevTelemetryDir === undefined) delete process.env.HARNESS_TELEMETRY_DIR;
  else process.env.HARNESS_TELEMETRY_DIR = prevTelemetryDir;
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

type Result = Record<string, any>;
const run = (command: string, cwd: string): Result =>
  evaluateRules({ kind: "shell", phase: "pre", runtime: "claude-code", command, cwd }, { repoRoot });

/** workdir/ con reply.md (cuerpo con o sin @) y workdir/repo/ como cwd del agente. */
function workdir(body: string) {
  const root = mkdtempSync(path.join(tmpdir(), "l006-post-"));
  temps.push(root);
  const repo = path.join(root, "repo");
  mkdirSync(repo);
  writeFileSync(path.join(root, "reply.md"), body);
  writeFileSync(path.join(root, "draft.md"), body);
  return { root, repo };
}

describe("cwd efectiva: `cd` / Set-Location previos en el mismo comando", () => {
  it("GIVEN `cd ..; CLI --content-file ./reply.md` con @nombre en ../reply.md THEN deniega (lee el archivo de la cwd efectiva)", () => {
    const { repo } = workdir("Listo, @qa-eng: revisá el PR.\n");
    for (const cmd of [
      'cd ..; "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ./reply.md',
      'cd .. && M="$MULTICA_CLI_PATH" && "$M" issue comment add GOZS-7 --content-file ./reply.md',
      "Set-Location -Path ..; & $env:MULTICA_CLI_PATH issue comment add GOZS-7 --content-file ./reply.md",
    ]) {
      const res = run(cmd, repo);
      expect(res, cmd).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
      expect(res.reason, cmd).toContain("@qa-eng suelto");
    }
  });

  it("GIVEN `cd ..` y un cuerpo sin menciones THEN permite", () => {
    const { repo } = workdir("Listo: PR abierto.\n");
    expect(run('cd ..; "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ./reply.md', repo).allowed).toBe(true);
  });

  it("GIVEN `cd sub && CLI --content-file ../r.md` THEN deniega: queda fuera de la cwd efectiva", () => {
    const { root } = workdir("ok\n");
    const res = run('cd repo && "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ../reply.md', root);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("queda fuera de la cwd");
  });
});

describe("cuerpo generado por el mismo comando (cp, >, sed -i)", () => {
  it("GIVEN `cp ../draft.md ./r.md && CLI --content-file ./r.md` con @ en la fuente THEN deniega revisando la fuente", () => {
    const { repo } = workdir("Pedido a @Fresias.\n");
    const res = run('cp ../draft.md ./r.md && "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ./r.md', repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("`Fresias`");
  });

  it("GIVEN `cp` de una fuente sin menciones THEN permite", () => {
    const { repo } = workdir("Listo.\n");
    expect(run('cp ../draft.md ./r.md && "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ./r.md', repo).allowed).toBe(true);
  });

  it("GIVEN `echo \"... @x\" > r.md && CLI` THEN deniega por la mención del texto redirigido", () => {
    const { repo } = workdir("");
    const res = run('echo "ping @qa-eng" > r.md && "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file r.md', repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("@qa-eng suelto");
  });

  it("GIVEN un cuerpo que sale de otra fuente (`Get-Content a | Out-File r.md`) THEN deniega: pedir Write primero y multica-post", () => {
    const { repo } = workdir("");
    const res = run('Get-Content ../draft.md | Out-File r.md; & $env:MULTICA_CLI_PATH issue comment add GOZS-7 --content-file r.md', repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("lo genera el mismo comando");
    expect(res.reason).toContain("multica-post.mjs GOZS-7 --file r.md");
  });

  it("GIVEN `sed -i` que mete un @ en el cuerpo THEN deniega", () => {
    const { root } = workdir("Listo NOMBRE.\n");
    const res = run('sed -i "s/NOMBRE/@qa-eng/" reply.md && "$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file reply.md', root);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN un heredoc sin menciones escrito con `cat >` THEN permite", () => {
    const { repo } = workdir("");
    const cmd = `cat > ./r.md <<'EOF'\nListo: PR abierto.\nEOF\n"$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ./r.md`;
    expect(run(cmd, repo).allowed).toBe(true);
  });
});

describe("QA GOZS-1896 ronda 1: `cat <archivo>`, `>>` y sustituciones", () => {
  const cli = '"$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file r.md';

  it("GIVEN `cat ../reply.md > r.md && CLI` con @ en la fuente THEN deniega revisando la fuente", () => {
    const { repo } = workdir("Listo, @qa-eng.\n");
    const res = run(`cat ../reply.md > r.md && ${cli}`, repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("@qa-eng suelto");
  });

  it("GIVEN `cat in.md > r.md` dentro de la cwd con @ THEN deniega (igual que `--content-file in.md`)", () => {
    const { root } = workdir("Listo, @qa-eng.\n");
    const res = run(`cat reply.md > r.md && ${cli}`, root);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN `cat < ../reply.md > r.md` con @ THEN deniega", () => {
    const { repo } = workdir("Listo, @qa-eng.\n");
    expect(run(`cat < ../reply.md > r.md && ${cli}`, repo)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN `cat a b > r.md` donde solo la segunda fuente tiene @ THEN deniega", () => {
    const { root } = workdir("Listo, @qa-eng.\n");
    writeFileSync(path.join(root, "a.md"), "Intro.\n");
    expect(run(`cat a.md reply.md > r.md && ${cli}`, root)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN `cat ../reply.md >> r.md` con @ en la fuente THEN deniega", () => {
    const { repo } = workdir("Listo, @qa-eng.\n");
    expect(run(`cat ../reply.md >> r.md && ${cli}`, repo)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN `echo ... >> r.md` sobre un r.md existente con @ THEN deniega (suma el contenido previo)", () => {
    const { repo } = workdir("");
    writeFileSync(path.join(repo, "r.md"), "Hola @qa-eng.\n");
    expect(run(`echo "Listo." >> r.md && ${cli}`, repo)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN `cat` de una fuente inexistente THEN deniega como opaco", () => {
    const { repo } = workdir("");
    const res = run(`cat ../nada.md > r.md && ${cli}`, repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("lo genera el mismo comando");
  });

  it("GIVEN `echo \"$(cat ../reply.md)\" > r.md` THEN deniega como opaco", () => {
    const { repo } = workdir("Listo.\n");
    const res = run(`echo "$(cat ../reply.md)" > r.md && ${cli}`, repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("lo genera el mismo comando");
  });

  it("GIVEN un literal con backtick THEN deniega como opaco", () => {
    const { repo } = workdir("Listo.\n");
    expect(run(`echo "\`cat ../reply.md\`" > r.md && ${cli}`, repo)).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
  });

  it("GIVEN `printf '...`código`...'` entre comillas simples THEN permite: el backtick de Markdown no se ejecuta", () => {
    const { repo } = workdir("");
    expect(run(`printf 'PR listo: \`harness-render --check\` sin drift, $(nada).\\n' > r.md && ${cli}`, repo).allowed).toBe(true);
  });

  it("GIVEN `cat ../reply.md > r.md` sin menciones THEN permite", () => {
    const { repo } = workdir("Listo: PR abierto.\n");
    expect(run(`cat ../reply.md > r.md && ${cli}`, repo).allowed).toBe(true);
  });
});

describe("--attachment fuera de la cwd (opcional del alcance)", () => {
  it("GIVEN un adjunto ../shot.png THEN deniega con la copia adentro", () => {
    const { repo } = workdir("Listo.\n");
    writeFileSync(path.join(repo, "r.md"), "Listo.\n");
    const res = run('"$MULTICA_CLI_PATH" issue comment add GOZS-7 --content-file ./r.md --attachment ../shot.png', repo);
    expect(res).toMatchObject({ allowed: false, ruleId: "multica.post-required" });
    expect(res.reason).toContain("cp ../shot.png ./shot.png && node");
  });
});

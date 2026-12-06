import { afterAll, beforeAll, describe, expect, it } from "vitest";

// @ts-expect-error - mjs module
import { checkGuard } from "../core/guard/guard-core.mjs";
// @ts-expect-error - mjs module
import { compactDataHeredocs, extractStdinInterpreterInvocations, parseHeredocs } from "../core/guard/heredoc.mjs";
import { createTempCorpusRepo, makePayload, type TempCorpusRepo } from "./helpers/guard-corpus-helper";

// Partición 3/4 de guard-corpus (L-003 #8): GOZS-804 heredocs/comillas arrastradas + Ronda 2 latencia.

let ctx: TempCorpusRepo;
beforeAll(async () => {
  ctx = await createTempCorpusRepo("guard-corpus-heredoc-");
});
afterAll(() => {
  ctx?.cleanup();
});

describe("GOZS-795 A4: Corpus de regresión del guard — Heredocs y latencia", () => {
  describe("GOZS-804 A — heredoc fantasma en strings multilínea", () => {
    const prefix = 'git commit -m "docs\nel patrón cat <<EOF\n" ; ';
    const blocked: Array<[string, string]> = [
      ["echo x > .claude/settings.json", "fs.protected"],
      ["echo x > harness-kit/core/guard/rules.json", "harness.authorized-only"],
      ["gh pr create --fill", "pr.requires-seal"],
    ];
    it.each(blocked)("con commit multilínea delante sigue bloqueando: %s", (tail, rule) => {
      for (const cmd of [tail, prefix + tail]) {
        const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
        expect(res.allowed, cmd).toBe(false);
        expect(res.ruleId, cmd).toBe(rule);
      }
    });

    it("variante con $(cat <<'EOF') dentro del string + gh pr create bloquea", () => {
      const cmd = 'git commit -m "x\nel patrón $(cat <<\'EOF\') y\n" && gh pr create --fill';
      const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      expect(res.ruleId).toBe("pr.requires-seal");
    });

    it.each([
      'git commit -m "docs: flujo\ngh pr create --fill sin sello se bloquea\n"',
      "git commit -m \"$(cat <<'EOF'\nx gh pr create --fill\nEOF\n)\"",
      "git commit -F - <<'EOF'\ngh pr create --fill\nEOF",
      "echo $((1<<3)) > /tmp/x",
    ])("no regresión (permitido): %s", (cmd) => {
      expect(checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo }).allowed, cmd).toBe(true);
    });

    it.each([
      "cat <<EOF > /tmp/b.md\nbody\nEOF\ngh pr create --body-file /tmp/b.md",
      "git commit -m \"$(cat <<'EOF'\nx\nEOF\n)\" && gh pr create --fill",
    ])("heredoc real cerrado seguido de gh pr create bloquea: %s", (cmd) => {
      expect(checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo }).ruleId, cmd).toBe("pr.requires-seal");
    });

    it("heredoc sin cerrar: strippedAll conserva el texto y compactDataHeredocs lo sigue compactando", () => {
      const cmd = "cat <<EOF\nlinea1\ngh pr create --fill";
      expect(parseHeredocs(cmd).strippedAll).toContain("gh pr create --fill");
      expect(compactDataHeredocs(cmd)).not.toContain("gh pr create");
      expect(compactDataHeredocs(cmd)).toContain("heredoc");
    });
  });

  describe("GOZS-804 A — la comilla arrastrada coincide con bash (comentarios y $'…')", () => {
    const prefixes = ["true;# it's", "true|# it's", "true&# it's", "(# it's", "echo $'it\\'s'"];
    const tails = [
      "python3 <<EOF\nimport os; os.system('gh pr create')\nEOF",
      "node <<EOF\nrequire('child_process').execSync('gh pr create')\nEOF",
      "echo 'gh pr create --fill' | bash",
      "bash <<< 'gh pr create --fill'",
    ];
    const cases = prefixes.flatMap((p) => tails.map((t) => [p, t] as const));
    it.each(cases)("prefijo %j no oculta lo que sigue: %j", (p, t) => {
      const res = checkGuard(makePayload(`${p}\n${t}`, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      expect(res.ruleId).toBe("pr.requires-seal");
    });
  });

  describe("GOZS-804 B — intérpretes por stdin con opciones que llevan valor", () => {
    it.each([
      "python3 -W ignore - <<'EOF'\nimport os; os.system(\"gh pr create --fill\")\nEOF",
      "python3 -X utf8 - <<'EOF'\nimport os; os.system(\"gh pr create --fill\")\nEOF",
      "node -r ts-node/register <<'EOF'\nrequire(\"child_process\").execSync(\"gh pr create --fill\")\nEOF",
    ])("bloquea pr.requires-seal: %s", (cmd) => {
      expect(checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo }).ruleId).toBe("pr.requires-seal");
    });

    it("echo x | python3 script.py no cuenta como intérprete por stdin", () => {
      expect(extractStdinInterpreterInvocations("echo x | python3 script.py")).toEqual([]);
    });
  });

  describe("Ronda 2 — latencia (margen holgado para CI en Windows)", () => {
    const ids = Array.from({ length: 600 }, (_, i) => i);
    const sameSegment = `cat ${ids.map((i) => `<<E${i}`).join(" ")}\n${ids.map((i) => `x\nE${i}`).join("\n")}`;
    const manyClauses = `${ids.map((i) => `cat <<E${i}`).join("; ")}\n${ids.map((i) => `x\nE${i}`).join("\n")}`;

    it.each([
      ["600 << en un segmento", sameSegment],
      ["600 << en 600 cláusulas", manyClauses],
    ])("heredoc.mjs: %s se parsea en < 50 ms (mediana de 5 corridas)", (_label, cmd) => {
      // GOZS-1143: una corrida aislada dio 55 ms en CI (#873, JIT frío/runner cargado); local: mediana ~3 ms, máx ~7 ms.
      // La mediana de 5 absorbe un pico sin aflojar el tope: una regresión O(N²) sube todas las corridas.
      parseHeredocs("cat <<EOF\nx\nEOF");
      extractStdinInterpreterInvocations("cat <<EOF\nx\nEOF");
      const runs: number[] = [];
      for (let k = 0; k < 5; k++) {
        const t0 = performance.now();
        const parsed = parseHeredocs(cmd);
        extractStdinInterpreterInvocations(cmd);
        runs.push(performance.now() - t0);
        expect(parsed.records).toHaveLength(600);
      }
      const median = [...runs].sort((a, b) => a - b)[2];
      expect(median, `corridas: ${runs.map((ms) => ms.toFixed(1)).join(", ")} ms`).toBeLessThan(50);
    });

    // GOZS-1184: un tope absoluto de 200 ms con una sola corrida fría dio 203 ms en CI (#893, runner compartido);
    // local (warm): 10–23 ms. Ahora se compara contra una referencia lineal de strings/regex sobre la misma
    // entrada, medida intercalada en la misma corrida: la carga del runner afecta a ambas y se cancela en el cociente.
    // Topes ≈ 2× el cociente local (ruido local ±20 %); una regresión ×3 del guard los supera en los tres casos.
    const big = "x".repeat(50 * 1024);
    const reference = (cmd: string) => {
      let n = 0;
      for (let i = 0; i < 20; i++) {
        n += cmd.replace(/[^\s'"]+/g, (m) => m.toUpperCase()).length;
        n += cmd.split("").filter((c) => c !== " ").length;
      }
      return n;
    };
    const timeIt = (fn: () => unknown) => {
      const t0 = performance.now();
      fn();
      return performance.now() - t0;
    };
    const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? Number.NaN;
    it.each([
      ["palabra sin espacios", 2.6, `gh api repos/o/r/issues/1/comments -f body=${big}`],
      ["literal entre comillas", 1.6, `gh api repos/o/r/issues/1/comments -f body='${big}'`],
      ["con menciones a .claude/projects", 3.2, `gh api repos/o/r/issues/1/comments -f body=${big}.claude/projects/p/memory/a${big.slice(0, 1024)}`],
    ])("stripWritableAgentPaths: 50 KB (%s) cuesta < %s× la referencia lineal (mediana de 7)", (_label, maxRatio, cmd) => {
      const guard = () => checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
      expect(guard().allowed).toBe(true); // calienta el JIT con la misma entrada grande
      reference(cmd);
      const guardRuns: number[] = [];
      const refRuns: number[] = [];
      for (let k = 0; k < 7; k++) {
        guardRuns.push(timeIt(guard));
        refRuns.push(timeIt(() => reference(cmd)));
      }
      const ratio = median(guardRuns) / median(refRuns);
      const detail = `guard ${guardRuns.map((ms) => ms.toFixed(1)).join(", ")} ms | ref ${refRuns.map((ms) => ms.toFixed(1)).join(", ")} ms`;
      expect(ratio, detail).toBeLessThan(maxRatio);
    });
  });
});

describe("GOZS-804 A: comilla arrastrada sin cerrar cae al reinicio por línea", () => {
  it("GIVEN una comilla abierta que nunca cierra THEN el guard sigue viendo gh pr create en las líneas siguientes", () => {
    const cmd = "echo 'sin cerrar\npython3 <<EOF\nimport os; os.system(\"gh pr create\")\nEOF";
    const res = checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
    expect(res.ruleId).toBe("pr.requires-seal");
  });
});

describe("GOZS-1143: heredoc de datos con texto de git (caveat 7c) y mensaje de git.repo-rewire", () => {
  const guard = (cmd: string) => checkGuard(makePayload(cmd, "cc-bash"), { repoRoot: ctx.nonAuthRepo });
  const bodies: Array<[string, string]> = [
    ["no hagas rebase/force: git push --force origin x", "git.force-push"],
    ["no uses `git branch -m agent/x chore/1-x`", "git.repo-rewire"],
  ];

  it.each(bodies)("GIVEN cat > notas.md <<'EOF' con %j y sin ejecución THEN permite", (body) => {
    for (const cmd of [`cat > notas.md <<'EOF'\n${body}\nEOF`, `cat <<"EOF" > notas.md\n${body}\nEOF`]) {
      expect(guard(cmd).allowed, cmd).toBe(true);
    }
  });

  it.each(bodies)("GIVEN el mismo cuerpo %j canalizado a un intérprete o ejecutado después THEN sigue bloqueando (%s)", (body, rule) => {
    for (const cmd of [
      `cat <<'EOF' | bash\n${body}\nEOF`,
      `cat <<'EOF' | sh\n${body}\nEOF`,
      `bash <<'EOF'\n${body}\nEOF`,
      `cat > x.sh <<'EOF'\n${body}\nEOF\nbash x.sh`,
      `cat > x.sh <<'EOF'\n${body}\nEOF\nchmod +x x.sh && ./x.sh`,
      `cat > x.py <<'EOF'\n${body}\nEOF\npython x.py`,
      `cat > x.js <<'EOF'\n${body}\nEOF\nnode x.js`,
      `cat <<'EOF' | xargs -I{} sh -c "{}"\n${body}\nEOF`,
      `cat > Makefile <<'EOF'\nx:\n\t${body}\nEOF\nmake x`,
      `cat > package.json <<'EOF'\n{"scripts":{"x":"${body}"}}\nEOF\nnpm run x`,
    ]) {
      const res = guard(cmd);
      expect(res.allowed, cmd).toBe(false);
      expect(res.ruleId, cmd).toBe(rule);
    }
  });

  it("GIVEN un heredoc sin comillas con $(…) o sin cerrar THEN evalúa el texto crudo (fail-closed)", () => {
    expect(guard("cat > n.md <<EOF\n$(git push --force origin x)\nEOF").ruleId).toBe("git.force-push");
    expect(guard("cat > n.md <<'EOF'\ngit push --force origin x").ruleId).toBe("git.force-push");
  });

  it("GIVEN el comando real fuera del heredoc THEN sigue bloqueando", () => {
    expect(guard("cat > n.md <<'EOF'\nnotas\nEOF\ngit push --force origin x").ruleId).toBe("git.force-push");
    expect(guard("cat > n.md <<'EOF'\nnotas\nEOF\ngit branch -m chore/1-x").ruleId).toBe("git.repo-rewire");
  });

  it("GIVEN git branch -m en agent/* THEN bloquea y sugiere harness-ship --issue y git checkout -b", () => {
    for (const cmd of ["git branch -m chore/1143-x", "git branch -M agent/pm/abc chore/1143-x", "git branch --move chore/1143-x"]) {
      const res = guard(cmd);
      expect(res.allowed, cmd).toBe(false);
      expect(res.ruleId, cmd).toBe("git.repo-rewire");
      expect(res.reason, cmd).toMatch(/No renombres la rama/);
      expect(res.reason, cmd).toMatch(/harness-ship\.mjs --issue GOZS-<n>/);
      expect(res.reason, cmd).toMatch(/git checkout -b/);
    }
    expect(guard("git worktree add ../wt").reason).not.toMatch(/No renombres/);
  });
});

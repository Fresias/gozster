import { describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { BODY_MAX, EXIT_STALE, EXIT_USAGE, buildReviewBody, main, parseArgs, verdictOfLine } from "../core/scripts/harness-approve.mjs";

// L-004 (PR 3): el veredicto de QA sale siempre en la forma que cuenta harness-merge-check.

const HEAD = "0123456789abcdef0123456789abcdef01234567";
/** La misma regla con la que merge-check cuenta las revisiones de agentes. */
const counts = (body: string, verdict: string) => new RegExp(`^${verdict}\\b`).test(body.trimStart());

function env(over: Partial<{ state: string; head: string; file: string | null; viewStatus: number; postStatus: number }> = {}) {
  const calls: string[][] = [];
  const out: string[] = [];
  const errs: string[] = [];
  const temp = { written: "", removed: [] as string[] };
  const deps = {
    cwd: "/repo",
    exists: () => over.file !== null,
    readFile: () => over.file ?? "Revisé el diff y corrí los tests afectados: todo en verde.\n",
    writeTemp: (text: string) => {
      temp.written = text;
      return "/tmp/harness-approve-test.md";
    },
    removeTemp: (f: string) => temp.removed.push(f),
    log: (s: string) => out.push(s),
    err: (s: string) => errs.push(s),
    runGh: (args: string[]) => {
      calls.push(args);
      if (args[0] === "pr") {
        if (over.viewStatus) return { status: over.viewStatus, stdout: "", stderr: "gh: Not Found (HTTP 404)" };
        return { status: 0, stdout: JSON.stringify({ number: 77, state: over.state || "OPEN", headRefOid: over.head || HEAD, url: "https://github.com/acme/app/pull/77" }), stderr: "" };
      }
      if (over.postStatus) return { status: over.postStatus, stdout: "", stderr: "gh: Validation Failed (HTTP 422)" };
      return { status: 0, stdout: JSON.stringify({ html_url: "https://github.com/acme/app/pull/77#pullrequestreview-9" }), stderr: "" };
    },
  };
  return { deps, calls, out, errs, temp };
}
const posted = (calls: string[][]) => calls.filter((c) => c[0] === "api");

describe("L-004 PR 3: harness-approve.mjs — argumentos", () => {
  it("GIVEN los argumentos mínimos WHEN se parsean THEN normaliza el veredicto y el número de PR", () => {
    expect(parseArgs(["#77", "--verdict", "changes-requested", "--body-file", "r.md"])).toMatchObject({ pr: "77", verdict: "CHANGES_REQUESTED", bodyFile: "r.md", error: "" });
    expect(parseArgs(["77", "--verdict=approved", "--body-file=r.md", "--head=0123456", "--dry-run"])).toMatchObject({ verdict: "APPROVED", head: "0123456", dryRun: true, error: "" });
  });

  it("GIVEN argumentos incompletos o inválidos WHEN se parsean THEN explica qué falta", () => {
    expect(parseArgs(["--verdict", "APPROVED", "--body-file", "r.md"]).error).toContain("número de PR");
    expect(parseArgs(["77", "--verdict", "LGTM", "--body-file", "r.md"]).error).toContain("APPROVED o CHANGES_REQUESTED");
    expect(parseArgs(["77", "--verdict", "APPROVED"]).error).toContain("--body-file");
    expect(parseArgs(["77", "--verdict", "APPROVED", "--body-file", "r.md", "--head", "zzz"]).error).toContain("sha");
    // Auditoría L-004: sin --head la aprobación quedaba atada al commit que hubiera al publicar, no al revisado.
    expect(parseArgs(["77", "--verdict", "APPROVED", "--body-file", "r.md"]).error).toContain("Falta --head");
    expect(parseArgs(["77", "--verdict", "approved", "--body-file", "r.md"]).error).toContain("Falta --head");
    expect(parseArgs(["77", "--verdict", "APPROVED", "--body-file", "r.md", "--force"]).error).toContain("--force");
    expect(main(["77", "--verdict", "LGTM", "--body-file", "r.md"], env().deps).exitCode).toBe(EXIT_USAGE);
  });
});

describe("L-004 PR 3: harness-approve.mjs — cuerpo de la revisión", () => {
  it.each(["## APPROVED", "**APPROVED**", "✅ Approved:", "> APPROVED.", "Aprobado", "### ✅ **APPROVED** —"])("GIVEN un encabezado decorado «%s» WHEN se arma el cuerpo THEN queda el veredicto pelado en la primera línea", (heading) => {
    expect(verdictOfLine(heading)).toBe("APPROVED");
    const built = buildReviewBody("APPROVED", `\n${heading}\n\nDetalle de la revisión.\n`);
    expect(built.ok).toBe(true);
    expect(built.body).toBe("APPROVED\n\nDetalle de la revisión.\n");
    expect(counts(built.body, "APPROVED")).toBe(true);
  });

  it("GIVEN un detalle sin encabezado WHEN se arma el cuerpo THEN antepone el veredicto y conserva el texto", () => {
    const built = buildReviewBody("CHANGES_REQUESTED", "Falla `lib/export.spec.ts > permisos`.\r\n\r\nReproducir: npx vitest run lib/export.spec.ts\r\n");
    expect(built.body).toBe("CHANGES_REQUESTED\n\nFalla `lib/export.spec.ts > permisos`.\n\nReproducir: npx vitest run lib/export.spec.ts\n");
    expect(counts(built.body, "CHANGES_REQUESTED")).toBe(true);
    expect(counts(built.body, "APPROVED")).toBe(false);
  });

  it("GIVEN un APPROVED sin detalle WHEN se arma el cuerpo THEN vale con la sola palabra", () => {
    expect(buildReviewBody("APPROVED", "\n\n")).toEqual({ ok: true, body: "APPROVED\n" });
  });

  it("GIVEN un archivo que contradice el veredicto pedido WHEN se arma el cuerpo THEN lo rechaza", () => {
    expect(buildReviewBody("APPROVED", "## CHANGES_REQUESTED\n\nFalta un test.").ok).toBe(false);
    const later = buildReviewBody("CHANGES_REQUESTED", "Primera pasada.\n\nAPPROVED\n\nSegunda pasada.");
    expect(later.ok).toBe(false);
    expect(later.error).toContain("único veredicto");
    // La palabra dentro de una frase no es un veredicto.
    expect(buildReviewBody("CHANGES_REQUESTED", "El caso que antes estaba APPROVED ahora falla.").ok).toBe(true);
  });

  it("GIVEN un CHANGES_REQUESTED vacío, texto roto o desmedido WHEN se arma el cuerpo THEN lo rechaza con el motivo", () => {
    expect(buildReviewBody("CHANGES_REQUESTED", "CHANGES_REQUESTED\n").error).toContain("necesita el detalle");
    expect(buildReviewBody("APPROVED", "Revis\uFFFD el diff").error).toContain("UTF-8");
    expect(buildReviewBody("APPROVED", "x".repeat(BODY_MAX + 1)).error).toContain("resumila");
  });
});

describe("L-004 PR 3: harness-approve.mjs — publicación", () => {
  it("GIVEN una PR abierta WHEN publica THEN crea una revisión COMMENT sobre el head actual y borra el temporal", () => {
    const { deps, calls, out, temp } = env();
    const res = main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456"], deps);
    expect(res.exitCode).toBe(0);
    expect(calls[0]?.slice(0, 3)).toEqual(["pr", "view", "77"]);
    const [post] = posted(calls);
    expect(post).toEqual(["api", "-X", "POST", "repos/{owner}/{repo}/pulls/77/reviews", "-f", `commit_id=${HEAD}`, "-f", "event=COMMENT", "-F", "body=@/tmp/harness-approve-test.md"]);
    expect(temp.written.startsWith("APPROVED\n\nRevisé el diff")).toBe(true);
    expect(temp.removed).toEqual(["/tmp/harness-approve-test.md"]);
    expect(out.join("\n")).toContain("APPROVED");
  });

  it("GIVEN --head del commit revisado y la PR avanzó WHEN corre THEN sale con 3 y no publica", () => {
    const { deps, calls, errs } = env({ head: "ffffffffffffffffffffffffffffffffffffffff" });
    const res = main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456"], deps);
    expect(res.exitCode).toBe(EXIT_STALE);
    expect(posted(calls)).toEqual([]);
    expect(errs.join("\n")).toContain("No se publicó nada");
    expect(errs.join("\n")).toContain("ffffffffffff");
  });

  it("GIVEN APPROVED sin --head WHEN corre THEN sale con 2, no consulta la PR y no publica (auditoría L-004)", () => {
    const { deps, calls, errs } = env();
    expect(main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md"], deps).exitCode).toBe(EXIT_USAGE);
    expect(calls).toEqual([]);
    expect(errs.join("\n")).toContain("Falta --head");
  });

  it("GIVEN CHANGES_REQUESTED sin --head WHEN corre THEN publica sobre el commit actual", () => {
    const { deps, calls } = env();
    expect(main(["77", "--verdict", "CHANGES_REQUESTED", "--body-file", "/work/r.md"], deps).exitCode).toBe(0);
    expect(posted(calls)).toHaveLength(1);
  });

  it("GIVEN --head que coincide (prefijo, sin importar mayúsculas) WHEN corre THEN publica", () => {
    const { deps, calls } = env();
    expect(main(["77", "--verdict", "CHANGES_REQUESTED", "--body-file", "/work/r.md", "--head", "0123456789ABCDEF"], deps).exitCode).toBe(0);
    expect(posted(calls)).toHaveLength(1);
  });

  it("GIVEN una PR cerrada o mergeada WHEN corre THEN sale con 3 y no publica", () => {
    for (const state of ["MERGED", "CLOSED"]) {
      const { deps, calls } = env({ state });
      expect(main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456"], deps).exitCode).toBe(EXIT_STALE);
      expect(posted(calls)).toEqual([]);
    }
  });

  it("GIVEN --dry-run WHEN corre THEN muestra el cuerpo y no publica", () => {
    const { deps, calls, out } = env();
    const res = main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456", "--dry-run"], deps);
    expect(res.exitCode).toBe(0);
    expect(posted(calls)).toEqual([]);
    expect(out.join("\n")).toContain("publicaría");
    expect(res.body.split("\n")[0]).toBe("APPROVED");
  });

  it("GIVEN falta el archivo, gh no encuentra la PR o la publicación falla WHEN corre THEN sale con error sin dejar una revisión a medias", () => {
    const missing = env({ file: null });
    expect(main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456"], missing.deps).exitCode).toBe(EXIT_USAGE);
    expect(missing.calls).toEqual([]);

    const notFound = env({ viewStatus: 1 });
    expect(main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456"], notFound.deps).exitCode).toBe(1);
    expect(posted(notFound.calls)).toEqual([]);

    const rejected = env({ postStatus: 1 });
    expect(main(["77", "--verdict", "APPROVED", "--body-file", "/work/r.md", "--head", "0123456"], rejected.deps).exitCode).toBe(1);
    expect(rejected.temp.removed).toEqual(["/tmp/harness-approve-test.md"]);
    expect(rejected.errs.join("\n")).toContain("422");
  });
});

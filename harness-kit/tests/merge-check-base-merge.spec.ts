import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// @ts-expect-error JS module without types
import { approvalHeads, countApprovals, evaluateMerge, githubApprovalGit } from "../core/scripts/harness-merge-check.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const project = JSON.parse(readFileSync(path.join(root, "harness/project.json"), "utf8"));
const allowed: string[] = project.risk.base_merge_files;

// Repo de juguete: cada commit guarda sus padres y el contenido de cada archivo.
type Tree = Record<string, string>;
const commits: Record<string, { parents: string[]; tree: Tree }> = {};
const commit = (sha: string, parents: string[], tree: Tree) => (commits[sha] = { parents, tree }) && sha;
const diff = (a: string, b: string) => {
  const [ta, tb] = [commits[a]!.tree, commits[b]!.tree];
  return [...new Set([...Object.keys(ta), ...Object.keys(tb)])].filter((f) => ta[f] !== tb[f]);
};
// La base es lineal: baseOrder guarda sus commits en orden; merge-base = el último commit de la base alcanzable.
const baseShas = new Set<string>();
const baseOrder: string[] = [];
const ancestors = (sha: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(sha)) return seen;
  seen.add(sha);
  for (const p of commits[sha]?.parents ?? []) ancestors(p, seen);
  return seen;
};
const patch = (sha: string) => {
  const anc = ancestors(sha);
  const mergeBase = [...baseOrder].reverse().find((b) => anc.has(b))!;
  const tree = commits[sha]!.tree;
  return { mergeBase, files: Object.fromEntries(diff(mergeBase, sha).map((f) => [f, tree[f] ?? "removed"])) };
};
const git = { parents: (s: string) => commits[s]?.parents ?? [], isBaseAncestor: (s: string) => baseShas.has(s), changed: diff, patch };
const base = (...shas: string[]) => shas.forEach((s) => (baseShas.add(s), baseOrder.push(s)));

const DEUDA = "src/__tests__/fixtures/studio-v3-deuda-base.json";
const LOTES = "src/__tests__/helpers/studio-v3-deuda.ts";
const COMP = "src/components/coach/plan.tsx";
const OTRO = "src/components/coach/otro.tsx";

// develop: D0 → D1 (otro lote entra: cambia OTRO, la deuda y LOTES_LISTOS)
const D0 = commit("d0", [], { [COMP]: "v0", [OTRO]: "o0", [DEUDA]: "b0", [LOTES]: "l0" });
const D1 = commit("d1", [D0], { [COMP]: "v0", [OTRO]: "o1", [DEUDA]: "b1", [LOTES]: "l1" });
base(D0, D1);
// PR: A cambia el componente, la deuda y LOTES_LISTOS (aprobado sobre A)
const A = commit("a", [D0], { [COMP]: "v1", [OTRO]: "o0", [DEUDA]: "bA", [LOTES]: "lA" });
// B: merge limpio de develop (sin diff propio: el componente queda como en A y OTRO como en develop)
const B = commit("b", [A, D1], { [COMP]: "v1", [OTRO]: "o1", [DEUDA]: "b1", [LOTES]: "l1" });
// B2: merge de develop que regenera la deuda y LOTES_LISTOS (resolución propia en la lista cerrada)
const B2 = commit("b2", [A, D1], { [COMP]: "v1", [OTRO]: "o1", [DEUDA]: "bA+b1", [LOTES]: "lA+l1" });
// C: commit normal después de A
const C = commit("c", [A], { [COMP]: "v2", [OTRO]: "o0", [DEUDA]: "bA", [LOTES]: "lA" });
// B3: merge de develop con código nuevo en un componente (resolución manual)
const B3 = commit("b3", [A, D1], { [COMP]: "v1", [OTRO]: "o1 + código nuevo", [DEUDA]: "b1", [LOTES]: "l1" });
// B4: merge cuyo segundo padre no está en develop
const X = commit("x", [D0], { [COMP]: "v0", [OTRO]: "ox", [DEUDA]: "b0", [LOTES]: "l0" });
const B4 = commit("b4", [A, X], { [COMP]: "v1", [OTRO]: "ox", [DEUDA]: "bA", [LOTES]: "lA" });
// B5: merge limpio de develop encima de C (el commit normal corta la cadena)
const B5 = commit("b5", [C, D1], { [COMP]: "v2", [OTRO]: "o1", [DEUDA]: "b1", [LOTES]: "l1" });

// QA ronda 1/2: merges que revierten un fix de la base (RLS) que A no tocó.
const RLS = "supabase/migrations/20261210000000_rls.sql";
const E0 = commit("e0", [], { [COMP]: "v0", [RLS]: "sin-politica" });
const E1 = commit("e1", [E0], { [COMP]: "v0", [RLS]: "con-politica" });
base(E0, E1);
const AE = commit("ae", [E0], { [COMP]: "v1", [RLS]: "sin-politica" });
// M: git merge -s ours develop (se queda con la versión de AE en un archivo que AE no tocó)
const M = commit("m", [AE, E1], { [COMP]: "v1", [RLS]: "sin-politica" });
// A2: merge limpio de develop; M2: merge de un commit viejo de la base que vuelve a la versión de E0
const A2 = commit("a2", [AE, E1], { [COMP]: "v1", [RLS]: "con-politica" });
const M2 = commit("m2", [A2, E0], { [COMP]: "v1", [RLS]: "sin-politica" });
// R: merge de develop que descarta el cambio del PR (vuelve a contenido de la base): no agrega nada sin revisar
const R = commit("r", [A, D1], { [COMP]: "v0", [OTRO]: "o1", [DEUDA]: "b1", [LOTES]: "l1" });

const qa = (commit_id: string, body = "APPROVED - suite en verde") => ({ user: { login: "AgentsMultica" }, state: "COMMENTED", body, commit_id });
const qa2 = (commit_id: string) => ({ ...qa(commit_id), user: { login: "qa-eng-claude" } });
const owner = (commit_id: string, state = "APPROVED") => ({ user: { login: "Fresias" }, state, body: "", commit_id });
const approvedOnA = [qa(A), qa2(A), owner(A)];

const riskErrors = (head: string, reviews: unknown[]) =>
  evaluateMerge({
    pr: {
      headRefName: "feat/1300-lote",
      baseRefName: "develop",
      headRefOid: head,
      approvalHeads: approvalHeads(head, git, allowed),
      body: "",
      files: [{ path: COMP }, { path: "supabase/migrations/20261210000000_x.sql" }],
      labels: [],
      reviews,
    },
    project,
    lessonText: null,
  }).errors.filter((e: string) => e.startsWith("risk:"));

describe("GOZS-1271: las aprobaciones sobreviven a merges de la rama base", () => {
  it("la lista cerrada de archivos regenerables vive en harness/project.json", () => {
    expect(allowed).toEqual([DEUDA, LOTES, "tests/e2e/helpers/studio-v3.ts"]);
  });

  it("merge de develop sin diff propio: cuenta las aprobaciones de A", () => {
    expect(approvalHeads(B, git, allowed)).toEqual([B, A]);
    expect(countApprovals(approvedOnA, "Fresias", approvalHeads(B, git, allowed))).toEqual({ ownerApproved: true, agents: 2 });
    expect(riskErrors(B, approvedOnA)).toEqual([]);
  });

  it("merge de develop que regenera la base de deuda y LOTES_LISTOS: las aprobaciones siguen valiendo", () => {
    expect(approvalHeads(B2, git, allowed)).toEqual([B2, A]);
    expect(riskErrors(B2, approvedOnA)).toEqual([]);
  });

  it("trampa: un commit normal después de A no arrastra las aprobaciones", () => {
    expect(approvalHeads(C, git, allowed)).toEqual([C]);
    expect(riskErrors(C, approvedOnA)).toHaveLength(2);
    // ni siquiera si después llega un merge limpio de develop
    expect(approvalHeads(B5, git, allowed)).toEqual([B5, C]);
    expect(riskErrors(B5, approvedOnA)).toHaveLength(2);
  });

  it("trampa: un merge de develop con código nuevo en un componente no arrastra las aprobaciones", () => {
    expect(approvalHeads(B3, git, allowed)).toEqual([B3]);
    expect(riskErrors(B3, approvedOnA)).toHaveLength(2);
  });

  it("trampa: un merge cuyo segundo padre no está en la base no arrastra las aprobaciones", () => {
    expect(approvalHeads(B4, git, allowed)).toEqual([B4]);
    expect(riskErrors(B4, approvedOnA)).toHaveLength(2);
  });

  it("trampa QA r1: git merge -s ours develop que revierte un fix de la base no arrastra las aprobaciones", () => {
    expect(approvalHeads(M, git, allowed)).toEqual([M]);
    expect(approvalHeads(M, git, [])).toEqual([M]);
  });

  it("trampa QA r1: merge de un commit viejo de la base que revierte un fix no arrastra las aprobaciones", () => {
    expect(approvalHeads(A2, git, allowed)).toEqual([A2, AE]);
    expect(approvalHeads(M2, git, allowed)).toEqual([M2]);
  });

  it("un merge que vuelve un cambio del PR al contenido de la base conserva las aprobaciones (no agrega nada sin revisar)", () => {
    expect(approvalHeads(R, git, allowed)).toEqual([R, A]);
  });

  it("CHANGES_REQUESTED o DISMISSED después de A anulan la aprobación, igual que hoy", () => {
    expect(riskErrors(B, [...approvedOnA, qa(A, "CHANGES_REQUESTED - falta test")])).toEqual([
      "risk: nivel high requiere 2 review(s) APPROVED de agentes (@qa-eng + qa-eng-claude); hay 0.",
    ]);
    expect(riskErrors(B, [...approvedOnA, owner(A, "DISMISSED")])).toEqual(["risk: nivel high requiere la aprobación de @Fresias en GitHub."]);
    expect(riskErrors(B, [...approvedOnA, qa(B, "CHANGES_REQUESTED - regresión")])).toHaveLength(1);
  });

  it("fail-closed: si un dato es desconocido o falla, solo cuenta el head", () => {
    expect(approvalHeads(B, { ...git, changed: () => null }, allowed)).toEqual([B]);
    expect(approvalHeads(B, { ...git, isBaseAncestor: () => { throw new Error("api"); } }, allowed)).toEqual([B]);
    expect(approvalHeads(B, { ...git, patch: () => null }, allowed)).toEqual([B]);
    expect(approvalHeads(B, null, allowed)).toEqual([B]);
  });

  it("githubApprovalGit: padres del PR y compare de GitHub (tope de 300 archivos = desconocido)", () => {
    const calls: string[][] = [];
    const runGh = (args: string[]) => {
      calls.push(args);
      const url = args.at(-1) ?? "";
      if (url.includes("/pulls/7/commits")) return JSON.stringify([{ sha: "b", parents: [{ sha: "a" }, { sha: "d1" }] }]);
      if (url.endsWith("/compare/d1...develop")) return JSON.stringify({ status: "identical" });
      if (url.endsWith("/compare/x...develop")) return JSON.stringify({ status: "diverged" });
      if (url.endsWith("/compare/a...b")) return JSON.stringify({ status: "ahead", files: [{ filename: OTRO }, { filename: "n.ts", previous_filename: "v.ts" }] });
      if (url.endsWith("/compare/d1...b")) return JSON.stringify({ status: "ahead", files: Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}` })) });
      if (url.endsWith("/compare/x...b")) return JSON.stringify({ status: "diverged", files: [] });
      if (url.endsWith("/compare/develop...a")) {
        return JSON.stringify({
          merge_base_commit: { sha: "d0" },
          files: [{ filename: COMP, status: "modified", sha: "blob1" }, { filename: "n.ts", status: "renamed", sha: "blob2", previous_filename: "v.ts" }, { filename: "z.ts", status: "removed", sha: "old" }],
        });
      }
      if (url.endsWith("/compare/develop...b")) return JSON.stringify({ merge_base_commit: { sha: "d1" }, files: Array.from({ length: 300 }, (_, i) => ({ filename: `f${i}`, sha: "s" })) });
      throw new Error(`unexpected ${url}`);
    };
    const g = githubApprovalGit(runGh, { number: 7, baseRefName: "develop" });
    expect(g.parents("b")).toEqual(["a", "d1"]);
    expect(g.parents("zz")).toEqual([]);
    expect(g.isBaseAncestor("d1")).toBe(true);
    expect(g.isBaseAncestor("x")).toBe(false);
    expect(g.changed("a", "b")).toEqual([OTRO, "n.ts", "v.ts"]);
    expect(g.changed("d1", "b")).toBeNull();
    expect(g.changed("x", "b")).toBeNull();
    expect(g.patch("a")).toEqual({ mergeBase: "d0", files: { [COMP]: "blob1", "n.ts": "blob2", "v.ts": "removed", "z.ts": "removed" } });
    expect(g.patch("b")).toBeNull();
    expect(approvalHeads("b", g, allowed)).toEqual(["b"]);
  });
});

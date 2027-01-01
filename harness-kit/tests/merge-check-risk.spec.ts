import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// @ts-expect-error JS module without types
import { classifyRisk, countApprovals, evaluateMerge } from "../core/scripts/harness-merge-check.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const project = JSON.parse(readFileSync(path.join(root, "harness/project.json"), "utf8"));
const risk = project.risk;
const lesson = "harness/experience/GOZS-1200.jsonl";

const qa = (body = "APPROVED - suite en verde") => ({ user: { login: "AgentsMultica" }, state: "COMMENTED", body });
const owner = (state = "APPROVED") => ({ user: { login: "Fresias" }, state, body: "" });
const riskErrors = (paths: string[], reviews: unknown[], extra: Record<string, unknown> = {}) =>
  evaluateMerge({
    pr: { headRefName: "feat/1200-x", baseRefName: "develop", body: "", files: paths.map((p) => ({ path: p })), labels: [], reviews, ...extra },
    project,
    lessonText: null,
  }).errors.filter((e: string) => e.startsWith("risk:"));

describe("GOZS-1165: review según riesgo (auto / 1 / 2 revisores)", () => {
  it("clasifica por rutas reales del repo; la lección de harness-ship no cuenta", () => {
    expect(classifyRisk(["docs/adr/ADR-009.md", lesson], [], risk)).toBe("low");
    expect(classifyRisk(["README.md"], [], risk)).toBe("low");
    expect(classifyRisk(["docs/data/plantilla.json"], [], risk)).toBe("medium");
    expect(classifyRisk(["src/components/coach/plan.tsx", lesson], [], risk)).toBe("medium");
    expect(classifyRisk(["src/__tests__/auth-invitacion-hardening-rls.spec.ts"], [], risk)).toBe("medium");
    for (const p of [
      "supabase/migrations/20261210000000_x.sql",
      "src/middleware.ts",
      // GOZS-1294: Next 16 renombra middleware.ts a proxy.ts; los dos nombres son control de acceso
      "src/proxy.ts",
      "src/app/auth/callback/route.ts",
      "src/lib/auth-redirect.ts",
      "src/lib/supabase/server.ts",
      "src/lib/sync-backoff.ts",
      "src/store/use-offline-queue.ts",
      "public/sw.js",
      "package.json",
      "harness-kit/core/scripts/harness-merge-check.mjs",
      "harness/project.json",
      "AGENTS.md",
      ".github/workflows/ci.yml",
      // QA ronda 1/2 (GOZS-1176 / GOZS-1177): falsos negativos reportados
      "docs/harness-library/LEDGER.json",
      "docs/harness-library/L-002-targets.json",
      "src/app/login/page.tsx",
      "src/app/invitacion/page.tsx",
      "src/app/api/coach/entrenadores/route.ts",
      "src/lib/session-scope.ts",
      "src/lib/user-storage.ts",
      "src/lib/use-landing-session.ts",
      "src/components/coach/student-detail/reset-password-alumno.tsx",
      "src/components/pwa/service-worker-register.tsx",
      "src/lib/push-notifications.ts",
      "next.config.ts",
      "scripts/check-supabase-migrations.mjs",
      "scripts/check-supabase-types.mjs",
      "scripts/sync-main-to-develop.mjs",
      "scripts/audit_supabase.js",
      "scripts/backup-restore-gozs.mjs",
      "scripts/privacy-guard.mjs",
      "scripts/qa-harness-audit.mjs",
    ]) expect(classifyRisk(["docs/x.md", p], [], risk), p).toBe("high");
  });

  it("trampa: una etiqueta risk:low sobre una migración no baja el nivel; risk:high sí lo sube", () => {
    expect(classifyRisk(["supabase/migrations/20261210000000_x.sql"], ["risk:low"], risk)).toBe("high");
    expect(classifyRisk(["docs/x.md"], ["risk:high"], risk)).toBe("high");
    expect(classifyRisk(["src/app/page.tsx"], ["risk:medium", "risk:low"], risk)).toBe("medium");
  });

  it("countApprovals: un CHANGES_REQUESTED posterior anula las aprobaciones previas", () => {
    expect(countApprovals([qa(), owner()], "Fresias")).toEqual({ ownerApproved: true, agents: 1 });
    expect(countApprovals([qa(), qa("CHANGES_REQUESTED - falta test")], "Fresias").agents).toBe(0);
    expect(countApprovals([owner(), owner("DISMISSED")], "Fresias").ownerApproved).toBe(false);
    expect(countApprovals([qa("Revisé el PR; APPROVED más abajo")], "Fresias").agents).toBe(0);
  });

  it("countApprovals: ignora reviews de agentes descartados o pendientes, de otro commit, y compara el owner sin mayúsculas", () => {
    expect(countApprovals([{ ...qa(), state: "DISMISSED" }, { ...qa(), state: "PENDING" }], "Fresias").agents).toBe(0);
    const head = "a".repeat(40);
    const old = "b".repeat(40);
    expect(countApprovals([{ ...qa(), commit_id: old }, { ...owner(), commit_id: old }], "Fresias", head)).toEqual({ ownerApproved: false, agents: 0 });
    expect(countApprovals([{ ...qa(), commit_id: head }, { ...owner(), commit_id: head }], "Fresias", head)).toEqual({ ownerApproved: true, agents: 1 });
    expect(countApprovals([{ user: { login: "fresias" }, state: "APPROVED", body: "" }], "Fresias")).toEqual({ ownerApproved: true, agents: 0 });
  });

  it("trampa: un push después de las aprobaciones las revoca en evaluateMerge", () => {
    const head = "c".repeat(40);
    const stale = [{ ...qa(), commit_id: "d".repeat(40) }, { ...owner(), commit_id: "d".repeat(40) }];
    expect(riskErrors(["src/app/page.tsx", lesson], stale, { headRefOid: head })).toHaveLength(2);
    expect(riskErrors(["src/app/page.tsx", lesson], stale.map((r) => ({ ...r, commit_id: head })), { headRefOid: head })).toEqual([]);
  });

  it("GIVEN docs WHEN @qa-eng aprueba THEN no hace falta humano", () => {
    expect(riskErrors(["docs/x.md", lesson], [qa()])).toEqual([]);
    expect(riskErrors(["docs/x.md", lesson], [])).toHaveLength(1);
  });

  it("GIVEN producto WHEN solo aprueba @qa-eng THEN falta la aprobación de @Fresias", () => {
    expect(riskErrors(["src/app/page.tsx", lesson], [qa()])).toEqual(["risk: nivel medium requiere la aprobación de Gabriel (Fresias en GitHub)."]);
    expect(riskErrors(["src/app/page.tsx", lesson], [qa(), owner()])).toEqual([]);
  });

  it("GIVEN una migración WHEN aprueban @qa-eng y @Fresias THEN alcanza (GOZS-1373)", () => {
    const paths = ["supabase/migrations/20261210000000_x.sql", lesson];
    expect(riskErrors(paths, [qa(), owner()])).toEqual([]);
  });

  it("GIVEN harness WHEN solo aprueba @qa-eng THEN falta la aprobación de @Fresias", () => {
    expect(riskErrors(["harness/project.json", lesson], [qa()])).toEqual(["risk: nivel high requiere la aprobación de Gabriel (Fresias en GitHub)."]);
  });

  it("trampa: en riesgo alto un CHANGES_REQUESTED posterior de @qa-eng sigue anulando", () => {
    const paths = ["supabase/migrations/20261210000000_x.sql", lesson];
    expect(riskErrors(paths, [qa(), owner(), qa("CHANGES_REQUESTED - falta test")])).toEqual([
      "risk: nivel high requiere 1 review(s) APPROVED de agentes (@qa-eng); hay 0.",
    ]);
  });

  it("promoción develop → main y sync main → develop quedan fuera (se rigen por el pase)", () => {
    expect(riskErrors(["supabase/migrations/x.sql"], [], { headRefName: "develop", baseRefName: "main" })).toEqual([]);
    expect(riskErrors(["supabase/migrations/x.sql"], [], { headRefName: "main", baseRefName: "develop" })).toEqual([]);
  });
});

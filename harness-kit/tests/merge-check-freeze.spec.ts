import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// @ts-expect-error JS module without types
import { evaluateFreeze, openLedgerWindow, parseEventsText } from "../core/scripts/harness-merge-check.mjs";

const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../core/scripts/harness-merge-check.mjs");
const project = { issue_prefix: "GOZS", authorizers: { owner: "Fresias" } };
const NOW = Date.parse("2026-12-08T00:00:00Z");
const ledger = (extra: Record<string, unknown> = {}) => ({
  entries: [
    { id: "L-002", window: { durationDays: 7, after: { start: "2026-11-24T18:18:00Z", end: "2026-11-30T05:07:01Z" } } },
    { id: "L-003", window: { durationDays: 7, after: { start: "2026-12-06T00:00:00Z", end: null } }, ...extra },
  ],
});
const pr = (paths: string[], extra: Record<string, unknown> = {}) => ({
  headRefName: "chore/1200-harness-x",
  baseRefName: "main",
  body: "",
  files: paths.map((p) => ({ path: p })),
  labels: [] as { name: string }[],
  commits: [{ committedDate: "2026-12-07T10:00:00Z" }],
  ...extra,
});
const labeled = (actor: string, at: string) => ({ event: "labeled", label: "harness-exception", actor, created_at: at });

describe("GOZS-1138: congelamiento del arnés durante una ventana abierta del LEDGER", () => {
  it("openLedgerWindow: abierta entre after.start y start + durationDays, sin closed_at", () => {
    expect(openLedgerWindow(ledger(), NOW)).toEqual({ id: "L-003", until: "2026-12-13T00:00:00.000Z" });
    expect(openLedgerWindow(ledger(), Date.parse("2026-12-13T00:00:00Z"))).toBeNull();
    expect(openLedgerWindow(ledger(), Date.parse("2026-12-05T23:59:59Z"))).toBeNull();
    expect(openLedgerWindow(ledger({ closed_at: "2026-12-07T00:00:00Z" }), NOW)).toBeNull();
    expect(openLedgerWindow({ entries: [{ id: "L-000", window: { durationDays: 17, after: { start: null } } }] }, NOW)).toBeNull();
  });

  it("GIVEN ventana abierta WHEN la PR toca harness-kit/ sin harness-exception THEN falla con freeze", () => {
    const res = evaluateFreeze({ pr: pr(["harness-kit/core/scripts/x.mjs"]), project, ledger: ledger(), events: [], now: NOW });
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toMatch(/^freeze: L-003 window open until 2026-12-13T00:00:00\.000Z/);
  });

  it("GIVEN harness-exception de @Fresias posterior al head y línea exception: THEN pasa con advertencia", () => {
    const res = evaluateFreeze({
      pr: pr(["harness-kit/x.mjs"], { labels: [{ name: "harness-exception" }], body: "Fix.\n\nexception: guard bloquea a todos los agentes\n" }),
      project,
      ledger: ledger(),
      events: [labeled("Fresias", "2026-12-07T11:00:00Z")],
      now: NOW,
    });
    expect(res.errors).toEqual([]);
    expect(res.warnings[0]).toMatch(/^freeze: L-003 .*harness-exception by @Fresias/);
  });

  it("harness-exception sin línea exception:, anterior al head o puesta por otro actor THEN falla", () => {
    const base = { labels: [{ name: "harness-exception" }], body: "exception: motivo" };
    const cases = [
      { prx: { ...base, body: "sin motivo" }, ev: [labeled("Fresias", "2026-12-07T11:00:00Z")] },
      { prx: base, ev: [labeled("Fresias", "2026-12-07T09:00:00Z")] },
      { prx: base, ev: [labeled("AgentsMultica", "2026-12-07T11:00:00Z")] },
    ];
    for (const c of cases) {
      const res = evaluateFreeze({ pr: pr(["AGENTS.md"], c.prx), project, ledger: ledger(), events: c.ev, now: NOW });
      expect(res.errors[0]).toMatch(/^freeze: L-003/);
    }
  });

  it("GIVEN una PR que solo agrega harness/experience/GOZS-n.jsonl THEN pasa", () => {
    const res = evaluateFreeze({ pr: pr(["harness/experience/GOZS-1200.jsonl", "src/app/page.tsx"]), project, ledger: ledger(), events: [], now: NOW });
    expect(res).toEqual({ errors: [], warnings: [] });
  });

  it("GIVEN ventana vencida o cerrada THEN no se aplica el congelamiento", () => {
    for (const [l, now] of [[ledger(), Date.parse("2026-12-14T00:00:00Z")], [ledger({ closed_at: "2026-12-07T00:00:00Z" }), NOW]] as const) {
      expect(evaluateFreeze({ pr: pr(["harness-kit/x.mjs"]), project, ledger: l, events: [], now })).toEqual({ errors: [], warnings: [] });
    }
  });

  it("parseEventsText conserva los eventos de harness-exception", () => {
    const raw = JSON.stringify([{ event: "labeled", label: { name: "harness-exception" }, actor: { login: "Fresias" }, created_at: "2026-12-07T11:00:00Z" }]);
    expect(parseEventsText(raw)).toEqual([labeled("Fresias", "2026-12-07T11:00:00Z")]);
  });

  it("CLI: el merge-check lee el LEDGER de la base y bloquea con freeze", () => {
    const root = mkdtempSync(path.join(tmpdir(), "gozs-1138-"));
    execFileSync("git", ["init", "-q"], { cwd: root });
    mkdirSync(path.join(root, "harness"), { recursive: true });
    mkdirSync(path.join(root, "docs", "harness-library"), { recursive: true });
    writeFileSync(path.join(root, "harness", "project.json"), JSON.stringify(project));
    const start = new Date(Date.now() - 86400000).toISOString();
    writeFileSync(path.join(root, "docs", "harness-library", "LEDGER.json"), JSON.stringify({ entries: [{ id: "L-003", window: { durationDays: 7, after: { start } } }] }));
    writeFileSync(path.join(root, "pr.json"), JSON.stringify(pr(["harness-kit/x.mjs"])));
    const r = spawnSync(process.execPath, [script, "--pr-json", "pr.json"], { cwd: root, encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/- freeze: L-003 window open until /);
  });
});

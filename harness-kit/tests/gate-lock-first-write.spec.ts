import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ failOwnerRename: false, rmCalls: [] as string[] }));

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: (from: string, to: string) => {
      if (state.failOwnerRename && String(to).endsWith("owner.json")) throw Object.assign(new Error("EPERM: simulado"), { code: "EPERM" });
      return actual.renameSync(from, to);
    },
    rmSync: (p: string, opts?: unknown) => {
      state.rmCalls.push(String(p));
      return actual.rmSync(p, opts as never);
    },
  };
});

// @ts-expect-error - mjs module
import { acquireGateSlot, ORPHAN_MS, slotIsStale } from "../core/lib/gate-lock.mjs";

const dirs: string[] = [];
afterAll(() => {
  state.failOwnerRename = false;
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe("gate-lock: la primera escritura de owner.json falla (L-005)", () => {
  it("no devuelve turno, no borra nada por ruta y la carpeta queda reclamable pasados ORPHAN_MS", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "l005-first-write-"));
    dirs.push(dir);
    const slotDir = path.join(dir, "gate-slot-0");

    state.failOwnerRename = true;
    state.rmCalls.length = 0;
    const got = await acquireGateSlot({ dir, slots: 1, waitMs: 0 });
    expect(got.acquired).toBe(false);
    // Nada se borró por la ruta de la carpeta del turno (a lo sumo, el temporal propio).
    expect(state.rmCalls.filter((p) => path.resolve(p) === path.resolve(slotDir))).toEqual([]);
    expect(readdirSync(dir).filter((f) => f.startsWith("gate-slot-"))).toEqual(["gate-slot-0"]);

    // Sin dueño: no vence antes de ORPHAN_MS, y vence después.
    const t0 = Date.now();
    expect(slotIsStale(slotDir, { now: t0 })).toBe(false);
    expect(slotIsStale(slotDir, { now: t0 + ORPHAN_MS + 5_000 })).toBe(true);

    // Y otro gate lo reclama una vez pasado ese plazo.
    state.failOwnerRename = false;
    const next = await acquireGateSlot({ dir, slots: 1, waitMs: 0, now: () => Date.now() + ORPHAN_MS + 5_000 });
    expect(next.acquired).toBe(true);
    next.release();
  });
});

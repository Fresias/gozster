// GOZS-1422 — installKit no deja `harness-kit.old-*` cuando otra reinstalación intercala su swap.
// Fuerza en un solo proceso la intercalación que en CI aparece por azar entre dos procesos.
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";

const hook = vi.hoisted(() => ({ afterRename: null as null | ((from: string, to: string) => void) }));
vi.mock("node:fs", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs")>();
  return {
    ...real,
    renameSync: (from: fs.PathLike, to: fs.PathLike) => {
      real.renameSync(from, to);
      hook.afterRename?.(String(from), String(to));
    },
  };
});

const kitDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const kit = await import(pathToFileURL(path.join(kitDir, "core", "plugins", "shared", "kit.mjs")).href);

const temps: string[] = [];
afterAll(() => temps.forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("installKit: reinstalación concurrente (GOZS-1422)", () => {
  it("GIVEN otro proceso aparta harness-kit justo después de nuestro swap WHEN termina su reinstalación THEN el directorio contiene solo 'harness-kit'", async () => {
    const real = await vi.importActual<typeof import("node:fs")>("node:fs");
    const hooks = mkdtempSync(path.join(tmpdir(), "gs-race-det-"));
    temps.push(hooks);
    const files = kit.readKit(kitDir);
    const target = path.join(hooks, "harness-kit");
    kit.installKit(hooks, files, { source: "t", sha: "0" });

    // Proceso B: su paso 1 (target → old-B) cae entre nuestro rename tmp → target y el `finally`.
    const otherOld = `${target}.old-B`;
    hook.afterRename = (from, to) => {
      if (to === target && from.startsWith(`${target}.tmp-`)) {
        hook.afterRename = null;
        real.renameSync(target, otherOld);
      }
    };
    expect(kit.installKit(hooks, files, { source: "t", sha: "1" })).toBe(true);
    // Proceso B completa: instala su copia y borra su propio old-B.
    kit.installKit(hooks, files, { source: "t", sha: "2" });
    real.rmSync(otherOld, { recursive: true, force: true });

    expect(readdirSync(hooks)).toEqual(["harness-kit"]);
    expect(kit.kitHash(kit.readKit(target))).toBe(kit.kitHash(files));
  });
});

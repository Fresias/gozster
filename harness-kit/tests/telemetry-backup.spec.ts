import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { backupTelemetry, defaultDest, listSnapshots, readManifest } from "../core/scripts/harness-telemetry-backup.mjs";
// @ts-expect-error - mjs module
import { runTelemetryBackup } from "../core/scripts/harness-ship.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "..", "core", "scripts", "harness-telemetry-backup.mjs");

let tmp: string;
let source: string;
let dest: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), "tele-backup-"));
  source = path.join(tmp, "repo.git", "harness", "telemetry");
  dest = path.join(tmp, "backups");
  mkdirSync(path.join(source, "gate-logs"), { recursive: true });
  writeFileSync(path.join(source, "events.jsonl"), '{"v":5,"a":1}\n{"v":5,"a":2}\n', "utf8");
  writeFileSync(path.join(source, "gate-runs.jsonl"), '{"run_id":"r1"}\n', "utf8");
  writeFileSync(path.join(source, "cwd-lost-123.flag"), "1", "utf8");
  writeFileSync(path.join(source, "gate-logs", "x.log"), "log", "utf8");
});
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

const at = (iso: string) => new Date(iso);

describe("harness-telemetry-backup", () => {
  it("copia los registros comprimidos con manifiesto verificable, sin los archivos de estado ni los logs", async () => {
    const r = await backupTelemetry({ source, dest, now: at("2026-12-28T18:00:00Z") });
    expect(r.status).toBe("written");
    expect(path.basename(r.snapshot)).toBe("telemetry-20261228T180000Z");
    expect(readdirSync(r.snapshot).sort()).toEqual(["events.jsonl.gz", "gate-runs.jsonl.gz", "manifest.json"]);
    const m = readManifest(r.snapshot);
    for (const f of m.files) {
      const original = readFileSync(path.join(source, f.name));
      const restored = gunzipSync(readFileSync(path.join(r.snapshot, f.gz)));
      expect(restored.equals(original)).toBe(true);
      expect(f.sha256).toBe(createHash("sha256").update(original).digest("hex"));
      expect(f.bytes).toBe(original.length);
    }
    expect(m.files.find((f: any) => f.name === "events.jsonl").lines).toBe(2);
  });

  it("--if-older no duplica una instantánea reciente y sí escribe cuando venció", async () => {
    await backupTelemetry({ source, dest, now: at("2026-12-28T00:00:00Z") });
    const fresh = await backupTelemetry({ source, dest, ifOlderHours: 24, now: at("2026-12-28T23:00:00Z") });
    expect(fresh).toMatchObject({ status: "fresh", last: "telemetry-20261228T000000Z" });
    const due = await backupTelemetry({ source, dest, ifOlderHours: 24, now: at("2026-12-29T00:30:00Z") });
    expect(due.status).toBe("written");
    expect(listSnapshots(dest).map((s: any) => s.name)).toEqual(["telemetry-20261228T000000Z", "telemetry-20261229T003000Z"]);
  });

  it("conserva las últimas --keep y no cuenta una copia interrumpida como completa", async () => {
    mkdirSync(path.join(dest, "telemetry-20261201T000000Z"), { recursive: true }); // sin manifiesto: incompleta
    for (const d of ["01", "02", "03", "04"]) await backupTelemetry({ source, dest, keep: 2, now: at(`2026-12-${d}T00:00:00Z`) });
    expect(listSnapshots(dest).map((s: any) => s.name)).toEqual(["telemetry-20261203T000000Z", "telemetry-20261204T000000Z"]);
    expect(readdirSync(dest).some((n) => n.endsWith(".tmp"))).toBe(false);
  });

  it("sin almacén o sin registros no escribe nada", async () => {
    expect((await backupTelemetry({ source: path.join(tmp, "no"), dest })).status).toBe("no-source");
    const empty = path.join(tmp, "vacio");
    mkdirSync(empty);
    expect((await backupTelemetry({ source: empty, dest })).status).toBe("empty");
    expect(existsSync(dest)).toBe(false);
  });

  it("el destino por defecto queda fuera del clon, por repo, y HARNESS_TELEMETRY_BACKUP_DIR lo reemplaza", () => {
    expect(path.basename(defaultDest(source, {}))).toBe("repo");
    expect(defaultDest(path.join(tmp, "proj", ".git", "harness", "telemetry"), {})).toMatch(/[\\/]\.harness[\\/]backups[\\/]proj$/);
    expect(defaultDest(source, { HARNESS_TELEMETRY_BACKUP_DIR: dest })).toBe(path.resolve(dest));
  });

  it("la CLI escribe con --dest y --json, y rechaza argumentos inválidos", () => {
    const ok = spawnSync(process.execPath, [script, "--source", source, "--dest", dest, "--json"], { encoding: "utf8" });
    expect(ok.status).toBe(0);
    expect(JSON.parse(ok.stdout).status).toBe("written");
    const bad = spawnSync(process.execPath, [script, "--keep", "0"], { encoding: "utf8" });
    expect(bad.status).toBe(2);
  });

  it("harness-ship lo dispara con --if-older 24 y respeta HARNESS_TELEMETRY_BACKUP=0", () => {
    const calls: any[] = [];
    const spawn = (cmd: string, args: string[]) => {
      calls.push([cmd, ...args]);
      return { status: 0 };
    };
    runTelemetryBackup({}, spawn);
    expect(calls).toHaveLength(1);
    expect(calls[0].slice(-3)).toEqual([script.replace(/\\/g, path.sep), "--if-older", "24"]);
    expect(runTelemetryBackup({ HARNESS_TELEMETRY_BACKUP: "0" }, spawn)).toBeNull();
    expect(runTelemetryBackup({ HARNESS_TELEMETRY: "0" }, spawn)).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

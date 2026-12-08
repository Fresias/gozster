// Sharding de la suite E2E (GOZS-1287).
// Cada shard levanta su propio stub de Supabase y su propio `next start` en puertos libres,
// así el estado en memoria del stub queda aislado sin cambiar el stub ni la lógica de los tests.
//
// Next inlina NEXT_PUBLIC_SUPABASE_URL al compilar, así que un único build contra
// http://localhost:54321 se copia por shard reescribiendo ese origen al puerto del shard.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { cpSync, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { ensureStubBuildForStartServer, hasMatchingStubBuild, resolveAvailableE2EPorts } from "./e2e-build-guard";

export const BASE_STUB_ORIGIN = "http://localhost:54321";
const BASE_STUB_PORT = 54321;
const BASE_APP_PORT = 3100;

export interface ShardArgs {
  shards: number;
  passthrough: string[];
}

/** `--shards=N` (o `-n N`); el resto se pasa tal cual a `playwright test`. */
export function parseShardArgs(argv: string[], env: Record<string, string | undefined> = {}): ShardArgs {
  let raw: string | undefined = env.E2E_SHARDS;
  const passthrough: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a.startsWith("--shards=")) raw = a.slice("--shards=".length);
    else if (a === "--shards" || a === "-n") raw = argv[++i];
    else if (a.startsWith("--shard=") || a === "--shard") throw new Error("--shard lo asigna el runner; usá --shards=N");
    else passthrough.push(a);
  }
  const shards = raw === undefined ? 4 : Number(raw);
  if (!Number.isInteger(shards) || shards < 1 || shards > 16) {
    throw new Error(`--shards debe ser un entero entre 1 y 16 (recibido: ${raw})`);
  }
  return { shards, passthrough };
}

export interface ShardPorts {
  index: number;
  stubPort: number;
  appPort: number;
}

export type PortProbe = (preferredPort: number, avoidPort?: number) => number;

/**
 * Elige un par stub/app distinto por shard reutilizando `resolveAvailableE2EPorts`:
 * si el puerto preferido está ocupado o excluido (Hyper-V/WinNAT), toma uno libre.
 * Ningún puerto se repite entre shards.
 */
export function pickShardPorts(count: number, probePort?: PortProbe): ShardPorts[] {
  const used = new Set<number>();
  const result: ShardPorts[] = [];
  for (let index = 0; index < count; index++) {
    let found: ShardPorts | null = null;
    for (let attempt = 0; attempt < 20 && !found; attempt++) {
      const env: Record<string, string | undefined> = { E2E_SERVER: "start" };
      const offset = index + attempt * count;
      const { stubPort, appPort } = resolveAvailableE2EPorts({
        defaultStubPort: BASE_STUB_PORT + offset,
        defaultAppPort: BASE_APP_PORT + offset,
        env,
        argv: ["node", "playwright"],
        probePort,
      });
      if (stubPort !== appPort && !used.has(stubPort) && !used.has(appPort)) {
        found = { index, stubPort, appPort };
      }
    }
    if (!found) throw new Error(`No hay puertos libres para el shard ${index + 1}`);
    used.add(found.stubPort);
    used.add(found.appPort);
    result.push(found);
  }
  return result;
}

/** Reemplaza todas las apariciones de `from` por `to` (bytes; sirve para JS, JSON, HTML y RSC). */
export function replaceAllBytes(content: Buffer, from: string, to: string): { content: Buffer; count: number } {
  const needle = Buffer.from(from);
  const parts: Buffer[] = [];
  let count = 0;
  let start = 0;
  let at = content.indexOf(needle, start);
  while (at !== -1) {
    parts.push(content.subarray(start, at), Buffer.from(to));
    count++;
    start = at + needle.length;
    at = content.indexOf(needle, start);
  }
  if (count === 0) return { content, count };
  parts.push(content.subarray(start));
  return { content: Buffer.concat(parts), count };
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

/**
 * Copia `.next` (sin `cache`) a `targetNextDir` reescribiendo `localhost:54321` → `localhost:<stubPort>`.
 * Falla si después de la copia queda algún rastro del origen base o el build no apunta al stub del shard.
 */
export function cloneBuildForStub(sourceNextDir: string, targetNextDir: string, stubPort: number): number {
  const from = new URL(BASE_STUB_ORIGIN).host;
  const to = `localhost:${stubPort}`;
  cpSync(sourceNextDir, targetNextDir, {
    recursive: true,
    filter: (src) => path.relative(sourceNextDir, src).split(path.sep)[0] !== "cache",
  });
  let replaced = 0;
  for (const file of listFiles(targetNextDir)) {
    const { content, count } = replaceAllBytes(readFileSync(file), from, to);
    if (count > 0) {
      writeFileSync(file, content);
      replaced += count;
    }
  }
  if (from !== to) {
    const leftover = listFiles(targetNextDir).find((f) => readFileSync(f).includes(from));
    if (leftover) throw new Error(`Quedó ${from} en ${leftover}`);
  }
  if (!hasMatchingStubBuild(targetNextDir, `http://${to}`)) {
    throw new Error(`La copia de .next en ${targetNextDir} no apunta a http://${to}`);
  }
  return replaced;
}

function linkDir(target: string, linkPath: string): void {
  symlinkSync(target, linkPath, process.platform === "win32" ? "junction" : "dir");
}

/** Proyecto mínimo para `next start`: `.next` propio + junctions a node_modules/public del repo. */
export function prepareShardProject(repoRoot: string, shardDir: string, stubPort: number): void {
  mkdirSync(shardDir, { recursive: true });
  cloneBuildForStub(path.join(repoRoot, ".next"), path.join(shardDir, ".next"), stubPort);
  for (const file of ["package.json", "next.config.ts", "tsconfig.json"]) {
    cpSync(path.join(repoRoot, file), path.join(shardDir, file));
  }
  for (const dir of ["node_modules", "public"]) linkDir(path.join(repoRoot, dir), path.join(shardDir, dir));
}

/** Borra el directorio temporal sin seguir las junctions hacia el repo. */
export function removeShardProject(shardDir: string): void {
  for (const dir of ["node_modules", "public"]) {
    const link = path.join(shardDir, dir);
    try {
      unlinkSync(link);
    } catch {
      // ya no existe
    }
  }
  rmSync(shardDir, { recursive: true, force: true });
}

export function killTree(child: ChildProcess): void {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // el grupo ya terminó
    }
  }
}

export function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.listen({ port, exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

interface ShardRun {
  ports: ShardPorts;
  code: number;
  ms: number;
}

export async function runShards(argv: string[], repoRoot = process.cwd()): Promise<number> {
  const { shards, passthrough } = parseShardArgs(argv, process.env);
  const started = Date.now();

  // Un solo build contra el origen base; cada shard recibe su copia reescrita.
  ensureStubBuildForStartServer({
    stubOrigin: BASE_STUB_ORIGIN,
    repoRoot,
    env: { ...process.env, E2E_SERVER: "start" },
    argv: ["node", "playwright"],
  });

  // Fuera de test-results/: un `playwright test` normal limpia esa carpeta entera.
  const outRoot = path.join(repoRoot, ".e2e-shards");
  rmSync(outRoot, { recursive: true, force: true });
  mkdirSync(outRoot, { recursive: true });
  const tmpRoot = path.join(os.tmpdir(), `gozster-e2e-shards-${process.pid}`);
  const ports = pickShardPorts(shards);
  const children = new Set<ChildProcess>();

  const cleanup = () => {
    for (const child of children) killTree(child);
    for (const p of ports) removeShardProject(path.join(tmpRoot, `shard-${p.index + 1}`));
    rmSync(tmpRoot, { recursive: true, force: true });
  };
  const onSignal = (signal: NodeJS.Signals) => {
    console.error(`\n[e2e-shards] ${signal}: cortando shards y servidores...`);
    cleanup();
    process.exit(130);
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    for (const p of ports) {
      prepareShardProject(repoRoot, path.join(tmpRoot, `shard-${p.index + 1}`), p.stubPort);
      console.log(`[e2e-shards] shard ${p.index + 1}/${shards}: stub :${p.stubPort} · app :${p.appPort}`);
    }

    const cli = path.join(repoRoot, "node_modules", "@playwright", "test", "cli.js");
    const runs = await Promise.all(
      ports.map(
        (p) =>
          new Promise<ShardRun>((resolve) => {
            const n = p.index + 1;
            const t0 = Date.now();
            const log = path.join(outRoot, `shard-${n}.log`);
            const stubOrigin = `http://localhost:${p.stubPort}`;
            const child = spawn(
              process.execPath,
              [cli, "test", `--shard=${n}/${shards}`, "--reporter=list,blob", `--output=${path.join(outRoot, `shard-${n}`, "results")}`, ...passthrough],
              {
                cwd: repoRoot,
                detached: process.platform !== "win32",
                stdio: ["ignore", "pipe", "pipe"],
                env: {
                  ...process.env,
                  E2E_SERVER: "start",
                  E2E_STUB_URL: stubOrigin,
                  E2E_APP_URL: `http://localhost:${p.appPort}`,
                  PLAYWRIGHT_STUB_PORT: String(p.stubPort),
                  E2E_NEXT_DIR: path.join(tmpRoot, `shard-${n}`),
                  NEXT_PUBLIC_SUPABASE_URL: stubOrigin,
                  NEXT_PUBLIC_SUPABASE_ANON_KEY: "e2e-anon-key",
                  PLAYWRIGHT_BLOB_OUTPUT_DIR: path.join(outRoot, `shard-${n}`, "blob"),
                  FORCE_COLOR: "0",
                },
              },
            );
            children.add(child);
            const out = createWriteStream(log);
            child.stdout?.pipe(out, { end: false });
            child.stderr?.pipe(out, { end: false });
            child.on("close", (code) => {
              children.delete(child);
              out.end();
              const ms = Date.now() - t0;
              console.log(`[e2e-shards] shard ${n}/${shards} terminó con código ${code} en ${(ms / 1000).toFixed(0)} s (log: ${path.relative(repoRoot, log)})`);
              resolve({ ports: p, code: code ?? 1, ms });
            });
          }),
      ),
    );

    // Junta los reportes blob de todos los shards en un único reporte list + JSON.
    const blobDir = path.join(outRoot, "blobs");
    mkdirSync(blobDir, { recursive: true });
    for (const p of ports) {
      const dir = path.join(outRoot, `shard-${p.index + 1}`, "blob");
      if (!existsSync(dir)) continue;
      for (const f of readdirSync(dir)) if (statSync(path.join(dir, f)).isFile()) cpSync(path.join(dir, f), path.join(blobDir, f));
    }
    const merged = spawnSync(process.execPath, [cli, "merge-reports", "--reporter=list,json", blobDir], {
      cwd: repoRoot,
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: path.join(outRoot, "merged.json"), FORCE_COLOR: "0" },
    });

    const failed = runs.filter((r) => r.code !== 0);
    const wall = (Date.now() - started) / 1000;
    console.log(`\n[e2e-shards] ${shards} shards · reloj total ${wall.toFixed(0)} s · ${failed.length} con fallos`);
    for (const r of runs) console.log(`  shard ${r.ports.index + 1}: código ${r.code}, ${(r.ms / 1000).toFixed(0)} s`);
    console.log(`[e2e-shards] reporte unificado: ${path.relative(repoRoot, path.join(outRoot, "merged.json"))}`);
    return failed.length > 0 || merged.status !== 0 ? 1 : 0;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    cleanup();
    const busy: number[] = [];
    for (const p of ports) for (const port of [p.stubPort, p.appPort]) if (!(await isPortFree(port))) busy.push(port);
    if (busy.length > 0) console.error(`[e2e-shards] AVISO: siguen ocupados los puertos ${busy.join(", ")}`);
  }
}

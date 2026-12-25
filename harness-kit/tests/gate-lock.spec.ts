import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
// @ts-expect-error - mjs module
import { acquireGateSlot, DEFAULT_WAIT_MS, EXIT_QUEUE_FULL, pidAlive, slotHolders, slotIsStale, STALE_MS } from "../core/lib/gate-lock.mjs";

const tempDirs: string[] = [];
const lockDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), "l004-lock-"));
  tempDirs.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

/** Reloj falso: cada sleep adelanta el tiempo, así la espera acotada se prueba sin esperar. */
function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => void (t += ms) };
}

const slots = (dir: string) => readdirSync(dir).filter((f) => f.startsWith("gate-slot-")).sort();

describe("gate-lock: semáforo de K turnos con directorios atómicos", () => {
  it("K=2: entran dos, el tercero espera lo acotado y vuelve sin turno", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const a = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive, owner: { branch: "fix/1-a" } });
    const b = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive, owner: { branch: "fix/2-b" } });
    expect([a.acquired, b.acquired]).toEqual([true, true]);
    expect([a.slot, b.slot]).toEqual([0, 1]);
    const waits: number[] = [];
    const t0 = clock.now();
    const c = await acquireGateSlot({
      dir, slots: 2, waitMs: 30_000, pollMs: 1000, now: clock.now, sleep: clock.sleep, alive,
      onWait: (info: { holders: unknown[] }) => waits.push(info.holders.length),
    });
    expect(c.acquired).toBe(false);
    expect(c.slot).toBeNull();
    expect(c.waitedMs).toBeGreaterThanOrEqual(30_000);
    expect(clock.now() - t0).toBeLessThan(32_000);
    expect(waits).toEqual([2]); // avisa una sola vez
    expect(c.holders.map((h: { branch: string }) => h.branch)).toEqual(["fix/1-a", "fix/2-b"]);
    expect(readdirSync(dir).some((f) => f.startsWith("waiting-"))).toBe(false);
    expect(EXIT_QUEUE_FULL).toBe(75);
    a.release();
    b.release();
    expect(slots(dir)).toEqual([]);
  });

  it("GOZS-1624: GIVEN sin waitMs WHEN los turnos están tomados THEN espera como máximo 240 s (L-005) y vuelve sin turno", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const a = await acquireGateSlot({ dir, slots: 1, now: clock.now, sleep: clock.sleep, alive });
    const t0 = clock.now();
    // El dueño late como un gate vivo, así el turno no queda viejo (STALE_MS) durante la espera.
    const sleep = async (ms: number) => {
      await clock.sleep(ms);
      a.heartbeat();
    };
    const c = await acquireGateSlot({ dir, slots: 1, pollMs: 1000, now: clock.now, sleep, alive });
    expect(DEFAULT_WAIT_MS).toBe(240_000);
    expect(c.acquired).toBe(false);
    expect(c.waitedMs).toBeGreaterThanOrEqual(240_000);
    expect(clock.now() - t0).toBeLessThan(241_000);
    a.release();
  });

  it("al liberarse un turno, el que espera lo toma y registra cuánto esperó", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const a = await acquireGateSlot({ dir, slots: 1, now: clock.now, sleep: clock.sleep, alive });
    let polls = 0;
    const sleep = async (ms: number) => {
      await clock.sleep(ms);
      if (++polls === 3) a.release();
    };
    const b = await acquireGateSlot({ dir, slots: 1, waitMs: 60_000, pollMs: 1000, now: clock.now, sleep, alive });
    expect(b.acquired).toBe(true);
    expect(b.waitedMs).toBe(3000);
    b.release();
  });

  it("recupera el turno de un proceso muerto en esta máquina", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const dead = await acquireGateSlot({ dir, slots: 1, now: clock.now, sleep: clock.sleep, alive: () => true });
    expect(dead.acquired).toBe(true);
    const next = await acquireGateSlot({ dir, slots: 1, waitMs: 0, now: clock.now, sleep: clock.sleep, alive: () => false });
    expect(next.acquired).toBe(true);
    // El dueño anterior ya no es dueño: su release no pisa el turno del nuevo.
    dead.release();
    expect(slots(dir)).toEqual(["gate-slot-0"]);
    next.release();
    expect(slots(dir)).toEqual([]);
  });

  it("dos esperas ven el mismo turno vencido: solo una lo toma y la otra no pisa al nuevo dueño", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const dead = await acquireGateSlot({ dir, slots: 1, now: clock.now, sleep: clock.sleep, alive: () => true });
    expect(dead.acquired).toBe(true);
    // A juzga vencido al dueño muerto; antes de que A renombre, B recupera el turno y lo toma.
    let b: Awaited<ReturnType<typeof acquireGateSlot>> | null = null;
    let pending: Promise<void> | null = null;
    const alive = () => {
      if (!pending) {
        pending = acquireGateSlot({ dir, slots: 1, waitMs: 0, now: clock.now, sleep: clock.sleep, alive: () => false })
          .then((r: Awaited<ReturnType<typeof acquireGateSlot>>) => void (b = r));
      }
      return false;
    };
    const a = await acquireGateSlot({ dir, slots: 1, waitMs: 0, now: clock.now, sleep: clock.sleep, alive });
    await pending;
    expect(b!.acquired).toBe(true);
    expect(a.acquired).toBe(false);
    // El turno de B sigue en su lugar y es suyo: su latido y su release funcionan.
    const owner = () => JSON.parse(readFileSync(path.join(dir, "gate-slot-0", "owner.json"), "utf8"));
    const tokenB = owner().token;
    clock.advance(1000);
    b!.heartbeat();
    expect(owner()).toMatchObject({ token: tokenB, heartbeat: clock.now() });
    expect(readdirSync(dir).filter((f) => f.includes(".stale-"))).toEqual([]);
    b!.release();
    expect(slots(dir)).toEqual([]);
  });

  it("recupera un turno cuyo latido venció aunque el pid exista (otra máquina o pid reciclado)", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const a = await acquireGateSlot({ dir, slots: 1, now: clock.now, sleep: clock.sleep, alive });
    clock.advance(STALE_MS - 1000);
    expect((await acquireGateSlot({ dir, slots: 1, waitMs: 0, now: clock.now, sleep: clock.sleep, alive })).acquired).toBe(false);
    a.heartbeat();
    clock.advance(STALE_MS - 1000);
    expect((await acquireGateSlot({ dir, slots: 1, waitMs: 0, now: clock.now, sleep: clock.sleep, alive })).acquired).toBe(false);
    clock.advance(2000);
    const b = await acquireGateSlot({ dir, slots: 1, waitMs: 0, now: clock.now, sleep: clock.sleep, alive });
    expect(b.acquired).toBe(true);
    b.release();
  });

  it("un directorio de turno sin owner.json solo es huérfano pasado el margen", () => {
    const dir = lockDir();
    const slotDir = path.join(dir, "gate-slot-0");
    mkdirSync(slotDir);
    expect(slotIsStale(slotDir, { now: Date.now() })).toBe(false);
    const old = new Date(Date.now() - 60_000);
    utimesSync(slotDir, old, old);
    expect(slotIsStale(slotDir, { now: Date.now() })).toBe(true);
    expect(slotIsStale(path.join(dir, "no-existe"), {})).toBe(false);
  });

  it("slotIsStale distingue pid muerto en este host de un dueño en otro host", () => {
    const dir = lockDir();
    const slotDir = path.join(dir, "gate-slot-0");
    mkdirSync(slotDir);
    const now = Date.now();
    writeFileSync(path.join(slotDir, "owner.json"), JSON.stringify({ pid: 4242, host: hostname(), heartbeat: now }));
    expect(slotIsStale(slotDir, { now, alive: () => false })).toBe(true);
    expect(slotIsStale(slotDir, { now, alive: () => true })).toBe(false);
    writeFileSync(path.join(slotDir, "owner.json"), JSON.stringify({ pid: 4242, host: "otra-maquina", heartbeat: now }));
    expect(slotIsStale(slotDir, { now, alive: () => false })).toBe(false);
    expect(slotIsStale(slotDir, { now: now + STALE_MS + 1, alive: () => true })).toBe(true);
  });

  it("owner.json lleva pid, host, rama y latido; slotHolders lo resume", async () => {
    const dir = lockDir();
    const a = await acquireGateSlot({ dir, slots: 2, owner: { branch: "feature/7-x", run_id: "r1" } });
    const owner = JSON.parse(readFileSync(path.join(dir, "gate-slot-0", "owner.json"), "utf8"));
    expect(owner).toMatchObject({ pid: process.pid, host: hostname(), branch: "feature/7-x", run_id: "r1" });
    expect(owner.token).toBeTruthy();
    expect(slotHolders(dir, 2)).toEqual([{ slot: 0, pid: process.pid, branch: "feature/7-x", started: owner.started }]);
    a.release();
    expect(existsSync(path.join(dir, "gate-slot-0"))).toBe(false);
  });

  it("quien llega con otros esperando registra la profundidad de la cola", async () => {
    const dir = lockDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "waiting-111-1.json"), "{}");
    writeFileSync(path.join(dir, "waiting-222-2.json"), "{}");
    const a = await acquireGateSlot({ dir, slots: 1 });
    expect(a.queueDepth).toBe(2);
    a.release();
  });

  it("GOZS-1632: GIVEN dos gates en curso WHEN un tercero pide turno THEN su profundidad de cola es 2", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const a = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive });
    const b = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive });
    expect([a.queueDepth, b.queueDepth]).toEqual([0, 1]);
    const c = await acquireGateSlot({ dir, slots: 2, waitMs: 3000, now: clock.now, sleep: clock.sleep, alive });
    expect(c.acquired).toBe(false);
    expect(c.queueDepth).toBe(2);
    a.release();
    b.release();
  });

  it("GOZS-1632: un turno muerto (pid caído) no cuenta como gate en curso; los que esperan sí", async () => {
    const dir = lockDir();
    const now = Date.now();
    mkdirSync(path.join(dir, "gate-slot-0"), { recursive: true });
    writeFileSync(path.join(dir, "gate-slot-0", "owner.json"), JSON.stringify({ pid: 4242, host: hostname(), heartbeat: now }));
    mkdirSync(path.join(dir, "gate-slot-1"));
    writeFileSync(path.join(dir, "gate-slot-1", "owner.json"), JSON.stringify({ pid: 4343, host: hostname(), heartbeat: now }));
    writeFileSync(path.join(dir, "waiting-111-1.json"), "{}");
    const got = await acquireGateSlot({ dir, slots: 3, alive: (pid: number) => pid === 4343 });
    expect(got.queueDepth).toBe(2);
    got.release();
  });

  it("GOZS-1632 (QA): GIVEN un turno muerto en un slot posterior al que se toma THEN no cuenta en la profundidad de cola", async () => {
    const dir = lockDir();
    mkdirSync(path.join(dir, "gate-slot-1"), { recursive: true });
    writeFileSync(path.join(dir, "gate-slot-1", "owner.json"), JSON.stringify({ pid: 4242, host: hostname(), heartbeat: Date.now() }));
    const got = await acquireGateSlot({ dir, slots: 2, alive: (pid: number) => pid !== 4242 });
    expect(got.slot).toBe(0);
    expect(got.queueDepth).toBe(0);
    got.release();
  });

  it("pidAlive: este proceso sí, un pid imposible no", () => {
    expect(pidAlive(process.pid)).toBe(true);
    expect(pidAlive(0)).toBe(false);
    expect(pidAlive(-5)).toBe(false);
    expect(pidAlive(2 ** 22 + 54321)).toBe(false);
  });
});

describe("gate-lock: owner.json se reemplaza de una vez (auditoría L-004)", () => {
  it("GIVEN un gate que late sin parar WHEN otro proceso mira el turno THEN nunca lo ve sin dueño", async () => {
    const dir = lockDir();
    const lib = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "core", "lib", "gate-lock.mjs")).href;
    const script = path.join(dir, "late.mjs");
    writeFileSync(
      script,
      [
        `const { acquireGateSlot } = await import(${JSON.stringify(lib)});`,
        `const got = await acquireGateSlot({ dir: ${JSON.stringify(dir)}, slots: 1, owner: { branch: "fix/1-x" } });`,
        'process.stdout.write("listo\\n");',
        "const end = Date.now() + 400;",
        "while (Date.now() < end) got.heartbeat();",
        'process.stdout.write("fin\\n");',
        "setTimeout(() => got.release(), 300);",
      ].join("\n"),
    );
    const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    let exited = false;
    child.stdout.on("data", (d) => (out += d));
    const exit = new Promise<void>((resolve) => child.on("exit", () => {
      exited = true;
      resolve();
    }));
    // Espera por eventos del hijo (sin sleeps): sale cuando avisa "listo" o cuando termina.
    await Promise.race([exit, new Promise<void>((resolve) => child.stdout.on("data", () => out.includes("listo") && resolve()))]);
    let looks = 0;
    let ownerless = 0;
    // Mientras el hijo no avisó "fin", el turno es suyo: cada mirada tiene que encontrar a su dueño.
    while (!out.includes("fin") && !exited) {
      for (let i = 0; i < 200; i++) {
        looks++;
        if (slotHolders(dir, 1).length !== 1) ownerless++;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    await exit;
    expect(looks).toBeGreaterThan(100);
    expect(ownerless, `miradas sin dueño sobre ${looks}`).toBe(0);
    expect(readdirSync(dir).filter((f) => f.startsWith("gate-slot-"))).toEqual([]);
  });
});

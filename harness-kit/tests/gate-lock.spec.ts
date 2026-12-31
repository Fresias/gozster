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
        // Libera cuando el padre termina de mirar (sin depender de tiempos): la orden llega por la entrada estándar.
        "const done = () => { got.release(); process.exit(0); };",
        "process.stdin.once(\"data\", done);",
        "process.stdin.once(\"end\", done);",
      ].join("\n"),
    );
    const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"] });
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
    child.stdin.write("listo-padre\n");
    await exit;
    expect(looks).toBeGreaterThan(100);
    expect(ownerless, `miradas sin dueño sobre ${looks}`).toBe(0);
    expect(readdirSync(dir).filter((f) => f.startsWith("gate-slot-"))).toEqual([]);
  });
});

describe("gate-lock: dueño ilegible, ausente y convivencia de versiones (L-005)", () => {
  const age = (p: string, secondsAgo: number) => {
    const t = (Date.now() - secondsAgo * 1000) / 1000;
    utimesSync(p, t, t);
  };
  /** Slot a mano: owner.json con `ownerText`, y los mtimes pedidos (la carpeta se envejece al final). */
  function makeSlot(opts: { ownerText?: string | null; heartbeatAgoS?: number | null; ownerAgoS?: number; dirAgoS: number }) {
    const dir = lockDir();
    const slotDir = path.join(dir, "gate-slot-0");
    mkdirSync(slotDir);
    if (opts.ownerText != null) {
      writeFileSync(path.join(slotDir, "owner.json"), opts.ownerText);
      if (opts.ownerAgoS != null) age(path.join(slotDir, "owner.json"), opts.ownerAgoS);
    }
    if (opts.heartbeatAgoS != null) {
      writeFileSync(path.join(slotDir, "heartbeat"), "");
      age(path.join(slotDir, "heartbeat"), opts.heartbeatAgoS);
    }
    age(slotDir, opts.dirAgoS);
    return { dir, slotDir };
  }

  it("el robo: turno vivo con owner.json ilegible y la carpeta con más de 15 s NO se considera vencido", () => {
    const { slotDir } = makeSlot({ ownerText: "{", heartbeatAgoS: 1, ownerAgoS: 1, dirAgoS: 120 });
    expect(slotIsStale(slotDir, { now: Date.now() })).toBe(false);
  });

  it("ilegible sin latido de archivo: la propia fecha de owner.json cuenta como latido", () => {
    const { slotDir } = makeSlot({ ownerText: "", ownerAgoS: 2, dirAgoS: 120 });
    expect(slotIsStale(slotDir, { now: Date.now() })).toBe(false);
  });

  it("ilegible con el latido vencido se puede reclamar, y un gate nuevo toma el turno", async () => {
    const { dir, slotDir } = makeSlot({ ownerText: "{", heartbeatAgoS: 120, ownerAgoS: 120, dirAgoS: 120 });
    expect(slotIsStale(slotDir, { now: Date.now() })).toBe(true);
    const got = await acquireGateSlot({ dir, slots: 1, waitMs: 0 });
    expect(got.acquired).toBe(true);
    got.release();
  });

  it("ilegible vigente cuenta como turno ocupado, con pid desconocido, y no se puede tomar", async () => {
    const { dir } = makeSlot({ ownerText: "{", heartbeatAgoS: 1, ownerAgoS: 1, dirAgoS: 120 });
    expect(slotHolders(dir, 1)).toEqual([{ slot: 0, pid: null, branch: "", started: 0 }]);
    const got = await acquireGateSlot({ dir, slots: 1, waitMs: 0 });
    expect(got.acquired).toBe(false);
  });

  it("ausente: huérfano solo pasados ORPHAN_MS; un latido reciente lo mantiene ocupado", () => {
    expect(slotIsStale(makeSlot({ dirAgoS: 1 }).slotDir, { now: Date.now() })).toBe(false);
    expect(slotIsStale(makeSlot({ dirAgoS: 60 }).slotDir, { now: Date.now() })).toBe(true);
    expect(slotIsStale(makeSlot({ heartbeatAgoS: 1, dirAgoS: 60 }).slotDir, { now: Date.now() })).toBe(false);
    expect(slotHolders(makeSlot({ dirAgoS: 60 }).dir, 1)).toEqual([]);
  });

  it("convivencia: lector nuevo con escritor viejo (latido solo dentro del JSON, sin archivo de latido)", () => {
    const now = Date.now();
    const owner = (hb: number) => JSON.stringify({ pid: 1, host: "otro-host", started: now - 600_000, heartbeat: hb, token: "t", branch: "fix/1-x" });
    expect(slotIsStale(makeSlot({ ownerText: owner(now - 5_000), dirAgoS: 300 }).slotDir, { now })).toBe(false);
    expect(slotIsStale(makeSlot({ ownerText: owner(now - STALE_MS - 1_000), dirAgoS: 300 }).slotDir, { now })).toBe(true);
    // Un escritor nuevo vivo cuyo JSON quedó viejo (latidos salteados): el archivo de latido lo sostiene.
    expect(slotIsStale(makeSlot({ ownerText: owner(now - STALE_MS - 1_000), heartbeatAgoS: 1, dirAgoS: 300 }).slotDir, { now })).toBe(false);
  });

  it("convivencia: lector viejo con escritor nuevo (el latido sigue dentro de owner.json, y nunca falta ni se trunca)", async () => {
    // Lógica del slotIsStale anterior: solo el latido del JSON, y un dueño sin JSON legible quedaba huérfano.
    const oldReaderStale = (slotDir: string, now: number) => {
      const o = JSON.parse(readFileSync(path.join(slotDir, "owner.json"), "utf8"));
      return now - Number(o.heartbeat || o.started || 0) > STALE_MS;
    };
    const dir = lockDir();
    const clock = fakeClock(Date.now());
    const got = await acquireGateSlot({ dir, slots: 1, now: clock.now, sleep: clock.sleep, alive: () => true });
    const slotDir = path.join(dir, "gate-slot-0");
    for (let i = 0; i < 8; i++) {
      clock.advance(10_000);
      got.heartbeat();
      expect(oldReaderStale(slotDir, clock.now()), `latido ${i}`).toBe(false);
    }
    expect(JSON.parse(readFileSync(path.join(slotDir, "owner.json"), "utf8")).heartbeat).toBe(clock.now());
    got.release();
  });

  it("el latido nunca deja owner.json ilegible ni ausente, aunque otro proceso lo esté leyendo sin parar", async () => {
    const dir = lockDir();
    const lib = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "core", "lib", "gate-lock.mjs")).href;
    const script = path.join(dir, "late2.mjs");
    writeFileSync(
      script,
      [
        `const { acquireGateSlot } = await import(${JSON.stringify(lib)});`,
        `const got = await acquireGateSlot({ dir: ${JSON.stringify(dir)}, slots: 1, owner: { branch: "fix/1-x" } });`,
        'process.stdout.write("listo\\n");',
        "const end = Date.now() + 500;",
        "while (Date.now() < end) got.heartbeat();",
        'process.stdout.write("fin\\n");',
        'const done = () => { got.release(); process.exit(0); };',
        'process.stdin.once("data", done);',
        'process.stdin.once("end", done);',
      ].join("\n"),
    );
    const child = spawn(process.execPath, [script], { stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const exit = new Promise<void>((resolve) => child.on("exit", () => resolve()));
    await Promise.race([exit, new Promise<void>((resolve) => child.stdout.on("data", () => out.includes("listo") && resolve()))]);
    const file = path.join(dir, "gate-slot-0", "owner.json");
    const bad: Record<string, number> = {};
    let reads = 0;
    while (!out.includes("fin")) {
      for (let i = 0; i < 100; i++) {
        reads++;
        try {
          JSON.parse(readFileSync(file, "utf8"));
        } catch (err) {
          const k = (err as { code?: string }).code || (err as Error).name;
          bad[k] = (bad[k] || 0) + 1;
        }
      }
      await new Promise((resolve) => setImmediate(resolve));
    }
    child.stdin.write("listo-padre\n");
    await exit;
    expect(reads).toBeGreaterThan(100);
    expect(bad).toEqual({});
  });
});

describe("gate-lock: reclamo simultáneo de un turno vencido (L-005)", () => {
  const lib = pathToFileURL(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "core", "lib", "gate-lock.mjs")).href;
  const agePath = (p: string, secondsAgo: number) => {
    const t = (Date.now() - secondsAgo * 1000) / 1000;
    utimesSync(p, t, t);
  };

  /** Dos gates piden el turno a la vez (barrera por reloj) sobre un turno vencido; devuelve quién lo obtuvo. */
  async function race(dir: string, script: string) {
    const startAt = Date.now() + 700;
    const kids = [0, 1].map(() => {
      const child = spawn(process.execPath, [script, String(startAt)], { stdio: ["pipe", "pipe", "inherit"] });
      let buf = "";
      const result = new Promise<{ acquired: boolean; pid: number }>((resolve) => {
        child.stdout.on("data", (d) => {
          buf += d;
          const line = buf.split("\n").find((l) => l.startsWith("{"));
          if (line) resolve(JSON.parse(line));
        });
        child.on("exit", () => resolve({ acquired: false, pid: -1 }));
      });
      const exit = new Promise<void>((resolve) => child.on("exit", () => resolve()));
      return { child, result, exit };
    });
    const results = await Promise.all(kids.map((k) => k.result));
    const slotDir = path.join(dir, "gate-slot-0");
    const owner = existsSync(path.join(slotDir, "owner.json")) ? JSON.parse(readFileSync(path.join(slotDir, "owner.json"), "utf8")) : null;
    const state = { results, slotExists: existsSync(slotDir), owner };
    for (const k of kids) k.child.stdin.write("fin\n");
    await Promise.all(kids.map((k) => k.exit));
    return state;
  }

  function childScript(dir: string) {
    const script = path.join(dir, "reclama.mjs");
    writeFileSync(
      script,
      [
        `const { acquireGateSlot } = await import(${JSON.stringify(lib)});`,
        "while (Date.now() < Number(process.argv[2])) { /* barrera */ }",
        `const got = await acquireGateSlot({ dir: ${JSON.stringify(dir)}, slots: 1, waitMs: 0 });`,
        "process.stdout.write(JSON.stringify({ acquired: got.acquired, pid: process.pid }) + \"\\n\");",
        "const done = () => { got.release(); process.exit(0); };",
        "process.stdin.once(\"data\", done);",
        "process.stdin.once(\"end\", done);",
      ].join("\n"),
    );
    return script;
  }

  const variants: Array<[string, (slotDir: string) => void]> = [
    [
      "dueño legible con el proceso muerto",
      (slotDir) => {
        const now = Date.now();
        writeFileSync(
          path.join(slotDir, "owner.json"),
          JSON.stringify({ pid: 2 ** 22 + 777, host: hostname(), started: now - 600_000, heartbeat: now - 600_000, token: "muerto", branch: "fix/0-viejo" }),
        );
      },
    ],
    [
      "dueño ilegible con todo vencido (no se compara por token)",
      (slotDir) => {
        writeFileSync(path.join(slotDir, "owner.json"), "{");
        writeFileSync(path.join(slotDir, "heartbeat"), "");
        agePath(path.join(slotDir, "owner.json"), 300);
        agePath(path.join(slotDir, "heartbeat"), 300);
      },
    ],
  ];

  for (const [name, seed] of variants) {
    it(`dos gates sobre un turno vencido (${name}): solo uno se queda con el turno y nadie borra el nuevo`, async () => {
      let totalWinners = 0;
      for (let round = 0; round < Number(process.env.GATE_LOCK_ROUNDS || 6); round++) {
        const dir = lockDir();
        const slotDir = path.join(dir, "gate-slot-0");
        mkdirSync(slotDir);
        seed(slotDir);
        agePath(slotDir, 300);
        const { results, slotExists, owner } = await race(dir, childScript(dir));
        const winners = results.filter((r) => r.acquired);
        expect(winners.length, `ronda ${round}: ganadores`).toBeLessThanOrEqual(1);
        totalWinners += winners.length;
        if (winners.length === 1) {
          expect(slotExists, `ronda ${round}: el turno nuevo sigue ahí`).toBe(true);
          expect(owner?.pid, `ronda ${round}: el dueño es el ganador`).toBe(winners[0]?.pid);
        }
        expect(readdirSync(dir).filter((f) => f.includes(".stale-")), `ronda ${round}: sin restos`).toEqual([]);
      }
      expect(totalWinners, "alguna ronda tuvo ganador").toBeGreaterThan(0);
    });
  }
});

describe("GOZS-1808: gate exclusivo (rama de arnés) toma todos los turnos", () => {
  it("GIVEN K=2 libres WHEN entra un gate exclusivo THEN toma los dos y ni un gate común ni otro exclusivo entran", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const x = await acquireGateSlot({ dir, slots: 2, exclusive: true, now: clock.now, sleep: clock.sleep, alive, owner: { branch: "chore/1808-harness-a" } });
    expect(x.acquired).toBe(true);
    expect(x.exclusive).toBe(true);
    expect(slots(dir)).toEqual(["gate-slot-0", "gate-slot-1"]);
    expect(x.holdersAtStart).toBe(0);
    const common = await acquireGateSlot({ dir, slots: 2, waitMs: 0, now: clock.now, sleep: clock.sleep, alive });
    expect(common.acquired).toBe(false);
    expect(common.holders.map((h: { branch: string }) => h.branch)).toEqual(["chore/1808-harness-a", "chore/1808-harness-a"]);
    const other = await acquireGateSlot({ dir, slots: 2, exclusive: true, waitMs: 5000, now: clock.now, sleep: clock.sleep, alive });
    expect(other.acquired).toBe(false);
    expect(slots(dir)).toEqual(["gate-slot-0", "gate-slot-1"]); // el segundo exclusivo no se quedó con nada
    x.release();
    expect(slots(dir)).toEqual([]);
  });

  it("GIVEN un gate común en el turno 1 WHEN espera el exclusivo THEN retiene el turno 0 (vivo pasado STALE_MS) y entra al liberarse el 1", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive, owner: { branch: "tmp" } }); // turno 0
    const b = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive, owner: { branch: "feat/2-b" } }); // turno 1
    // Libera el 0 a mano: el común queda solo en el 1.
    rmSync(path.join(dir, "gate-slot-0"), { recursive: true, force: true });
    let polls = 0;
    let commonDuringWait: boolean | null = null;
    const waits: string[][] = [];
    const sleep = async (ms: number) => {
      await clock.sleep(ms);
      polls += 1;
      if (polls === 3) {
        const c = await acquireGateSlot({ dir, slots: 2, waitMs: 0, now: clock.now, sleep: clock.sleep, alive });
        commonDuringWait = c.acquired;
      }
      if (polls < 80) b.heartbeat();
      else b.release();
    };
    const x = await acquireGateSlot({
      dir, slots: 2, exclusive: true, waitMs: 240_000, pollMs: 1000, now: clock.now, sleep, alive, owner: { branch: "chore/1808-harness-x" },
      onWait: (info: { holders: Array<{ branch: string }> }) => waits.push(info.holders.map((h) => h.branch)),
    });
    expect(commonDuringWait).toBe(false); // el turno 0 ya era del exclusivo
    expect(waits).toEqual([["feat/2-b"]]); // el aviso nombra al otro gate, no al propio turno
    expect(x.acquired).toBe(true);
    expect(x.waitedMs).toBeGreaterThan(60_000); // más que STALE_MS: el turno 0 no se venció mientras esperaba
    expect(slots(dir)).toEqual(["gate-slot-0", "gate-slot-1"]);
    x.release();
    expect(slots(dir)).toEqual([]);
  });

  it("GIVEN el turno 1 ocupado todo el plazo WHEN se agota la espera del exclusivo THEN devuelve el turno 0 y sale sin turno", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive });
    const b = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive, owner: { branch: "feat/3-b" } });
    rmSync(path.join(dir, "gate-slot-0"), { recursive: true, force: true });
    const x = await acquireGateSlot({ dir, slots: 2, exclusive: true, waitMs: 10_000, now: clock.now, sleep: clock.sleep, alive });
    expect(x.acquired).toBe(false);
    expect(x.holders.map((h: { branch: string }) => h.branch)).toEqual(["feat/3-b"]);
    expect(slots(dir)).toEqual(["gate-slot-1"]);
    b.release();
  });

  it("GIVEN K=1 o sin exclusive THEN el turno es uno solo, como antes", async () => {
    const dir = lockDir();
    const clock = fakeClock();
    const alive = () => true;
    const one = await acquireGateSlot({ dir, slots: 1, exclusive: true, now: clock.now, sleep: clock.sleep, alive });
    expect([one.acquired, one.exclusive]).toEqual([true, false]);
    one.release();
    const common = await acquireGateSlot({ dir, slots: 2, now: clock.now, sleep: clock.sleep, alive });
    expect([common.acquired, common.exclusive, slots(dir)]).toEqual([true, false, ["gate-slot-0"]]);
    common.release();
  });
});

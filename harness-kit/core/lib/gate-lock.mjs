// Gate semaphore shared by every worktree of a clone: K slots, each one an atomic lock directory (mkdir).
//
// No flock: it is not portable across Git Bash, PowerShell and NTFS. A slot is `<dir>/gate-slot-<i>/` holding
// `owner.json` (pid, host, heartbeat). A slot is reclaimed when its owner process is gone (same host) or its
// heartbeat is older than STALE_MS, so a killed gate (agent timeout, closed terminal) never blocks the queue.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// L-005: one gate at a time. Two gates are 8 test workers on one machine, and more than 4 trips the worker RPC
// timeout (22 % false reds with a second gate running against 4 % alone). HARNESS_GATE_SLOTS=2 goes back.
export const DEFAULT_SLOTS = 1;
// The wait covers most of a green gate, so the second gate normally gets its turn instead of leaving with 75.
export const DEFAULT_WAIT_MS = 240_000;
export const HEARTBEAT_MS = 10_000;
export const STALE_MS = 60_000;
/** A slot directory without owner.json older than this was abandoned between mkdir and the first write. */
export const ORPHAN_MS = 15_000;
/** Exit code of a gate that never got a slot (EX_TEMPFAIL): "try again later", not a red gate. */
export const EXIT_QUEUE_FULL = 75;
/** Exit code of a gate cut by its deadline (HARNESS_GATE_DEADLINE_S): no verdict, nothing to fix in the code. */
export const EXIT_DEADLINE = 124;
/** What the runner and harness-ship say for each code, word for word (GOZS-1624). */
export const MSG_QUEUE_FULL = "no hubo turno: reintentá más tarde, no cambies código";
export const MSG_DEADLINE = "se cortó por plazo, sin veredicto: reintentá, no cambies código";

const SLOT_PREFIX = "gate-slot-";
const WAIT_PREFIX = "waiting-";

/** True when a process with that pid exists on this machine (EPERM = exists, owned by another user). */
export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/** Short synchronous pause (the callers are synchronous). */
function pauseMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

const HEARTBEAT_FILE = "heartbeat";

/**
 * State of a slot's owner.json (L-005):
 *  - { state: "ok", owner }   readable.
 *  - { state: "absent" }      no file (the gate died between mkdir and the first write, or it released).
 *  - { state: "unreadable" }  the file exists but cannot be read or parsed after a couple of looks. NOT "free":
 *                             the slot may belong to a live gate.
 */
function readOwnerState(slotDir) {
  const file = path.join(slotDir, "owner.json");
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) pauseMs(3);
    let text = "";
    try {
      text = readFileSync(file, "utf8");
    } catch (err) {
      if (err?.code === "ENOENT") return { state: "absent" };
      continue;
    }
    try {
      return { state: "ok", owner: JSON.parse(text) };
    } catch {
      // half-written or corrupt: look again
    }
  }
  return { state: "unreadable" }; // three looks, all failed
}

/** Owner of a slot, or null when it has none or cannot be read (callers that need the difference use readOwnerState). */
function readOwner(slotDir) {
  const st = readOwnerState(slotDir);
  return st.state === "ok" ? st.owner : null;
}

function mtimeOf(file) {
  try {
    return statSync(file).mtimeMs;
  } catch {
    return 0;
  }
}

/** Heartbeat beside owner.json: only its mtime counts, so beating never rewrites (or truncates) anything readable. */
function touchHeartbeat(slotDir, ms) {
  const file = path.join(slotDir, HEARTBEAT_FILE);
  const when = new Date(ms);
  try {
    utimesSync(file, when, when);
  } catch (err) {
    if (err?.code !== "ENOENT") return;
    try {
      writeFileSync(file, "", "utf8");
      utimesSync(file, when, when);
    } catch {
      // best-effort: owner.json still carries the beat
    }
  }
}

/**
 * @param {string} slotDir
 * @param {{ now?: number, host?: string, alive?: (pid: number) => boolean }} [options]
 *
 * Mixed versions: every branch runs its own copy of the harness, so an old gate (heartbeat only inside owner.json)
 * and a new one (also a `heartbeat` file) share the same slots. The newest of the two beats counts.
 */
export function slotIsStale(slotDir, options = {}) {
  const now = options.now ?? Date.now();
  const host = options.host ?? os.hostname();
  const alive = options.alive ?? pidAlive;
  const st = readOwnerState(slotDir);
  const hbFileMs = mtimeOf(path.join(slotDir, HEARTBEAT_FILE));
  if (st.state === "ok") {
    const owner = st.owner;
    if (owner.host === host && !alive(Number(owner.pid))) return true;
    const beat = Math.max(Number(owner.heartbeat || owner.started || 0), hbFileMs);
    return now - beat > STALE_MS;
  }
  if (st.state === "unreadable") {
    // The owner is unknown, not absent: busy while something still beats, reclaimable once nothing has for STALE_MS.
    const beat = Math.max(hbFileMs, mtimeOf(path.join(slotDir, "owner.json")), mtimeOf(slotDir));
    return now - beat > STALE_MS;
  }
  // Absent: abandoned between mkdir and the first write, only after ORPHAN_MS.
  try {
    const dirMs = statSync(slotDir).mtimeMs;
    return now - Math.max(dirMs, hbFileMs) > ORPHAN_MS;
  } catch {
    return false; // gone meanwhile: the caller retries the mkdir
  }
}

/** Same turn: same token (or, for owners without one, same pid and start); both null = the same orphan dir. */
function sameOwner(a, b) {
  if (!a || !b) return !a && !b;
  if (a.token || b.token) return a.token === b.token;
  return a.pid === b.pid && a.started === b.started;
}

/**
 * Auditoría L-004 / L-005: owner.json is replaced in one step (temp file + rename) and NEVER truncated: a plain
 * write empties the file first, and a reader in that instant sees a slot without owner. On Windows the rename
 * fails while another process has owner.json open (measured: thousands of refusals with a reader looping); the
 * beat is then skipped (`false`), because the `heartbeat` file already carries it. `strict` (first write) throws.
 */
function writeOwner(slotDir, owner, { strict = false } = {}) {
  const file = path.join(slotDir, "owner.json");
  const temp = path.join(slotDir, `owner.${process.pid}.tmp`);
  const text = JSON.stringify(owner) + "\n";
  try {
    writeFileSync(temp, text, "utf8");
    renameSync(temp, file);
    return true;
  } catch (err) {
    try {
      rmSync(temp, { force: true });
    } catch {
      // nothing to clean
    }
    if (strict) throw err;
    return false;
  }
}

/** Takes slot `i` (or reclaims it when stale); null when it is busy. */
function tryAcquireSlot(dir, i, owner, options) {
  const slotDir = path.join(dir, `${SLOT_PREFIX}${i}`);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(slotDir);
      // If the first write fails the turn is NOT returned and nothing is removed by path: by then the directory may
      // already be someone else's (a waiter can move it and publish its own). It stays ownerless and is reclaimable
      // after ORPHAN_MS.
      touchHeartbeat(slotDir, Number(owner.heartbeat) || Date.now());
      writeOwner(slotDir, owner, { strict: true });
      return { slot: i, slotDir };
    } catch (err) {
      if (err?.code !== "EEXIST" || attempt > 0) break;
      const judged = readOwner(slotDir);
      if (!slotIsStale(slotDir, options)) break;
      // Reclaim: the rename is atomic, so only one waiter wins the stale slot.
      const trash = `${slotDir}.stale-${owner.pid}-${options.now ?? Date.now()}`;
      try {
        renameSync(slotDir, trash);
      } catch {
        break;
      }
      // Between slotIsStale() and the rename another waiter may have reclaimed the slot and taken it:
      // what we moved is then a live turn, not the stale one. Give it back and do not take this slot.
      if (!sameOwner(judged, readOwner(trash))) {
        try {
          renameSync(trash, slotDir);
        } catch {
          rmSync(trash, { recursive: true, force: true }); // slot re-taken meanwhile: the victim sees `mine()` false
        }
        break;
      }
      rmSync(trash, { recursive: true, force: true });
    }
  }
  return null;
}

function tryAcquireOnce(dir, slots, owner, options) {
  for (let i = 0; i < slots; i++) {
    const got = tryAcquireSlot(dir, i, owner, options);
    if (got) return got;
  }
  return null;
}

/**
 * GOZS-1808: an exclusive gate takes every slot, in order (0, 1, ...), keeping the ones it already holds. Two
 * exclusive gates cannot deadlock: only the holder of slot 0 goes on to slot 1. `held` grows in place.
 */
function tryAcquireAll(dir, slots, owner, options, held) {
  while (held.length < slots) {
    const got = tryAcquireSlot(dir, held.length, owner, options);
    if (!got) return false;
    held.push(got);
  }
  return true;
}

/**
 * Who holds the turn, for the messages of the queue: `<branch> (pid <n>, hace <s> s)`; a turn whose owner.json is unreadable (pid null) says "dueño desconocido".
 * @param {Array<{ pid?: number, branch?: string, started?: number }>} holders
 */
export function describeHolders(holders, now = Date.now()) {
  const list = (Array.isArray(holders) ? holders : []).map((h) => {
    const age = Number(h?.started) > 0 ? `, hace ${Math.max(0, Math.round((now - Number(h.started)) / 1000))} s` : "";
    return h?.pid == null && !h?.branch ? "dueño desconocido (owner.json ilegible)" : `${h?.branch || "rama desconocida"} (pid ${h?.pid ?? "?"}${age})`;
  });
  return list.join(", ") || "sin datos del dueño";
}

/** Owners of the busy slots, for the "queue full" message and the run record; `skipToken`: our own turns. */
export function slotHolders(dir, slots = DEFAULT_SLOTS, skipToken = null) {
  const holders = [];
  for (let i = 0; i < slots; i++) {
    const st = readOwnerState(path.join(dir, `${SLOT_PREFIX}${i}`));
    if (st.state === "ok") {
      const owner = st.owner;
      if (skipToken && owner.token === skipToken) continue;
      holders.push({ slot: i, pid: owner.pid, branch: owner.branch || "", started: owner.started || 0 });
    } else if (st.state === "unreadable") {
      // Unknown owner: the turn counts as taken (holders_at_start), with an unknown pid.
      holders.push({ slot: i, pid: null, branch: "", started: 0 });
    }
  }
  return holders;
}

/**
 * Gates running in a slot other than ours (`token`). A stale slot is not a running gate: the first try stops at
 * the first free slot, so a stale one after it is still there (QA GOZS-1632).
 */
function runningGates(dir, slots, token, options) {
  let n = 0;
  for (let i = 0; i < slots; i++) {
    const slotDir = path.join(dir, `${SLOT_PREFIX}${i}`);
    const st = readOwnerState(slotDir);
    if (st.state === "absent") continue;
    if (st.state === "ok" && st.owner.token === token) continue;
    if (!slotIsStale(slotDir, options)) n += 1;
  }
  return n;
}

function freshWaiters(dir, selfName, now) {
  try {
    return readdirSync(dir).filter((name) => {
      if (!name.startsWith(WAIT_PREFIX) || name === selfName) return false;
      try {
        return now - statSync(path.join(dir, name)).mtimeMs < STALE_MS;
      } catch {
        return false;
      }
    }).length;
  } catch {
    return 0;
  }
}

/**
 * Wait (bounded) for one of the K slots.
 * @param {{
 *   dir: string, slots?: number, waitMs?: number, pollMs?: number,
 *   owner?: Record<string, unknown>, now?: () => number, sleep?: (ms: number) => Promise<void>,
 *   alive?: (pid: number) => boolean, host?: string, onWait?: (info: { waitedMs: number, holders: object[] }) => void,
 *   exclusive?: boolean,
 * }} options
 * `holdersAtStart` (telemetría v5): gates holding another slot at the moment this one got its turn (null when it
 * got none); `others()` counts them again later, for a peak. Both only observe: they never change who gets a slot.
 * `exclusive` (GOZS-1808): the gate needs every slot, so it runs alone and later gates wait for it. It keeps the
 * slots it gets while it waits for the rest (heartbeat included) and gives them all back when the wait runs out.
 * @returns {Promise<{ acquired: boolean, slot: number | null, waitedMs: number, queueDepth: number,
 *   holders: object[], holdersAtStart: number | null, others: () => number | null,
 *   heartbeat: () => void, release: () => void }>}
 */
export async function acquireGateSlot(options) {
  const dir = options.dir;
  const slots = Math.max(1, Math.trunc(options.slots ?? DEFAULT_SLOTS));
  const waitMs = Math.max(0, options.waitMs ?? DEFAULT_WAIT_MS);
  const pollMs = Math.max(10, options.pollMs ?? 1000);
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const host = options.host ?? os.hostname();
  const staleOptions = () => ({ now: now(), host, alive: options.alive });
  const started = now();
  const owner = { pid: process.pid, host, started, heartbeat: started, ...(options.owner || {}) };
  const token = `${owner.pid}-${started}-${Math.random().toString(36).slice(2, 10)}`;
  owner.token = token;

  mkdirSync(dir, { recursive: true });
  const waitName = `${WAIT_PREFIX}${owner.pid}-${started}.json`;
  const waitFile = path.join(dir, waitName);
  const waiters = freshWaiters(dir, waitName, started);
  let waiting = false;
  const clearWaiting = () => {
    if (!waiting) return;
    waiting = false;
    try {
      rmSync(waitFile, { force: true });
    } catch {
      // best-effort
    }
  };

  const exclusive = Boolean(options.exclusive) && slots > 1;
  /** Slots this gate holds: one, or (exclusive) the ones taken so far. */
  const held = [];
  const tryAcquire = () => {
    if (exclusive) return tryAcquireAll(dir, slots, owner, staleOptions(), held) ? held[0] : null;
    const one = tryAcquireOnce(dir, slots, owner, staleOptions());
    if (one) held.push(one);
    return one;
  };
  const mineAt = (slotDir) => readOwner(slotDir)?.token === token;
  const beatHeld = () => {
    for (const h of held) {
      try {
        if (!mineAt(h.slotDir)) continue;
        touchHeartbeat(h.slotDir, owner.heartbeat);
        writeOwner(h.slotDir, owner); // may be skipped on Windows; never truncates
      } catch {
        // best-effort: a missed beat only matters after STALE_MS
      }
    }
  };
  const releaseHeld = () => {
    for (const h of held) {
      try {
        if (mineAt(h.slotDir)) rmSync(h.slotDir, { recursive: true, force: true });
      } catch {
        // best-effort: the slot goes stale by pid/heartbeat
      }
    }
  };
  // The slots an exclusive gate already holds are not "someone else's turn" in the messages.
  const otherHolders = () => slotHolders(dir, slots, token);

  let got = tryAcquire();
  // Gates ahead when asking for a turn (GOZS-1632): the ones running plus the ones already waiting.
  const queueDepth = runningGates(dir, slots, token, staleOptions()) + waiters;
  let warned = false;
  while (!got && now() - started < waitMs) {
    if (!waiting) {
      try {
        writeFileSync(waitFile, JSON.stringify({ pid: owner.pid, since: started }) + "\n", "utf8");
        waiting = true;
      } catch {
        // best-effort: the marker only feeds queue_depth
      }
    }
    if (!warned && options.onWait) {
      warned = true;
      options.onWait({ waitedMs: now() - started, holders: otherHolders() });
    }
    await sleep(Math.min(pollMs, Math.max(10, waitMs - (now() - started))));
    owner.heartbeat = now();
    beatHeld(); // an exclusive gate keeps the slots it got alive while it waits for the rest
    got = tryAcquire();
  }
  clearWaiting();
  const waitedMs = now() - started;

  if (!got) {
    const holders = otherHolders();
    releaseHeld();
    held.length = 0;
    return {
      acquired: false,
      slot: null,
      waitedMs,
      queueDepth,
      holders,
      holdersAtStart: null,
      others: () => null,
      heartbeat: () => {},
      release: () => {},
    };
  }

  const others = () => {
    try {
      return runningGates(dir, slots, token, staleOptions());
    } catch {
      return null; // telemetry only
    }
  };
  return {
    acquired: true,
    slot: got.slot,
    waitedMs,
    queueDepth,
    holders: [],
    holdersAtStart: others(),
    others,
    exclusive,
    heartbeat: () => {
      owner.heartbeat = now();
      beatHeld();
    },
    release: releaseHeld,
  };
}

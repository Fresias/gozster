// Simulators for harness-bench (level 0: deterministic, no tokens). Pure functions, no I/O.
//   simContext  cache read under a compaction cap, from the cumulative `tok` snapshots of the guard telemetry
//   simGate     gate queue under other slots / wait / deadline / duration, from gate-runs.jsonl

const UNKNOWN_AGENT = "(desconocido)";

function parseJsonl(text) {
  const rows = [];
  for (const line of String(text || "").split("\n")) {
    const raw = line.trim();
    if (!raw) continue;
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") rows.push(obj);
    } catch {}
  }
  return rows;
}

function windowOf(options = {}) {
  const since = options.since ? Date.parse(options.since) : null;
  const until = options.until ? Date.parse(options.until) : null;
  if (options.since && !Number.isFinite(since)) throw new Error(`--since no es una fecha: ${options.since}`);
  if (options.until && !Number.isFinite(until)) throw new Error(`--until no es una fecha: ${options.until}`);
  return (t) => Number.isFinite(t) && (since === null || t >= since) && (until === null || t < until);
}

const round = (n, digits = 2) => Number(Number(n).toFixed(digits));
const pct = (part, whole) => (whole > 0 ? round((100 * part) / whole) : 0);

/**
 * Cache read under a compaction cap.
 *
 * Method: `tok` is cumulative per session ({ cr, cw, api, … }). Between two consecutive snapshots of a session,
 * mean context = (Δcr + Δcw) / Δapi. When it is above `cap`, the simulated context swings between `floor` and
 * `cap` (compaction drops it to the floor and it grows back), so its mean is (floor + cap) / 2 and the saving is
 * Δapi × (mean context − simulated mean). Intervals at or below the cap save nothing.
 *
 * Assumptions: the first snapshot of a session counts as an interval from zero, unless `since` cuts the window
 * (then the part before the window is unknown and that interval is dropped); an interval where a counter goes
 * back (transcript reset) or Δapi is 0 is skipped; the cost of the compaction call itself is not charged.
 * @param {string} eventsText events.jsonl
 * @param {{ cap: number, floor?: number, since?: string, until?: string }} options
 */
export function simContext(eventsText, options) {
  const cap = Number(options?.cap);
  if (!(cap > 0)) throw new Error("--cap <tokens> es obligatorio y mayor que 0");
  const floor = Math.min(Number(options.floor ?? 60000), cap);
  if (!(floor >= 0)) throw new Error("--floor tiene que ser un número mayor o igual a 0");
  const inWindow = windowOf(options);
  const fromZero = !options.since;

  const sessions = new Map();
  for (const e of parseJsonl(eventsText)) {
    const t = Date.parse(e.ts);
    const session = String(e.session || "");
    if (!session || !inWindow(t)) continue;
    const entry = sessions.get(session) || { agent: "", snaps: [] };
    if (e.agent) entry.agent = String(e.agent);
    const tok = e.tok;
    if (tok && Number.isFinite(Number(tok.cr)) && Number.isFinite(Number(tok.api))) {
      entry.snaps.push({ t, cr: Number(tok.cr), cw: Number(tok.cw) || 0, api: Number(tok.api) });
    }
    sessions.set(session, entry);
  }

  const total = { sessions: 0, intervals: 0, skipped_intervals: 0, api_calls: 0, api_calls_over_cap: 0, baseline_tokens: 0, baseline_cr: 0, saving_tokens: 0 };
  const byAgent = new Map();
  for (const { agent, snaps } of sessions.values()) {
    if (!snaps.length) continue;
    snaps.sort((a, b) => a.t - b.t);
    const name = agent || UNKNOWN_AGENT;
    const acc = byAgent.get(name) || { sessions: 0, api_calls: 0, api_calls_over_cap: 0, baseline_tokens: 0, saving_tokens: 0 };
    let used = false;
    let prev = fromZero ? { cr: 0, cw: 0, api: 0 } : null;
    for (const snap of snaps) {
      if (prev) {
        const dApi = snap.api - prev.api;
        const dCr = snap.cr - prev.cr;
        const dCw = snap.cw - prev.cw;
        if (dApi > 0 && dCr >= 0 && dCw >= 0) {
          const ctx = (dCr + dCw) / dApi;
          const over = ctx > cap;
          const saving = over ? dApi * (ctx - (floor + cap) / 2) : 0;
          used = true;
          total.intervals++;
          for (const target of [total, acc]) {
            target.api_calls += dApi;
            target.baseline_tokens += dCr + dCw;
            target.saving_tokens += saving;
            if (over) target.api_calls_over_cap += dApi;
          }
          total.baseline_cr += dCr;
        } else if (dApi !== 0 || dCr !== 0 || dCw !== 0) {
          total.skipped_intervals++;
        }
      }
      prev = snap;
    }
    if (used) {
      total.sessions++;
      acc.sessions++;
      byAgent.set(name, acc);
    }
  }

  const finish = (x) => ({
    ...x,
    saving_tokens: Math.round(x.saving_tokens),
    saving_pct: pct(x.saving_tokens, x.baseline_tokens),
    over_cap_pct: pct(x.api_calls_over_cap, x.api_calls),
  });
  const by_agent = {};
  for (const [name, acc] of [...byAgent.entries()].sort((a, b) => b[1].saving_tokens - a[1].saving_tokens)) by_agent[name] = finish(acc);
  return { cap, floor, ...finish(total), simulated_tokens: Math.round(total.baseline_tokens - total.saving_tokens), by_agent };
}

/** Nearest-rank percentile (the value at position ceil(p × n) of the sorted list); 0 for an empty list. */
export function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

/**
 * Gate queue simulation: replays the real arrivals (`ts`, in order) through `slots` slots.
 *
 * Model: FIFO; an arrival takes the slot that frees first; if it would wait more than `wait` seconds it leaves
 * without a turn after waiting exactly that (it never runs). A run lasts its real duration
 * (`total_ms − lock_wait_ms`) × `scale`; `deadline` (seconds, 0 = none) covers wait + run: a run that would pass
 * it is cut at the deadline and frees its slot then.
 *
 * Assumptions: the duration does not depend on concurrency, except for the optional `contention` factor, applied
 * to a run that starts while another slot is busy; real runs that never got a slot (`failed_stage: "lock"`) have
 * no duration of their own and take the median of the ones that ran; rows cut before the stages
 * (`failed_stage: "preflight:…"`) never queued and are left out; a real run cut by its deadline keeps the duration
 * it reached (its full duration is unknown, so it is underestimated); the real numbers are reported next to the
 * simulated ones as recorded, not re-simulated.
 * @param {string} runsText gate-runs.jsonl
 * @param {{ slots?: number, wait?: number, deadline?: number, scale?: number, contention?: number, since?: string, until?: string }} [options]
 */
export function simGate(runsText, options = {}) {
  const slots = Math.trunc(Number(options.slots ?? 2));
  const waitMs = Number(options.wait ?? 90) * 1000;
  const deadlineMs = Number(options.deadline ?? 560) * 1000;
  const scale = Number(options.scale ?? 1);
  const contention = Number(options.contention ?? 1);
  if (!(slots >= 1)) throw new Error("--slots tiene que ser un entero mayor o igual a 1");
  if (!(waitMs >= 0) || !(deadlineMs >= 0)) throw new Error("--wait y --deadline van en segundos, mayores o iguales a 0");
  if (!(scale > 0) || !(contention > 0)) throw new Error("--scale y --contention tienen que ser mayores que 0");
  const inWindow = windowOf(options);

  let preflight = 0;
  const rows = [];
  for (const r of parseJsonl(runsText)) {
    const t = Date.parse(r.ts);
    if (!inWindow(t)) continue;
    if (String(r.failed_stage || "").startsWith("preflight:")) {
      preflight++;
      continue;
    }
    const lockWait = Math.max(0, Number(r.lock_wait_ms) || 0);
    const noSlot = r.failed_stage === "lock" || r.exit_code === 75;
    rows.push({ t, lockWait, noSlot, deadline: r.exit_code === 124, duration: noSlot ? null : Math.max(0, (Number(r.total_ms) || 0) - lockWait) });
  }
  rows.sort((a, b) => a.t - b.t);
  const ranDurations = rows.filter((r) => r.duration !== null).map((r) => r.duration);
  const median = percentile(ranDurations, 0.5);
  const imputed = rows.filter((r) => r.duration === null).length;

  const free = new Array(slots).fill(-Infinity);
  const waits = [];
  const sim = { no_slot: 0, deadline: 0, contended: 0, wait_ms: 0, run_ms: 0 };
  for (const r of rows) {
    let slot = 0;
    for (let i = 1; i < slots; i++) if (free[i] < free[slot]) slot = i;
    const start = Math.max(r.t, free[slot]);
    const wait = start - r.t;
    if (wait > waitMs) {
      sim.no_slot++;
      sim.wait_ms += waitMs;
      waits.push(waitMs);
      continue;
    }
    const busyElsewhere = free.some((f, i) => i !== slot && f > start);
    let duration = (r.duration ?? median) * scale;
    if (busyElsewhere && contention !== 1) {
      duration *= contention;
      sim.contended++;
    }
    if (deadlineMs > 0 && wait + duration > deadlineMs) {
      duration = deadlineMs - wait;
      sim.deadline++;
    }
    free[slot] = start + duration;
    sim.wait_ms += wait;
    sim.run_ms += duration;
    waits.push(wait);
  }

  const realWaits = rows.map((r) => r.lockWait);
  return {
    params: { slots, wait_s: waitMs / 1000, deadline_s: deadlineMs / 1000, scale, contention },
    runs: rows.length,
    excluded_preflight: preflight,
    imputed_durations: imputed,
    median_duration_ms: Math.round(median),
    simulated: {
      no_slot: sim.no_slot,
      deadline: sim.deadline,
      completed: rows.length - sim.no_slot - sim.deadline,
      contended: sim.contended,
      wait_p50_ms: Math.round(percentile(waits, 0.5)),
      wait_p90_ms: Math.round(percentile(waits, 0.9)),
      wait_ms: Math.round(sim.wait_ms),
      run_ms: Math.round(sim.run_ms),
      total_ms: Math.round(sim.wait_ms + sim.run_ms),
    },
    real: {
      no_slot: rows.filter((r) => r.noSlot).length,
      deadline: rows.filter((r) => r.deadline).length,
      wait_p50_ms: Math.round(percentile(realWaits, 0.5)),
      wait_p90_ms: Math.round(percentile(realWaits, 0.9)),
      wait_ms: Math.round(realWaits.reduce((a, b) => a + b, 0)),
      run_ms: Math.round(ranDurations.reduce((a, b) => a + b, 0)),
      total_ms: Math.round(realWaits.reduce((a, b) => a + b, 0) + ranDurations.reduce((a, b) => a + b, 0)),
    },
  };
}

// Adaptive quality (GOZS-1688). The glass is drawn at full resolution until the machine shows,
// by the frames it actually delivers, that it cannot keep up: then the canvases are drawn at a
// lower resolution, one step at a time. Nothing is guessed from the user agent.
//
// Only frames the engine's loop runs back to back are measured (a loop that rests and wakes
// again measures nothing across the gap). The decision uses the median interval of a window,
// so one hitch never degrades the glass, and it has hysteresis: it drops below ~40 fps, it only
// climbs back above ~55 fps over a longer window, and a level that had to be left again soon
// after climbing back to it is not tried again.

/** Resolution factor over `devicePixelRatio`, per level. Level 0 is the glass as designed. */
export const QUALITY_SCALES = [1, 0.8, 0.6] as const

export type QualityTuning = {
  /** Median frame interval (ms) above which a level is dropped (~40 fps). */
  slowMs: number
  /** Median frame interval (ms) under which a level is regained (~55 fps). */
  fastMs: number
  /** Frames measured before dropping a level. */
  dropWindow: number
  /** Frames measured before regaining a level (longer: climbing back is cautious). */
  climbWindow: number
  /** Frames ignored after a change (the canvases are resized on the next frame). */
  settle: number
  /** A drop this many frames after climbing back locks the lower level for the session. */
  relapseWithin: number
  /** Intervals longer than this (ms) are gaps (a hidden tab, a debugger), not frames. */
  gapMs: number
}

export const DEFAULT_TUNING: QualityTuning = {
  slowMs: 25,
  fastMs: 18,
  dropWindow: 45,
  climbWindow: 180,
  settle: 30,
  relapseWithin: 600,
  gapMs: 500,
}

export type QualityGovernor = {
  /** Current level (index into QUALITY_SCALES). */
  readonly level: number
  /** Resolution factor for the current level. */
  readonly scale: number
  /** Records the interval between two consecutive frames (ms). True when the level changed. */
  sample: (intervalMs: number) => boolean
  /** Forgets the frames measured so far (the loop rested, the tab was hidden). */
  reset: () => void
}

const median = (values: number[]): number => {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  const hi = sorted[mid] ?? 0
  return sorted.length % 2 ? hi : ((sorted[mid - 1] ?? hi) + hi) / 2
}

export function createQualityGovernor(tuning: Partial<QualityTuning> = {}): QualityGovernor {
  const t = { ...DEFAULT_TUNING, ...tuning }
  const most = QUALITY_SCALES.length - 1
  let level = 0
  /** Lowest level the glass may climb back to (raised when a level relapses). */
  let floor = 0
  let samples: number[] = []
  let skip = 0
  /** Frames measured since the last climb (-1 = no climb pending). */
  let sinceClimb = -1

  const change = (next: number) => {
    level = next
    samples = []
    skip = t.settle
  }

  return {
    get level() {
      return level
    },
    get scale() {
      return QUALITY_SCALES[level] ?? 1
    },
    sample(intervalMs) {
      if (!(intervalMs > 0) || intervalMs > t.gapMs) return false
      if (sinceClimb >= 0) sinceClimb++
      if (skip > 0) {
        skip--
        return false
      }
      samples.push(intervalMs)
      if (samples.length > t.climbWindow) samples.shift()
      const recent = samples.length >= t.dropWindow ? median(samples.slice(-t.dropWindow)) : null
      if (recent !== null && recent > t.slowMs && level < most) {
        // Dropped soon after climbing back: the level above does not hold, it is not tried again.
        if (sinceClimb >= 0 && sinceClimb <= t.relapseWithin) floor = Math.max(floor, level + 1)
        sinceClimb = -1
        change(level + 1)
        return true
      }
      if (level > floor && samples.length >= t.climbWindow && median(samples) < t.fastMs) {
        sinceClimb = 0
        change(level - 1)
        return true
      }
      return false
    },
    reset() {
      samples = []
    },
  }
}

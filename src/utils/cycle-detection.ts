/**
 * Cycle segmentation from the video itself, with no model and no service.
 *
 * The idea: an operator repeating a cycle produces a repeating motion pattern. Take a cheap
 * per-frame motion signal (how much the picture changed from one frame to the next), and the
 * signal repeats once per cycle. Its period is the cycle time, and the moment of least motion in
 * each period is the hand back at the start, which is where a cycle boundary belongs.
 *
 * Everything here is a pure function over numbers, so it can be tested against a signal whose
 * period is known exactly. Nothing is inferred from a part number or a guess: if the signal has no
 * clear period, the detector says so instead of inventing one.
 */

/** The motion signal: how much the picture changed between consecutive frames, in 0..1. */
export interface MotionSignal {
  /** One value per sampled frame interval; values[0] is the change from frame 0 to frame 1. */
  values: number[];
  /** How many frames a second the video was sampled at. */
  fps: number;
  /** The wall-clock time of the first sampled frame, in seconds. */
  startSec: number;
}

export interface PeriodResult {
  /** The detected cycle period, in seconds. */
  periodSec: number;
  /** How well the signal repeats at that period: 1 is a perfect repeat, 0 is none. */
  correlation: number;
  /** True when the repeat is strong enough to trust without the engineer checking it. */
  confident: boolean;
  /** The period's value for every lag searched, so the screen can show the choice it made. */
  curve: { lagSec: number; correlation: number }[];
}

export interface CycleBoundary {
  /** Seconds from the start of the video. */
  atSec: number;
  /** How much motion there was at that instant, 0..1. The lowest point in the cycle. */
  motion: number;
}

export interface CycleStats {
  count: number;
  averageSec: number;
  minSec: number;
  maxSec: number;
  /** Standard deviation of the cycle times, in seconds: the spread the engineer can see. */
  spreadSec: number;
  /** Largest minus smallest: the range, which is what a rhythm chart shows at a glance. */
  rangeSec: number;
}

export interface Segmentation {
  periodSec: number;
  correlation: number;
  confident: boolean;
  boundaries: CycleBoundary[];
  /** One entry per complete cycle, in seconds. */
  cycles: number[];
  stats: CycleStats | null;
}

/** Motion below this is treated as a still picture, so a paused video cannot produce a cycle. */
export const MIN_MOTION = 0.0015;
/** A cycle shorter than this is a hand tremor, not a work cycle. */
export const MIN_PERIOD_SEC = 0.8;
/** A cycle longer than this is not a repeating operation. */
export const MAX_PERIOD_SEC = 120;
/** Below this the repeat is too weak to claim without the engineer looking at it. */
export const CONFIDENT_CORRELATION = 0.35;

export const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Mean absolute difference between two greyscale frames, scaled to 0..1.
 * Both frames are the same size; a different size is a caller error and returns 0.
 */
export function frameDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) total += Math.abs(a[i] - b[i]);
  return total / n / 255;
}

/** The motion signal from a sequence of greyscale frames. */
export function motionSignalFromFrames(frames: ArrayLike<number>[], fps: number, startSec = 0): MotionSignal {
  const values: number[] = [];
  for (let i = 1; i < frames.length; i++) values.push(frameDifference(frames[i - 1], frames[i]));
  return { values, fps: fps > 0 ? fps : 1, startSec };
}

/** Mean of the signal, used to centre it before correlating. */
function mean(values: number[]): number {
  if (!values.length) return 0;
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

/**
 * Pearson correlation between the signal and itself shifted by `lag` frames.
 * Centred on each overlap's own mean, so a slow drift in lighting does not look like a cycle.
 */
export function autocorrelation(values: number[], lag: number): number {
  const n = values.length;
  if (lag <= 0 || lag >= n - 1) return 0;
  const left = values.slice(0, n - lag);
  const right = values.slice(lag);
  const leftMean = mean(left);
  const rightMean = mean(right);
  let covariance = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let i = 0; i < left.length; i++) {
    const a = left[i] - leftMean;
    const b = right[i] - rightMean;
    covariance += a * b;
    leftVariance += a * a;
    rightVariance += b * b;
  }
  const denominator = Math.sqrt(leftVariance * rightVariance);
  return denominator > 0 ? covariance / denominator : 0;
}

/**
 * The dominant period of the motion signal.
 *
 * Autocorrelation says how well the signal repeats at each lag. The first strong peak is the cycle;
 * a later peak is a multiple of it, so the search prefers the shortest lag that comes within
 * HARMONIC_TOLERANCE of the best correlation. That is what stops a two-cycle lag being reported as
 * the cycle. A period needs at least two full cycles in the clip to be worth reporting at all.
 */
export const HARMONIC_TOLERANCE = 0.85;

export function detectPeriod(signal: MotionSignal, options: { minSec?: number; maxSec?: number } = {}): PeriodResult | null {
  const { values, fps } = signal;
  if (values.length < 4 || mean(values) < MIN_MOTION) return null;
  const minSec = options.minSec ?? MIN_PERIOD_SEC;
  const maxSec = options.maxSec ?? MAX_PERIOD_SEC;
  const minLag = Math.max(1, Math.round(minSec * fps));
  const maxLag = Math.min(Math.floor((values.length - 1) / 2), Math.round(maxSec * fps));
  if (maxLag <= minLag) return null;

  const curve: { lagSec: number; correlation: number }[] = [];
  let best = { lag: 0, correlation: -Infinity };
  for (let lag = minLag; lag <= maxLag; lag++) {
    const correlation = autocorrelation(values, lag);
    curve.push({ lagSec: round2(lag / fps), correlation: round2(correlation) });
    if (correlation > best.correlation) best = { lag, correlation };
  }
  if (!best.lag || best.correlation <= 0) return null;

  // The shortest lag that is nearly as good as the best one is the cycle, not a multiple of it.
  let chosen = best.lag;
  for (let lag = minLag; lag <= best.lag; lag++) {
    if (autocorrelation(values, lag) >= best.correlation * HARMONIC_TOLERANCE) { chosen = lag; break; }
  }

  // A single frame of resolution is coarse for a 2.4 s cycle sampled at 8 fps, so the peak is
  // refined by fitting a parabola through the chosen lag and its two neighbours.
  const refined = refinePeak(values, chosen);
  const periodSec = round2(refined / fps);
  const correlation = round2(autocorrelation(values, chosen));
  return {
    periodSec,
    correlation,
    confident: correlation >= CONFIDENT_CORRELATION,
    curve,
  };
}

/** Sub-frame peak position from the three points around a lag, when they form a peak. */
function refinePeak(values: number[], lag: number): number {
  if (lag <= 1 || lag >= values.length - 2) return lag;
  const left = autocorrelation(values, lag - 1);
  const middle = autocorrelation(values, lag);
  const right = autocorrelation(values, lag + 1);
  const denominator = left - 2 * middle + right;
  if (!Number.isFinite(denominator) || denominator === 0) return lag;
  const offset = (0.5 * (left - right)) / denominator;
  return Math.abs(offset) <= 0.5 ? lag + offset : lag;
}

/** A light smoothing pass, so one noisy frame cannot move a boundary. */
export function smooth(values: number[], window = 3): number[] {
  if (window <= 1) return [...values];
  const half = Math.floor(window / 2);
  return values.map((_, index) => {
    let total = 0;
    let count = 0;
    for (let i = index - half; i <= index + half; i++) {
      if (i < 0 || i >= values.length) continue;
      total += values[i];
      count += 1;
    }
    return count ? total / count : 0;
  });
}

/**
 * Cycle boundaries: where the motion drops into the quiet moment of each cycle.
 *
 * The detector does not snap to the single lowest frame, because in a real pause the signal is flat
 * and the lowest frame wanders: that alone made cycle times vary by a second on a perfectly regular
 * test clip. Instead a boundary is the start of a sustained dip, a run of frames below a fraction of
 * the cycle's motion range. That is the moment the hand arrives back at the start and the work
 * pauses, which is where a cycle boundary belongs, and it is stable from cycle to cycle.
 *
 * `periodSec` sets the minimum spacing between boundaries and the minimum length of a dip; the
 * engineer's nudge therefore changes how strictly the dips are separated.
 */
export function cycleBoundaries(
  signal: MotionSignal,
  periodSec: number,
  options: { windowFraction?: number; thresholdFraction?: number } = {},
): CycleBoundary[] {
  const { values, fps, startSec } = signal;
  if (periodSec <= 0 || values.length < 4) return [];
  const smoothed = smooth(values, 3);
  const periodFrames = periodSec * fps;
  const highest = Math.max(...smoothed);
  const lowest = Math.min(...smoothed);
  if (highest - lowest < MIN_MOTION) return [];
  const threshold = lowest + (options.thresholdFraction ?? 0.3) * (highest - lowest);
  const minRun = Math.max(2, Math.round(periodFrames * 0.06));
  const minSpacing = Math.max(1, Math.round(periodFrames * 0.7));

  // Every sustained dip, taken at the frame where the motion comes back: that is the moment the
  // operator starts the next cycle. Taking the start of the dip instead would blend two neighbouring
  // cycles together (a 2.4 s cycle followed by a 2.9 s one would read as 2.7 s both times).
  const starts: number[] = [];
  let runStart: number | null = null;
  let runLow = 0;
  for (let i = 0; i < smoothed.length; i++) {
    if (smoothed[i] <= threshold) {
      if (runStart === null) { runStart = i; runLow = smoothed[i]; }
      else runLow = Math.min(runLow, smoothed[i]);
    } else if (runStart !== null) {
      if (i - runStart >= minRun) starts.push(i);
      runStart = null;
    }
  }

  // Two dips closer than half a cycle are one pause, not two cycles.
  const depthAt = (index: number) => {
    const from = Math.max(0, index - Math.round(minRun));
    let low = smoothed[index];
    for (let i = from; i <= index; i++) low = Math.min(low, smoothed[i]);
    return low;
  };

  const kept: number[] = [];
  for (const index of starts) {
    if (!kept.length || index - kept[kept.length - 1] >= minSpacing) kept.push(index);
    else {
      // Keep whichever dip is deeper, so a shoulder before the real pause does not win.
      const previous = kept[kept.length - 1];
      if (depthAt(index) < depthAt(previous)) kept[kept.length - 1] = index;
    }
  }

  if (kept.length >= 2) {
    return kept.map((index) => ({ atSec: round2(startSec + index / fps), motion: round2(depthAt(index)) }));
  }

  // No usable pause: fall back to the expected grid, anchored on the quietest frame, so the engineer
  // still gets boundaries to nudge instead of an empty screen.
  const anchor = smoothed.indexOf(lowest);
  const grid: CycleBoundary[] = [];
  for (let k = 0; ; k++) {
    const index = Math.round(anchor + k * periodFrames);
    if (index >= smoothed.length) break;
    grid.push({ atSec: round2(startSec + index / fps), motion: round2(smoothed[index]) });
  }
  return grid;
}

/** Cycle times from the boundaries, and the numbers the screen shows next to them. */
export function cyclesFromBoundaries(boundaries: CycleBoundary[]): { cycles: number[]; stats: CycleStats | null } {
  const cycles: number[] = [];
  for (let i = 1; i < boundaries.length; i++) {
    const duration = round2(boundaries[i].atSec - boundaries[i - 1].atSec);
    if (duration > 0) cycles.push(duration);
  }
  if (!cycles.length) return { cycles, stats: null };
  const total = cycles.reduce((sum, value) => sum + value, 0);
  const average = total / cycles.length;
  const variance = cycles.reduce((sum, value) => sum + (value - average) ** 2, 0) / cycles.length;
  const min = Math.min(...cycles);
  const max = Math.max(...cycles);
  return {
    cycles,
    stats: {
      count: cycles.length,
      averageSec: round2(average),
      minSec: round2(min),
      maxSec: round2(max),
      spreadSec: round2(Math.sqrt(variance)),
      rangeSec: round2(max - min),
    },
  };
}

/** The whole pipeline: signal in, period, boundaries, cycle times and their spread out. */
export function segmentCycles(
  signal: MotionSignal,
  options: { periodSec?: number; minSec?: number; maxSec?: number } = {},
): Segmentation | null {
  const detected = detectPeriod(signal, options);
  const periodSec = options.periodSec && options.periodSec > 0 ? options.periodSec : detected?.periodSec ?? 0;
  if (!periodSec) return null;
  const boundaries = cycleBoundaries(signal, periodSec);
  const { cycles, stats } = cyclesFromBoundaries(boundaries);
  return {
    periodSec: round2(periodSec),
    correlation: detected?.correlation ?? 0,
    confident: detected?.confident ?? false,
    boundaries,
    cycles,
    stats,
  };
}

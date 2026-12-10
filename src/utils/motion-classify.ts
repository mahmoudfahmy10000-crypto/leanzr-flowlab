/**
 * Classify a tracked wrist path into the basic motion library.
 *
 * This is arithmetic on the wrist signal, not a model: every threshold below is named and adjustable
 * in one place, and every segment comes out with a label and a confidence. A segment that does not
 * clearly match a motion is labelled "حركة غير واضحة" and keeps its time; nothing is ever invented
 * to fill a gap. The classifier refuses to run at all when the tracking gate has not passed.
 */

export type MotionKey = 'reach' | 'move' | 'grasp' | 'release' | 'turn' | 'inspect' | 'unclear';

export const MOTION_LABELS: Record<MotionKey, string> = {
  reach: 'تمد إيد',
  move: 'تحرك',
  grasp: 'تقبض',
  release: 'تسيب',
  turn: 'تلف',
  inspect: 'تفحص',
  unclear: 'حركة غير واضحة',
};

export interface MotionThresholds {
  /** A travel shorter than this (fraction of frame width) is a hold, not a movement. */
  holdMaxTravel: number;
  /** A travel at least this long counts as a real movement. */
  minTravel: number;
  /** Speed at or below this (frame widths per second) counts as standing still. */
  pauseSpeed: number;
  /** Small displacement over a long window is an inspect. */
  inspectMaxTravel: number;
  inspectMinSeconds: number;
  /** Arc test for a turn: how much of a circle, and how steady the radius has to be. */
  arcMinSweepDeg: number;
  arcMaxRadiusVariation: number;
  /** A turn's radius has to be a real arc around a centre, not a jitter around a point. */
  arcMinRadius: number;
  /** Speed at the start or end of a travel counts as rest when it is this share of its own peak. */
  restSpeedRatio: number;
  /** Below this confidence the segment is labelled unclear instead of guessed. */
  confidenceFloor: number;
  /** The gate: share of frames whose wrist was stable, and the shortest usable run. */
  minStableShare: number;
  minStableRunSec: number;
}

export const DEFAULT_MOTION_THRESHOLDS: MotionThresholds = {
  holdMaxTravel: 0.012,
  minTravel: 0.04,
  pauseSpeed: 0.06,
  inspectMaxTravel: 0.06,
  inspectMinSeconds: 0.8,
  arcMinSweepDeg: 60,
  arcMaxRadiusVariation: 0.35,
  arcMinRadius: 0.02,
  restSpeedRatio: 0.35,
  confidenceFloor: 0.5,
  minStableShare: 0.6,
  minStableRunSec: 1,
};

export interface WristSample {
  /** Seconds from the start of the video. */
  t: number;
  /** Wrist position in fractions of the frame width and height. */
  x: number;
  y: number;
  /** True when this frame passed the stability test (no jump over the jump fraction). */
  stable: boolean;
}

export interface MotionSegment {
  startSec: number;
  endSec: number;
}

export interface ClassifiedSegment extends MotionSegment {
  key: MotionKey;
  label: string;
  confidence: number;
  /** Why it got this label, in the order the checks ran. */
  reason: string;
}

export type MotionClassification =
  | { ran: false; reason: 'weak_tracking' | 'too_few_samples'; stableShare: number; longestStableRunSec: number }
  | { ran: true; stableShare: number; longestStableRunSec: number; segments: ClassifiedSegment[] };

const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(bx - ax, by - ay);
const round2 = (value: number) => Math.round(value * 100) / 100;

function stableRuns(samples: WristSample[]): { share: number; longestSec: number } {
  let longest = 0;
  let runStart: number | null = null;
  let lastStableT = 0;
  for (const sample of samples) {
    if (sample.stable) {
      if (runStart === null) runStart = sample.t;
      lastStableT = sample.t;
      longest = Math.max(longest, lastStableT - runStart);
    } else {
      runStart = null;
    }
  }
  const share = samples.length ? samples.filter((s) => s.stable).length / samples.length : 0;
  return { share: round2(share), longestSec: round2(longest) };
}

/** Circle through three points: a turn is an arc around a real centre, not around the path's centroid. */
function fitCircle(
  a: { x: number; y: number },
  b: { x: number; y: number },
  c: { x: number; y: number },
): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-9) return null;
  const aSq = a.x * a.x + a.y * a.y;
  const bSq = b.x * b.x + b.y * b.y;
  const cSq = c.x * c.x + c.y * c.y;
  const cx = (aSq * (b.y - c.y) + bSq * (c.y - a.y) + cSq * (a.y - b.y)) / d;
  const cy = (aSq * (c.x - b.x) + bSq * (a.x - c.x) + cSq * (b.x - a.x)) / d;
  return { cx, cy, r: dist(cx, cy, a.x, a.y) };
}

/** Sweep and radius steadiness of the path around the circle fitted through its ends and middle. */
function arcShape(points: Array<{ x: number; y: number }>): { sweepDeg: number; radiusVariation: number; meanRadius: number } {
  if (points.length < 3) return { sweepDeg: 0, radiusVariation: 1, meanRadius: 0 };
  const circle = fitCircle(points[0], points[Math.floor(points.length / 2)], points[points.length - 1]);
  if (!circle) return { sweepDeg: 0, radiusVariation: 1, meanRadius: 0 };
  const { cx, cy } = circle;
  const radii = points.map((p) => dist(cx, cy, p.x, p.y));
  const meanRadius = radii.reduce((a, b) => a + b, 0) / radii.length;
  if (meanRadius < 1e-6) return { sweepDeg: 0, radiusVariation: 1, meanRadius: 0 };
  const variance = radii.reduce((sum, r) => sum + (r - meanRadius) ** 2, 0) / radii.length;
  const radiusVariation = Math.sqrt(variance) / meanRadius;

  let sweep = 0;
  for (let i = 1; i < points.length; i++) {
    const a1 = Math.atan2(points[i - 1].y - cy, points[i - 1].x - cx);
    const a2 = Math.atan2(points[i].y - cy, points[i].x - cx);
    let delta = a2 - a1;
    while (delta > Math.PI) delta -= 2 * Math.PI;
    while (delta < -Math.PI) delta += 2 * Math.PI;
    sweep += Math.abs(delta);
  }
  return { sweepDeg: (sweep * 180) / Math.PI, radiusVariation: round2(radiusVariation), meanRadius: round2(meanRadius) };
}

export function classifyMotion(
  samples: WristSample[],
  segments: MotionSegment[],
  thresholds: MotionThresholds = DEFAULT_MOTION_THRESHOLDS,
): MotionClassification {
  const runs = stableRuns(samples);
  if (samples.length < 4) {
    return { ran: false, reason: 'too_few_samples', stableShare: runs.share, longestStableRunSec: runs.longestSec };
  }
  // The gate comes first: a classifier fed an unstable wrist path would be describing noise.
  if (runs.share < thresholds.minStableShare || runs.longestSec < thresholds.minStableRunSec) {
    return { ran: false, reason: 'weak_tracking', stableShare: runs.share, longestStableRunSec: runs.longestSec };
  }

  const features = segments.map((segment) => {
    const inside = samples.filter((s) => s.t >= segment.startSec && s.t <= segment.endSec);
    let travel = 0;
    const speeds: number[] = [];
    for (let i = 1; i < inside.length; i++) {
      const step = dist(inside[i - 1].x, inside[i - 1].y, inside[i].x, inside[i].y);
      const dt = inside[i].t - inside[i - 1].t;
      travel += step;
      if (dt > 0) speeds.push(step / dt);
    }
    const first = inside[0];
    const last = inside[inside.length - 1];
    const net = first && last ? dist(first.x, first.y, last.x, last.y) : 0;
    const startSpeed = speeds.length ? (speeds[0] + (speeds[1] ?? speeds[0])) / 2 : 0;
    const endSpeed = speeds.length ? (speeds[speeds.length - 1] + (speeds[speeds.length - 2] ?? speeds[speeds.length - 1])) / 2 : 0;
    const peakSpeed = speeds.length ? Math.max(...speeds) : 0;
    return {
      segment,
      inside,
      travel: round2(travel),
      net: round2(net),
      startSpeed: round2(startSpeed),
      endSpeed: round2(endSpeed),
      peakSpeed: round2(peakSpeed),
      duration: round2(segment.endSec - segment.startSec),
      arc: arcShape(inside),
      enough: inside.length >= 3,
    };
  });

  const classified: ClassifiedSegment[] = features.map((feature, index) => {
    const base = { startSec: feature.segment.startSec, endSec: feature.segment.endSec };
    const unclear = (reason: string, confidence: number): ClassifiedSegment => ({
      ...base,
      key: 'unclear',
      label: MOTION_LABELS.unclear,
      confidence: round2(confidence),
      reason,
    });

    if (!feature.enough) return unclear('أقل من ٣ إطارات متتبعة داخل العنصر', 0);

    // A turn: an arc around a centre, sweeping a real angle.
    if (
      feature.arc.sweepDeg >= thresholds.arcMinSweepDeg
      && feature.arc.radiusVariation <= thresholds.arcMaxRadiusVariation
      && feature.arc.meanRadius >= thresholds.arcMinRadius
      && feature.travel >= thresholds.minTravel
    ) {
      const margin = Math.min(1, feature.arc.sweepDeg / (thresholds.arcMinSweepDeg * 2));
      return { ...base, key: 'turn', label: MOTION_LABELS.turn, confidence: round2(0.6 + 0.4 * margin), reason: `قوس ${Math.round(feature.arc.sweepDeg)}° ونصف قطر ثابت` };
    }

    // A hold: barely moves. Grasp or release depends on what surrounds it, so classify the pair.
    if (feature.travel <= thresholds.holdMaxTravel) {
      const next = features[index + 1];
      const previous = features[index - 1];
      const followedByTravel = Boolean(next && next.travel >= thresholds.minTravel);
      const precededByTravel = Boolean(previous && previous.travel >= thresholds.minTravel);
      if (followedByTravel && !precededByTravel) {
        return { ...base, key: 'grasp', label: MOTION_LABELS.grasp, confidence: 0.65, reason: 'وقفة قبلها حركة وتليها حركة: تقبض في أول الوقفة' };
      }
      if (precededByTravel && !followedByTravel) {
        return { ...base, key: 'release', label: MOTION_LABELS.release, confidence: 0.65, reason: 'وقفة بعد حركة ولا حركة بعدها: تسييب' };
      }
      if (precededByTravel && followedByTravel) {
        // A hold between two travels: the hand closes on arrival, so it is a grasp followed by a carry.
        return { ...base, key: 'grasp', label: MOTION_LABELS.grasp, confidence: 0.55, reason: 'وقفة بين حركتين: تقبض مع وصول اليد' };
      }
      return unclear('وقفة بدون حركة قبلها أو بعدها', 0.4);
    }

    // Sustained small displacement: looking at something rather than moving it.
    if (feature.travel <= thresholds.inspectMaxTravel && feature.duration >= thresholds.inspectMinSeconds) {
      return { ...base, key: 'inspect', label: MOTION_LABELS.inspect, confidence: 0.6, reason: 'إزاحة صغيرة على مدة طويلة' };
    }

    if (feature.net >= thresholds.minTravel) {
      // Rest is measured against the element's own peak speed, so a slow travel and a fast one are
      // read the same way instead of the threshold deciding the answer.
      const restCeiling = Math.max(thresholds.pauseSpeed, thresholds.restSpeedRatio * feature.peakSpeed);
      const startsAtRest = feature.startSpeed <= restCeiling;
      const endsAtRest = feature.endSpeed <= restCeiling;
      if (startsAtRest && endsAtRest) {
        return { ...base, key: 'reach', label: MOTION_LABELS.reach, confidence: 0.8, reason: 'اليد تبدأ ساكنة وتقف في الآخر' };
      }
      if (startsAtRest && !endsAtRest) {
        return { ...base, key: 'move', label: MOTION_LABELS.move, confidence: 0.75, reason: 'اليد بتوصل وهي لسه ماشية: تحرك محمّل' };
      }
      if (!startsAtRest) {
        return { ...base, key: 'move', label: MOTION_LABELS.move, confidence: 0.7, reason: 'اليد ماشية من أول العنصر' };
      }
    }

    return unclear('الإشارة مش واضحة كفاية لنوع حركة واحد', 0.45);
  });

  // Below the floor the label is dropped, but the segment and its time stay.
  const gated = classified.map((item) =>
    item.key !== 'unclear' && item.confidence < thresholds.confidenceFloor
      ? { ...item, key: 'unclear' as MotionKey, label: MOTION_LABELS.unclear, reason: `${item.reason} (ثقة ${item.confidence} تحت الحد)` }
      : item,
  );

  return { ran: true, stableShare: runs.share, longestStableRunSec: runs.longestSec, segments: gated };
}

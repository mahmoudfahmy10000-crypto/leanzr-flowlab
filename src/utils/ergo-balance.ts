/**
 * Ergonomic Risk Assessment (REBA-aligned rapid scorer) & 2-Hour Job Rotation Matrix.
 * Closes the AVIX Ergo Balance gap by mapping station strain scores to low/medium/high
 * and generating shift rotation schedules that prevent back-to-back high-strain blocks.
 */
import type { ErgonomicRating } from '../types/flowlab.ts';

export interface StationErgoInput {
  stationId: string;
  stationCode: string;
  stationName: string;
  /** Trunk flexion/twist: 1 (upright) .. 4 (severe bend/twist) */
  trunk: number;
  /** Neck & shoulder elevation: 1 (neutral) .. 3 (overhead/awkward) */
  arms: number;
  /** Load/force handled: 0 (<5kg), 1 (5-10kg), 2 (>10kg), 3 (shock/heavy) */
  load: number;
  /** Repetition / static hold penalty: 0 (low), 1 (high rep >4/min), 2 (static + high rep) */
  repetition: number;
}

export interface StationErgoScore {
  stationId: string;
  stationCode: string;
  stationName: string;
  score: number;
  rating: ErgonomicRating;
  actionLevelAr: string;
}

export interface RotationSlot {
  slotIndex: number;
  windowLabel: string;
  assignments: Array<{
    operatorLabel: string;
    stationId: string;
    stationCode: string;
    rating: ErgonomicRating;
  }>;
}

export interface RotationPlan {
  slots: RotationSlot[];
  maxConsecutiveHighStrain: number;
  balanced: boolean;
  summaryAr: string;
}

export function scoreStationErgo(input: StationErgoInput): StationErgoScore {
  const trunk = Math.max(1, Math.min(4, Math.round(input.trunk)));
  const arms = Math.max(1, Math.min(3, Math.round(input.arms)));
  const load = Math.max(0, Math.min(3, Math.round(input.load)));
  const repetition = Math.max(0, Math.min(2, Math.round(input.repetition)));

  // Weighted rapid REBA-aligned composite score (range 1..15)
  const raw = trunk * 2 + arms * 1.5 + load * 1.5 + repetition * 1.5 - 2;
  const score = Math.max(1, Math.min(15, Math.round(raw)));

  let rating: ErgonomicRating = 'low';
  let actionLevelAr = 'آمن — لا يلزم تدوير إجباري';
  if (score >= 8) {
    rating = 'high';
    actionLevelAr = 'إجهاد عالٍ — يلزم تدوير كل ساعتين وتحسين هندسي';
  } else if (score >= 4) {
    rating = 'moderate';
    actionLevelAr = 'إجهاد متوسط — يفضل التدوير ومراجعة الوضعية';
  }

  return {
    stationId: input.stationId,
    stationCode: input.stationCode,
    stationName: input.stationName,
    score,
    rating,
    actionLevelAr,
  };
}

const DEFAULT_WINDOWS = [
  'الساعة 1–2 (بداية الوردية)',
  'الساعة 3–4 (قبل الراحة)',
  'الساعة 5–6 (بعد الراحة)',
  'الساعة 7–8 (نهاية الوردية)',
];

/**
 * Generates a 4-slot (2h each) rotation schedule across stations.
 * Orders stations by alternating high-strain and low-strain seats so rotating
 * operators by +1 seat per slot minimizes consecutive high-strain exposure.
 */
export function buildErgoRotationPlan(
  scoredStations: StationErgoScore[],
  operatorNames?: string[],
): RotationPlan {
  if (scoredStations.length === 0) {
    return { slots: [], maxConsecutiveHighStrain: 0, balanced: true, summaryAr: 'لا توجد محطات.' };
  }

  const sortedDesc = [...scoredStations].sort((a, b) => b.score - a.score);
  // Interleave hardest and easiest stations: [hardest, easiest, 2nd hardest, 2nd easiest, ...]
  const ring: StationErgoScore[] = [];
  let left = 0;
  let right = sortedDesc.length - 1;
  while (left <= right) {
    ring.push(sortedDesc[left]);
    if (left !== right) ring.push(sortedDesc[right]);
    left++;
    right--;
  }

  const n = ring.length;
  const operators = Array.from({ length: n }, (_, idx) =>
    operatorNames?.[idx]?.trim() || `مشغّل ${idx + 1}`,
  );

  const slots: RotationSlot[] = DEFAULT_WINDOWS.map((windowLabel, slotIndex) => ({
    slotIndex,
    windowLabel,
    assignments: operators.map((operatorLabel, opIdx) => {
      const station = ring[(opIdx + slotIndex) % n];
      return {
        operatorLabel,
        stationId: station.stationId,
        stationCode: station.stationCode,
        rating: station.rating,
      };
    }),
  }));

  // Audit max consecutive high-strain slots for any operator
  let maxConsecutiveHighStrain = 0;
  for (let opIdx = 0; opIdx < n; opIdx++) {
    let run = 0;
    for (const slot of slots) {
      if (slot.assignments[opIdx].rating === 'high') {
        run++;
        if (run > maxConsecutiveHighStrain) maxConsecutiveHighStrain = run;
      } else {
        run = 0;
      }
    }
  }

  const highCount = scoredStations.filter((s) => s.rating === 'high').length;
  const balanced = maxConsecutiveHighStrain <= 1;
  const summaryAr = highCount === 0
    ? 'جميع المحطات ضمن الحد الآمن أو المتوسط.'
    : balanced
      ? `تم توزيع ${highCount} محطة عالية الإجهاد بحيث لا يعمل أي مشغّل فترتين متتاليتين عليها.`
      : `تحذير: عدد المحطات عالية الإجهاد (${highCount} من ${n}) يتجاوز نصف الخط؛ يلزم تحسين هندسي لتقليل الإجهاد.`;

  return { slots, maxConsecutiveHighStrain, balanced, summaryAr };
}

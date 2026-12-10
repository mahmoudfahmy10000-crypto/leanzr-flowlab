/**
 * A motion-time library: standard times built from basic motions instead of a stopwatch.
 *
 * The idea is the one MTM and MOST are built on. Their tables are licensed systems, so nothing here
 * is copied from them. What this file ships is a small reference table with a stated source for
 * every number, and every element can be replaced by the plant's own measured studies.
 *
 * Two kinds of number:
 *  - a transport motion (reach, move, walk) scales with distance, so its cost is a fixed part plus a
 *    cost per centimetre;
 *  - an event (grasp, release, turn, inspect, position, press) is a fixed cost.
 * Load adds a cost per kilogram on the motions that carry something. Precision and control are added
 * on top, because positioning and guiding are separate effort from moving.
 *
 * Where a free, lawfully usable published element time covers a motion, that is the number here and
 * the screen names the element code so anyone can check it in the source. Where nothing free covers
 * the motion, the number is a physical-relationship assumption and says so. The screen never shows a
 * seeded number without its source.
 *
 * The four sources a seeded number can carry:
 *  - dod-5010: an element time from DoD 5010.15.1-M, Standardization of Work Measurement, in TMU
 *    (1 TMU = 0.036 s). A US Government work in the public domain (17 USC 105), so it can be quoted
 *    and used without a licence. The element code and its TMU value travel with the number;
 *  - walking-speed: a physical assumption, an adult walking at about 1.4 m/s;
 *  - hand-speed: a physical assumption, an unloaded hand at about 1 m/s, slower under load;
 *  - assumption: a starting value for a fixed event, to be replaced by the plant's own studies.
 */
import { TMU_TO_SECONDS, applyAllowance, round2 } from './most-calculator.ts';

export type MotionKind =
  | 'reach' | 'grasp' | 'move' | 'release' | 'turn' | 'walk' | 'inspect' | 'position' | 'press';

export type Precision = 'loose' | 'tight' | 'exact';
export type Control = 'free' | 'guided';

/** Where a seeded number comes from. Shown on screen so nobody reads it as a licensed table. */
export type MotionSource = 'dod-5010' | 'walking-speed' | 'hand-speed' | 'assumption';

/**
 * The published element a DoD-sourced number was taken from.
 *
 * DoD 5010.15.1-M publishes element times in TMU with a quality grade. Keeping the code, the TMU
 * value and what that value covers with the number means the value can be checked against the
 * manual instead of being taken on trust.
 */
export interface DodElement {
  /** The DWMSTDP element code, as printed in the manual. */
  code: string;
  descriptionEn: string;
  descriptionAr: string;
  /** The published element time, in time measurement units (1 TMU = 0.036 s). */
  tmu: number;
  /** What that one value covers, so the conversion to seconds per centimetre is visible. */
  unitEn: string;
  unitAr: string;
}

/** The manual every DoD-sourced number comes from, and why it can be used. */
export const DOD_CITATION =
  'DoD 5010.15.1-M Standardization of Work Measurement, Basic Volume (1977), public domain in the US (17 USC 105)';

export interface MotionElement {
  id: string;
  kind: MotionKind;
  labelAr: string;
  labelEn: string;
  /** The fixed part of the motion, in seconds. */
  baseSeconds: number;
  /** Seconds per centimetre travelled. Zero for an event that does not travel. */
  secondsPerCm: number;
  /** Seconds per kilogram carried. Zero when the motion does not carry anything. */
  secondsPerKg: number;
  /** Whether precision and control add to this motion at all. */
  modifiers: { precision: boolean; control: boolean };
  source: MotionSource;
  /** Present only on a dod-5010 element: the published element behind the number. */
  dod?: DodElement;
  noteAr: string;
  noteEn: string;
}

/**
 * The seeded reference table. Deliberately small: nine elements cover the assembly work on the
 * lines this tool is used on, and a short table with a stated source is easier to defend than a
 * long one pretending to be a licensed system.
 */
export const SEEDED_MOTIONS: MotionElement[] = [
  { id: 'reach', kind: 'reach', labelAr: 'تمد إيدك للقطعة', labelEn: 'Reach for the part', baseSeconds: 0.06, secondsPerCm: 0.012, secondsPerKg: 0, modifiers: { precision: true, control: true }, source: 'hand-speed', noteAr: 'إيد فاضية بسرعة حوالي ١ م/ث، و٦٠ مللي ثانية للحركة القصيرة', noteEn: 'Unloaded hand at about 1 m/s, plus 60 ms for the short move' },
  { id: 'grasp', kind: 'grasp', labelAr: 'تقبض على القطعة', labelEn: 'Grasp the part', baseSeconds: 0.2, secondsPerCm: 0, secondsPerKg: 0, modifiers: { precision: true, control: false }, source: 'assumption', noteAr: 'قبضة بسيطة على قطعة سهلة الإمساك', noteEn: 'A simple grasp on a part that is easy to hold' },
  { id: 'move', kind: 'move', labelAr: 'تحرك القطعة', labelEn: 'Move the part', baseSeconds: 0.06, secondsPerCm: 0.012, secondsPerKg: 0.03, modifiers: { precision: true, control: true }, source: 'hand-speed', noteAr: 'نفس سرعة الإيد، و٣٠ مللي ثانية لكل كيلو محمول', noteEn: 'The same hand speed, plus 30 ms per kilogram carried' },
  { id: 'release', kind: 'release', labelAr: 'تسيب القطعة', labelEn: 'Release the part', baseSeconds: 0.1, secondsPerCm: 0, secondsPerKg: 0, modifiers: { precision: false, control: false }, source: 'assumption', noteAr: 'فتح الإيد وسيب القطعة', noteEn: 'Open the hand and let go' },
  { id: 'turn', kind: 'turn', labelAr: 'تلف القطعة/الرسغ', labelEn: 'Turn the part or the wrist', baseSeconds: 0.25, secondsPerCm: 0, secondsPerKg: 0, modifiers: { precision: false, control: true }, source: 'assumption', noteAr: 'لفة واحدة لحد ٩٠ درجة', noteEn: 'One turn up to 90 degrees' },
  { id: 'walk', kind: 'walk', labelAr: 'تمشي', labelEn: 'Walk', baseSeconds: 0, secondsPerCm: 0.0071, secondsPerKg: 0.02, modifiers: { precision: false, control: false }, source: 'dod-5010', dod: { code: 'UBBMW001', descriptionEn: 'Walk, level ground', descriptionAr: 'مشي على أرض مستوية', tmu: 15, unitEn: 'one pace of 2.5 ft (76.2 cm): 40 paces = 100 ft = 600 TMU, so 0.54 s per pace', unitAr: 'خطوة واحدة ٢٫٥ قدم (٧٦٫٢ سم): ٤٠ خطوة = ١٠٠ قدم = ٦٠٠ TMU، يعني ٠٫٥٤ ثانية للخطوة' }, noteAr: 'من عنصر DoD 5010.15.1-M: ١٥ TMU للخطوة = ٠٫٧١ ثانية للمتر، و٢٠ مللي ثانية لكل كيلو محمول (افتراض)', noteEn: 'DoD 5010.15.1-M element: 15 TMU a pace, 0.71 s a metre, plus 20 ms per kilogram carried (assumption)' },
  { id: 'inspect', kind: 'inspect', labelAr: 'تفحص بصرياً', labelEn: 'Inspect by eye', baseSeconds: 4.21, secondsPerCm: 0, secondsPerKg: 0, modifiers: { precision: false, control: false }, source: 'dod-5010', dod: { code: 'UTIT0ECB', descriptionEn: 'Visually inspect part', descriptionAr: 'فحص بصري للقطعة', tmu: 117, unitEn: 'one visual inspection of a part, 117 TMU = 4.21 s', unitAr: 'فحصة بصرية واحدة للقطعة، ١١٧ TMU = ٤٫٢١ ثانية' }, noteAr: 'فحص بصري كامل للقطعة زي ما الدليل بيقيسه، مش نظرة سريعة', noteEn: 'A full visual check of the part as the manual times it, not a glance' },
  { id: 'position', kind: 'position', labelAr: 'تظبط القطعة في مكانها', labelEn: 'Position the part', baseSeconds: 0.15, secondsPerCm: 0, secondsPerKg: 0, modifiers: { precision: true, control: true }, source: 'assumption', noteAr: 'محاذاة بسيطة قبل التثبيت', noteEn: 'A simple alignment before fixing' },
  { id: 'press', kind: 'press', labelAr: 'تدوس زر أو ذراع', labelEn: 'Press a button or lever', baseSeconds: 0.2, secondsPerCm: 0, secondsPerKg: 0, modifiers: { precision: false, control: false }, source: 'assumption', noteAr: 'ضغطة واحدة على زر أو ذراع ماكينة', noteEn: 'One press on a button or a machine lever' },
];

/** Added seconds for how carefully the part has to be placed. */
export const PRECISION_SECONDS: Record<Precision, number> = { loose: 0, tight: 0.12, exact: 0.3 };
/** Added seconds for holding something steady while moving it. */
export const CONTROL_SECONDS: Record<Control, number> = { free: 0, guided: 0.15 };

/** What a plant's own studies have changed about one element. Stored with the project. */
export interface MotionOverride {
  elementId: string;
  /** Measured time divided by the reference time. 1 means the reference already fits. */
  factor: number;
  /** How many measured cycles it was worked out from. */
  samples: number;
  /** The measured normal time it came from, in seconds. */
  measuredSeconds: number;
  /** The reference normal time it was compared against, in seconds. */
  referenceSeconds: number;
  updatedAt: string;
}

export interface ResolvedMotion extends MotionElement {
  factor: number;
  calibrated: boolean;
  samples: number;
}

/** The reference table with the plant's own measurements applied on top. */
export function resolveLibrary(overrides: MotionOverride[] = []): ResolvedMotion[] {
  const byId = new Map(overrides.map((entry) => [entry.elementId, entry]));
  return SEEDED_MOTIONS.map((element) => {
    const override = byId.get(element.id);
    return {
      ...element,
      factor: override ? clampFactor(override.factor) : 1,
      calibrated: Boolean(override),
      samples: override?.samples ?? 0,
    };
  });
}

/** A plant measurement can move an element, but not turn it into a different motion. */
export const MIN_FACTOR = 0.5;
export const MAX_FACTOR = 2;
export const clampFactor = (value: number) =>
  !Number.isFinite(value) ? 1 : Math.min(MAX_FACTOR, Math.max(MIN_FACTOR, value));

export interface MotionStep {
  elementId: string;
  /** How many times the motion happens in one cycle. */
  count: number;
  /** Distance the hand or the operator travels, in centimetres. */
  distanceCm?: number;
  /** What the operator is holding, in kilograms. */
  weightKg?: number;
  precision?: Precision;
  control?: Control;
  /** Times measured for this motion alone, when the study timed the motions separately. */
  cycles?: number[];
}

export interface MotionStepResult {
  elementId: string;
  labelAr: string;
  count: number;
  /** Seconds for one repetition of the motion. */
  seconds: number;
  /** Seconds for every repetition in the cycle. */
  totalSeconds: number;
  calibrated: boolean;
  /** The parts that made up the number, so the screen can show the arithmetic. */
  parts: { base: number; distance: number; weight: number; precision: number; control: number };
}

export interface MotionComposition {
  steps: MotionStepResult[];
  normalSeconds: number;
  allowancePercent: number;
  standardSeconds: number;
  /** The same normal time in TMU, the unit the MOST calculator speaks. */
  tmu: number;
  /** Elements still on the seeded reference, and elements a study has calibrated. */
  seeded: string[];
  calibrated: string[];
}

/** One repetition of a motion, before the count and the allowance. */
export function motionSeconds(element: ResolvedMotion, step: Omit<MotionStep, 'elementId' | 'count'>): { seconds: number; parts: MotionStepResult['parts'] } {
  const distanceCm = Math.max(0, Number(step.distanceCm) || 0);
  const weightKg = Math.max(0, Number(step.weightKg) || 0);
  const precision = PRECISION_SECONDS[step.precision ?? 'loose'];
  const control = CONTROL_SECONDS[step.control ?? 'free'];
  const parts = {
    base: element.baseSeconds,
    distance: element.secondsPerCm * distanceCm,
    weight: element.secondsPerKg * weightKg,
    precision: element.modifiers.precision ? precision : 0,
    control: element.modifiers.control ? control : 0,
  };
  const total = parts.base + parts.distance + parts.weight + parts.precision + parts.control;
  return { seconds: round2(total * element.factor), parts };
}

/**
 * A whole operation, from the motions it is made of. The normal time is the sum; the standard time
 * adds the allowance, using the same allowance arithmetic the MOST calculator uses.
 */
export function composeOperation(input: {
  steps: MotionStep[];
  library: ResolvedMotion[];
  allowancePercent?: number;
}): MotionComposition {
  const byId = new Map(input.library.map((element) => [element.id, element]));
  const steps: MotionStepResult[] = [];
  for (const step of input.steps) {
    const element = byId.get(step.elementId);
    if (!element) continue;
    const count = Number.isFinite(step.count) && step.count > 0 ? step.count : 1;
    const { seconds, parts } = motionSeconds(element, step);
    steps.push({
      elementId: element.id,
      labelAr: element.labelAr,
      count,
      seconds,
      totalSeconds: round2(seconds * count),
      calibrated: element.calibrated,
      parts,
    });
  }
  const normalSeconds = round2(steps.reduce((total, step) => total + step.totalSeconds, 0));
  return {
    steps,
    normalSeconds,
    allowancePercent: input.allowancePercent ?? 12,
    standardSeconds: applyAllowance(normalSeconds, input.allowancePercent ?? 12),
    tmu: Math.round(normalSeconds / TMU_TO_SECONDS),
    seeded: steps.filter((step) => !step.calibrated).map((step) => step.labelAr),
    calibrated: steps.filter((step) => step.calibrated).map((step) => step.labelAr),
  };
}

/** The middle measurement, so one odd cycle cannot move the whole library. */
export function median(values: number[]): number | null {
  const clean = values.filter((value) => Number.isFinite(value) && value > 0).sort((a, b) => a - b);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : round2((clean[middle - 1] + clean[middle]) / 2);
}

/**
 * Work out what one measured element says about its reference time.
 *
 * Measured cycles are recorded seconds; the rating turns them into a normal time, which is what the
 * library holds. A study with no usable cycles says nothing and returns null rather than a factor
 * of one, so the screen can leave the element on the reference instead of pretending it was measured.
 */
export function calibrateElement(input: {
  elementId: string;
  referenceSeconds: number;
  measuredCycles: number[];
  rating: number;
  now?: Date;
}): MotionOverride | null {
  const measured = median(input.measuredCycles);
  if (measured === null || !(input.referenceSeconds > 0)) return null;
  const rating = Number.isFinite(input.rating) && input.rating > 0 ? input.rating : 100;
  const normal = measured * (rating / 100);
  return {
    elementId: input.elementId,
    factor: round2(normal / input.referenceSeconds),
    samples: input.measuredCycles.filter((cycle) => Number.isFinite(cycle) && cycle > 0).length,
    measuredSeconds: round2(normal),
    referenceSeconds: round2(input.referenceSeconds),
    updatedAt: (input.now ?? new Date()).toISOString(),
  };
}

/**
 * Calibrate from a study that timed the whole operation rather than each motion.
 *
 * A stopwatch study records one time per cycle for the operation, so the only thing it can say is
 * how far the whole composition is from its reference. That correction is applied to every motion in
 * the composition, and the screen says so: it is shared across the steps, not measured per step.
 * A study that times motions separately calibrates each element with calibrateElement instead.
 */
export function calibrateComposition(input: {
  steps: MotionStep[];
  library: ResolvedMotion[];
  measuredCycles: number[];
  rating: number;
  now?: Date;
}): { overrides: MotionOverride[]; factor: number; measuredSeconds: number; referenceSeconds: number } | null {
  const composition = composeOperation({ steps: input.steps, library: input.library });
  if (composition.normalSeconds <= 0 || composition.steps.length === 0) return null;
  const measured = median(input.measuredCycles);
  if (measured === null) return null;
  const rating = Number.isFinite(input.rating) && input.rating > 0 ? input.rating : 100;
  const normal = measured * (rating / 100);
  const factor = round2(normal / composition.normalSeconds);
  const at = (input.now ?? new Date()).toISOString();
  const seen = new Set<string>();
  const overrides: MotionOverride[] = [];
  for (const step of composition.steps) {
    if (seen.has(step.elementId)) continue;
    seen.add(step.elementId);
    overrides.push({
      elementId: step.elementId,
      factor,
      samples: input.measuredCycles.filter((cycle) => Number.isFinite(cycle) && cycle > 0).length,
      measuredSeconds: round2(normal),
      referenceSeconds: composition.normalSeconds,
      updatedAt: at,
    });
  }
  return { overrides, factor, measuredSeconds: round2(normal), referenceSeconds: composition.normalSeconds };
}

/**
 * Which calibration a study element can support.
 *
 * If the element is one motion, its cycles are that motion's time. If the study timed every motion in
 * the element separately, each motion carries its own cycles. Either way the element is calibrated
 * motion by motion. Anything else measured the whole operation at once, and the only honest thing it
 * can say is one ratio shared across the motions.
 */
export type CalibrationMode = 'per-motion' | 'whole-operation';

export function calibrationModeOf(steps: MotionStep[]): CalibrationMode {
  if (steps.length === 0) return 'whole-operation';
  if (steps.length === 1) return 'per-motion';
  return steps.every((step) => (step.cycles?.length ?? 0) > 0) ? 'per-motion' : 'whole-operation';
}

/**
 * Calibrate each motion from its own measured cycles. The reference for a motion is its own time in
 * this composition, so a slow reach does not drag the grasp with it.
 */
export function calibrateSteps(input: {
  steps: MotionStep[];
  library: ResolvedMotion[];
  /** Used for a single-motion element, whose own cycles are that motion's time. */
  elementCycles?: number[];
  rating: number;
  now?: Date;
}): { overrides: MotionOverride[]; skipped: string[] } {
  const byId = new Map(input.library.map((element) => [element.id, element]));
  const overrides: MotionOverride[] = [];
  const skipped: string[] = [];
  const seen = new Set<string>();
  for (const step of input.steps) {
    const element = byId.get(step.elementId);
    if (!element || seen.has(element.id)) continue;
    const cycles = step.cycles?.length ? step.cycles : (input.steps.length === 1 ? input.elementCycles ?? [] : []);
    const reference = motionSeconds(element, step).seconds;
    const override = calibrateElement({
      elementId: element.id, referenceSeconds: reference, measuredCycles: cycles, rating: input.rating, now: input.now,
    });
    if (override) {
      overrides.push(override);
      seen.add(element.id);
    } else {
      skipped.push(element.labelAr);
    }
  }
  return { overrides, skipped };
}

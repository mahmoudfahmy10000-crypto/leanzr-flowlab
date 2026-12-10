/**
 * BasicMOST (Maynard Operation Sequence Technique) predetermined time calculator.
 * Enables pre-production standard time estimation (Quotation / Process Planning)
 * before a physical line or video exists.
 *
 * Formula: Total TMU = (sum of sequence indices) * 10; 1 TMU = 0.036 seconds.
 */

export const TMU_TO_SECONDS = 0.036;

export type MostModelType = 'general' | 'controlled' | 'tool';

export interface GeneralMoveParams {
  /** Action distance to object (0, 1, 3, 6, 10, 16) */
  a1: number;
  /** Body motion to object (0, 3, 6, 10, 16) */
  b1: number;
  /** Gain control (0, 1, 3) */
  g: number;
  /** Action distance to placement */
  a2: number;
  /** Body motion at placement */
  b2: number;
  /** Placement (0, 1, 3, 6) */
  p: number;
  /** Return action distance */
  a3: number;
}

export interface ControlledMoveParams {
  a1: number;
  b1: number;
  g: number;
  /** Move controlled (1, 3, 6, 10, 16) */
  m: number;
  /** Process time index (0, 1, 3, 6, 10, 16, 24, 32) */
  x: number;
  /** Alignment (0, 1, 3, 6) */
  i: number;
  a2: number;
}

export interface ToolUseParams {
  a1: number;
  b1: number;
  g: number;
  a2: number;
  b2: number;
  p1: number;
  /** Tool action index (Fasten/Loosen/Cut/Surface/Measure/Record) */
  toolIndex: number;
  a3: number;
  b3: number;
  p2: number;
  a4: number;
}

export interface MostCalculation {
  model: MostModelType;
  notation: string;
  indexSum: number;
  tmu: number;
  normalSeconds: number;
  standardSeconds: number;
}

export interface MostPreset {
  id: string;
  labelAr: string;
  classification: 'VA' | 'NVAR' | 'NVA' | 'walk';
  model: MostModelType;
  notation: string;
  indexSum: number;
}

export const MOST_PRESETS: MostPreset[] = [
  { id: 'pick-place-reach', labelAr: 'التقاط ووضع قطعة قريبة (مد ذراع)', classification: 'VA', model: 'general', notation: 'A1 B0 G1 A1 B0 P1 A0', indexSum: 4 },
  { id: 'pick-place-precision', labelAr: 'التقاط وتثبيت دقيق في مجرى/قالب', classification: 'VA', model: 'general', notation: 'A1 B0 G3 A1 B0 P6 A0', indexSum: 11 },
  { id: 'bend-pick-bin', labelAr: 'انحناء والتقاط خامة من صندوق أرضي', classification: 'NVAR', model: 'general', notation: 'A3 B6 G1 A3 B0 P1 A0', indexSum: 14 },
  { id: 'power-driver-screw', labelAr: 'ربط مسمار بمفك هوائي/كهربائي', classification: 'VA', model: 'tool', notation: 'A1 B0 G1 A1 B0 P3 F6 A1 B0 P1 A0', indexSum: 14 },
  { id: 'hand-wrench-fasten', labelAr: 'ربط صامولة بمفتاح يدوي (3 لفات)', classification: 'VA', model: 'tool', notation: 'A1 B0 G1 A1 B0 P3 F10 A1 B0 P1 A0', indexSum: 18 },
  { id: 'press-button-cycle', labelAr: 'تشغيل ذراع/زر ماكينة + محاذاة', classification: 'NVAR', model: 'controlled', notation: 'A1 B0 G1 M1 X3 I1 A0', indexSum: 7 },
  { id: 'visual-inspect', labelAr: 'فحص بصري سريع لجودة التجميع', classification: 'NVAR', model: 'tool', notation: 'A1 B0 G1 A1 B0 P0 T3 A0 B0 P0 A0', indexSum: 6 },
  { id: 'walk-3-steps', labelAr: 'مشي 3–4 خطوات لجلب أداة (هدر)', classification: 'walk', model: 'general', notation: 'A6 B0 G1 A6 B0 P1 A0', indexSum: 14 },
];

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function applyAllowance(normalSeconds: number, allowancePercent = 12): number {
  const safeAllowance = Math.max(0, Math.min(100, Number.isFinite(allowancePercent) ? allowancePercent : 0));
  return round2(normalSeconds * (1 + safeAllowance / 100));
}

export function calculateGeneralMove(p: GeneralMoveParams, allowancePercent = 12): MostCalculation {
  const indexSum = p.a1 + p.b1 + p.g + p.a2 + p.b2 + p.p + p.a3;
  const tmu = indexSum * 10;
  const normalSeconds = round2(tmu * TMU_TO_SECONDS);
  return {
    model: 'general',
    notation: `A${p.a1} B${p.b1} G${p.g} A${p.a2} B${p.b2} P${p.p} A${p.a3}`,
    indexSum,
    tmu,
    normalSeconds,
    standardSeconds: applyAllowance(normalSeconds, allowancePercent),
  };
}

export function calculateControlledMove(p: ControlledMoveParams, allowancePercent = 12): MostCalculation {
  const indexSum = p.a1 + p.b1 + p.g + p.m + p.x + p.i + p.a2;
  const tmu = indexSum * 10;
  const normalSeconds = round2(tmu * TMU_TO_SECONDS);
  return {
    model: 'controlled',
    notation: `A${p.a1} B${p.b1} G${p.g} M${p.m} X${p.x} I${p.i} A${p.a2}`,
    indexSum,
    tmu,
    normalSeconds,
    standardSeconds: applyAllowance(normalSeconds, allowancePercent),
  };
}

export function calculateToolUse(p: ToolUseParams, allowancePercent = 12): MostCalculation {
  const indexSum = p.a1 + p.b1 + p.g + p.a2 + p.b2 + p.p1 + p.toolIndex + p.a3 + p.b3 + p.p2 + p.a4;
  const tmu = indexSum * 10;
  const normalSeconds = round2(tmu * TMU_TO_SECONDS);
  return {
    model: 'tool',
    notation: `A${p.a1} B${p.b1} G${p.g} A${p.a2} B${p.b2} P${p.p1} T${p.toolIndex} A${p.a3} B${p.b3} P${p.p2} A${p.a4}`,
    indexSum,
    tmu,
    normalSeconds,
    standardSeconds: applyAllowance(normalSeconds, allowancePercent),
  };
}

export function calculatePreset(preset: MostPreset, allowancePercent = 12): MostCalculation {
  const tmu = preset.indexSum * 10;
  const normalSeconds = round2(tmu * TMU_TO_SECONDS);
  return {
    model: preset.model,
    notation: preset.notation,
    indexSum: preset.indexSum,
    tmu,
    normalSeconds,
    standardSeconds: applyAllowance(normalSeconds, allowancePercent),
  };
}

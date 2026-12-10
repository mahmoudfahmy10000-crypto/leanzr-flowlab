/**
 * Process FMEA (Failure Mode and Effects Analysis) engine — closes the AVIX FMEA gap.
 * Computes RPN = Severity * Occurrence * Detection (1..1000) and flags Critical Quality Gates
 * (RPN >= 100 or Severity >= 8) so they surface on printed SOP sheets and Shop Floor Kiosk.
 */

export type FmeaRiskLevel = 'critical' | 'high' | 'moderate' | 'low';

export interface FmeaEntryInput {
  id: string;
  stepCode: string;
  stepName: string;
  stationCode?: string;
  failureMode: string;
  effect?: string;
  controlAction?: string;
  severity: number;   // 1..10
  occurrence: number; // 1..10
  detection: number;  // 1..10
}

export interface EvaluatedFmeaEntry extends FmeaEntryInput {
  rpn: number;
  riskLevel: FmeaRiskLevel;
  isCriticalGate: boolean;
}

export interface FmeaSummary {
  entries: EvaluatedFmeaEntry[];
  criticalCount: number;
  highCount: number;
  maxRpn: number;
  averageRpn: number;
}

function clamp10(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.min(10, Math.round(value)));
}

export function evaluateFmeaEntry(input: FmeaEntryInput): EvaluatedFmeaEntry {
  const severity = clamp10(input.severity);
  const occurrence = clamp10(input.occurrence);
  const detection = clamp10(input.detection);
  const rpn = severity * occurrence * detection;

  let riskLevel: FmeaRiskLevel = 'low';
  if (rpn >= 200 || severity >= 9) riskLevel = 'critical';
  else if (rpn >= 100 || severity >= 8) riskLevel = 'high';
  else if (rpn >= 50) riskLevel = 'moderate';

  const isCriticalGate = riskLevel === 'critical' || riskLevel === 'high';

  return {
    ...input,
    severity,
    occurrence,
    detection,
    rpn,
    riskLevel,
    isCriticalGate,
  };
}

export function summarizeFmea(inputs: FmeaEntryInput[]): FmeaSummary {
  const entries = inputs.map(evaluateFmeaEntry).sort((a, b) => b.rpn - a.rpn);
  const criticalCount = entries.filter((e) => e.riskLevel === 'critical').length;
  const highCount = entries.filter((e) => e.riskLevel === 'high').length;
  const maxRpn = entries.length ? entries[0].rpn : 0;
  const averageRpn = entries.length
    ? Math.round((entries.reduce((acc, e) => acc + e.rpn, 0) / entries.length) * 10) / 10
    : 0;

  return { entries, criticalCount, highCount, maxRpn, averageRpn };
}

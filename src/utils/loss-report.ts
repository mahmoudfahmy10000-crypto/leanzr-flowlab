/**
 * The monthly cost of what the line lost, in pieces and in money.
 *
 * Each day the morning plan is confirmed, one line is kept: what the line should have made, what
 * it could make with the people who actually came, what it would have made if nobody had been
 * moved, and the overtime the gap needs. The month adds those lines up, so the owner sees the
 * number the subscription has to beat instead of an efficiency percentage.
 *
 * Money is only claimed when a selling price is recorded. Without it the pieces are still true
 * and the pounds are left empty, because a cost of loss invented from a missing price is worse
 * than no number at all.
 */
import type { FlowProject, LossDay } from '../types/flowlab.ts';
import { absencePlan, evaluateProject } from './evaluate.ts';
import { withDefaults } from './project-defaults.ts';

/**
 * The key a day is kept under: the factory day, plus the shift when the plant records a shift plan.
 * A two-shift plant keeps one line per shift instead of overwriting the morning with the evening.
 */
export const logKey = (date: string, shiftId?: string | null) => (shiftId ? `${date}#${shiftId}` : date);

export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const monthOf = (day: string) => day.slice(0, 7);

/**
 * What was really made against what the plan said. Null when either number is missing, so the
 * screen shows a dash rather than a zero nobody recorded.
 */
export function deviationOf(day: LossDay): number | null {
  const made = day.madeUnits;
  if (made === null || made === undefined || !Number.isFinite(made)) return null;
  if (day.plannedUnits === null || !Number.isFinite(day.plannedUnits)) return null;
  return made - day.plannedUnits;
}

export interface MonthlyLoss {
  month: string;
  /** The price the money is computed at, and whether it is the seeded default rather than the plant's. */
  pricePerUnit: number | null;
  priceIsDefault: boolean;
  days: LossDay[];
  recordedDays: number;
  lostUnits: number;
  savedUnits: number;
  overtimeMinutes: number;
  /** Contribution lost: pieces not made, at price minus material. Null when no price is recorded. */
  lostMoney: number | null;
  savedMoney: number | null;
  overtimeMoney: number | null;
  worstStation: { code: string; lostUnits: number } | null;
  currency: string;
}

/** One day, measured with the same engine the morning screen uses. */
export function snapshotDay(
  project: FlowProject, absentWorkerIds: string[], date = new Date(), shiftId?: string | null,
): LossDay {
  const prepared = withDefaults(project);
  const plan = absencePlan(prepared, absentWorkerIds);
  const planned = plan.plan.before.capacityPerShift;
  const actual = plan.plan.after.capacityPerShift;

  // The same line with the absentees simply removed and nobody moved: the gap the rebalancing filled.
  const filtered: Record<string, string[]> = {};
  for (const [stationId, workers] of Object.entries(prepared.stationWorkers ?? {})) {
    filtered[stationId] = (workers ?? []).filter((id) => !absentWorkerIds.includes(id));
  }
  const unmanned = evaluateProject({ ...prepared, stationWorkers: filtered }).labour.capacityPerShift;

  const lost = planned !== null && actual !== null ? Math.max(0, planned - actual) : null;
  const saved = actual !== null && unmanned !== null ? Math.max(0, actual - unmanned) : null;

  return {
    date: dayKey(date),
    ...(shiftId ? { shiftId } : {}),
    absentNames: (prepared.workers ?? []).filter((worker) => absentWorkerIds.includes(worker.id)).map((worker) => worker.name),
    plannedUnits: planned,
    actualUnits: actual,
    lostUnits: lost,
    unmannedUnits: unmanned,
    savedUnits: saved,
    overtimeMinutes: plan.recoveryMinutes,
    worstStationCode: plan.plan.after.bottleneckCode,
    labourRatePerHour: prepared.costing.labourRatePerHour,
    pricePerUnit: prepared.costing.pricePerUnit ?? 0,
    materialPerUnit: prepared.costing.materialPerUnit,
  };
}

/** The shifts recorded in a month, oldest first: what the measured figures are computed over. */
export function recordedDaysFor(project: FlowProject, month: string): LossDay[] {
  return Object.values(project.lossLog ?? {})
    .filter((day) => monthOf(day.date) === month)
    .sort((a, b) => (a.date + (a.shiftId ?? '')).localeCompare(b.date + (b.shiftId ?? '')));
}

/** The month a date falls in, as the loss log keys it. */
export const monthKeyOf = (date: Date): string => date.toISOString().slice(0, 7);

export function monthlyLoss(project: FlowProject, month: string): MonthlyLoss {
  const prepared = withDefaults(project);
  const days = Object.values(project.lossLog ?? {})
    .filter((day) => monthOf(day.date) === month)
    .sort((a, b) => a.date.localeCompare(b.date));

  const lostUnits = days.reduce((total, day) => total + (day.lostUnits ?? 0), 0);
  const savedUnits = days.reduce((total, day) => total + (day.savedUnits ?? 0), 0);
  const overtimeMinutes = days.reduce((total, day) => total + (day.overtimeMinutes ?? 0), 0);

  // A day keeps the price it was recorded at. A day recorded before a price existed is valued at
  // the line's current price, so the month is not left blank by an old entry.
  const projectPrice = prepared.costing.pricePerUnit ?? 0;
  const priceOf = (day: LossDay) => (day.pricePerUnit > 0 ? day.pricePerUnit : projectPrice);
  const priced = days.filter((day) => priceOf(day) > 0);
  const marginOf = (day: LossDay) => Math.max(0, priceOf(day) - day.materialPerUnit);
  const money = (pick: (day: LossDay) => number | null) => (priced.length
    ? Math.round(days.reduce((total, day) => total + (priceOf(day) > 0 ? (pick(day) ?? 0) * marginOf(day) : 0), 0))
    : null);

  const byStation = new Map<string, number>();
  for (const day of days) {
    if (!day.worstStationCode || !day.lostUnits) continue;
    byStation.set(day.worstStationCode, (byStation.get(day.worstStationCode) ?? 0) + day.lostUnits);
  }
  const worst = [...byStation.entries()].sort((a, b) => b[1] - a[1])[0];

  return {
    month,
    pricePerUnit: priced.length ? projectPrice : null,
    priceIsDefault: Boolean(prepared.costing.priceIsDefault) || projectPrice === 0,
    days,
    recordedDays: days.length,
    lostUnits,
    savedUnits,
    overtimeMinutes,
    lostMoney: money((day) => day.lostUnits),
    savedMoney: money((day) => day.savedUnits),
    // Overtime is labour, not contribution: it is charged at the recorded rate.
    overtimeMoney: days.some((day) => day.labourRatePerHour > 0)
      ? Math.round(days.reduce((total, day) => total + (day.overtimeMinutes ?? 0) * (day.labourRatePerHour / 60), 0))
      : null,
    worstStation: worst ? { code: worst[0], lostUnits: worst[1] } : null,
    currency: prepared.costing.currency,
  };
}

/**
 * Measured OEE, from what the shift actually did rather than from what the plan assumed.
 *
 * Availability is the planned minutes less the minutes the line stood still, over the planned
 * minutes. Performance is the pieces made against the pieces the run time allowed at the engine's
 * ideal cycle. Quality is the pieces that passed against the pieces made. All three need figures
 * somebody typed on the shift, so a shift with no count has no OEE rather than a theoretical one.
 */
import type { LossDay } from '../types/flowlab.ts';

export interface MeasuredOee {
  /** Planned minutes for the shift, from its recorded length less planned downtime. */
  plannedMinutes: number | null;
  runMinutes: number | null;
  made: number | null;
  rejected: number | null;
  good: number | null;
  availability: number | null;
  performance: number | null;
  quality: number | null;
  oee: number | null;
  /** Pieces against the plan for the shift. Negative is short of plan. */
  deviation: number | null;
  /** What is missing, so the screen can say why there is no figure. */
  missing: string[];
}

export function measuredOee(day: LossDay, plannedMinutes: number | null, idealCycleSeconds: number | null): MeasuredOee {
  const missing: string[] = [];
  const made = typeof day.madeUnits === 'number' ? day.madeUnits : null;
  const rejected = typeof day.rejectedUnits === 'number' ? day.rejectedUnits : null;
  const down = typeof day.downMinutes === 'number' ? day.downMinutes : null;
  if (made === null) missing.push('made');
  if (rejected === null) missing.push('rejected');
  if (down === null) missing.push('down');
  if (plannedMinutes === null || plannedMinutes <= 0) missing.push('planned_minutes');
  if (idealCycleSeconds === null || idealCycleSeconds <= 0) missing.push('ideal_cycle');

  const runMinutes = plannedMinutes !== null && down !== null ? plannedMinutes - down : null;
  const good = made !== null && rejected !== null ? made - rejected : null;

  const availability = plannedMinutes !== null && plannedMinutes > 0 && runMinutes !== null
    ? runMinutes / plannedMinutes : null;
  const performance = runMinutes !== null && runMinutes > 0 && made !== null && idealCycleSeconds !== null
    ? ((idealCycleSeconds * made) / 60) / runMinutes : null;
  const quality = made !== null && made > 0 && good !== null ? good / made : null;
  const oee = availability !== null && performance !== null && quality !== null
    ? availability * performance * quality : null;
  const deviation = made !== null && typeof day.plannedUnits === 'number' ? made - day.plannedUnits : null;

  return { plannedMinutes, runMinutes, made, rejected, good, availability, performance, quality, oee, deviation, missing };
}

export interface ShiftPerformance {
  key: string;
  date: string;
  shiftId: string | null;
  measured: MeasuredOee;
}

/** Every recorded shift in a month, with the engine's ideal cycle for the line. */
export function monthPerformance(days: LossDay[], plannedMinutes: number | null, idealCycleSeconds: number | null): {
  shifts: ShiftPerformance[];
  averageOee: number | null;
  totalDeviation: number | null;
  missingShifts: number;
} {
  const shifts = days.map((day) => ({
    key: `${day.date}${day.shiftId ? `#${day.shiftId}` : ''}`,
    date: day.date,
    shiftId: day.shiftId ?? null,
    measured: measuredOee(day, plannedMinutes, idealCycleSeconds),
  }));
  const scored = shifts.filter((shift) => shift.measured.oee !== null);
  const deviations = shifts.filter((shift) => shift.measured.deviation !== null);
  return {
    shifts,
    averageOee: scored.length ? scored.reduce((total, shift) => total + (shift.measured.oee as number), 0) / scored.length : null,
    totalDeviation: deviations.length ? deviations.reduce((total, shift) => total + (shift.measured.deviation as number), 0) : null,
    missingShifts: shifts.length - scored.length,
  };
}

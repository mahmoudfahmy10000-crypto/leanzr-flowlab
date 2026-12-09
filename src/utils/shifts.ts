/**
 * The plant's own clock: the shifts it runs, the days it runs them, and how fast each station
 * actually goes.
 *
 * These are inputs the engine then reads, not a second calculation. A shift plan turns into the
 * day's available time, the calendar turns into the month's working days, and a station's recorded
 * performance rate scales that station's cycle. Anything not recorded stays unrecorded: no shift
 * plan means the typed hours stand, no calendar means the typed working days stand, and a station
 * with no rate keeps its nominal time with the screen saying the rate is not recorded.
 */
import type { FactoryCalendar, OperatingParameters, ShiftPlanEntry, Task, Workstation } from '../types/flowlab.ts';
import { calculateLineMetrics } from './engineering-math.ts';

const WEEKDAY_NAMES_AR = ['الأحد', 'الاتنين', 'التلات', 'الأربع', 'الخميس', 'الجمعة', 'السبت'];
const WEEKDAY_NAMES_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const weekdayName = (day: number, locale: 'ar' | 'en'): string =>
  (locale === 'ar' ? WEEKDAY_NAMES_AR : WEEKDAY_NAMES_EN)[day] ?? '';

/** Shifts that carry a real length. Empty means the plant has not recorded its shift plan. */
export function recordedShifts(shifts?: ShiftPlanEntry[] | null): ShiftPlanEntry[] {
  return (shifts ?? []).filter((shift) => Number.isFinite(shift.lengthMinutes) && shift.lengthMinutes > 0);
}

/** The day's shift lengths in minutes, or null when no plan is recorded. */
export function shiftLengths(shifts?: ShiftPlanEntry[] | null): number[] | null {
  const recorded = recordedShifts(shifts);
  return recorded.length ? recorded.map((shift) => shift.lengthMinutes) : null;
}

/** Total minutes the plant is scheduled to run in one day, before downtime. Null when unknown. */
export function scheduledMinutesPerDay(params: OperatingParameters): number | null {
  const lengths = params.shiftLengthsMinutes;
  if (lengths && lengths.length && lengths.every((length) => Number.isFinite(length) && length > 0)) {
    return lengths.reduce((total, length) => total + length, 0);
  }
  if (Number.isFinite(params.hoursPerShift) && Number.isFinite(params.shiftsPerDay)) {
    return params.hoursPerShift * 60 * params.shiftsPerDay;
  }
  return null;
}

/** Minutes the plant actually runs in one working day: the shift lengths less the planned downtime. */
export function availableMinutesPerDay(params: OperatingParameters): number | null {
  const scheduled = scheduledMinutesPerDay(params);
  if (scheduled === null || scheduled <= 0) return null;
  const shifts = Number.isFinite(params.shiftsPerDay) && params.shiftsPerDay > 0 ? params.shiftsPerDay : 1;
  const downtime = Number.isFinite(params.plannedDowntimeMinutesPerShift) && params.plannedDowntimeMinutesPerShift > 0
    ? params.plannedDowntimeMinutesPerShift : 0;
  const available = scheduled - downtime * shifts;
  return available > 0 ? available : null;
}

/** The weekdays the plant runs, or null when no calendar is recorded. */
export function recordedWorkingDays(calendar?: FactoryCalendar | null): number[] | null {
  const days = (calendar?.workingDays ?? []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  return days.length ? [...new Set(days)].sort((a, b) => a - b) : null;
}

/**
 * Working days in one month: the recorded weekdays that fall in it, less the recorded holidays
 * that fall on a working weekday. Null when the plant has not recorded its calendar.
 */
export function workingDaysInMonth(calendar: FactoryCalendar | null | undefined, year: number, month: number): number | null {
  const days = recordedWorkingDays(calendar);
  if (!days || !Number.isInteger(year) || !Number.isInteger(month)) return null;
  const holidays = new Set((calendar?.holidays ?? []).filter((day) => typeof day === 'string'));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let count = 0;
  for (let day = 1; day <= last; day += 1) {
    const date = new Date(Date.UTC(year, month - 1, day));
    if (!days.includes(date.getUTCDay())) continue;
    const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (holidays.has(key)) continue;
    count += 1;
  }
  return count;
}

/**
 * A station's recorded pace as a time multiplier: a rate of 100 is standard, 90 means the station
 * takes 1/0.9 as long as standard. Unrecorded stays 1 with recorded false, so the engine keeps the
 * nominal time instead of assuming a pace nobody entered.
 */
export function stationPace(station: Workstation): { factor: number; recorded: boolean } {
  const rate = station.performanceRate;
  if (Number.isFinite(rate) && (rate as number) > 0) return { factor: 100 / (rate as number), recorded: true };
  return { factor: 1, recorded: false };
}

/** Working days in the month a given date falls in, from the project's calendar. Null when unrecorded. */
export function calendarWorkingDaysFor(
  project: { calendar?: FactoryCalendar | null }, date: Date = new Date(),
): number | null {
  return workingDaysInMonth(project.calendar, date.getUTCFullYear(), date.getUTCMonth() + 1);
}

/** A shift as a clock window, so a sheet can print 08:00 to 16:00 rather than a minute count. */
export function shiftWindow(shift: ShiftPlanEntry): { startMinute: number; endMinute: number } {
  const start = Number.isFinite(shift.startMinute) ? shift.startMinute : 0;
  const length = Number.isFinite(shift.lengthMinutes) ? shift.lengthMinutes : 0;
  return { startMinute: start, endMinute: start + length };
}

/** Minutes after midnight as a clock string, in the reader's digits. */
export function minuteLabel(minute: number, format: (value: number, digits?: number) => string): string {
  const wrapped = ((Math.round(minute) % 1440) + 1440) % 1440;
  const hours = Math.floor(wrapped / 60);
  const minutes = wrapped % 60;
  // The minutes pad in the reader's own zero, so Arabic gets ٨:٠٥ and never a Latin 0 beside it.
  const zero = format(0, 0);
  const minutesText = format(minutes, 0);
  return `${format(hours, 0)}:${minutes < 10 ? `${zero}${minutesText}` : minutesText}`;
}

/**
 * One shift measured on its own: its available time, its takt and the pieces it can make.
 * The engine does the work, given the same line but only this shift in the day. Null when the
 * shift has no recorded length, so nothing is claimed about a shift nobody defined.
 */
export function shiftCapacity(input: {
  stations: Workstation[];
  tasks: Task[];
  params: OperatingParameters;
  shift: ShiftPlanEntry | null | undefined;
  people?: Record<string, number>;
}): { availableSeconds: number; taktSeconds: number; outputPerShift: number | null; valid: boolean } | null {
  const { stations, tasks, params, shift, people = {} } = input;
  const length = shift?.lengthMinutes;
  if (!Number.isFinite(length) || (length as number) <= 0) return null;
  // The day's demand is shared across its shifts, so one shift is measured against its own share:
  // the same line, the same demand for the day, one shift of the day's time.
  const shiftCount = Number.isFinite(params.shiftsPerDay) && params.shiftsPerDay > 0 ? params.shiftsPerDay : 1;
  const periodDays = Number.isFinite(params.demandPeriodDays) && params.demandPeriodDays > 0 ? params.demandPeriodDays : 1;
  const shiftParams: OperatingParameters = {
    ...params,
    demandUnitsPerPeriod: params.demandUnitsPerPeriod / periodDays / shiftCount,
    demandPeriodDays: 1,
    shiftLengthsMinutes: [length as number],
    shiftsPerDay: 1,
  };
  const metrics = calculateLineMetrics(stations, tasks, shiftParams, people);
  const valid = metrics.assessment.status === 'valid';
  const availableSeconds = Math.max(0, (length as number) - (Number.isFinite(params.plannedDowntimeMinutesPerShift) ? params.plannedDowntimeMinutesPerShift : 0)) * 60;
  return {
    availableSeconds,
    taktSeconds: metrics.taktTimeSeconds,
    // Nominal pieces in the shift, the same basis the morning plan uses for its planned output,
    // so the two figures on one screen cannot disagree about what the shift is planned to make.
    outputPerShift: valid ? metrics.dailyProductionCapacity : null,
    valid,
  };
}

/** Station codes with no performance rate recorded, so a screen can say which ones are nominal. */
export function stationsWithoutRate(stations: Workstation[]): string[] {
  return stations.filter((station) => !stationPace(station).recorded).map((station) => station.code);
}

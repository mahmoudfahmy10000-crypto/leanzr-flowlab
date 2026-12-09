/**
 * Finite capacity: the line can only make so much in a shift, so an order finishes on a day, not
 * on a rate.
 *
 * The engine's own numbers go in: pieces an hour at the bottleneck, the day's scheduled minutes,
 * the changeover each model pays to switch in, and the plant's working days. This module walks the
 * sequence through that calendar and says when each model finishes and whether that is before its
 * due date. Where an input is missing the finish is null and a flag says what is missing, so a
 * schedule can never promise a date nobody entered.
 */
import type { FactoryCalendar, ProductModel } from '../types/flowlab.ts';
import { recordedWorkingDays } from './shifts.ts';

export interface CapacityOrder {
  modelId: string;
  name: string;
  units: number | null;
  /** Minutes the line needs to switch into this model. The first one in the sequence pays none. */
  changeoverMinutes: number;
  dueDate?: string | null;
}

export interface CapacityStep {
  modelId: string;
  name: string;
  units: number | null;
  changeoverMinutes: number;
  runMinutes: number | null;
  /** The working day this model starts and finishes on, as YYYY-MM-DD. Null when it cannot be placed. */
  startDate: string | null;
  finishDate: string | null;
  /** Working days between the due date and the finish. Negative is early, positive is late. */
  daysAgainstDue: number | null;
  late: boolean | null;
}

export interface CapacityPlan {
  steps: CapacityStep[];
  /** Minutes of work the sequence needs, changeovers included. */
  totalMinutes: number;
  /** Minutes the plant has in one working day. */
  dayMinutes: number | null;
  /** Working days the sequence needs from the start date. */
  daysNeeded: number | null;
  /** The last day the sequence runs, i.e. when the whole run is delivered. */
  lastFinishDate: string | null;
  lateModels: string[];
  flags: string[];
}

const iso = (date: Date) => date.toISOString().slice(0, 10);
const startOfDay = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));

/** The working days from a start date, skipping the days the plant does not run and its holidays. */
export function workingDayList(calendar: FactoryCalendar | null | undefined, start: Date, count: number): string[] {
  const days = recordedWorkingDays(calendar);
  const holidays = new Set((calendar?.holidays ?? []).filter((day) => typeof day === 'string'));
  const out: string[] = [];
  const cursor = startOfDay(start);
  // A plant with no calendar recorded is walked day by day; the plan says so in its flags.
  for (let guard = 0; out.length < count && guard < count * 7 + 14; guard += 1) {
    const key = iso(cursor);
    const runs = days ? days.includes(cursor.getUTCDay()) : true;
    if (runs && !holidays.has(key)) out.push(key);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/** Working days between two dates, counted on the same calendar. Positive means `to` is later. */
export function workingDaysBetween(calendar: FactoryCalendar | null | undefined, from: string, to: string): number | null {
  if (!from || !to) return null;
  if (from === to) return 0;
  const [a, b] = from < to ? [from, to] : [to, from];
  const days = workingDayList(calendar, new Date(`${a}T00:00:00Z`), 4000);
  const indexOf = (key: string) => days.indexOf(key);
  const first = indexOf(a);
  const second = indexOf(b);
  if (first < 0 || second < 0) return null;
  const distance = second - first;
  return from < to ? distance : -distance;
}

export function finiteCapacity(input: {
  orders: CapacityOrder[];
  /** Pieces an hour at the bottleneck, from the engine. Null when the balance is not valid. */
  perHour: number | null;
  /** Minutes the plant is scheduled to run in one working day. Null when unknown. */
  dayMinutes: number | null;
  calendar?: FactoryCalendar | null;
  /** The first day the run can start. Defaults to today. */
  start?: Date;
}): CapacityPlan {
  const { orders, perHour, dayMinutes } = input;
  const start = input.start ?? new Date();
  const flags: string[] = [];
  if (perHour === null || !(perHour > 0)) flags.push('no_rate');
  if (dayMinutes === null || !(dayMinutes > 0)) flags.push('no_day_minutes');
  if (!recordedWorkingDays(input.calendar)) flags.push('calendar_not_recorded');

  const placeable = perHour !== null && perHour > 0 && dayMinutes !== null && dayMinutes > 0;
  const steps: CapacityStep[] = [];
  let totalMinutes = 0;
  let dayIndex = 0;
  let minutesLeftToday = dayMinutes ?? 0;

  for (const [index, order] of orders.entries()) {
    const changeover = index === 0 ? 0 : Math.max(0, order.changeoverMinutes);
    const runMinutes = order.units !== null && placeable ? (order.units / (perHour as number)) * 60 : null;
    const needed = runMinutes === null ? null : changeover + runMinutes;
    if (needed !== null) totalMinutes += needed;

    if (needed === null || !placeable) {
      steps.push({
        modelId: order.modelId, name: order.name, units: order.units, changeoverMinutes: changeover,
        runMinutes, startDate: null, finishDate: null, daysAgainstDue: null, late: null,
      });
      continue;
    }

    // Walk the day forward until this model fits. A model may straddle days, as a real run does.
    let remaining = needed;
    let startedOn: string | null = null;
    const days = workingDayList(input.calendar, start, 4000);
    while (remaining > 0) {
      if (minutesLeftToday <= 0) {
        dayIndex += 1;
        minutesLeftToday = dayMinutes as number;
      }
      if (startedOn === null) startedOn = days[dayIndex] ?? null;
      const used = Math.min(minutesLeftToday, remaining);
      remaining -= used;
      minutesLeftToday -= used;
    }
    const finishDate = days[dayIndex] ?? null;
    const daysAgainstDue = order.dueDate && finishDate ? workingDaysBetween(input.calendar, order.dueDate, finishDate) : null;
    steps.push({
      modelId: order.modelId, name: order.name, units: order.units, changeoverMinutes: changeover,
      runMinutes, startDate: startedOn, finishDate,
      daysAgainstDue,
      late: daysAgainstDue === null ? null : daysAgainstDue > 0,
    });
  }

  const lateModels = steps.filter((step) => step.late === true).map((step) => step.name);
  if (lateModels.length) flags.push('late_against_due_date');
  const lastFinishDate = steps.reduce<string | null>((last, step) => (step.finishDate && (!last || step.finishDate > last) ? step.finishDate : last), null);
  const daysNeeded = placeable && dayMinutes ? Math.ceil(totalMinutes / (dayMinutes as number)) : null;

  return {
    steps,
    totalMinutes,
    dayMinutes,
    daysNeeded,
    lastFinishDate,
    lateModels,
    flags: [...new Set(flags)],
  };
}

/** The orders a line runs, from its part numbers and the volume each takes. */
export function ordersFromModels(models: ProductModel[], demandUnits: number | null): CapacityOrder[] {
  return models.map((model) => ({
    modelId: model.id,
    name: model.name,
    units: demandUnits !== null && Number.isFinite(model.mixPercent)
      ? Math.round((demandUnits * model.mixPercent) / 100)
      : null,
    changeoverMinutes: Number.isFinite(model.changeoverMinutes) ? Math.max(0, model.changeoverMinutes as number) : 0,
    dueDate: model.dueDate ?? null,
  }));
}

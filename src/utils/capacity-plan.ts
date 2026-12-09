/**
 * The delivery schedule for a mixed-model line: when each part number finishes if the run starts
 * on a given day.
 *
 * Every figure comes from the engine or from a field the plant recorded. Pieces an hour is the
 * engine's bottleneck rate; the day's minutes are the recorded shift lengths less the planned
 * downtime; the working days are the factory calendar. Where one of those was never recorded the
 * date is null and a flag says which one, so no screen promises a delivery date on invented data.
 */
import type { FlowProject } from '../types/flowlab.ts';
import { evaluateProject } from './evaluate.ts';
import { availableMinutesPerDay, stationsWithoutRate } from './shifts.ts';
import { finiteCapacity, ordersFromModels, type CapacityPlan } from './finite-capacity.ts';
import { changeoverPlan } from './changeover.ts';

export interface DeliveryPlan {
  plan: CapacityPlan;
  /** Pieces an hour at the engine's bottleneck, or null when no cycle is recorded. */
  perHour: number | null;
  /** Minutes the plant runs in one working day, downtime taken out. */
  dayMinutes: number | null;
  /** The volume the run is sized on: one period of demand, split by each model's share. */
  runUnits: number | null;
  /** Part numbers with no due date recorded, so nothing can be said about them being late. */
  modelsWithoutDueDate: string[];
  /** Station codes with no performance rate, whose times are therefore nominal. */
  stationsWithoutRate: string[];
  /** The order the models run in: the optimiser's, to pay the least changeover time. */
  sequence: string[];
  /** Minutes the optimiser's sequence saves over the order the part numbers are listed in. */
  changeoverSavedMinutes: number | null;
  flags: string[];
}

/** One period of demand, which is what a mixed-model run is sized on. */
export function runUnitsOf(project: FlowProject): number | null {
  const { demandUnitsPerPeriod, demandPeriodDays } = project.operatingParams;
  if (!Number.isFinite(demandUnitsPerPeriod) || demandUnitsPerPeriod <= 0) return null;
  const days = Number.isFinite(demandPeriodDays) && demandPeriodDays > 0 ? demandPeriodDays : 1;
  return demandUnitsPerPeriod / days;
}

export function deliveryPlan(project: FlowProject, start: Date = new Date()): DeliveryPlan {
  const evaluation = evaluateProject(project);
  const { metrics } = evaluation;
  const perHour = metrics.bottleneckCycleTime > 0 ? Math.floor(3600 / metrics.bottleneckCycleTime) : null;
  const dayMinutes = availableMinutesPerDay(project.operatingParams);
  const runUnits = runUnitsOf(project);
  const models = project.models ?? [];
  // The run follows the optimiser's changeover sequence, not the order the part numbers happen to be
  // listed in: the sequence is a decision the plant can act on, the list order is not.
  const changeover = changeoverPlan({
    models,
    perHour,
    availableSecondsPerShift: (dayMinutes ?? 0) * 60,
  });
  const byId = new Map(models.map((model) => [model.id, model]));
  const sequenced = changeover.order.map((step) => byId.get(step.modelId)).filter((model): model is NonNullable<typeof model> => Boolean(model));
  const orders = ordersFromModels(sequenced, runUnits);
  const plan = finiteCapacity({ orders, perHour, dayMinutes, calendar: project.calendar ?? null, start });
  const modelsWithoutDueDate = models.filter((model) => !model.dueDate).map((model) => model.name);
  const noRate = stationsWithoutRate(project.stations);
  const flags = [...plan.flags];
  if (modelsWithoutDueDate.length) flags.push('models_without_due_date');
  if (noRate.length) flags.push('stations_without_rate');
  if (metrics.assessment.status !== 'valid') flags.push('balance_not_valid');
  return {
    plan, perHour, dayMinutes, runUnits, modelsWithoutDueDate, stationsWithoutRate: noRate,
    sequence: sequenced.map((model) => model.name),
    changeoverSavedMinutes: changeover.savedMinutes,
    flags: [...new Set(flags)],
  };
}

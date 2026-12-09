/**
 * The money side of a candidate line: what it makes in a shift, and what it costs in a month.
 *
 * Every figure here is the engine's own: capacity from calculateLineMetrics (OEE-adjusted, the
 * way the line really runs) and money from computeLineCost. This module only puts the two next to
 * each other, so a proposal can be judged on output and cost at the same time instead of on
 * stations alone.
 *
 * A missing input comes back null with a flag naming what is missing. Nothing is assumed: no
 * labour rate means no monthly cost, an invalid balance means no output claim.
 */
import type { CostingSettings, OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { computeLineCost } from '../../shared/money-math.mjs';

export interface CandidateEconomics {
  stations: number;
  operators: number;
  efficiencyPercent: number | null;
  /** Pieces the line really makes in one shift: the OEE-adjusted day split by the shift count. */
  outputPerShift: number | null;
  /** The same over the recorded working days, so it sits beside a monthly cost. */
  outputPerMonth: number | null;
  /** Labour for the recorded working days at the recorded rate. */
  labourCostPerMonth: number | null;
  /** Labour, overhead and material for one piece, as the money layer computes it. */
  costPerUnit: number | null;
  currency: string;
  /** Stable codes for what is missing, so the screen says it in the reader's language. */
  flags: string[];
}

export function candidateEconomics(input: {
  stations: Workstation[];
  tasks: Task[];
  operatingParams: OperatingParameters;
  costing?: CostingSettings;
  /** The people-equivalent standing on each station, when a crew is recorded. */
  people?: Record<string, number>;
}): CandidateEconomics {
  const { stations, tasks, operatingParams, costing, people = {} } = input;
  const metrics = calculateLineMetrics(stations, tasks, operatingParams, people);
  const cost = computeLineCost({ costing: costing ?? {}, metrics, params: operatingParams });

  const shifts = Number.isFinite(operatingParams.shiftsPerDay) ? operatingParams.shiftsPerDay : 0;
  const workingDays = Number.isFinite(costing?.workingDaysPerMonth) ? (costing?.workingDaysPerMonth as number) : 0;
  const valid = metrics.assessment.status === 'valid';

  // A balance the engine refuses never claims an output figure, for the same reason it never
  // claims takt: the number would be a plan the line cannot run.
  const outputPerShift = valid && shifts > 0
    ? Math.floor(metrics.effectiveDailyCapacity / shifts)
    : null;
  const outputPerMonth = outputPerShift !== null && workingDays > 0 && shifts > 0
    ? outputPerShift * shifts * workingDays
    : null;

  const flags = [...cost.flags];
  if (!valid) flags.push('output_unavailable');
  if (!(workingDays > 0)) flags.push('missing_working_days');

  return {
    stations: metrics.actualWorkstationsCount,
    operators: metrics.actualOperatorsCount,
    efficiencyPercent: metrics.bottleneckCycleTime > 0 ? metrics.lineBalancingEfficiencyPercent : null,
    outputPerShift,
    outputPerMonth,
    labourCostPerMonth: cost.monthlyLabourCost,
    costPerUnit: cost.totalCostPerUnit,
    currency: costing?.currency ?? 'EGP',
    flags: [...new Set(flags)],
  };
}

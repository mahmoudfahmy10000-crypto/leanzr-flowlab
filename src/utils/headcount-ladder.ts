/**
 * The headcount ladder: what the line looks like at 6, 8, 10 or 12 operators, and what each
 * one costs per piece.
 *
 * For each headcount the same optimizer packs the same work into that many stages, so the rows
 * differ only by how much work each person carries. A demand range is the input because that is
 * how a factory with a lumpy order book thinks: the ladder answers "at this headcount, can we
 * cover the low week and the high week, and what does a piece cost".
 */
import type { FlowProject } from '../types/flowlab.ts';
import { runRPWOptimization } from './line-balancing-optimizer.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { withDefaults } from './project-defaults.ts';

export interface LadderRow {
  /** The headcount the line was sized for. */
  operators: number;
  /** Stages the optimizer actually needed at this headcount. */
  stations: number;
  /** People actually standing on the line: the sum of the stations' operator counts. */
  lineOperators: number;
  cycleSeconds: number | null;
  /** Pieces the line can make in one shift at that cycle, nominal (before OEE). */
  capacityPerShift: number | null;
  efficiencyPercent: number | null;
  /** Labour plus material for one piece, in the project's currency. */
  costPerPiece: number | null;
  labourPerPiece: number | null;
  /** Covers the highest demand in the range. */
  coversHigh: boolean;
  /** Covers the lowest demand in the range. */
  coversLow: boolean;
  /** Work the optimizer could not place: the headcount is not enough for the work. */
  unplacedTasks: number;
}

export interface HeadcountLadder {
  rows: LadderRow[];
  availableSecondsPerShift: number;
  totalWorkSeconds: number;
  demandLow: number;
  demandHigh: number;
  /** The fewest operators that still cover the high demand; null when none of them does. */
  recommended: number | null;
  currency: string;
}

export const DEFAULT_HEADCOUNTS = [6, 8, 10, 12];

export function headcountLadder(project: FlowProject, options: {
  demandLow: number;
  demandHigh: number;
  headcounts?: number[];
}): HeadcountLadder {
  const prepared = withDefaults(project);
  const params = prepared.operatingParams;
  const availableSecondsPerShift = Math.max(0, params.hoursPerShift * 3600 - params.plannedDowntimeMinutesPerShift * 60);
  const totalWorkSeconds = prepared.tasks.reduce((total, task) => total + (Number.isFinite(task.duration) ? task.duration : 0), 0);
  const rate = prepared.costing.labourRatePerHour;
  const paidHours = prepared.costing.paidHoursPerShift || params.hoursPerShift;
  const material = prepared.costing.materialPerUnit;
  const headcounts = (options.headcounts?.length ? options.headcounts : DEFAULT_HEADCOUNTS).filter((count) => count > 0);

  const rows: LadderRow[] = headcounts.map((operators) => {
    const targetCycle = totalWorkSeconds > 0 ? totalWorkSeconds / operators : 0;
    const result = targetCycle > 0
      ? runRPWOptimization(prepared.tasks, targetCycle, prepared.stations)
      : null;
    const stations = result?.stations ?? [];
    const metrics = result ? calculateLineMetrics(stations, result.tasks, params) : null;
    const cycle = metrics && metrics.bottleneckCycleTime > 0 ? metrics.bottleneckCycleTime : null;
    const capacityPerShift = cycle === null ? null : Math.floor(availableSecondsPerShift / cycle);
    const lineOperators = stations.reduce((total, station) => total + (station.operatorCount || 1), 0);
    // A rate nobody configured is unknown, not free: the cost is left empty instead of printed as zero.
    const labourPerPiece = rate > 0 && capacityPerShift && capacityPerShift > 0
      ? (lineOperators * rate * paidHours) / capacityPerShift
      : null;
    return {
      operators,
      stations: stations.length,
      lineOperators,
      cycleSeconds: cycle,
      capacityPerShift,
      efficiencyPercent: metrics ? metrics.lineBalancingEfficiencyPercent : null,
      costPerPiece: labourPerPiece === null ? null : labourPerPiece + material,
      labourPerPiece,
      coversHigh: capacityPerShift !== null && capacityPerShift >= options.demandHigh,
      coversLow: capacityPerShift !== null && capacityPerShift >= options.demandLow,
      unplacedTasks: result?.unassignedTasksCount ?? prepared.tasks.length,
    };
  });

  const covering = rows.filter((row) => row.coversHigh);
  // The fewest people that still covers the peak week: more than that is money standing still.
  const recommended = covering.length ? Math.min(...covering.map((row) => row.operators)) : null;

  return {
    rows,
    availableSecondsPerShift,
    totalWorkSeconds,
    demandLow: options.demandLow,
    demandHigh: options.demandHigh,
    recommended,
    currency: prepared.costing.currency,
  };
}

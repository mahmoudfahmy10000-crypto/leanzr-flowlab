/**
 * Changeover between part numbers: what the switches cost, and which order pays for the fewest
 * of them.
 *
 * Each model carries the minutes it takes to switch the line *into* it. The first model of a run
 * is the one the line is already set up for, so its own changeover is not paid inside the cycle;
 * every other model is paid once. That makes the order matter: the longest changeover goes first,
 * where it is free, and the total is the sum of everything else.
 */
import type { ProductModel } from '../types/flowlab.ts';

export interface RunStep {
  modelId: string;
  name: string;
  changeoverMinutes: number;
  mixPercent: number;
}

export interface ChangeoverPlan {
  /** Suggested run order: longest changeover first. */
  order: RunStep[];
  /** The order the models are listed in today, for comparison. */
  asListed: RunStep[];
  totalMinutes: number;
  asListedMinutes: number;
  savedMinutes: number;
  shiftMinutes: number;
  /** Changeover time as a share of the shift. Null when the shift length is unknown. */
  shareOfShiftPercent: number | null;
  /** Pieces the changeover time costs at the line's current hourly output. Null when unknown. */
  lostPieces: number | null;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The minutes paid inside one full cycle, i.e. every model except the one that runs first. */
const cycleMinutes = (steps: RunStep[]) => (steps.length ? sum(steps.slice(1).map((step) => step.changeoverMinutes)) : 0);

export function changeoverPlan(input: {
  models: ProductModel[];
  /** Pieces the line makes in an hour now, from the morning plan. */
  perHour: number | null;
  availableSecondsPerShift: number;
}): ChangeoverPlan {
  const steps: RunStep[] = input.models.map((model) => ({
    modelId: model.id,
    name: model.name,
    changeoverMinutes: Number.isFinite(model.changeoverMinutes) ? Math.max(0, model.changeoverMinutes as number) : 0,
    mixPercent: model.mixPercent,
  }));

  const order = [...steps].sort((a, b) => b.changeoverMinutes - a.changeoverMinutes);
  const totalMinutes = cycleMinutes(order);
  const asListedMinutes = cycleMinutes(steps);
  const shiftMinutes = input.availableSecondsPerShift / 60;

  return {
    order,
    asListed: steps,
    totalMinutes,
    asListedMinutes,
    savedMinutes: asListedMinutes - totalMinutes,
    shiftMinutes,
    shareOfShiftPercent: shiftMinutes > 0 ? (totalMinutes / shiftMinutes) * 100 : null,
    lostPieces: input.perHour === null ? null : Math.round((totalMinutes / 60) * input.perHour),
  };
}

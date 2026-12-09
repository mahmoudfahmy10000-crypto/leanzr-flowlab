/**
 * Balancing across the whole model mix.
 *
 * The line runs several part numbers, each with its own share of the volume and its own time at
 * a station. A distribution that is perfect for the high-volume model can still be the peak when
 * the low-volume model passes through, so the balance is judged on the mix-weighted load of each
 * station, and the evidence for every model is reported next to the weighted total.
 *
 * Every station time here comes from the same rule the engine and the mix screen use
 * (`stationSecondsFor`): manual work is shared between the people on the station, machine time is
 * the machine's and is never divided. Nothing in this module invents a time.
 */
import type { ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { stationSecondsFor, taskRunsForModel, taskTimeForModel } from '../../shared/multi-model.mjs';

export interface MixShare { modelId: string; name: string; share: number }

export interface MixFlags { flags: string[] }

/**
 * The demand share of each model, normalised to the recorded mix.
 * A model with no usable percentage is reported as unknown, never silently dropped to zero.
 */
export function mixShares(models: ProductModel[] | undefined): { shares: MixShare[]; flags: string[] } {
  const list = models ?? [];
  const flags: string[] = [];
  if (!list.length) return { shares: [], flags };
  const usable = list.filter((model) => Number.isFinite(model.mixPercent) && model.mixPercent >= 0);
  if (usable.length !== list.length) flags.push('unknown_mix');
  const total = usable.reduce((sum, model) => sum + model.mixPercent, 0);
  if (usable.length && Math.abs(total - 100) > 0.01) flags.push('mix_not_100');
  const shares = usable.map((model) => ({
    modelId: model.id,
    name: model.name ?? model.id,
    share: total > 0 ? model.mixPercent / total : 0,
  }));
  if (total <= 0) flags.push('no_mix');
  return { shares, flags };
}

// The route rule and the per-model time live in the shared engine module, so the mix screen,
// the board and the optimizer cannot disagree about whether a step runs in a model.
export { taskRunsForModel };
const modelTime = taskTimeForModel as unknown as (task: Task, modelId: string) => number | null;

/**
 * The task's time for the average unit: each model's time weighted by its demand share.
 * With no recorded models this is exactly the task's own duration, so a single-model line
 * balances on the same numbers as before.
 */
export function taskMixTime(task: Task, shares: MixShare[]): number {
  if (!shares.length) return Number.isFinite(task.duration) ? task.duration : 0;
  let total = 0;
  for (const share of shares) {
    const time = modelTime(task, share.modelId);
    if (time === null) continue; // an unknown time is reported by the mix report, never counted as zero
    total += share.share * time;
  }
  return total;
}

export interface MixStationLoad { stationId: string; code: string; seconds: number }
export interface MixModelLoad {
  modelId: string; name: string; share: number;
  stationTimes: MixStationLoad[];
  cycle: number; bottleneckStationId: string | null; bottleneckCode: string | null;
  workContentSeconds: number;
  meetsTarget: boolean;
}
export interface MixBalance {
  models: MixModelLoad[];
  stations: MixStationLoad[];
  /** The most loaded station for the average unit: what limits output on a mixed line. */
  peakSeconds: number;
  peakStationId: string | null;
  peakStationCode: string | null;
  /** Work content of the average unit, before it is divided between the people on a station. */
  workContentSeconds: number;
  efficiencyPercent: number;
  smoothnessIndex: number;
  target: number;
  meetsTarget: boolean;
  flags: string[];
}

/**
 * Per-model and mix-weighted station loads for one distribution of tasks to stations.
 * `target` is the per-station time budget the distribution is judged against.
 */
export function mixBalance(
  stations: Workstation[],
  tasks: Task[],
  shares: MixShare[],
  stationPeople: Record<string, number>,
  target: number,
): MixBalance {
  const flags: string[] = [];
  if (!shares.length) flags.push('no_models');
  const models: MixModelLoad[] = shares.map((share) => {
    const stationTimes = stations.map((station) => {
      const measured = stationSecondsFor(tasks, station, share.modelId, stationPeople);
      if (measured.unknown) flags.push('unknown_task_time');
      return { stationId: station.id, code: station.code, seconds: measured.seconds };
    });
    const peak = stationTimes.reduce((worst, entry) => (entry.seconds > worst.seconds ? entry : worst),
      { stationId: null as string | null, code: null as string | null, seconds: 0 });
    const workContent = tasks.reduce((sum, task) => sum + (modelTime(task, share.modelId) ?? 0), 0);
    return {
      modelId: share.modelId, name: share.name, share: share.share,
      stationTimes,
      cycle: peak.seconds,
      bottleneckStationId: peak.stationId,
      bottleneckCode: peak.code,
      workContentSeconds: workContent,
      meetsTarget: target > 0 && Number.isFinite(target) && peak.seconds <= target + 1e-6,
    };
  });

  const stationLoads: MixStationLoad[] = stations.map((station, index) => ({
    stationId: station.id,
    code: station.code,
    seconds: models.reduce((sum, model) => sum + model.share * model.stationTimes[index].seconds, 0),
  }));
  const peak = stationLoads.reduce((worst, entry) => (entry.seconds > worst.seconds ? entry : worst),
    { stationId: null as string | null, code: null as string | null, seconds: 0 });
  const workContent = models.reduce((sum, model) => sum + model.share * model.workContentSeconds, 0);
  const staffedOperators = stations.reduce((sum, station) => sum + Math.max(1, Math.floor(
    Number.isFinite(stationPeople?.[station.id]) && stationPeople[station.id] > 0
      ? stationPeople[station.id]
      : (Number.isFinite(station.operatorCount) ? station.operatorCount : 1))), 0);
  // Same efficiency the engine reports, with the average unit's work content and peak.
  const efficiency = peak.seconds > 0 && staffedOperators > 0
    ? Math.min(100, workContent / peak.seconds / staffedOperators * 100) : 0;
  const smoothness = stationLoads.reduce((total, entry) => Math.hypot(total, peak.seconds - entry.seconds), 0);

  return {
    models,
    stations: stationLoads,
    peakSeconds: peak.seconds,
    peakStationId: peak.stationId,
    peakStationCode: peak.code,
    workContentSeconds: workContent,
    efficiencyPercent: Number.isFinite(efficiency) ? efficiency : 0,
    smoothnessIndex: Number.isFinite(smoothness) ? smoothness : 0,
    target,
    meetsTarget: target > 0 && Number.isFinite(target) && peak.seconds <= target + 1e-6,
    flags: [...new Set(flags)],
  };
}

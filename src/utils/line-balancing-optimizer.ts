/** Deterministic precedence-aware heuristics under the shared sequential-station model. */
import type { Task, Workstation, LineCalculations, OperatingParameters, ProductModel } from '../types/flowlab.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { topologicalTaskOrder, validateLineModel } from './project-validation.ts';
import { buildUnits, stationRefusal, taskIsPinned, type ConstraintBlock, type Unit } from './optimizer-constraints.ts';
import { mixBalance, mixShares, taskMixTime, type MixBalance } from './mix-balancing.ts';
import { stationOperatorsFor } from '../../shared/multi-model.mjs';
import { absenceReport, type AbsenceReport } from './absence-robustness.ts';
import type { CrewRoster } from './absence-backfill.ts';
import { tr, localeNumber } from '../i18n/index.tsx';

/**
 * The mix the proposal is judged on: the models and their shares, plus the people-equivalent
 * standing on each station (the same map the engine and the board use).
 */
export interface MixContext {
  models?: ProductModel[];
  stationPeople?: Record<string, number>;
  /** Who stands where and what level they hold. When present, an absence is covered by moving somebody. */
  roster?: CrewRoster | null;
}

export interface OptimizationResult {
  algorithm: 'rpw' | 'lpt' | 'leveling';
  stations: Workstation[];
  tasks: Task[];
  stationsCount: number;
  maxCycleTime: number;
  efficiencyPercent: number;
  smoothnessIndex: number;
  unassignedTasksCount: number;
  assessment: LineCalculations['assessment'];
  summary: string;
  /**
   * Per-model and mix-weighted evidence for the proposal. Null when no model mix is recorded,
   * in which case every number is the single-model number the engine has always reported.
   */
  mix: MixBalance | null;
}

type Algorithm = OptimizationResult['algorithm'];

/** A refused move is a reason on the proposal, never a silent exception. */
function constraintReason(block: ConstraintBlock): LineCalculations['assessment']['reasons'][number] {
  const code = block.code === 'pinned_conflict' ? 'optimizer_pinned_conflict' : 'optimizer_constraint';
  return { code, status: 'infeasible', message: block.message };
}

/**
 * Iterative DAG traversal: a cyclic or malformed graph has no positional weights.
 * `durationOf` lets a mixed line weigh the graph by the average unit's time.
 */
export function calculatePositionalWeights(tasks: Task[], durationOf?: (task: Task) => number): Map<string, number> {
  const weight = (task: Task) => (durationOf ? durationOf(task) : task.duration);
  const { order, issues } = topologicalTaskOrder(tasks);
  if (issues.length || tasks.some((task) => !Number.isFinite(weight(task)) || weight(task) <= 0)) {
    return new Map();
  }
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const successors = new Map(tasks.map((task) => [task.id, new Set<string>()]));
  for (const task of tasks) {
    for (const predecessor of task.predecessors) successors.get(predecessor)!.add(task.id);
  }
  const weights = new Map<string, number>();
  // A successor appears after its predecessors in the topological order.
  for (const task of [...order].reverse()) {
    const id = task.id;
    const descendants = successors.get(id)!;
    for (const successor of [...descendants]) {
      for (const descendant of successors.get(successor)!) descendants.add(descendant);
    }
    weights.set(id, weight(taskMap.get(id)!) + [...descendants].reduce((sum, child) => sum + weight(taskMap.get(child)!), 0));
  }
  return weights;
}

function targetIssue(target: number): LineCalculations['assessment']['reasons'][number] | undefined {
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(3600 / target)) {
    return { code: 'optimizer_target', status: 'invalid', message: tr('Enter a finite, positive target cycle time within the supported numeric range.') };
  }
}

/** Only the time budget is synthetic; metrics and model validity come from the shared evaluator. */
function targetParameters(target: number): OperatingParameters {
  return {
    demandUnitsPerPeriod: targetIssue(target) ? 1 : 3600 / target,
    demandPeriodDays: 1,
    shiftsPerDay: 1,
    hoursPerShift: 1,
    plannedDowntimeMinutesPerShift: 0,
    oeeTargetPercent: 100,
    targetBufferPercent: 0,
  };
}

function finishResult(
  algorithm: Algorithm,
  stations: Workstation[],
  tasks: Task[],
  target: number,
  extraReasons: LineCalculations['assessment']['reasons'] = [],
  detail = '',
  mixContext?: MixContext,
): OptimizationResult {
  const metrics = calculateLineMetrics(stations, tasks, targetParameters(target));
  // A recorded mix is judged on the average unit's peak, not on one model's. The engine still
  // validates the model (routing, identities, resources); only the target comparison moves.
  const { shares } = mixShares(mixContext?.models);
  const mix = shares.length
    ? mixBalance(stations, tasks, shares, mixContext?.stationPeople ?? {}, target)
    : null;
  const cycleForTarget = mix ? mix.peakSeconds : metrics.bottleneckCycleTime;
  // Replace only the synthetic customer-takt comparison with the original target.
  // A reciprocal round trip can move decimal boundaries by an ulp; validity,
  // routing, completeness and resource reasons still come from the evaluator.
  const reasons = [...metrics.assessment.reasons.filter((reason) => reason.code !== 'OVER_TAKT'), ...extraReasons];
  const invalidTarget = targetIssue(target);
  if (invalidTarget) reasons.push(invalidTarget);
  if (!invalidTarget && cycleForTarget > target) {
    reasons.push({ code: 'optimizer_target_exceeded', status: 'infeasible', message: tr('Returned station load {load}s exceeds the {target}s target. Increase the target or revise the allocation; indivisible tasks cannot be accelerated by adding operators.', { load: cycleForTarget.toFixed(1), target: target.toFixed(1) }) });
  }
  const uniqueReasons = reasons.filter((reason, index) => reasons.findIndex((other) => other.code === reason.code && other.message === reason.message) === index);
  const status = (['invalid', 'incomplete', 'unsupported', 'infeasible'] as const).find((state) => uniqueReasons.some((reason) => reason.status === state)) ?? 'valid';
  const assessment: LineCalculations['assessment'] = { ...metrics.assessment, status, reasons: uniqueReasons };
  const stationIds = new Set(stations.map((station) => station.id));
  const unassignedTasksCount = tasks.filter((task) => !task.assignedStationId || !stationIds.has(task.assignedStationId)).length;
  const summary = tr('{algorithm} proposal: {status}. {assigned}/{total} tasks allocated across {stations} stations; bottleneck {cycle}s, efficiency {efficiency}%.', {
    algorithm: algorithm.toUpperCase(),
    status: tr(status),
    assigned: tasks.length - unassignedTasksCount,
    total: tasks.length,
    stations: stations.length,
    // Numbers in a sentence written outside a component still follow the reader's digits,
    // otherwise the Arabic summary shows Latin figures inside an Arabic sentence.
    cycle: localeNumber(cycleForTarget, 1),
    efficiency: localeNumber(mix ? mix.efficiencyPercent : metrics.lineBalancingEfficiencyPercent, 1),
  }) + (detail ? ` ${detail}` : '');
  return {
    algorithm,
    stations,
    tasks,
    stationsCount: stations.length,
    maxCycleTime: cycleForTarget,
    efficiencyPercent: mix ? mix.efficiencyPercent : metrics.lineBalancingEfficiencyPercent,
    smoothnessIndex: mix ? mix.smoothnessIndex : metrics.smoothnessIndex,
    unassignedTasksCount,
    assessment,
    summary,
    mix,
  };
}

/** Reserve identities from the entire original station list, including stations not reused. */
function createStations(count: number, existing: Workstation[]): Workstation[] {
  const usedIds = new Set(existing.map((station) => station.id));
  const usedCodes = new Set(existing.map((station) => station.code.trim().toLocaleLowerCase('en-US')));
  let nextId = 1;
  let nextCode = 1;
  return Array.from({ length: count }, (_, index) => {
    if (existing[index]) return { ...existing[index] };
    while (usedIds.has(`station-${nextId}`)) nextId++;
    while (usedCodes.has(`st-${String(nextCode).padStart(2, '0')}`)) nextCode++;
    const id = `station-${nextId++}`;
    const code = `ST-${String(nextCode++).padStart(2, '0')}`;
    usedIds.add(id);
    usedCodes.add(code.toLocaleLowerCase('en-US'));
    return { id, code, name: `Station ${index + 1}`, operatorCount: 1 };
  });
}

function runPacking(tasks: Task[], target: number, existingStations: Workstation[], algorithm: 'rpw' | 'lpt', mixContext?: MixContext): OptimizationResult {
  // Packing rebuilds assignments, but never repairs malformed identities, fields, or graphs.
  const issues = validateLineModel(existingStations, tasks.map((task) => ({ ...task, assignedStationId: null })));
  if (issues.length || targetIssue(target)) {
    return finishResult(algorithm, existingStations.map((station) => ({ ...station })), tasks.map((task) => ({ ...task })), target,
      issues.map((issue) => ({ code: issue.code, message: issue.message, status: 'invalid' as const })));
  }
  const { units, blocked } = buildUnits(tasks, existingStations);
  // Every load on a mixed line is the average unit's load: each model's time for the task,
  // weighted by that model's share of the volume. With no models recorded this is the plain
  // duration, so a single-model line balances exactly as before.
  const { shares } = mixShares(mixContext?.models);
  const timeOf = (task: Task) => (shares.length ? taskMixTime(task, shares) : task.duration);
  const unitTime = (unit: Unit) => unit.members.reduce((total, task) => total + timeOf(task), 0);
  const weights = algorithm === 'rpw' ? calculatePositionalWeights(tasks, timeOf) : new Map<string, number>();
  const unitWeight = (unit: Unit) => unit.members.reduce((total, task) => total + (weights.get(task.id) ?? timeOf(task)), 0);
  const ordered = [...units].sort((a, b) => (algorithm === 'rpw' ? unitWeight(b) - unitWeight(a) : 0) || unitTime(b) - unitTime(a) || a.id.localeCompare(b.id));

  const slots: { station: Workstation; load: number }[] = [];
  const placedTaskStation = new Map<string, string>();
  const place = (unit: Unit, station: Workstation) => {
    for (const member of unit.members) placedTaskStation.set(member.id, station.id);
  };

  // A pinned unit keeps the station it stands on, and that station keeps its people and its time.
  for (const unit of ordered.filter((entry) => entry.pinnedStationId)) {
    let slot = slots.find((entry) => entry.station.id === unit.pinnedStationId);
    if (!slot) {
      const home = existingStations.find((station) => station.id === unit.pinnedStationId);
      if (!home) {
        blocked.push({ taskId: unit.members[0].id, code: 'no_station', message: tr('{tasks} are pinned to a station that no longer exists.', { tasks: unit.members.map((member) => member.code).join('، ') }) });
        continue;
      }
      slot = { station: { ...home }, load: 0 };
      slots.push(slot);
    }
    slot.load += unitTime(unit);
    place(unit, slot.station);
  }

  const remaining = ordered.filter((entry) => !entry.pinnedStationId);
  while (remaining.length) {
    const eligible = remaining.filter((unit) => unit.predecessors.every((id) => placedTaskStation.has(id)));
    if (!eligible.length) break; // Defensive: the shared DAG validator should already exclude this case.
    let chosenUnit: Unit | null = null;
    let chosenSlot: { station: Workstation; load: number } | null = null;
    const stationIndex = (stationId: string | undefined) => (stationId ? slots.findIndex((entry) => entry.station.id === stationId) : -1);
    // A unit may only stand on a station at or after every station its predecessors stand on,
    // so a proposal never puts a step ahead of the step that feeds it.
    const precedenceFits = (unit: Unit, index: number) => unit.predecessors.every((id) => {
      const at = stationIndex(placedTaskStation.get(id));
      return at >= 0 && at <= index;
    });
    for (const [index, slot] of slots.entries()) {
      for (const unit of eligible) {
        if (slot.load + unitTime(unit) > target) continue;
        if (!precedenceFits(unit, index)) continue;
        if (stationRefusal(unit, slot.station, placedTaskStation, tasks)) continue;
        chosenUnit = unit;
        chosenSlot = slot;
        break;
      }
      if (chosenUnit) break;
    }
    if (!chosenUnit) {
      const next = eligible[0];
      const created = createStations(slots.length + 1, existingStations)[slots.length];
      const refusal = stationRefusal(next, created, placedTaskStation, tasks);
      if (refusal) {
        blocked.push(refusal);
        remaining.splice(remaining.indexOf(next), 1);
        continue;
      }
      // Nothing fits an existing station, so this unit opens one. Oversize work stays visible
      // as an explicitly infeasible proposal, never as balanced, and never loops forever.
      slots.push({ station: created, load: unitTime(next) });
      place(next, created);
      remaining.splice(remaining.indexOf(next), 1);
      continue;
    }
    chosenSlot!.load += unitTime(chosenUnit);
    place(chosenUnit, chosenSlot!.station);
    remaining.splice(remaining.indexOf(chosenUnit), 1);
  }

  const stations = slots.map((slot) => slot.station);
  const updatedTasks = tasks.map((task) => ({ ...task, assignedStationId: placedTaskStation.get(task.id) ?? null }));
  const constraintReasons = blocked.map((entry) => constraintReason(entry));
  return finishResult(algorithm, stations, updatedTasks, target, constraintReasons,
    constraintReasons.length ? `${constraintReasons.length} constraint(s) stopped a move; see the reasons list.` : '', mixContext);
}

export function runRPWOptimization(tasks: Task[], targetCycleTime: number, existingStations: Workstation[] = [], mixContext?: MixContext): OptimizationResult {
  return runPacking(tasks, targetCycleTime, existingStations, 'rpw', mixContext);
}

export function runLPTOptimization(tasks: Task[], targetCycleTime: number, existingStations: Workstation[] = [], mixContext?: MixContext): OptimizationResult {
  return runPacking(tasks, targetCycleTime, existingStations, 'lpt', mixContext);
}

/** Adjacent task moves minimize squared station load using one authoritative, current assignment map. */
export function runSmoothnessLeveling(stations: Workstation[], tasks: Task[], maxAllowedCycleTime: number, mixContext?: MixContext): OptimizationResult {
  const clonedStations = stations.map((station) => ({ ...station }));
  const clonedTasks = tasks.map((task) => ({ ...task }));
  const initial = finishResult('leveling', clonedStations, clonedTasks, maxAllowedCycleTime, [], '', mixContext);
  if (initial.assessment.status === 'invalid' || initial.assessment.status === 'incomplete' || targetIssue(maxAllowedCycleTime)) return initial;
  const stationIndex = new Map(stations.map((station, index) => [station.id, index]));
  const assignment = new Map(clonedTasks.map((task) => [task.id, stationIndex.get(task.assignedStationId!)!]));
  const successors = new Map(tasks.map((task) => [task.id, [] as string[]]));
  for (const task of tasks) for (const predecessor of task.predecessors) successors.get(predecessor)!.push(task.id);
  // Leveling evens the average unit's load, so the mix decides which moves are improvements.
  const { shares } = mixShares(mixContext?.models);
  const timeOf = (task: Task) => (shares.length ? taskMixTime(task, shares) : task.duration);
  // Leveling evens each station's cycle, the number the board shows: manual work shared between
  // the people standing there, plus the machine's own time. Summing raw task time instead would
  // trade a two-person station against a one-person station as if an hour cost the same on both,
  // and could report a proposal whose bottleneck is worse than the one it started from.
  const stationOperators = stations.map((station) => stationOperatorsFor(station, mixContext?.stationPeople ?? {}) as number);
  const manual = stations.map((station) => clonedTasks.filter((task) => task.assignedStationId === station.id && task.kind !== 'machine').reduce((sum, task) => sum + timeOf(task), 0));
  const machine = stations.map((station) => clonedTasks.filter((task) => task.assignedStationId === station.id && task.kind === 'machine').reduce((sum, task) => sum + timeOf(task), 0));
  const cycleAt = (index: number) => manual[index] / stationOperators[index] + machine[index];
  let passes = 0;
  const blocked: ConstraintBlock[] = [];
  for (; passes < 50; passes++) {
    let improved = false;
    for (const task of clonedTasks) {
      // A task tied to its station, or standing on a machine cell, is not moved by leveling either.
      if (taskIsPinned(task, stations)) continue;
      const from = assignment.get(task.id)!;
      for (const to of [from - 1, from + 1]) {
        if (to < 0 || to >= stations.length) continue;
        const isMachine = task.kind === 'machine';
        const cycleAfterMove = isMachine
          ? machine[to] + timeOf(task) + manual[to] / stationOperators[to]
          : (manual[to] + timeOf(task)) / stationOperators[to] + machine[to];
        if (cycleAfterMove > maxAllowedCycleTime) continue;
        if (task.predecessors.some((id) => assignment.get(id)! > to) || successors.get(task.id)!.some((id) => assignment.get(id)! < to)) continue;
        const placedNow = new Map(clonedTasks.map((entry) => [entry.id, stations[assignment.get(entry.id)!].id]));
        const refusal = stationRefusal(
          { id: task.id, duration: task.duration, members: [task], predecessors: [], pinnedStationId: null },
          stations[to], placedNow, tasks,
        );
        if (refusal) {
          if (!blocked.some((entry) => entry.message === refusal.message)) blocked.push(refusal);
          continue;
        }
        if (task.zoneId && clonedTasks.some((mate) => mate.zoneId === task.zoneId && mate.id !== task.id && assignment.get(mate.id) !== from)) {
          const message = `${task.code} is in zone ${task.zoneId} with a task on another station; the zone must move as one.`;
          if (!blocked.some((entry) => entry.message === message)) blocked.push({ taskId: task.id, code: 'zone', message });
          continue;
        }
        const cycleAfterLeave = isMachine
          ? machine[from] - timeOf(task) + manual[from] / stationOperators[from]
          : (manual[from] - timeOf(task)) / stationOperators[from] + machine[from];
        const before = Math.abs(cycleAt(from) - cycleAt(to));
        const after = Math.abs(cycleAfterLeave - cycleAfterMove);
        if (after >= before - 1e-9) continue;
        if (isMachine) { machine[from] -= timeOf(task); machine[to] += timeOf(task); }
        else { manual[from] -= timeOf(task); manual[to] += timeOf(task); }
        assignment.set(task.id, to);
        task.assignedStationId = stations[to].id;
        improved = true;
        break;
      }
    }
    if (!improved) break;
  }
  const constraintReasons = blocked.map((entry) => constraintReason(entry));
  return finishResult('leveling', clonedStations, clonedTasks, maxAllowedCycleTime, constraintReasons,
    `Leveling stopped after ${passes + 1} passes; this heuristic does not prove an optimum.${constraintReasons.length ? ` ${constraintReasons.length} constraint(s) stopped a move.` : ''}`, mixContext);
}

/** A line packed at this fraction of the target keeps slack on every station for an absence. */
export const ROBUST_SLACK_FACTOR = 0.8;

export type RobustLabel = 'rpw' | 'lpt' | 'rpw_leveling' | 'lpt_leveling' | 'rpw_slack';

export interface RobustCandidate {
  label: RobustLabel;
  result: OptimizationResult;
  /** How this distribution holds up with one and two people out. */
  report: AbsenceReport;
  /** A distribution the line can actually run: a valid model with every task placed. */
  eligible: boolean;
  meetsTarget: boolean;
}

export interface AbsenceRobustResult {
  /** The least fragile eligible distribution: the pick, which is not always the fewest stations. */
  chosen: OptimizationResult;
  chosenLabel: RobustLabel;
  candidates: RobustCandidate[];
  absences: number[];
  /**
   * What the pick gives up now against the distribution that uses the fewest stations:
   * extra stations, efficiency and bottleneck. Null when there is nothing to trade.
   */
  tradeoff: { extraStations: number; efficiencyDeltaPercent: number; peakDeltaSeconds: number } | null;
  /** The tightest packing on the table, so the screen can name what the pick gives up against it. */
  fewest: { label: RobustLabel; stations: number; operators: number; efficiencyPercent: number; score: number } | null;
  flags: string[];
}

const robustOrder: RobustLabel[] = ['rpw', 'lpt', 'rpw_leveling', 'lpt_leveling', 'rpw_slack'];

/** Tasks to stations, so two heuristics that land on the same distribution are offered once. */
function distributionSignature(result: OptimizationResult): string {
  return [...result.tasks]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((task) => `${task.id}>${task.assignedStationId ?? '-'}`)
    .join(',');
}

/**
 * Score the distributions the engine can produce and pick the one that loses the least output
 * when people are out, rather than the one that needs the fewest stations.
 *
 * The candidates are the existing heuristics at the same target plus one packing at a fraction
 * of it, which buys slack at the cost of stations. Every number comes from the engine; this
 * function only compares them.
 */
export function runAbsenceRobustBalancing(
  tasks: Task[], target: number, existingStations: Workstation[] = [],
  mixContext?: MixContext, absences: number[] = [1, 2],
): AbsenceRobustResult {
  const rpw = runRPWOptimization(tasks, target, existingStations, mixContext);
  const lpt = runLPTOptimization(tasks, target, existingStations, mixContext);
  const rpwLeveled = runSmoothnessLeveling(rpw.stations, rpw.tasks, target, mixContext);
  const lptLeveled = runSmoothnessLeveling(lpt.stations, lpt.tasks, target, mixContext);
  const slackTarget = Number.isFinite(target) && target > 0 ? target * ROBUST_SLACK_FACTOR : target;
  const slack = runRPWOptimization(tasks, slackTarget, existingStations, mixContext);

  const produced: { label: RobustLabel; result: OptimizationResult }[] = [
    { label: 'rpw', result: rpw },
    { label: 'lpt', result: lpt },
    { label: 'rpw_leveling', result: rpwLeveled },
    { label: 'lpt_leveling', result: lptLeveled },
    { label: 'rpw_slack', result: slack },
  ];

  const seen = new Set<string>();
  const candidates: RobustCandidate[] = [];
  for (const entry of produced) {
    const signature = distributionSignature(entry.result);
    if (seen.has(signature)) continue;
    seen.add(signature);
    candidates.push({
      label: entry.label,
      result: entry.result,
      report: absenceReport({
        stations: entry.result.stations,
        tasks: entry.result.tasks,
        models: mixContext?.models,
        stationPeople: mixContext?.stationPeople,
        roster: mixContext?.roster,
        target,
        absences,
      }),
      eligible: entry.result.assessment.status === 'valid' && entry.result.unassignedTasksCount === 0,
      meetsTarget: entry.result.maxCycleTime <= target + 1e-6,
    });
  }

  const flags: string[] = [];
  const meets = candidates.filter((candidate) => candidate.eligible && candidate.meetsTarget);
  const pool = meets.length ? meets : candidates.filter((candidate) => candidate.eligible);
  if (!meets.length) flags.push('no_candidate_meets_target');
  if (!pool.length) flags.push('no_eligible_candidate');

  const deepest = (candidate: RobustCandidate) => candidate.report.levels[candidate.report.levels.length - 1] ?? null;
  const shallow = (candidate: RobustCandidate) => candidate.report.levels[0] ?? null;
  // Least fragile first: the most output still made on an ordinary short-staffed day, then the
  // fewer ways to stop the line, then the better single worst case. Only then the usual balance
  // order. Output is absolute, so a slower line cannot win by keeping a larger share of less.
  const ranked = [...pool].sort((a, b) =>
    b.report.score - a.report.score
    || (shallow(b)?.meanOutputPerHour ?? 0) - (shallow(a)?.meanOutputPerHour ?? 0)
    || (deepest(a)?.stoppedScenarioCount ?? 0) - (deepest(b)?.stoppedScenarioCount ?? 0)
    || (deepest(b)?.worst?.outputPerHour ?? 0) - (deepest(a)?.worst?.outputPerHour ?? 0)
    || a.result.stationsCount - b.result.stationsCount
    || a.result.maxCycleTime - b.result.maxCycleTime
    || b.result.efficiencyPercent - a.result.efficiencyPercent
    || robustOrder.indexOf(a.label) - robustOrder.indexOf(b.label));

  // A refused or unusable set of distributions never claims to be robust: the plain packing stands.
  const chosen = ranked[0] ?? candidates[0] ?? { label: 'rpw' as RobustLabel, result: rpw };
  if (!ranked.length) flags.push('fell_back_to_packing');

  const fewest = [...(pool.length ? pool : candidates)]
    .sort((a, b) => a.result.stationsCount - b.result.stationsCount
      || a.result.maxCycleTime - b.result.maxCycleTime
      || robustOrder.indexOf(a.label) - robustOrder.indexOf(b.label))[0] ?? null;
  const tradeoff = fewest && fewest.label !== chosen.label
    ? {
      extraStations: chosen.result.stationsCount - fewest.result.stationsCount,
      efficiencyDeltaPercent: chosen.result.efficiencyPercent - fewest.result.efficiencyPercent,
      peakDeltaSeconds: chosen.result.maxCycleTime - fewest.result.maxCycleTime,
    }
    : null;
  if (tradeoff && tradeoff.extraStations > 0) flags.push('gives_up_stations');
  if (tradeoff && tradeoff.efficiencyDeltaPercent < -1e-6) flags.push('gives_up_efficiency');

  return {
    chosen: chosen.result,
    chosenLabel: chosen.label,
    candidates,
    absences,
    tradeoff,
    fewest: fewest
      ? {
        label: fewest.label,
        stations: fewest.result.stationsCount,
        operators: fewest.report.operators,
        efficiencyPercent: fewest.result.efficiencyPercent,
        score: fewest.report.score,
      }
      : null,
    flags: [...new Set(flags)],
  };
}

export interface ProposalComparison {
  /** Which proposal is the better balance for the same target. */
  better: 'chosen' | 'baseline';
  /** The dimensions where the chosen proposal is worse than the baseline. */
  worseOn: ('status' | 'target' | 'stations' | 'cycle' | 'efficiency')[];
}

/**
 * Which of two proposals is the better balance for one target, in the order a line engineer
 * reads them: a usable proposal first, then one that meets the target, then the fewest stations
 * for that target, then the shortest bottleneck, then the highest efficiency.
 *
 * Leveling keeps the stations it is given, so on a line that a fresh packing can collapse it
 * lands on a worse balance. The dialog has to say that rather than present it as the proposal.
 */
export function compareProposals(chosen: OptimizationResult, baseline: OptimizationResult, target: number): ProposalComparison {
  const meetsTarget = (result: OptimizationResult) => target > 0 && Number.isFinite(target) && result.maxCycleTime <= target + 1e-6;
  const rank = (result: OptimizationResult) => [
    result.assessment.status === 'valid' ? 1 : 0,
    meetsTarget(result) ? 1 : 0,
    -result.stationsCount,
    -Number(result.maxCycleTime.toFixed(6)),
    Number(result.efficiencyPercent.toFixed(6)),
  ];
  const worseOn: ProposalComparison['worseOn'] = [];
  if (chosen.assessment.status !== 'valid' && baseline.assessment.status === 'valid') worseOn.push('status');
  if (!meetsTarget(chosen) && meetsTarget(baseline)) worseOn.push('target');
  if (chosen.stationsCount > baseline.stationsCount) worseOn.push('stations');
  if (chosen.maxCycleTime > baseline.maxCycleTime + 1e-6) worseOn.push('cycle');
  if (chosen.efficiencyPercent < baseline.efficiencyPercent - 1e-6) worseOn.push('efficiency');
  const a = rank(chosen);
  const b = rank(baseline);
  for (let index = 0; index < a.length; index++) {
    if (Math.abs(a[index] - b[index]) > 1e-9) return { better: a[index] > b[index] ? 'chosen' : 'baseline', worseOn };
  }
  return { better: 'chosen', worseOn: [] };
}

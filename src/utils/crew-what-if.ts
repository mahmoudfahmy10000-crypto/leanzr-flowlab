/**
 * What happens to the work when the crew changes size.
 *
 * The factory question is "I have ten people; one is out — who holds which card now, what does each
 * station take, and what does the shift still make?" The absence screen answers it for one named
 * person; this answers it for a headcount the planner chooses, and it reports every card.
 *
 * Everything comes from the same engine the morning screen uses: `absencePlan` covers the gap in
 * the plant's order (the person already there, then the same department, then another department,
 * then splitting the steps across the neighbours, then a stopped station) and returns the stations
 * and the steps as they stand afterwards. Nothing here re-computes capacity by hand, so the number
 * a planner sees is the number the line board shows.
 */
import type { FlowProject, Task } from '../types/flowlab.ts';
import { absencePlan } from './evaluate.ts';

export interface CardHolder {
  id: string;
  name: string;
  levelName: string | null;
}

export interface CardAssignment {
  taskId: string;
  code: string;
  name: string;
  seconds: number;
  stationId: string | null;
  stationCode: string | null;
  /** Who holds the card after the change. Empty when the station has nobody on it. */
  holders: CardHolder[];
  /** The station the card was on before the change, when it moved. */
  fromStationCode: string | null;
  moved: boolean;
}

export interface StationAfter {
  stationId: string;
  code: string;
  name: string;
  seconds: number | null;
  workers: string[];
  unmanned: boolean;
}

export interface RemovalOption {
  id: string;
  name: string;
  /** What the line would make if this person were the one taken off. Null when it cannot run. */
  capacityAfter: number | null;
  /** Units the shift would lose against the full crew. */
  unitsLost: number | null;
  /** True for the person the plan actually takes off. */
  chosen: boolean;
}

export interface CrewWhatIf {
  fromWorkers: number;
  toWorkers: number;
  /** Who leaves the line, in the order the engine took them out. */
  removed: { id: string; name: string }[];
  /** Every person who could have been taken off, with what each choice would cost. */
  alternatives: RemovalOption[];
  cards: CardAssignment[];
  moves: { workerId: string; name: string; fromCode: string | null; toCode: string }[];
  splits: { taskCode: string; fromCode: string; toCode: string }[];
  before: { capacityPerShift: number | null; lineCycle: number | null; stations: StationAfter[] };
  after: { capacityPerShift: number | null; lineCycle: number | null; stations: StationAfter[] };
  /** After minus before. Negative is a loss; zero means the line still makes the plan. */
  difference: { units: number | null; percent: number | null; minutesToRecover: number | null };
  /** True when a station is left with nobody and the line stops there. */
  lineDown: boolean;
}

const stationsView = (
  evaluation: { stations: { stationId: string; code: string; name: string; baseTime: number; effectiveCycle: number | null; workers: { name: string }[] }[] },
): StationAfter[] => evaluation.stations.map((station) => ({
  stationId: station.stationId,
  code: station.code,
  name: station.name,
  seconds: station.effectiveCycle,
  workers: station.workers.map((person) => person.name),
  unmanned: station.workers.length === 0 && station.baseTime > 0,
}));

function removalOrder(project: FlowProject, explicit: string[] | undefined, targetWorkers: number | undefined): string[] {
  const crew = (project.workers ?? []).map((worker) => worker.id);
  if (explicit && explicit.length) return explicit.slice();
  if (!targetWorkers || targetWorkers >= crew.length) return [];
  // One person at a time, always the one whose absence costs the line least, so a headcount the
  // planner picks is the best arrangement at that headcount rather than an arbitrary cut.
  const removed: string[] = [];
  while (crew.length - removed.length > targetWorkers) {
    const candidates = crew.filter((id) => !removed.includes(id));
    let best: { id: string; capacity: number } | null = null;
    for (const id of candidates) {
      const trial = absencePlan(project, [...removed, id]);
      const capacity = trial.nowUnitsPerShift ?? Number.NEGATIVE_INFINITY;
      if (!best || capacity > best.capacity) best = { id, capacity };
    }
    if (!best) break;
    removed.push(best.id);
  }
  return removed;
}

export function crewWhatIf(
  project: FlowProject,
  options: { removeWorkerIds?: string[]; targetWorkers?: number } = {},
): CrewWhatIf {
  const removedIds = removalOrder(project, options.removeWorkerIds, options.targetWorkers);
  const result = absencePlan(project, removedIds);
  const { plan, lineDown } = result;
  const nameOf = new Map((project.workers ?? []).map((worker) => [worker.id, worker.name]));
  const levelNameOf = new Map((project.skillLevels ?? []).map((level) => [level.id, level.name]));
  const levelAt = (workerId: string, stationId: string): string | null => {
    const worker = (project.workers ?? []).find((candidate) => candidate.id === workerId);
    const levelId = worker?.stationLevels?.[stationId] ?? null;
    return levelId ? (levelNameOf.get(levelId) ?? levelId) : null;
  };
  const standingAfter: Record<string, string[]> = (plan.stationWorkers ?? {}) as Record<string, string[]>;
  const stationById = new Map((project.stations ?? []).map((station) => [station.id, station]));
  const beforeStationOf = new Map<string, string>();
  for (const [stationId, ids] of Object.entries(project.stationWorkers ?? {})) {
    for (const id of ids ?? []) beforeStationOf.set(id, stationId);
  }
  const tasksAfter: Task[] = (plan.tasks ?? project.tasks ?? []) as Task[];
  const cards: CardAssignment[] = tasksAfter.map((task) => {
    const stationId = task.assignedStationId ?? null;
    const station = stationId ? stationById.get(stationId) ?? null : null;
    const holders = (stationId ? standingAfter[stationId] ?? [] : []).map((id) => ({
      id, name: nameOf.get(id) ?? id, levelName: stationId ? levelAt(id, stationId) : null,
    }));
    const original = (project.tasks ?? []).find((candidate) => candidate.id === task.id)?.assignedStationId ?? null;
    return {
      taskId: task.id,
      code: task.code,
      name: task.name,
      seconds: Number.isFinite(task.duration) ? task.duration : 0,
      stationId,
      stationCode: station?.code ?? null,
      holders,
      fromStationCode: original && original !== stationId ? stationById.get(original)?.code ?? null : null,
      moved: Boolean(original && original !== stationId),
    };
  });
  const moves = plan.changes.flatMap((change) => change.filled
    .filter((fill) => fill.fromCode)
    .map((fill) => ({ workerId: fill.workerId, name: fill.name, fromCode: fill.fromCode ?? null, toCode: change.stationCode })));
  const splits = plan.changes.flatMap((change) => change.splits);
  const fullCrew = absencePlan(project, []);
  const beforeUnits = result.planUnitsPerShift;
  const alternatives: RemovalOption[] = (project.workers ?? []).map((worker) => {
    const trial = absencePlan(project, [worker.id]);
    const capacity = trial.nowUnitsPerShift;
    return {
      id: worker.id,
      name: worker.name,
      capacityAfter: capacity,
      unitsLost: fullCrew.nowUnitsPerShift !== null && capacity !== null
        ? fullCrew.nowUnitsPerShift - capacity
        : null,
      chosen: removedIds.includes(worker.id),
    };
  }).sort((a, b) => (b.capacityAfter ?? -1) - (a.capacityAfter ?? -1));
  const afterUnits = result.nowUnitsPerShift;
  const differenceUnits = beforeUnits !== null && afterUnits !== null ? afterUnits - beforeUnits : null;
  return {
    fromWorkers: (project.workers ?? []).length,
    toWorkers: (project.workers ?? []).length - removedIds.length,
    removed: removedIds.map((id) => ({ id, name: nameOf.get(id) ?? id })),
    alternatives,
    cards,
    moves,
    splits,
    before: {
      capacityPerShift: beforeUnits,
      lineCycle: plan.before.lineCycle,
      stations: stationsView(plan.before),
    },
    after: {
      capacityPerShift: afterUnits,
      lineCycle: plan.after.lineCycle,
      stations: stationsView(plan.after),
    },
    difference: {
      units: differenceUnits,
      percent: beforeUnits && differenceUnits !== null ? (differenceUnits / beforeUnits) * 100 : null,
      minutesToRecover: result.recoveryMinutes,
    },
    lineDown,
  };
}

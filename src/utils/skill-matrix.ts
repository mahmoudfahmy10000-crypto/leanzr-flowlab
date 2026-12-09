/**
 * The skill matrix: who can stand where, which stage has only one person who can run it, and
 * who to train next.
 *
 * A stage covered by one operator is the line's single point of failure: that one absence stops
 * the stage. Ranking the gaps by what the line actually loses when the only person is away uses
 * the same engine the morning screen uses, so the training plan is measured in pieces, not in
 * opinions.
 */
import type { FlowProject } from '../types/flowlab.ts';
import { absencePlan } from './evaluate.ts';
import { withDefaults } from './project-defaults.ts';

export interface MatrixLevel { id: string; name: string; factor: number }
export interface MatrixCell { levelId: string | null; levelName: string | null; factor: number | null }
export interface MatrixRow { workerId: string; name: string; cells: Record<string, MatrixCell>; coveredCount: number }
export interface MatrixStation {
  stationId: string;
  code: string;
  name: string;
  workers: { id: string; name: string }[];
  /** Exactly one person can run it: one absence stops the stage. */
  single: boolean;
  /** Nobody at all is recorded here. */
  uncovered: boolean;
}
export interface TrainingSuggestion {
  workerId: string;
  workerName: string;
  stationId: string;
  stationCode: string;
  stationName: string;
  /** Pieces the line loses today when the only person on that stage is away. Null means it cannot run. */
  lostUnits: number | null;
  reason: 'single_cover' | 'uncovered';
}

export interface SkillMatrix {
  levels: MatrixLevel[];
  stations: MatrixStation[];
  rows: MatrixRow[];
  singleCovered: MatrixStation[];
  uncovered: MatrixStation[];
  suggestions: TrainingSuggestion[];
}

/** What the line loses when these people are away. Null units means it cannot run at all. */
function lossWithout(project: FlowProject, workerId: string): number | null {
  return absencePlan(project, [workerId]).lostUnits;
}

export function skillMatrix(project: FlowProject): SkillMatrix {
  const prepared = withDefaults(project);
  const levels: MatrixLevel[] = (prepared.skillLevels ?? []).map((level) => ({
    id: level.id, name: level.name, factor: level.factor,
  }));
  const byId = new Map(levels.map((level) => [level.id, level]));
  const workers = prepared.workers ?? [];
  const assignment = prepared.stationWorkers ?? {};

  const stations: MatrixStation[] = prepared.stations.map((station) => {
    const ids = assignment[station.id] ?? [];
    const people = ids
      .map((id) => workers.find((worker) => worker.id === id))
      .filter((worker): worker is NonNullable<typeof worker> => Boolean(worker))
      .map((worker) => ({ id: worker.id, name: worker.name }));
    return {
      stationId: station.id,
      code: station.code,
      name: station.name,
      workers: people,
      single: people.length === 1,
      uncovered: people.length === 0,
    };
  });

  const rows: MatrixRow[] = workers.map((worker) => {
    const cells: Record<string, MatrixCell> = {};
    let coveredCount = 0;
    for (const station of prepared.stations) {
      const levelId = worker.stationLevels?.[station.id] ?? null;
      const level = levelId ? byId.get(levelId) ?? null : null;
      cells[station.id] = { levelId: level?.id ?? null, levelName: level?.name ?? null, factor: level?.factor ?? null };
      if (level) coveredCount += 1;
    }
    return { workerId: worker.id, name: worker.name, cells, coveredCount };
  });

  const singleCovered = stations.filter((station) => station.single);
  const uncovered = stations.filter((station) => station.uncovered);

  // The gaps, worst first: a stage nobody can run beats a stage only one person can run, and
  // between two single-cover stages the one that costs more pieces comes first.
  const gaps = [...stations.filter((station) => station.single || station.uncovered)]
    .map((station) => {
      const only = station.single ? station.workers[0] : null;
      const lostUnits = only ? lossWithout(prepared, only.id) : null;
      return { station, only, lostUnits };
    })
    .sort((a, b) => {
      const rank = (value: number | null) => (value === null ? Number.POSITIVE_INFINITY : value);
      return rank(b.lostUnits) - rank(a.lostUnits);
    });

  const suggestions: TrainingSuggestion[] = [];
  for (const gap of gaps) {
    const station = gap.station;
    const covering = new Set(station.workers.map((person) => person.id));
    const candidates = workers
      .filter((worker) => !covering.has(worker.id))
      .filter((worker) => !worker.stationLevels?.[station.stationId])
      .map((worker) => ({ worker, cost: lossWithout(prepared, worker.id) }))
      // Borrowing somebody whose own absence stops the line makes a second hole. Those sort last.
      .sort((a, b) => {
        const rank = (value: number | null) => (value === null ? Number.POSITIVE_INFINITY : value);
        return rank(a.cost) - rank(b.cost);
      });
    const best = candidates[0];
    if (!best) continue;
    suggestions.push({
      workerId: best.worker.id,
      workerName: best.worker.name,
      stationId: station.stationId,
      stationCode: station.code,
      stationName: station.name,
      lostUnits: gap.lostUnits,
      reason: station.single ? 'single_cover' : 'uncovered',
    });
  }

  return { levels, stations, rows, singleCovered, uncovered, suggestions };
}

/**
 * One place that runs the engine, the labour model and the money layer over a project.
 * The shared modules are plain ESM used by the server too, so their JSDoc parameter
 * defaults are narrower than the real contract; the casts below fix the surface.
 */
import type { FlowProject } from '../types/flowlab.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { evaluateLabourModel, planAbsence } from '../../shared/labour-model.mjs';
import { computeLineCost } from '../../shared/money-math.mjs';
import { evaluateMix } from '../../shared/multi-model.mjs';
import { withDefaults } from './project-defaults.ts';
import type { CrewRoster } from './absence-backfill.ts';

export interface LabourPerson {
  id: string; name: string; levelId: string | null; levelName: string | null; factor: number | null;
}
export interface LabourStationView {
  stationId: string; code: string; name: string; mode: 'fixed' | 'variable'; headcount: number;
  operatorCount: number; baseTime: number; effectiveCycle: number | null; elapsedPerUnit: number | null;
  throughputPerHour: number | null; utilizationPercent: number | null; workers: LabourPerson[];
  unknownWorkers: { id: string; name: string }[]; flags: string[]; requiredHeadcount: number | null;
}
export interface LabourEvaluation {
  stations: LabourStationView[];
  lineCycle: number | null;
  capacityPerHour: number | null;
  capacityPerShift: number | null;
  taktTimeSeconds: number | null;
  meetsTakt: boolean;
  bottleneckStationId: string | null;
  bottleneckCode: string | null;
  /** True when a station with work has nobody able to run it: the line does not run. */
  lineDown?: boolean;
  /** The stations that stop the line, in station order. */
  stoppedStations?: { stationId: string; code: string; name: string }[];
  totalOperators: number;
  unknownStations: { stationId: string; code: string; name: string; workers: { id: string; name: string }[] }[];
  unmannedStations: { stationId: string; code: string; name: string }[];
  flags: string[];
  complete: boolean;
}
export interface AbsenceChange {
  stationId: string; stationCode: string; stationName: string;
  lost: LabourPerson[];
  filled: {
    workerId: string; name: string; levelId: string; levelName: string; factor: number; sameLevel: boolean;
    /** The station the person leaves. Null when they were standing nowhere. */
    fromStationId?: string | null;
    fromCode?: string | null;
    /** Whether the person comes from the same department. Null when either side is not recorded. */
    sameDepartment?: boolean | null;
  }[];
  uncovered: (LabourPerson & { minLevel: { levelId: string | null; levelName: string | null; factor: number | null; note?: string } | null })[];
  /** The steps of a station nobody could cover, moved to the neighbours that took them. */
  splits: { taskCode: string; taskName: string; fromCode: string; toCode: string }[];
  /** True when the people already on the station hold the takt without anybody moving. */
  coveredByExisting: boolean;
  /** True when the station is left with nobody and nothing covering it: the line stops there. */
  down: boolean;
  shortStaffed: boolean;
  requiredHeadcount: number | null;
}
export interface MixEvaluation {
  models: { modelId: string; name: string; mixPercent: number; cycle: number; bottleneckStationId: string | null; stationTimes: { stationId: string; code: string; seconds: number; operators: number }[] }[];
  stations: { stationId: string; code: string; weightedSeconds: number }[];
  weightedCycle: number;
  peakStationId: string | null;
  peakStationCode: string | null;
  peakWeightedSeconds: number;
  flags: string[];
  complete: boolean;
}

export interface AbsencePlan {
  status: string;
  absentWorkerIds: string[];
  before: LabourEvaluation;
  after: LabourEvaluation;
  stationWorkers: Record<string, string[]>;
  changes: AbsenceChange[];
  decisions: { stationId: string; stationCode: string; stationName: string; candidates: { id: string; name: string }[]; reason: string }[];
  uncoveredCount: number;
  /** True when a station is left with nobody: the line does not run, whatever the other stations show. */
  lineDown: boolean;
  /** The steps after any split, so the plan can be applied without losing the moves. */
  tasks: import('../types/flowlab.ts').Task[];
  delaySeconds: number | null;
  outputPerHourBefore: number | null;
  outputPerHourAfter: number | null;
  outputDeltaPerHour: number | null;
  outputPerShiftAfter: number | null;
}

const runLabour = evaluateLabourModel as unknown as (input: Record<string, unknown>) => LabourEvaluation;

/**
 * The people-equivalent standing on each station, from the recorded levels.
 * A station where anybody's level is missing is left out on purpose: the engine then
 * falls back to the station's operator count rather than inventing a skill factor.
 */
/**
 * Who stands on each station and what level they hold, for the absence model. Null when the line
 * has no recorded crew: the absence score then stays a headcount, and says so.
 */
export function crewRosterFor(project: FlowProject): CrewRoster | null {
  const prepared = withDefaults(project);
  const workers = prepared.workers ?? [];
  const stationWorkers = prepared.stationWorkers ?? {};
  if (!workers.length || !Object.keys(stationWorkers).length) return null;
  return {
    workers: workers.map((worker) => ({ id: worker.id, name: worker.name, department: worker.department, stationLevels: worker.stationLevels ?? {} })),
    stationWorkers,
    levels: (prepared.skillLevels ?? []).map((level) => ({ id: level.id, name: level.name, factor: level.factor })),
  };
}

export function stationPeopleFor(project: FlowProject): Record<string, number> {
  const prepared = withDefaults(project);
  const people: Record<string, number> = {};
  for (const [stationId, workerIds] of Object.entries(prepared.stationWorkers ?? {})) {
    const ids = workerIds ?? [];
    if (!ids.length) continue;
    const factors = ids.map((id) => {
      const worker = (prepared.workers ?? []).find((candidate) => candidate.id === id);
      const levelId = worker?.stationLevels?.[stationId] ?? null;
      const level = (prepared.skillLevels ?? []).find((candidate) => candidate.id === levelId);
      return level && Number.isFinite(level.factor) && level.factor > 0 ? level.factor : null;
    });
    if (factors.some((factor) => factor === null)) continue;
    people[stationId] = factors.reduce<number>((total, factor) => total + 1 / (factor as number), 0);
  }
  return people;
}
const runAbsence = planAbsence as unknown as (input: Record<string, unknown>) => AbsencePlan;

export function evaluateProject(project: FlowProject) {
  const prepared = withDefaults(project);
  const metrics = calculateLineMetrics(prepared.stations, prepared.tasks, prepared.operatingParams, stationPeopleFor(prepared));
  const availableSecondsPerShift = prepared.operatingParams.shiftsPerDay > 0
    ? metrics.availableTimeSecondsPerDay / prepared.operatingParams.shiftsPerDay
    : 0;
  const labour = runLabour({
    stations: prepared.stations,
    tasks: prepared.tasks,
    workers: prepared.workers ?? [],
    levels: prepared.skillLevels ?? [],
    stationWorkers: prepared.stationWorkers ?? {},
    availableSecondsPerShift,
    taktTimeSeconds: metrics.taktTimeSeconds > 0 ? metrics.taktTimeSeconds : null,
  });
  const cost = computeLineCost({
    costing: prepared.costing,
    metrics,
    params: prepared.operatingParams,
  });
  const mix = prepared.models && prepared.models.length
    ? (evaluateMix as unknown as (input: Record<string, unknown>) => MixEvaluation)({
      tasks: prepared.tasks, stations: prepared.stations, models: prepared.models,
      stationPeople: stationPeopleFor(prepared),
    })
    : null;
  return { project: prepared, metrics, labour, cost, mix, availableSecondsPerShift };
}

export function absencePlan(project: FlowProject, absentWorkerIds: string[]) {
  const prepared = withDefaults(project);
  const metrics = calculateLineMetrics(prepared.stations, prepared.tasks, prepared.operatingParams, stationPeopleFor(prepared));
  const availableSecondsPerShift = prepared.operatingParams.shiftsPerDay > 0
    ? metrics.availableTimeSecondsPerDay / prepared.operatingParams.shiftsPerDay
    : 0;
  const plan = runAbsence({
    stations: prepared.stations,
    tasks: prepared.tasks,
    workers: prepared.workers ?? [],
    levels: prepared.skillLevels ?? [],
    stationWorkers: prepared.stationWorkers ?? {},
    absentWorkerIds,
    availableSecondsPerShift,
    taktTimeSeconds: metrics.taktTimeSeconds > 0 ? metrics.taktTimeSeconds : null,
  });
  const lineDown = plan.lineDown === true || plan.after.lineDown === true;
  const planUnitsPerShift = plan.before.capacityPerShift;
  // A line with a station nobody stands on makes nothing: zero is the answer, not a dash and never
  // the rate of the stations that happen to be staffed.
  const nowUnitsPerShift = lineDown ? 0 : plan.after.capacityPerShift;
  const lostUnits = planUnitsPerShift !== null
    ? Math.max(0, planUnitsPerShift - (nowUnitsPerShift ?? 0))
    : null;
  const recoveryMinutes = lineDown
    ? null
    : (lostUnits !== null && plan.after.lineCycle !== null ? (lostUnits * plan.after.lineCycle) / 60 : null);
  return {
    plan, lineDown, planUnitsPerShift, nowUnitsPerShift, lostUnits, recoveryMinutes, metrics, availableSecondsPerShift,
  };
}

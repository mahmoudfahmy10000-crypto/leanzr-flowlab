/**
 * Covering an absence the way a factory does it: move somebody.
 *
 * A station is never modelled as closed. When a person is out the line looks for a replacement
 * in a fixed order, and only the last resort is an uncovered station:
 *   1. a qualified worker already free on the line, from the short station's own team first;
 *   2. a qualified worker standing on another station that can spare them, taking the donor
 *      whose own station loses the least output;
 *   3. failing both, the short station's steps are split across the neighbouring stations that
 *      can take them, respecting precedence and the station's tools and skills;
 *   4. only then is the station uncovered, and that is reported as an exception with the reason.
 *
 * Qualified means the skill matrix says so: the worker has a level recorded at that station, with
 * a factor. A donor's loss is computed with the engine's own station rule and stays in the same
 * arithmetic as the recovery, so the trade is visible and never free.
 */
import type { Task, Workstation } from '../types/flowlab.ts';
import { stationSecondsFor } from '../../shared/multi-model.mjs';
import type { MixShare } from './mix-balancing.ts';

export interface RosterWorker {
  id: string;
  name?: string;
  /** The worker's department. Empty means unknown, not a department of its own. */
  department?: string;
  /** The level recorded for this worker at each station, by station id. */
  stationLevels?: Record<string, string | null>;
}

export interface RosterLevel { id: string; name?: string; factor: number }

/** Who is on the line, where they stand, and what level they hold at each station. */
export interface CrewRoster {
  workers: RosterWorker[];
  stationWorkers: Record<string, string[]>;
  levels: RosterLevel[];
}

export interface Backfill {
  stationId: string;
  code: string;
  workerId: string;
  workerName: string;
  fromStationId: string | null;
  fromCode: string | null;
  /** 'own_team' when the worker already belonged to the short station's team. */
  from: 'own_team' | 'other_station';
  /** Whether the worker's department matches the station's. Null when either is not recorded. */
  sameDepartment: boolean | null;
  /** What the donor station loses in seconds of station time, by the engine's rule. */
  donorCostSeconds: number | null;
}

export interface SplitMove { taskCode: string; fromCode: string; toCode: string }

export interface CoverPlan {
  /** Stations left with nobody after the absences, in station order. */
  shortStations: string[];
  backfills: Backfill[];
  splits: SplitMove[];
  /** Stations that could not be covered at all, with a stable reason code and the steps left behind. */
  uncovered: { stationId: string; code: string; reason: string; tasks: string[] }[];
  /** People-equivalents standing on each station after the plan is carried out. */
  people: Record<string, number>;
  /** The steps as they stand after any split. */
  tasks: Task[];
}

const byId = <T extends { id: string }>(list: T[], id: string) => list.find((entry) => entry.id === id) ?? null;

/** A worker's speed at one station: 1 is standard, higher is slower. Null when no level is recorded. */
export function workerFactor(roster: CrewRoster, worker: RosterWorker, stationId: string): number | null {
  const levelId = worker.stationLevels?.[stationId] ?? null;
  if (!levelId) return null;
  const level = byId(roster.levels, levelId);
  return level && Number.isFinite(level.factor) && level.factor > 0 ? level.factor : null;
}

/** The people-equivalents standing on each station, the same rule the engine's people map uses. */
export function rosterPeople(roster: CrewRoster, stationWorkers: Record<string, string[]>): Record<string, number> {
  const people: Record<string, number> = {};
  for (const [stationId, ids] of Object.entries(stationWorkers)) {
    if (!ids.length) continue;
    const factors = ids.map((id) => {
      const worker = byId(roster.workers, id);
      return worker ? workerFactor(roster, worker, stationId) : null;
    });
    // A station where somebody's level is missing is left out on purpose: the engine then falls
    // back to the station's own operator count instead of inventing a skill factor.
    if (factors.some((factor) => factor === null)) continue;
    people[stationId] = (factors as number[]).reduce((total, factor) => total + 1 / factor, 0);
  }
  return people;
}

function stationTime(
  stations: Workstation[], tasks: Task[], station: Workstation,
  shares: MixShare[], people: Record<string, number>,
): number {
  if (shares.length) {
    let total = 0;
    for (const share of shares) {
      const measured = stationSecondsFor(tasks, station, share.modelId, people);
      total += share.share * measured.seconds;
    }
    return total;
  }
  const assigned = tasks.filter((task) => task.assignedStationId === station.id);
  const manual = assigned.filter((task) => task.kind !== 'machine').reduce((sum, task) => sum + task.duration, 0);
  const machine = assigned.filter((task) => task.kind === 'machine').reduce((sum, task) => sum + task.duration, 0);
  const operators = Math.max(1, Math.floor(people[station.id] ?? station.operatorCount ?? 1));
  return manual / operators + machine;
}

/** Whether a station can take this step: its tools and skills, and the side it works from. */
function stationAccepts(station: Workstation, task: Task): boolean {
  const caps = (station.capabilities ?? []).map((entry) => entry.trim().toLocaleLowerCase()).filter(Boolean);
  const needs = (task.toolsAndFixtures ?? []).map((entry) => entry.trim().toLocaleLowerCase()).filter(Boolean);
  if (caps.length && needs.some((need) => !caps.includes(need))) return false;
  const skills = (station.skills ?? []).map((entry) => entry.trim().toLocaleLowerCase()).filter(Boolean);
  const required = (task.requiredSkills ?? []).map((entry) => entry.trim().toLocaleLowerCase()).filter(Boolean);
  if (skills.length && required.some((need) => !skills.includes(need))) return false;
  const side = station.side ?? 'center';
  if ((task.side === 'L' && side === 'R') || (task.side === 'R' && side === 'L')) return false;
  return true;
}

/**
 * Carry out an absence on a line whose crew is recorded: cover each empty station in the order
 * the factory uses, and report every move, every split and anything left uncovered.
 */
export function coverAbsence(
  input: { stations: Workstation[]; tasks: Task[]; roster: CrewRoster; shares: MixShare[] },
  absentWorkerIds: string[],
): CoverPlan {
  const { stations, roster, shares } = input;
  const absent = new Set(absentWorkerIds);
  let tasks = input.tasks.map((task) => ({ ...task }));
  const standing: Record<string, string[]> = {};
  for (const station of stations) standing[station.id] = (roster.stationWorkers[station.id] ?? []).filter((id) => !absent.has(id));
  const homeOf = new Map<string, string>();
  for (const station of stations) for (const id of roster.stationWorkers[station.id] ?? []) homeOf.set(id, station.id);
  const indexOf = new Map(stations.map((station, index) => [station.id, index]));

  const backfills: Backfill[] = [];
  const splits: SplitMove[] = [];
  const uncovered: { stationId: string; code: string; reason: string; tasks: string[] }[] = [];
  const shortStations: string[] = [];
  const standsSomewhere = (id: string) => Object.values(standing).some((ids) => ids.includes(id));
  const peopleNow = () => rosterPeople(roster, standing);

  for (const station of stations) {
    if ((standing[station.id] ?? []).length > 0) continue;
    shortStations.push(station.code);

    // 1. A qualified worker who is on the line but not standing anywhere: own team first.
    const free = roster.workers.filter((worker) => !absent.has(worker.id) && !standsSomewhere(worker.id)
      && workerFactor(roster, worker, station.id) !== null);
    // Own team first, then the same department, then anybody qualified. An empty department is
    // unknown, so it is never a mismatch and never a recorded match either: it ranks level with
    // the station's own team, which is the behaviour before departments existed.
    const departmentOf = (value?: string) => (value ?? '').trim().toLocaleLowerCase();
    const stationDepartment = departmentOf(station.department);
    const departmentRank = (worker: RosterWorker) => {
      const own = departmentOf(worker.department);
      if (own && stationDepartment && own !== stationDepartment) return 2;
      return 1;
    };
    free.sort((a, b) => {
      const ownA = homeOf.get(a.id) === station.id ? 0 : 1;
      const ownB = homeOf.get(b.id) === station.id ? 0 : 1;
      return ownA - ownB || departmentRank(a) - departmentRank(b)
        || (workerFactor(roster, a, station.id)! - workerFactor(roster, b, station.id)!) || a.id.localeCompare(b.id);
    });
    if (free.length) {
      const worker = free[0];
      standing[station.id] = [worker.id];
      backfills.push({
        stationId: station.id, code: station.code, workerId: worker.id, workerName: worker.name ?? worker.id,
        fromStationId: homeOf.get(worker.id) ?? null,
        fromCode: homeOf.get(worker.id) ? byId(stations, homeOf.get(worker.id)!)?.code ?? null : null,
        from: homeOf.get(worker.id) === station.id ? 'own_team' : 'other_station',
        sameDepartment: departmentOf(worker.department) && stationDepartment
          ? departmentOf(worker.department) === stationDepartment : null,
        donorCostSeconds: null,
      });
      continue;
    }

    // 2. A qualified worker from a station that can spare them, chosen by what that costs the donor.
    // One person-equivalent per person standing: the donor's loss is its own station cycle going
    // up when it is a person lighter, read with the engine's rule and kept in the same arithmetic.
    const countOf = (map: Record<string, string[]>) => {
      const people: Record<string, number> = {};
      for (const [stationId, ids] of Object.entries(map)) if (ids.length) people[stationId] = ids.length;
      return people;
    };
    const before = countOf(standing);
    const donors: { worker: RosterWorker; from: Workstation; cost: number }[] = [];
    for (const donor of stations) {
      const ids = standing[donor.id] ?? [];
      if (ids.length < 2) continue; // a station cannot spare its only person
      for (const id of ids) {
        const worker = byId(roster.workers, id);
        if (!worker || workerFactor(roster, worker, station.id) === null) continue;
        const without = { ...standing, [donor.id]: ids.filter((entry) => entry !== id) };
        const cost = stationTime(stations, tasks, donor, shares, countOf(without)) - stationTime(stations, tasks, donor, shares, before);
        donors.push({ worker, from: donor, cost: Number.isFinite(cost) ? cost : Number.POSITIVE_INFINITY });
      }
    }
    // Same department before another department, then whichever donor loses the least.
    const donorRank = (worker: RosterWorker) => departmentRank(worker) === 1 ? 0 : 1;
    donors.sort((a, b) => donorRank(a.worker) - donorRank(b.worker)
      || a.cost - b.cost || a.from.code.localeCompare(b.from.code) || a.worker.id.localeCompare(b.worker.id));
    if (donors.length) {
      const chosen = donors[0];
      standing[chosen.from.id] = standing[chosen.from.id].filter((id) => id !== chosen.worker.id);
      standing[station.id] = [chosen.worker.id];
      backfills.push({
        stationId: station.id, code: station.code, workerId: chosen.worker.id, workerName: chosen.worker.name ?? chosen.worker.id,
        fromStationId: chosen.from.id, fromCode: chosen.from.code, from: 'other_station',
        sameDepartment: departmentOf(chosen.worker.department) && stationDepartment
          ? departmentOf(chosen.worker.department) === stationDepartment : null,
        donorCostSeconds: Number.isFinite(chosen.cost) ? chosen.cost : null,
      });
      continue;
    }

    // 3. Nobody qualified anywhere: split this station's steps across the neighbours that can take them.
    const steps = tasks.filter((task) => task.assignedStationId === station.id);
    const placed: SplitMove[] = [];
    const failed: Task[] = [];
    for (const step of steps) {
      const fromIndex = indexOf.get(station.id) ?? 0;
      const order = stations
        .map((candidate, index) => ({ candidate, index, distance: Math.abs(index - fromIndex) }))
        .filter((entry) => entry.candidate.id !== station.id)
        .sort((a, b) => a.distance - b.distance || a.index - b.index);
      const target = order.find((entry) => {
        if (!stationAccepts(entry.candidate, step)) return false;
        const targetIndex = entry.index;
        // Precedence: every step that feeds this one stays at or before it, every step after it stays at or after.
        const predecessorsOk = step.predecessors.every((id) => {
          const other = tasks.find((task) => task.id === id);
          const at = other?.assignedStationId ? indexOf.get(other.assignedStationId) : null;
          return at === undefined || at === null || at <= targetIndex;
        });
        const successorsOk = tasks.every((task) => {
          if (!task.predecessors.includes(step.id) || !task.assignedStationId) return true;
          const at = indexOf.get(task.assignedStationId);
          return at === undefined || at >= targetIndex;
        });
        return predecessorsOk && successorsOk;
      });
      if (!target) { failed.push(step); continue; }
      tasks = tasks.map((task) => (task.id === step.id ? { ...task, assignedStationId: target.candidate.id } : task));
      placed.push({ taskCode: step.code, fromCode: station.code, toCode: target.candidate.code });
    }
    splits.push(...placed);
    if (failed.length) {
      // A stable code, so the screen can say it in the reader's language instead of shipping English.
      uncovered.push({
        stationId: station.id, code: station.code, reason: 'no_cover_possible',
        tasks: failed.map((task) => task.code),
      });
    } else {
      // The steps moved, so the station is covered by its neighbours rather than by a person.
      standing[station.id] = [];
    }
  }

  return { shortStations, backfills, splits, uncovered, people: rosterPeople(roster, standing), tasks };
}

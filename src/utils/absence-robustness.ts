/**
 * Balancing that survives a person being out.
 *
 * The absence plan answers what to do once somebody has already called in sick. This module
 * answers the question one step earlier: of the distributions the line could run, which one
 * loses the least output when one or two people are missing? A distribution that packs the
 * work tightly into the fewest stations is usually the most fragile one, because the station
 * that loses its only operator stops the line.
 *
 * Every number here comes from the engine's own rules:
 *   - a station's time is its manual work shared between the people standing on it, plus the
 *     machine's own time, never divided (`stationSecondsFor`, the same rule the board uses);
 *   - a missing person is one whole person-equivalent off their station, the unit the engine's
 *     people map is counted in, and a station left with less than one person stops the line;
 *   - the line's output is the bottleneck: the mix-weighted peak on a mixed line, the engine's
 *     own bottleneck otherwise.
 * Nothing is estimated, and a scenario where a station stands empty is reported as zero output
 * with the station named, never as a number nobody can explain.
 */
import type { OperatingParameters, ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { stationOperatorsFor, stationSecondsFor } from '../../shared/multi-model.mjs';
import { mixBalance, mixShares, type MixShare } from './mix-balancing.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { coverAbsence, rosterPeople, type Backfill, type CrewRoster, type SplitMove } from './absence-backfill.ts';

export interface AbsenceLoss { stationId: string; code: string; lost: number }

export interface AbsenceScenario {
  /** Which stations are short, and by how many people, in station order. */
  losses: AbsenceLoss[];
  /** Stable identity for the scenario, so a test and the screen name the same case. */
  key: string;
  /** The bottleneck with those people out. Null when a station stands empty and the line stops. */
  peakSeconds: number | null;
  peakStationCode: string | null;
  /** Units per hour the line can still make. Zero when it stops. */
  outputPerHour: number | null;
  /** Output against the same distribution at full crew, as a percentage. */
  outputPercentOfFullCrew: number | null;
  /** Stations that lost everybody; while any of them is empty the line does not run. */
  stoppedStations: string[];
  /** Who covered each empty station, and what the donor station lost. Empty on a headcount-only line. */
  backfills?: Backfill[];
  /** Steps moved to a neighbouring station when nobody qualified was on the line. */
  splits?: SplitMove[];
  /** Stations that could not be covered at all, with a stable reason code and the steps left behind. */
  uncovered?: { stationId: string; code: string; reason: string; tasks: string[] }[];
  /** Where the work stands after the cover plan: the per-station load, so the trade is visible. */
  stationLoads?: { code: string; seconds: number }[];
}

export interface AbsenceLevel {
  absences: number;
  scenarioCount: number;
  /** The scenario with the lowest output: what the distribution has to survive. */
  worst: AbsenceScenario | null;
  /** Average output over every way this many people can be missing: the everyday short-staffed day. */
  meanOutputPerHour: number | null;
  /** That average against the same distribution at full crew, as a percentage. */
  meanPercentOfFullCrew: number | null;
  stoppedScenarioCount: number;
}

export interface AbsenceReport {
  stations: number;
  operators: number;
  fullCrewPeakSeconds: number | null;
  fullCrewPeakStationCode: string | null;
  fullCrewOutputPerHour: number | null;
  levels: AbsenceLevel[];
  /**
   * The number a robust pick maximizes: the output per hour the distribution still makes on an
   * ordinary day at the deepest absence level, averaged over every way those people can be
   * missing. It is absolute output, never a share of full crew, so a distribution that is slower at
   * full crew cannot win by keeping a larger share of a smaller number. The single worst case is
   * reported next to it rather than scored, because one stop would otherwise tie every line that
   * staffs a station with a single person.
   */
  score: number;
  flags: string[];
}

export interface AbsenceInput {
  stations: Workstation[];
  tasks: Task[];
  models?: ProductModel[];
  stationPeople?: Record<string, number>;
  target: number;
  /** How many people to take out at once. Defaults to one and two. */
  absences?: number[];
  /** Who stands where and what level they hold. When present, an absence is covered, not just lost. */
  roster?: CrewRoster | null;
}

/** A scenario enumeration larger than this is narrowed to one person per station. */
export const MAX_SCENARIOS = 2000;

/**
 * The time budget the optimizer hands the engine, kept identical here so both read one
 * bottleneck rule. Only the target is real; demand is derived from it and nothing else is used.
 */
function syntheticParameters(target: number): OperatingParameters {
  const demand = Number.isFinite(target) && target > 0 ? 3600 / target : 1;
  return {
    demandUnitsPerPeriod: demand,
    demandPeriodDays: 1,
    shiftsPerDay: 1,
    hoursPerShift: 1,
    plannedDowntimeMinutesPerShift: 0,
    oeeTargetPercent: 100,
    targetBufferPercent: 0,
  };
}

interface Peak { seconds: number | null; code: string | null }

/** The bottleneck of one distribution with one crew standing on it. */
function peakFor(
  stations: Workstation[], tasks: Task[], shares: MixShare[],
  people: Record<string, number>, target: number,
): Peak {
  if (shares.length) {
    const balance = mixBalance(stations, tasks, shares, people, target);
    return { seconds: balance.peakSeconds, code: balance.peakStationCode };
  }
  const metrics = calculateLineMetrics(stations, tasks, syntheticParameters(target), people);
  if (metrics.assessment.status === 'invalid') return { seconds: null, code: null };
  const code = stations.find((station) => station.id === metrics.bottleneckStationId)?.code ?? null;
  return { seconds: metrics.bottleneckCycleTime, code };
}

/** The people standing on each station, by the engine's own rule. */
function crewOf(stations: Workstation[], stationPeople: Record<string, number>) {
  return stations.map((station) => ({
    stationId: station.id,
    code: station.code,
    people: stationOperatorsFor(station, stationPeople) as number,
  }));
}

/**
 * Every way `absences` people can be missing from this crew, one entry per distinct case.
 * Two people missing from the same station is a different case from one person missing from
 * each of two stations, and both are scored.
 */
export function enumerateAbsenceScenarios(
  stations: Workstation[], stationPeople: Record<string, number>, absences: number,
): { scenarios: AbsenceLoss[][]; reduced: boolean } {
  const crew = crewOf(stations, stationPeople);
  const walk = (perStation: number, collected: AbsenceLoss[][]): AbsenceLoss[][] => {
    const found: AbsenceLoss[][] = [];
    const visit = (index: number, remaining: number, current: AbsenceLoss[]) => {
      if (found.length > MAX_SCENARIOS) return;
      if (remaining === 0) { found.push([...current]); return; }
      if (index >= crew.length) return;
      const entry = crew[index];
      const most = Math.min(Math.floor(entry.people + 1e-9), remaining, perStation);
      for (let lost = 1; lost <= most; lost++) {
        current.push({ stationId: entry.stationId, code: entry.code, lost });
        visit(index + 1, remaining - lost, current);
        current.pop();
      }
      visit(index + 1, remaining, current);
    };
    visit(0, absences, []);
    return found;
  };

  let reduced = false;
  let scenarios = walk(absences, []);
  if (scenarios.length > MAX_SCENARIOS) {
    // One person per station is the case a line is judged on; the rest is reported as not scored.
    reduced = true;
    scenarios = walk(1, []);
  }
  const keyed = scenarios.map((losses) => ({ losses, key: losses.map((loss) => `${loss.code}:${loss.lost}`).join('|') }));
  const unique = new Map<string, AbsenceLoss[]>();
  for (const entry of keyed) if (!unique.has(entry.key)) unique.set(entry.key, entry.losses);
  const ordered = [...unique.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(0, MAX_SCENARIOS)
    .map(([, losses]) => losses);
  return { scenarios: ordered, reduced };
}

/** One absence case, evaluated with the engine's rule and the full-crew output as its reference. */
export function evaluateAbsenceScenario(
  input: AbsenceInput & { losses: AbsenceLoss[]; fullCrewOutputPerHour: number | null; shares: MixShare[] },
): AbsenceScenario {
  const { stations, tasks, target, shares, losses, fullCrewOutputPerHour } = input;
  const stationPeople = input.stationPeople ?? {};
  const crew = crewOf(stations, stationPeople);
  const people: Record<string, number> = { ...stationPeople };
  for (const entry of crew) if (!Number.isFinite(people[entry.stationId]) || people[entry.stationId] <= 0) people[entry.stationId] = entry.people;
  const stoppedStations: string[] = [];
  for (const loss of losses) {
    const standing = crew.find((entry) => entry.stationId === loss.stationId)?.people ?? 0;
    const left = standing - loss.lost;
    if (left < 1 - 1e-9) { stoppedStations.push(loss.code); continue; }
    people[loss.stationId] = left;
  }
  const key = losses.map((loss) => `${loss.code}:${loss.lost}`).join('|');
  if (stoppedStations.length) {
    // Nobody is left on that station, so the line does not run. Zero output is the fact, not an estimate.
    return {
      losses, key, peakSeconds: null, peakStationCode: null,
      outputPerHour: 0, outputPercentOfFullCrew: fullCrewOutputPerHour ? 0 : null, stoppedStations,
    };
  }
  const peak = peakFor(stations, tasks, shares, people, target);
  const output = peak.seconds !== null && peak.seconds > 0 ? 3600 / peak.seconds : null;
  return {
    losses, key,
    peakSeconds: peak.seconds,
    peakStationCode: peak.code,
    outputPerHour: output,
    outputPercentOfFullCrew: output !== null && fullCrewOutputPerHour !== null && fullCrewOutputPerHour > 0
      ? output / fullCrewOutputPerHour * 100 : null,
    stoppedStations: [],
  };
}

/** Every way `absences` named workers can be out at once, in a stable order. */
export function enumerateWorkerAbsences(workerIds: string[], absences: number): { scenarios: string[][]; reduced: boolean } {
  const ids = [...workerIds].sort();
  const found: string[][] = [];
  const visit = (start: number, current: string[]) => {
    if (found.length > MAX_SCENARIOS) return;
    if (current.length === absences) { found.push([...current]); return; }
    for (let index = start; index < ids.length; index++) {
      current.push(ids[index]);
      visit(index + 1, current);
      current.pop();
    }
  };
  visit(0, []);
  const reduced = found.length > MAX_SCENARIOS;
  return { scenarios: found.slice(0, MAX_SCENARIOS), reduced };
}

/**
 * One absence on a line whose crew is recorded: cover it the way the factory does, and read the
 * bottleneck of the crew and the steps as they stand after the cover plan.
 */
function rosterScenario(
  input: AbsenceInput & { roster: CrewRoster; absentWorkerIds: string[]; shares: MixShare[]; fullCrewOutputPerHour: number | null },
): AbsenceScenario {
  const { stations, target, shares, roster, absentWorkerIds, fullCrewOutputPerHour } = input;
  const plan = coverAbsence({ stations, tasks: input.tasks, roster, shares }, absentWorkerIds);
  const codes = absentWorkerIds
    .map((id) => roster.workers.find((worker) => worker.id === id)?.name ?? id)
    .sort();
  const losses: AbsenceLoss[] = (() => {
    const counts = new Map<string, { stationId: string; code: string; lost: number }>();
    for (const id of absentWorkerIds) {
      const home = Object.entries(roster.stationWorkers).find(([, ids]) => ids.includes(id))?.[0];
      if (!home) continue;
      const code = stations.find((station) => station.id === home)?.code ?? home;
      const entry = counts.get(home) ?? { stationId: home, code, lost: 0 };
      entry.lost += 1;
      counts.set(home, entry);
    }
    return [...counts.values()];
  })();
  const key = codes.join('+');
  if (plan.uncovered.length) {
    return {
      losses, key, peakSeconds: null, peakStationCode: null, outputPerHour: 0,
      outputPercentOfFullCrew: fullCrewOutputPerHour ? 0 : null,
      stoppedStations: plan.uncovered.map((entry) => entry.code),
      backfills: plan.backfills, splits: plan.splits, uncovered: plan.uncovered,
      stationLoads: [],
    };
  }
  const peak = peakFor(stations, plan.tasks, shares, plan.people, target);
  const output = peak.seconds !== null && peak.seconds > 0 ? 3600 / peak.seconds : null;
  const stationLoads = stations.map((station) => ({
    code: station.code,
    seconds: Math.round(stationTimeFor(stations, plan.tasks, station, shares, plan.people) * 10) / 10,
  }));
  return {
    losses, key, peakSeconds: peak.seconds, peakStationCode: peak.code, outputPerHour: output,
    outputPercentOfFullCrew: output !== null && fullCrewOutputPerHour !== null && fullCrewOutputPerHour > 0
      ? output / fullCrewOutputPerHour * 100 : null,
    stoppedStations: [],
    backfills: plan.backfills, splits: plan.splits, uncovered: [], stationLoads,
  };
}

/** The engine's station time for one station, mix-weighted when a mix is recorded. */
function stationTimeFor(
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

/** How one distribution holds up as people drop out, at each absence level asked for. */
export function absenceReport(input: AbsenceInput): AbsenceReport {
  const { stations, tasks, target } = input;
  const stationPeople = input.stationPeople ?? {};
  const absences = input.absences ?? [1, 2];
  const { shares } = mixShares(input.models);
  const flags: string[] = [];
  const crew = crewOf(stations, stationPeople);
  const operators = crew.reduce((total, entry) => total + entry.people, 0);
  // On a line with a recorded crew the full-crew reference is that crew, not the station counts.
  const crewPeople = input.roster && Object.keys(input.roster.stationWorkers).length
    ? rosterPeople(input.roster, input.roster.stationWorkers)
    : stationPeople;
  const fullCrew = peakFor(stations, tasks, shares, crewPeople, target);
  const fullCrewOutput = fullCrew.seconds !== null && fullCrew.seconds > 0 ? 3600 / fullCrew.seconds : null;
  if (fullCrewOutput === null) flags.push('no_full_crew_output');
  if (crew.some((entry) => Math.abs(entry.people - Math.round(entry.people)) > 1e-9)) flags.push('fractional_people');
  // One person per station is the fragility itself: every absence is a station with nobody on it.
  if (crew.length > 0 && crew.every((entry) => entry.people <= 1 + 1e-9)) flags.push('single_operator_stations');

  const levels: AbsenceLevel[] = absences
    .filter((count) => Number.isFinite(count) && count >= 1)
    .sort((a, b) => a - b)
    .map((count) => {
      const roster = input.roster ?? null;
      const crewIds = roster ? [...new Set(Object.values(roster.stationWorkers).flat())] : [];
      // With a recorded crew the absence is named: it is a person, and the line covers it by
      // moving somebody. Without one it is a headcount on a station, and it is only lost.
      const evaluated: AbsenceScenario[] = [];
      if (roster && crewIds.length) {
        const { scenarios, reduced } = enumerateWorkerAbsences(crewIds, count);
        if (reduced) flags.push('scenarios_reduced');
        for (const absentWorkerIds of scenarios) {
          evaluated.push(rosterScenario({ ...input, roster, absentWorkerIds, fullCrewOutputPerHour: fullCrewOutput, shares }));
        }
      } else {
        const { scenarios, reduced } = enumerateAbsenceScenarios(stations, stationPeople, count);
        if (reduced) flags.push('scenarios_reduced');
        for (const losses of scenarios) {
          evaluated.push(evaluateAbsenceScenario({ ...input, losses, fullCrewOutputPerHour: fullCrewOutput, shares }));
        }
      }
      const scored = evaluated.filter((scenario) => scenario.outputPerHour !== null);
      const worst = evaluated.reduce<AbsenceScenario | null>((low, scenario) => {
        if (scenario.outputPerHour === null) return low;
        if (low === null || (low.outputPerHour ?? 0) > scenario.outputPerHour) return scenario;
        return low;
      }, null);
      const meanOutputPerHour = scored.length
        ? scored.reduce((total, scenario) => total + (scenario.outputPerHour as number), 0) / scored.length
        : null;
      return {
        absences: count,
        scenarioCount: evaluated.length,
        worst,
        meanOutputPerHour,
        meanPercentOfFullCrew: meanOutputPerHour !== null && fullCrewOutput !== null && fullCrewOutput > 0
          ? meanOutputPerHour / fullCrewOutput * 100 : null,
        stoppedScenarioCount: evaluated.filter((scenario) => scenario.stoppedStations.length > 0).length,
      };
    });

  const deepest = levels[levels.length - 1] ?? null;
  return {
    stations: stations.length,
    operators,
    fullCrewPeakSeconds: fullCrew.seconds,
    fullCrewPeakStationCode: fullCrew.code,
    fullCrewOutputPerHour: fullCrewOutput,
    levels,
    score: deepest?.meanOutputPerHour ?? 0,
    flags: [...new Set(flags)],
  };
}

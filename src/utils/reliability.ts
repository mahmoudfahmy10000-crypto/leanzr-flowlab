/**
 * Breakdowns and inspection points.
 *
 * A station that fails is a station that is not making pieces, so the question the plant asks is
 * what a breakdown costs a shift. MTBF and MTTR are the plant's own recorded figures; the money is
 * the recorded labour rate on the minutes lost, plus the pieces the line did not make valued at the
 * recorded selling price. Where a figure was never recorded the answer is a dash, never a guess.
 */
import type { FlowProject, Workstation } from '../types/flowlab.ts';
import { evaluateProject } from './evaluate.ts';
import { availableMinutesPerDay } from './shifts.ts';

export interface StationReliability {
  stationCode: string;
  stationName: string;
  mtbfHours: number | null;
  mttrMinutes: number | null;
  /** Share of the running time the station is available, from MTBF and MTTR. */
  availability: number | null;
  /** Breakdowns the station is expected to have in one working day. */
  breakdownsPerDay: number | null;
  /** Minutes of production lost to repairs in one working day. */
  downtimeMinutesPerDay: number | null;
  /** Money the lost minutes cost: labour standing plus pieces not made. */
  downtimeCostPerDay: number | null;
}

export interface ReliabilityPlan {
  lines: StationReliability[];
  /** Stations with no MTBF or no MTTR recorded, by code. */
  missing: string[];
  /** Minutes of production the whole line is expected to lose to repairs in a day. */
  totalDowntimeMinutes: number | null;
  /** What those minutes cost in money, at the recorded rates. */
  totalDowntimeCost: number | null;
  flags: string[];
}

const positive = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/** The steps the plant checks pieces at, and the stations that have no inspection point. */
export function inspectionPoints(project: FlowProject): {
  points: { stationCode: string; taskCode: string; taskName: string }[];
  stationsWithout: string[];
  flags: string[];
} {
  const stations = new Map(project.stations.map((station) => [station.id, station]));
  const points = project.tasks
    .filter((task) => task.inspectionPoint && task.assignedStationId && stations.has(task.assignedStationId))
    .map((task) => ({
      stationCode: (stations.get(task.assignedStationId as string) as Workstation).code,
      taskCode: task.code,
      taskName: task.name,
    }));
  const checked = new Set(points.map((point) => point.stationCode));
  const stationsWithout = project.stations.filter((station) => !checked.has(station.code)).map((station) => station.code);
  const flags: string[] = [];
  if (!points.length) flags.push('no_inspection_point');
  return { points, stationsWithout, flags };
}

export function reliabilityPlan(project: FlowProject): ReliabilityPlan {
  const evaluation = evaluateProject(project);
  const dayMinutes = availableMinutesPerDay(project.operatingParams);
  const perHour = evaluation.metrics.bottleneckCycleTime > 0 ? Math.floor(3600 / evaluation.metrics.bottleneckCycleTime) : null;
  const costing = evaluation.project.costing;
  const labourRate = positive(costing?.labourRatePerHour);
  const price = positive(costing?.pricePerUnit);
  const lines: StationReliability[] = [];
  const missing: string[] = [];

  for (const station of project.stations) {
    const mtbfHours = positive(station.mtbfHours);
    const mttrMinutes = positive(station.mttrMinutes);
    if (mtbfHours === null || mttrMinutes === null) missing.push(station.code);
    const placeable = mtbfHours !== null && mttrMinutes !== null && dayMinutes !== null;
    const breakdownsPerDay = placeable ? dayMinutes / (mtbfHours as number * 60) : null;
    const downtimeMinutesPerDay = breakdownsPerDay === null ? null : breakdownsPerDay * (mttrMinutes as number);
    const labourCost = downtimeMinutesPerDay === null || labourRate === null
      ? null : (downtimeMinutesPerDay / 60) * labourRate * Math.max(1, station.operatorCount);
    const lostPieces = downtimeMinutesPerDay === null || perHour === null ? null : (downtimeMinutesPerDay / 60) * perHour;
    const lostValue = lostPieces === null || price === null ? null : lostPieces * price;
    const cost = labourCost === null && lostValue === null ? null : (labourCost ?? 0) + (lostValue ?? 0);
    lines.push({
      stationCode: station.code,
      stationName: station.name,
      mtbfHours,
      mttrMinutes,
      availability: mtbfHours !== null && mttrMinutes !== null
        ? (mtbfHours * 60) / (mtbfHours * 60 + mttrMinutes) : null,
      breakdownsPerDay,
      downtimeMinutesPerDay,
      downtimeCostPerDay: cost,
    });
  }

  const known = lines.filter((line) => line.downtimeMinutesPerDay !== null);
  const costed = lines.filter((line) => line.downtimeCostPerDay !== null);
  const flags: string[] = [];
  if (missing.length) flags.push('reliability_not_recorded');
  if (labourRate === null) flags.push('no_labour_rate');
  if (price === null) flags.push('no_price');

  return {
    lines,
    missing,
    totalDowntimeMinutes: known.length ? known.reduce((total, line) => total + (line.downtimeMinutesPerDay as number), 0) : null,
    totalDowntimeCost: costed.length ? costed.reduce((total, line) => total + (line.downtimeCostPerDay as number), 0) : null,
    flags,
  };
}

/**
 * The line's availability, from the stations that recorded their breakdown figures.
 *
 * A line stops when any of its stations stops, so the recorded stations' availabilities multiply.
 * A station with no figures is not assumed to be perfect: it is named, and the factor covers only
 * the stations that were recorded, which the screen has to say.
 */
export function lineAvailability(project: FlowProject): {
  factor: number | null;
  included: string[];
  excluded: string[];
} {
  const included: string[] = [];
  const excluded: string[] = [];
  let factor = 1;
  for (const station of project.stations) {
    const mtbf = positive(station.mtbfHours);
    const mttr = positive(station.mttrMinutes);
    if (mtbf === null || mttr === null) {
      excluded.push(station.code);
      continue;
    }
    included.push(station.code);
    factor *= (mtbf * 60) / (mtbf * 60 + mttr);
  }
  return { factor: included.length ? factor : null, included, excluded };
}

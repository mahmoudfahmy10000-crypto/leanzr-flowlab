/**
 * The changeover a line carries with it.
 *
 * The Changeover tab used to hold its inputs in component state, so the numbers an engineer
 * typed were gone the moment the line was reopened. They now live on the project next to the
 * layout, the work blocks and the money settings, and this module owns the defaults and the
 * clean-up: what a project means when it has never saved a changeover, and what survives a
 * station being deleted.
 */
import type { ChangeoverSettings, ChangeoverSmedStation, FlowProject } from '../types/flowlab.ts';

/** The values the tab opens with when nobody has set anything: a shift break at three hours, two stations of lead. */
export const CHANGEOVER_DEFAULTS = { breakStartsAtMinute: 180, breakDurationMinutes: 15, pitCrewLeadStations: 3 } as const;

const DEFAULT_SMED: Omit<ChangeoverSmedStation, 'stationId' | 'fixtureNote'> = { internalSetupSec: 180, externalSetupSec: 300 };

/**
 * What this line implies before anyone configures it: the models it already has, the people
 * already standing on it, and the stations that are already fixed or pinned as quick-swap points.
 */
export function defaultChangeover(project: FlowProject): ChangeoverSettings {
  const totalOperators = Math.max(
    1,
    project.stations.reduce((sum, station) => sum + Math.max(1, station.operatorCount || 1), 0),
  );
  const pinnedStations = new Set(
    (project.workBlocks ?? [])
      .filter((block) => block.mode === 'pinned' && block.fixedStationId)
      .map((block) => block.fixedStationId as string),
  );
  const smedStations: ChangeoverSmedStation[] = project.stations
    .filter((station) => station.fixed || station.locked || pinnedStations.has(station.id))
    .map((station) => ({
      stationId: station.id,
      ...DEFAULT_SMED,
      fixtureNote: 'تبديل فيكتشر / عدة مثبتة',
    }));

  return {
    fromModelName: project.models?.[0]?.name ?? 'Top Load (الموديل الحالي)',
    toModelName: project.models?.[1]?.name ?? 'Front Load (الموديل الجديد)',
    fromOperators: totalOperators,
    toOperators: Math.max(1, Math.round(totalOperators * 0.5)),
    breakStartsAtMinute: CHANGEOVER_DEFAULTS.breakStartsAtMinute,
    breakDurationMinutes: CHANGEOVER_DEFAULTS.breakDurationMinutes,
    pitCrewLeadStations: CHANGEOVER_DEFAULTS.pitCrewLeadStations,
    smedStations,
  };
}

/** The changeover saved on this line, or the one its own stations imply. */
export function changeoverOf(project: FlowProject): ChangeoverSettings {
  return project.changeover ?? defaultChangeover(project);
}

const wholeNumber = (value: number, fallback: number, min: number): number =>
  Number.isFinite(value) ? Math.max(min, Math.round(value)) : fallback;

/**
 * What gets saved: the engineer's numbers, with the quick-swap list cut down to stations the
 * line still has, so deleting a station does not leave a ghost in the changeover.
 */
export function pruneChangeover(settings: ChangeoverSettings, project: FlowProject): ChangeoverSettings {
  const stationIds = new Set(project.stations.map((station) => station.id));
  const seen = new Set<string>();
  const smedStations = settings.smedStations
    .filter((entry) => stationIds.has(entry.stationId) && !seen.has(entry.stationId) && seen.add(entry.stationId))
    .map((entry) => ({
      stationId: entry.stationId,
      internalSetupSec: Math.max(0, Number.isFinite(entry.internalSetupSec) ? entry.internalSetupSec : 0),
      externalSetupSec: Math.max(0, Number.isFinite(entry.externalSetupSec) ? entry.externalSetupSec : 0),
      ...(entry.fixtureNote ? { fixtureNote: entry.fixtureNote } : {}),
    }));

  return {
    fromModelName: settings.fromModelName ?? '',
    toModelName: settings.toModelName ?? '',
    fromOperators: wholeNumber(settings.fromOperators, 1, 1),
    toOperators: wholeNumber(settings.toOperators, 1, 1),
    breakStartsAtMinute: wholeNumber(settings.breakStartsAtMinute, CHANGEOVER_DEFAULTS.breakStartsAtMinute, 10),
    breakDurationMinutes: wholeNumber(settings.breakDurationMinutes ?? CHANGEOVER_DEFAULTS.breakDurationMinutes, CHANGEOVER_DEFAULTS.breakDurationMinutes, 1),
    pitCrewLeadStations: wholeNumber(settings.pitCrewLeadStations, CHANGEOVER_DEFAULTS.pitCrewLeadStations, 1),
    smedStations,
  };
}

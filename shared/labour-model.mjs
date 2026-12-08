/**
 * Labour model: named workers, a skill level per stage, and what the arrangement
 * actually produces.
 *
 * The stage is the unit of labour. A stage with k people standing on it runs k
 * benches of the same work in parallel, so its throughput is the sum of the
 * individual rates: sum(1 / (baseTime * factor_i)). Two consequences, both
 * reported instead of hidden:
 *   - more people at a stage raise throughput, not the time one unit takes;
 *   - a stage's takt-equivalent time is baseTime / sum(1/factor_i), while the
 *     time a single unit spends there is baseTime * max(factor_i).
 *
 * A factor that is not recorded is UNKNOWN. It never defaults to 1: a stage with
 * an unknown level has no computed time, and every caller can see why.
 */

export const DEFAULT_SKILL_LEVELS = Object.freeze([
  { id: 'beginner', name: 'Beginner', factor: 1.3 },
  { id: 'intermediate', name: 'Intermediate', factor: 1 },
  { id: 'expert', name: 'Expert', factor: 0.85 },
]);

const sum = (values) => values.reduce((total, value) => total + value, 0);

export function levelById(levels) {
  return new Map((levels ?? []).map((level) => [level.id, level]));
}

/** Recorded factor of a worker at a station, or null when nobody recorded it. */
export function workerFactor(worker, stationId, levels) {
  if (!worker) return null;
  const levelId = worker.stationLevels?.[stationId];
  if (!levelId) return null;
  const level = levelById(levels).get(levelId);
  if (!level || !Number.isFinite(level.factor) || level.factor <= 0) return null;
  return level.factor;
}

/** Sum of the task times assigned to a station: the stage's base time for one unit. */
export function stationBaseTime(stationId, tasks) {
  return sum(tasks.filter((task) => task.assignedStationId === stationId).map((task) => task.duration));
}

function stationView({ station, tasks, workers, levels, assignedIds, taktTimeSeconds }) {
  const baseTime = stationBaseTime(station.id, tasks);
  const mode = station.labourMode === 'variable' ? 'variable' : 'fixed';
  const headcount = Number.isFinite(station.operatorCount) && station.operatorCount > 0 ? station.operatorCount : 1;
  const people = (assignedIds ?? []).map((id) => {
    const worker = workers.find((candidate) => candidate.id === id);
    const factor = worker ? workerFactor(worker, station.id, levels) : null;
    const levelId = worker?.stationLevels?.[station.id] ?? null;
    const level = levelId ? levelById(levels).get(levelId) : null;
    return {
      id, name: worker?.name ?? '', levelId, levelName: level?.name ?? null, factor,
    };
  });
  const flags = [];
  const known = people.filter((person) => person.factor !== null);
  const unknown = people.filter((person) => person.factor === null);

  let effectiveCycle = null;
  let elapsedPerUnit = null;
  if (!people.length) {
    flags.push('unmanned');
  } else if (unknown.length) {
    flags.push('unknown_level');
  } else if (baseTime <= 0) {
    flags.push('no_work');
  } else {
    const rate = sum(known.map((person) => 1 / (baseTime * person.factor)));
    effectiveCycle = rate > 0 ? 1 / rate : null;
    elapsedPerUnit = baseTime * Math.max(...known.map((person) => person.factor));
  }
  if (mode === 'fixed' && people.length && people.length < headcount) flags.push('short_staffed');
  if (people.length > headcount && mode === 'fixed') flags.push('over_staffed');
  if (mode === 'variable' && headcount < 1) flags.push('invalid_headcount');

  // Headcount this stage needs to meet takt, at the levels actually recorded here.
  let requiredHeadcount = null;
  if (taktTimeSeconds > 0 && baseTime > 0 && known.length) {
    const meanFactor = sum(known.map((person) => person.factor)) / known.length;
    requiredHeadcount = Math.max(1, Math.ceil((baseTime * meanFactor) / taktTimeSeconds));
  }

  return {
    stationId: station.id,
    code: station.code,
    name: station.name,
    mode,
    headcount,
    operatorCount: people.length,
    baseTime,
    effectiveCycle,
    elapsedPerUnit,
    throughputPerHour: effectiveCycle && effectiveCycle > 0 ? 3600 / effectiveCycle : null,
    utilizationPercent: effectiveCycle && taktTimeSeconds > 0 ? (effectiveCycle / taktTimeSeconds) * 100 : null,
    workers: people,
    unknownWorkers: unknown.map((person) => ({ id: person.id, name: person.name })),
    flags,
    requiredHeadcount,
  };
}

/**
 * @param {object} input
 * @param {Array} input.stations
 * @param {Array} input.tasks
 * @param {Array} input.workers
 * @param {Array} input.levels
 * @param {Record<string, string[]>} input.stationWorkers who stands where
 * @param {number} [input.availableSecondsPerShift]
 * @param {number|null} [input.taktTimeSeconds]
 */
export function evaluateLabourModel({
  stations, tasks, workers = [], levels = DEFAULT_SKILL_LEVELS, stationWorkers = {},
  availableSecondsPerShift = 0, taktTimeSeconds = null,
}) {
  const views = stations.map((station) => stationView({
    station, tasks, workers, levels, assignedIds: stationWorkers[station.id] ?? [], taktTimeSeconds,
  }));
  const computable = views.filter((view) => view.effectiveCycle !== null && view.effectiveCycle > 0);
  const lineCycle = computable.length ? Math.max(...computable.map((view) => view.effectiveCycle)) : null;
  const bottleneck = computable.length
    ? computable.reduce((worst, view) => (view.effectiveCycle > worst.effectiveCycle ? view : worst), computable[0])
    : null;
  const capacityPerHour = lineCycle ? 3600 / lineCycle : null;
  const capacityPerShift = lineCycle && availableSecondsPerShift > 0 ? availableSecondsPerShift / lineCycle : null;
  const unknownStations = views.filter((view) => view.flags.includes('unknown_level'));
  const unmannedStations = views.filter((view) => view.flags.includes('unmanned'));
  const shortStations = views.filter((view) => view.flags.includes('short_staffed'));
  const totalOperators = views.reduce((total, view) => total + view.operatorCount, 0);
  const flags = [];
  if (!views.length) flags.push('no_stations');
  if (unknownStations.length) flags.push('unknown_levels');
  if (unmannedStations.length) flags.push('unmanned_stations');
  if (shortStations.length) flags.push('short_staffed');
  if (lineCycle === null) flags.push('no_computable_cycle');
  const meetsTakt = Boolean(taktTimeSeconds > 0 && lineCycle !== null && lineCycle <= taktTimeSeconds + 1e-9);

  return {
    stations: views,
    lineCycle,
    capacityPerHour,
    capacityPerShift,
    taktTimeSeconds: taktTimeSeconds ?? null,
    meetsTakt,
    bottleneckStationId: bottleneck?.stationId ?? null,
    bottleneckCode: bottleneck?.code ?? null,
    totalOperators,
    unknownStations: unknownStations.map((view) => ({ stationId: view.stationId, code: view.code, name: view.name, workers: view.unknownWorkers })),
    unmannedStations: unmannedStations.map((view) => ({ stationId: view.stationId, code: view.code, name: view.name })),
    flags,
    complete: lineCycle !== null && !unknownStations.length && !unmannedStations.length,
  };
}

/**
 * Absence plan with named workers.
 *
 * A vacancy is filled only by someone whose level at that stage is recorded.
 * A worker with no recorded level is offered as a decision, never assumed.
 * A vacancy that cannot be filled stays visible with the minimum level that
 * would work, so nobody reads a number the line cannot produce.
 */
export function planAbsence({
  stations, tasks, workers = [], levels = DEFAULT_SKILL_LEVELS, stationWorkers = {},
  absentWorkerIds = [], availableSecondsPerShift = 0, taktTimeSeconds = null,
}) {
  const absent = new Set(absentWorkerIds);
  const before = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers, availableSecondsPerShift, taktTimeSeconds });
  const next = {};
  for (const station of stations) {
    next[station.id] = (stationWorkers[station.id] ?? []).filter((id) => !absent.has(id));
  }
  const busy = new Set(Object.values(next).flat());
  const changes = [];
  const decisions = [];

  for (const station of stations) {
    const view = before.stations.find((entry) => entry.stationId === station.id);
    const lostIds = (stationWorkers[station.id] ?? []).filter((id) => absent.has(id));
    if (!lostIds.length) continue;
    const lost = lostIds.map((id) => {
      const worker = workers.find((candidate) => candidate.id === id);
      const levelId = worker?.stationLevels?.[station.id] ?? null;
      const level = levelId ? levelById(levels).get(levelId) : null;
      return { id, name: worker?.name ?? '', levelId, levelName: level?.name ?? null, factor: level?.factor ?? null };
    });
    const target = view?.headcount ?? station.operatorCount ?? 1;
    const filled = [];
    const uncovered = [];
    for (const lostWorker of lost) {
      let replaced = false;
      if (next[station.id].length < target || station.labourMode === 'variable') {
        // Candidates: free, not absent, with a recorded level here. Same level first,
        // then the closest recorded level to the one that left.
        const candidates = workers
          .filter((worker) => !absent.has(worker.id) && !busy.has(worker.id))
          .map((worker) => {
            const levelId = worker.stationLevels?.[station.id] ?? null;
            const level = levelId ? levelById(levels).get(levelId) : null;
            return { worker, levelId, level };
          })
          .filter((candidate) => candidate.level !== undefined && candidate.level !== null);
        const unknownCandidates = workers
          .filter((worker) => !absent.has(worker.id) && !busy.has(worker.id))
          .filter((worker) => !(worker.stationLevels?.[station.id] ?? null))
          .map((worker) => ({ id: worker.id, name: worker.name }));
        if (candidates.length) {
          candidates.sort((a, b) => {
            const sameLevel = (candidate) => (candidate.levelId === lostWorker.levelId ? 0 : 1);
            if (sameLevel(a) !== sameLevel(b)) return sameLevel(a) - sameLevel(b);
            return a.level.factor - b.level.factor;
          });
          const chosen = candidates[0];
          next[station.id] = [...next[station.id], chosen.worker.id];
          busy.add(chosen.worker.id);
          filled.push({
            workerId: chosen.worker.id, name: chosen.worker.name,
            levelId: chosen.levelId, levelName: chosen.level.name, factor: chosen.level.factor,
            sameLevel: chosen.levelId === lostWorker.levelId,
          });
          replaced = true;
        } else if (unknownCandidates.length) {
          decisions.push({
            stationId: station.id, stationCode: station.code, stationName: station.name,
            candidates: unknownCandidates, reason: 'level_not_recorded',
          });
        }
      }
      if (!replaced) {
        // What would this stage need to still meet takt with one fewer person?
        let minLevel = null;
        const remaining = next[station.id];
        const baseTime = view?.baseTime ?? 0;
        if (taktTimeSeconds > 0 && baseTime > 0) {
          const others = remaining
            .map((id) => {
              const worker = workers.find((candidate) => candidate.id === id);
              return workerFactor(worker, station.id, levels);
            })
            .filter((factor) => factor !== null);
          const needRate = 1 / taktTimeSeconds;
          const haveRate = sum(others.map((factor) => 1 / (baseTime * factor)));
          if (haveRate >= needRate) {
            minLevel = { levelId: null, levelName: null, factor: null, note: 'covered_by_existing' };
          } else {
            const missingRate = needRate - haveRate;
            const maxFactor = 1 / (missingRate * baseTime);
            const viable = [...levels].filter((level) => level.factor <= maxFactor + 1e-9)
              .sort((a, b) => b.factor - a.factor);
            minLevel = viable.length
              ? { levelId: viable[0].id, levelName: viable[0].name, factor: viable[0].factor }
              : { levelId: null, levelName: null, factor: null, note: 'no_level_is_fast_enough' };
          }
        }
        uncovered.push({ ...lostWorker, minLevel });
      }
    }
    changes.push({
      stationId: station.id, stationCode: station.code, stationName: station.name,
      lost, filled, uncovered,
      shortStaffed: next[station.id].length < target,
      requiredHeadcount: view?.requiredHeadcount ?? null,
    });
  }

  const after = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers: next, availableSecondsPerShift, taktTimeSeconds });
  const uncoveredTotal = changes.reduce((total, change) => total + change.uncovered.length, 0);
  const delaySeconds = before.lineCycle !== null && after.lineCycle !== null ? after.lineCycle - before.lineCycle : null;
  const outputPerHourBefore = before.capacityPerHour;
  const outputPerHourAfter = after.capacityPerHour;
  let status = 'ok';
  if (!absent.size) status = 'nobody_absent';
  else if (decisions.length) status = 'needs_decision';
  else if (uncoveredTotal > 0) status = 'uncovered_stations';
  else if (taktTimeSeconds > 0 && after.lineCycle !== null && after.lineCycle > taktTimeSeconds + 1e-9) status = 'over_takt';

  return {
    status,
    absentWorkerIds: [...absent],
    before,
    after,
    stationWorkers: next,
    changes,
    decisions,
    uncoveredCount: uncoveredTotal,
    delaySeconds,
    outputPerHourBefore,
    outputPerHourAfter,
    outputDeltaPerHour: outputPerHourBefore !== null && outputPerHourAfter !== null ? outputPerHourAfter - outputPerHourBefore : null,
    outputPerShiftAfter: after.capacityPerShift,
  };
}

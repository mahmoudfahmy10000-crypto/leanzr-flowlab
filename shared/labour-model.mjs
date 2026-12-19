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
  // A station that has work but nobody able to run it stops the line: units do not flow past it.
  // Its cycle is therefore not dropped from the maximum, which used to make the line look faster
  // the moment a station emptied.
  const stopped = views.filter((view) => view.baseTime > 0 && (view.effectiveCycle === null || view.effectiveCycle <= 0));
  const lineDown = stopped.length > 0;
  const lineCycle = lineDown
    ? null
    : (computable.length ? Math.max(...computable.map((view) => view.effectiveCycle)) : null);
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
  if (lineDown) flags.push('line_down');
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
    /** True when a station with work has nobody able to run it: the line does not run. */
    lineDown,
    /** The stations that stop the line, in station order. */
    stoppedStations: stopped.map((view) => ({ stationId: view.stationId, code: view.code, name: view.name })),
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
const movedTaskIds = (steps) => new Set(steps.map((step) => step.id));

/** Whether a station can take this step: its tools, its skills, and the side it works from. */
function stationAcceptsStep(station, task) {
  const caps = (station.capabilities ?? []).map((entry) => String(entry).trim().toLocaleLowerCase()).filter(Boolean);
  const needs = (task.toolsAndFixtures ?? []).map((entry) => String(entry).trim().toLocaleLowerCase()).filter(Boolean);
  if (caps.length && needs.some((need) => !caps.includes(need))) return false;
  const skills = (station.skills ?? []).map((entry) => String(entry).trim().toLocaleLowerCase()).filter(Boolean);
  const required = (task.requiredSkills ?? []).map((entry) => String(entry).trim().toLocaleLowerCase()).filter(Boolean);
  if (skills.length && required.some((need) => !skills.includes(need))) return false;
  const side = station.side ?? 'center';
  if ((task.side === 'L' && side === 'R') || (task.side === 'R' && side === 'L')) return false;
  return true;
}

/**
 * Absence plan with named workers, in the order a factory covers a gap:
 *   1. somebody already standing on the station covers it;
 *   2. a qualified person from the same department, best level at that station first;
 *   3. a qualified person from another department, best level first;
 *   4. failing both, the station's steps move to the neighbouring stations that can take them;
 *   5. only then is the station down, and the plan says so with the units it costs.
 *
 * Two rules hold throughout: a station never gives up its only person, and the bottleneck station
 * never gives anybody up at all — covering one station must not break the one that sets the pace.
 * A worker with no recorded level is offered as a decision, never assumed. A vacancy that cannot be
 * filled stays visible with the minimum level that would work.
 */
export function planAbsence({
  stations, tasks, workers = [], levels = DEFAULT_SKILL_LEVELS, stationWorkers = {},
  absentWorkerIds = [], availableSecondsPerShift = 0, taktTimeSeconds = null,
}) {
  const absent = new Set(absentWorkerIds);
  const levelMap = levelById(levels);
  const stationById = new Map(stations.map((station) => [station.id, station]));
  const indexOf = new Map(stations.map((station, index) => [station.id, index]));
  const departmentOf = (value) => String(value ?? '').trim().toLocaleLowerCase();
  const homeOf = new Map();
  for (const station of stations) for (const id of stationWorkers[station.id] ?? []) homeOf.set(id, station.id);

  const before = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers, availableSecondsPerShift, taktTimeSeconds });

  let standing = {};
  for (const station of stations) standing[station.id] = (stationWorkers[station.id] ?? []).filter((id) => !absent.has(id));
  let nextTasks = tasks.map((task) => ({ ...task }));

  const levelAt = (worker, stationId) => {
    const levelId = worker?.stationLevels?.[stationId] ?? null;
    const level = levelId ? levelMap.get(levelId) : null;
    return level && Number.isFinite(level.factor) && level.factor > 0 ? level : null;
  };
  const current = () => evaluateLabourModel({
    stations, tasks: nextTasks, workers, levels, stationWorkers: standing, availableSecondsPerShift, taktTimeSeconds,
  });

  const changes = [];
  const decisions = [];

  for (const station of stations) {
    const lostIds = (stationWorkers[station.id] ?? []).filter((id) => absent.has(id));
    if (!lostIds.length) continue;
    const view = before.stations.find((entry) => entry.stationId === station.id);
    const lost = lostIds.map((id) => {
      const worker = workers.find((candidate) => candidate.id === id);
      const levelId = worker?.stationLevels?.[station.id] ?? null;
      const level = levelId ? levelMap.get(levelId) : null;
      return { id, name: worker?.name ?? '', levelId, levelName: level?.name ?? null, factor: level?.factor ?? null };
    });
    const target = Number.isFinite(station.operatorCount) && station.operatorCount > 0 ? station.operatorCount : 1;
    const fixedMode = station.labourMode !== 'variable';
    const filled = [];
    const splits = [];
    const uncovered = [];
    let coveredByExisting = false;

    const holds = () => {
      const people = standing[station.id].length;
      if (people === 0) return false;
      const viewNow = current().stations.find((entry) => entry.stationId === station.id);
      if (taktTimeSeconds > 0) {
        return viewNow?.effectiveCycle !== null && viewNow?.effectiveCycle !== undefined
          && viewNow.effectiveCycle <= taktTimeSeconds + 1e-9;
      }
      return !fixedMode || people >= target;
    };

    // 1. Somebody already on the station covers it: the people left there still hold the takt.
    if (holds()) {
      coveredByExisting = true;
    } else {
      // 2 and 3. A qualified person from somewhere else, one for each vacancy.
      for (let vacancy = 0; vacancy < lost.length && !holds(); vacancy += 1) {
        const viewsNow = current();
        const bottleneckId = viewsNow.bottleneckStationId;
        const donorCost = (worker, standingAt) => {
          if (!standingAt) return 0;
          const donorView = viewsNow.stations.find((entry) => entry.stationId === standingAt);
          if (!donorView || donorView.baseTime <= 0) return 0;
          const factors = donorView.workers.map((person) => person.factor).filter((factor) => factor !== null && factor > 0);
          const own = workerFactor(worker, standingAt, levels);
          if (!factors.length || !own) return 0;
          const rate = sum(factors.map((factor) => 1 / factor));
          const without = rate - 1 / own;
          if (without <= 0) return Number.POSITIVE_INFINITY;
          return donorView.baseTime / without - donorView.baseTime / rate;
        };
        const candidates = [];
        for (const worker of workers) {
          if (absent.has(worker.id)) continue;
          if (standing[station.id].includes(worker.id)) continue;
          const level = levelAt(worker, station.id);
          if (!level) continue;
          const standingAt = Object.keys(standing).find((id) => standing[id].includes(worker.id)) ?? null;
          // The station that sets the pace keeps its people: covering a gap must not create a worse one.
          if (standingAt && standingAt === bottleneckId) continue;
          // A station cannot give up its only person.
          if (standingAt && standing[standingAt].length < 2) continue;
          const own = departmentOf(worker.department);
          const stationDepartment = departmentOf(station.department);
          const sameDepartment = own && stationDepartment ? own === stationDepartment : null;
          candidates.push({ worker, level, standingAt, sameDepartment, cost: donorCost(worker, standingAt) });
        }
        // Same department first, then the best recorded level at this station, then the move that
        // costs the donor station least, then a stable id so the same roster always plans the same.
        candidates.sort((a, b) => {
          const rank = (candidate) => (candidate.sameDepartment === true ? 0 : (candidate.sameDepartment === null ? 1 : 2));
          return rank(a) - rank(b)
            || a.level.factor - b.level.factor
            || a.cost - b.cost
            || (a.standingAt ? 1 : 0) - (b.standingAt ? 1 : 0)
            || a.worker.id.localeCompare(b.worker.id);
        });
        const chosen = candidates[0];
        if (!chosen) break;
        if (chosen.standingAt) standing[chosen.standingAt] = standing[chosen.standingAt].filter((id) => id !== chosen.worker.id);
        standing[station.id] = [...standing[station.id], chosen.worker.id];
        filled.push({
          workerId: chosen.worker.id, name: chosen.worker.name,
          levelId: chosen.level.id, levelName: chosen.level.name, factor: chosen.level.factor,
          sameLevel: chosen.level.id === lost[0].levelId,
          fromStationId: chosen.standingAt,
          fromCode: chosen.standingAt ? (stationById.get(chosen.standingAt)?.code ?? null) : null,
          sameDepartment: chosen.sameDepartment,
        });
      }

      // A free person exists but nobody recorded their level here: that is the plant's decision.
      if (!holds()) {
        const unknownCandidates = workers
          .filter((worker) => !absent.has(worker.id))
          .filter((worker) => !Object.values(standing).some((ids) => ids.includes(worker.id)))
          .filter((worker) => !(worker.stationLevels?.[station.id] ?? null))
          .map((worker) => ({ id: worker.id, name: worker.name }));
        if (unknownCandidates.length) {
          decisions.push({
            stationId: station.id, stationCode: station.code, stationName: station.name,
            candidates: unknownCandidates, reason: 'level_not_recorded',
          });
        }
      }

      // 4. Nobody to move and nobody standing there: the station merges into a neighbour that can
      //    take all of its steps, in one move. Moving the steps one at a time collides with the
      //    station's own order (a step whose successor is still behind it cannot travel), which
      //    used to report a station as stopped when the line could simply absorb it.
      if (!holds() && standing[station.id].length === 0) {
        const steps = nextTasks.filter((task) => task.assignedStationId === station.id);
        const fromIndex = indexOf.get(station.id) ?? 0;
        // Only a neighbour with somebody standing on it can absorb the work: piling steps onto an
        // empty station moves the problem instead of solving it.
        const neighbours = stations
          .map((candidate, index) => ({ candidate, index, distance: Math.abs(index - fromIndex) }))
          .filter((entry) => entry.candidate.id !== station.id && standing[entry.candidate.id].length > 0)
          .sort((a, b) => a.distance - b.distance || a.index - b.index);
        const merged = neighbours.find((entry) => {
          if (!steps.every((step) => stationAcceptsStep(entry.candidate, step))) return false;
          const moved = new Map(steps.map((step) => [step.id, entry.candidate.id]));
          const stationOf = (task) => moved.get(task.id) ?? task.assignedStationId ?? null;
          return nextTasks.every((task) => {
            const at = stationOf(task) ? indexOf.get(stationOf(task)) : null;
            if (at === undefined || at === null) return true;
            return (task.predecessors ?? []).every((id) => {
              const other = nextTasks.find((candidate) => candidate.id === id);
              const otherAt = other ? indexOf.get(stationOf(other) ?? '') : null;
              return otherAt === undefined || otherAt === null || otherAt <= at;
            });
          });
        });
        if (merged) {
          nextTasks = nextTasks.map((task) => (movedTaskIds(steps).has(task.id) ? { ...task, assignedStationId: merged.candidate.id } : task));
          for (const step of steps) {
            splits.push({ taskCode: step.code, taskName: step.name ?? '', fromCode: station.code, toCode: merged.candidate.code });
          }
        }
        const placed = [];
        for (const step of (merged ? [] : steps)) {
          const fromIndex = indexOf.get(station.id) ?? 0;
          const order = stations
            .map((candidate, index) => ({ candidate, index, distance: Math.abs(index - fromIndex) }))
            .filter((entry) => entry.candidate.id !== station.id && standing[entry.candidate.id].length > 0)
            .sort((a, b) => a.distance - b.distance || a.index - b.index);
          const targetStation = order.find((entry) => {
            if (!stationAcceptsStep(entry.candidate, step)) return false;
            const targetIndex = entry.index;
            const predecessorsOk = (step.predecessors ?? []).every((id) => {
              const other = nextTasks.find((task) => task.id === id);
              const at = other?.assignedStationId ? indexOf.get(other.assignedStationId) : null;
              return at === undefined || at === null || at <= targetIndex;
            });
            const successorsOk = nextTasks.every((task) => {
              if (!(task.predecessors ?? []).includes(step.id) || !task.assignedStationId) return true;
              const at = indexOf.get(task.assignedStationId);
              return at === undefined || at >= targetIndex;
            });
            return predecessorsOk && successorsOk;
          });
          if (!targetStation) continue;
          nextTasks = nextTasks.map((task) => (task.id === step.id ? { ...task, assignedStationId: targetStation.candidate.id } : task));
          placed.push({ taskCode: step.code, taskName: step.name ?? '', fromCode: station.code, toCode: targetStation.candidate.code });
        }
        splits.push(...placed);
      }

      // 5. Whatever still cannot hold takt stays visible, with the slowest level that would work.
      const workLeft = nextTasks.filter((task) => task.assignedStationId === station.id);
      // Only a vacancy that nobody took is a gap: a station that was covered but still runs slower
      // than takt is reported by the line's own numbers, not as "no replacement".
      const vacanciesLeft = lost.length - filled.length;
      if (vacanciesLeft > 0 && !holds() && (standing[station.id].length > 0 || workLeft.length > 0)) {
        let minLevel = null;
        const baseTime = view?.baseTime ?? 0;
        if (taktTimeSeconds > 0 && baseTime > 0) {
          const others = standing[station.id]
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
        for (const lostWorker of lost) {
          uncovered.push({ ...lostWorker, minLevel, remainingTasks: workLeft.map((task) => task.code) });
        }
      }
    }

    changes.push({
      stationId: station.id, stationCode: station.code, stationName: station.name,
      lost, filled, splits, uncovered,
      coveredByExisting,
      shortStaffed: standing[station.id].length < target,
      // Down means nobody stands there and work is still left on it: the line stops at that station.
      down: standing[station.id].length === 0 && nextTasks.some((task) => task.assignedStationId === station.id),
      requiredHeadcount: view?.requiredHeadcount ?? null,
    });
  }

  const after = evaluateLabourModel({
    stations, tasks: nextTasks, workers, levels, stationWorkers: standing, availableSecondsPerShift, taktTimeSeconds,
  });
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
    stationWorkers: standing,
    tasks: nextTasks,
    changes,
    decisions,
    uncoveredCount: uncoveredTotal,
    delaySeconds,
    outputPerHourBefore,
    outputPerHourAfter,
    outputDeltaPerHour: outputPerHourBefore !== null && outputPerHourAfter !== null ? outputPerHourAfter - outputPerHourBefore : null,
    outputPerShiftAfter: after.capacityPerShift,
    /** True when a station is left with nobody and nothing to cover it: the line does not run. */
    lineDown: after.lineDown,
  };
}

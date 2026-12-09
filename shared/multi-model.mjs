/**
 * Mixed-model lines: several part numbers on one line, each with its own mix share.
 *
 * A station's load is the mix-weighted sum of the time each model spends there, so a
 * station that is fine for the high-volume model can still be the peak when the
 * low-volume model passes through it. Both numbers are reported:
 *   - weightedCycle: the average unit's journey time at the bottleneck;
 *   - peakStation: the station carrying the most weighted load.
 * A model whose mix is not recorded is reported as unknown, never defaulted to zero.
 */

/**
 * The people-equivalent standing on a station: the recorded skill factors when they
 * exist, otherwise the station's own operator count. The engine uses this exact rule,
 * so the mix view and the board cannot disagree about a station's time.
 */
export function stationOperatorsFor(station, stationPeople) {
  const recorded = stationPeople?.[station?.id];
  if (Number.isFinite(recorded) && recorded > 0) return recorded;
  const count = Number.isFinite(station?.operatorCount) ? station.operatorCount : 1;
  return Math.max(1, Math.floor(count));
}

/**
 * Seconds a model spends at one station, using the engine's rule: people share the
 * manual work in parallel, a machine's own time is never divided between them.
 */
export function stationSecondsFor(tasks, station, modelId, stationPeople) {
  const assigned = tasks.filter((task) => task.assignedStationId === station.id);
  let manual = 0;
  let machine = 0;
  let unknown = false;
  for (const task of assigned) {
    if (!taskRunsForModel(task, modelId)) continue; // the model never visits this step
    const time = taskTimeForModel(task, modelId);
    if (time === null) { unknown = true; continue; }
    if (task.kind === 'machine') machine += time; else manual += time;
  }
  const operators = stationOperatorsFor(station, stationPeople);
  // Unrounded on purpose: this is the same number the board computes, and a rounding
  // difference between the two views would be a defect nobody can explain on the floor.
  return { seconds: manual / operators + machine, operators, unknown };
}

/**
 * Whether a task runs in a model. A task with no recorded model list runs in every model, which
 * is the behaviour of every line recorded before the field existed; a task listed for one model
 * does not appear in the others, so each model has its own route through the same task list.
 */
export function taskRunsForModel(task, modelId) {
  const recorded = task?.modelIds;
  return Array.isArray(recorded) && recorded.length > 0 ? recorded.includes(modelId) : true;
}

/** Time a task takes for one model: its own time for that model, else the shared duration. */
export function taskTimeForModel(task, modelId) {
  if (!taskRunsForModel(task, modelId)) return 0;
  const specific = task?.modelTimes?.[modelId];
  if (Number.isFinite(specific) && specific > 0) return specific;
  return Number.isFinite(task?.duration) && task.duration > 0 ? task.duration : null;
}

/**
 * @param {object} input
 * @param {Array} input.tasks
 * @param {Array} input.stations
 * @param {Array<{id:string,name?:string,mixPercent:number}>} input.models
 */
export function evaluateMix({ tasks = [], stations = [], models = [], stationPeople = {} }) {
  const flags = [];
  const usable = models.filter((model) => Number.isFinite(model.mixPercent) && model.mixPercent >= 0);
  if (usable.length !== models.length) flags.push('unknown_mix');
  const totalMix = usable.reduce((total, model) => total + model.mixPercent, 0);
  if (usable.length && Math.abs(totalMix - 100) > 0.01) flags.push('mix_not_100');
  const share = (model) => (totalMix > 0 ? model.mixPercent / totalMix : 0);

  const perModel = usable.map((model) => {
    const stationTimes = stations.map((station) => {
      const measured = stationSecondsFor(tasks, station, model.id, stationPeople);
      if (measured.unknown) flags.push('unknown_task_time');
      return { stationId: station.id, code: station.code, seconds: measured.seconds, operators: measured.operators };
    });
    const bottleneck = stationTimes.reduce((worst, entry) => (entry.seconds > worst.seconds ? entry : worst), { stationId: null, code: null, seconds: 0 });
    return { modelId: model.id, name: model.name ?? model.id, mixPercent: model.mixPercent, stationTimes, cycle: bottleneck.seconds, bottleneckStationId: bottleneck.stationId };
  });

  const stationsWeighted = stations.map((station, index) => {
    const seconds = perModel.reduce((total, model) => total + share(usable.find((entry) => entry.id === model.modelId)) * model.stationTimes[index].seconds, 0);
    return { stationId: station.id, code: station.code, weightedSeconds: seconds };
  });
  const peak = stationsWeighted.reduce((worst, entry) => (entry.weightedSeconds > worst.weightedSeconds ? entry : worst), { stationId: null, code: null, weightedSeconds: 0 });
  const weightedCycle = perModel.reduce((total, model) => total + share(usable.find((entry) => entry.id === model.modelId)) * model.cycle, 0);

  return {
    models: perModel,
    stations: stationsWeighted,
    weightedCycle,
    peakStationId: peak.stationId,
    peakStationCode: peak.code,
    peakWeightedSeconds: peak.weightedSeconds,
    flags,
    complete: usable.length > 0 && !flags.includes('unknown_mix') && !flags.includes('unknown_task_time'),
  };
}

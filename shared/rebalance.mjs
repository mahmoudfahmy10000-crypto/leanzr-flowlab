/**
 * Absence rebalancing.
 *
 * The question this answers: "two workers did not come in today, where does the
 * work go?" It reassigns the work of the closed stations across the stations that
 * are still manned, and it never violates process order: a task's station index is
 * always greater than or equal to the index of every predecessor's station.
 *
 * It reports three honest outcomes:
 *   ok                 the plan meets the customer takt with the people who showed up
 *   over_takt          a valid plan exists, but the line cannot meet takt; the answer
 *                      carries the smallest headcount that can, verified by building
 *                      that plan, not estimated
 *   demand_unreachable even the full station list cannot meet takt
 *
 * It never returns a number it did not produce by constructing an assignment.
 */

/** Kahn topological order over the tasks being rebalanced. Returns null on a cycle. */
export function topologicalOrder(tasks) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const indegree = new Map(tasks.map((task) => [task.id, 0]));
  const successors = new Map(tasks.map((task) => [task.id, []]));
  for (const task of tasks) {
    for (const predecessorId of task.predecessors ?? []) {
      if (!byId.has(predecessorId)) continue;
      indegree.set(task.id, (indegree.get(task.id) ?? 0) + 1);
      successors.get(predecessorId).push(task.id);
    }
  }
  const queue = tasks.filter((task) => (indegree.get(task.id) ?? 0) === 0).map((task) => task.id);
  const order = [];
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const id = queue[cursor];
    order.push(byId.get(id));
    for (const successor of successors.get(id)) {
      const remaining = (indegree.get(successor) ?? 0) - 1;
      indegree.set(successor, remaining);
      if (remaining === 0) queue.push(successor);
    }
  }
  return order.length === tasks.length ? order : null;
}

/** Earliest-feasible-station packing under a capacity, respecting predecessors. */
function attempt(order, stationCount, capacity) {
  const loads = new Array(stationCount).fill(0);
  const stationOf = new Map();
  for (const task of order) {
    let minIndex = 0;
    for (const predecessorId of task.predecessors ?? []) {
      const index = stationOf.get(predecessorId);
      if (index !== undefined && index > minIndex) minIndex = index;
    }
    let placed = -1;
    for (let index = minIndex; index < stationCount; index++) {
      if (loads[index] + task.duration <= capacity + 1e-9) { placed = index; break; }
    }
    if (placed < 0) return null;
    stationOf.set(task.id, placed);
    loads[placed] += task.duration;
  }
  return { stationOf, loads };
}

/** Smallest capacity a packing can be built for with this many stations. */
export function minimumCycleTime(order, stationCount) {
  if (!order.length || stationCount < 1) return null;
  let low = Math.max(...order.map((task) => task.duration));
  let high = order.reduce((sum, task) => sum + task.duration, 0);
  if (!attempt(order, stationCount, high)) return null;
  for (let iteration = 0; iteration < 60 && high - low > 0.005; iteration++) {
    const middle = (low + high) / 2;
    if (attempt(order, stationCount, middle)) high = middle;
    else low = middle;
  }
  return high;
}

/**
 * @param {object} input
 * @param {Array} input.stations every physical station, in line order
 * @param {Array} input.tasks    every task; tasks without a station stay in backlog
 * @param {string[]} [input.closedStationIds] stations with nobody on them today
 * @param {number|null} [input.taktTimeSeconds] customer takt, if the plan has one
 */
export function rebalanceForAbsence({ stations, tasks, closedStationIds = [], taktTimeSeconds = null }) {
  const closed = new Set(closedStationIds);
  const openStations = stations.filter((station) => !closed.has(station.id));
  const closedStations = stations.filter((station) => closed.has(station.id));
  const inLine = tasks.filter((task) => task.assignedStationId && stations.some((station) => station.id === task.assignedStationId));
  const backlog = tasks.filter((task) => !inLine.includes(task));
  const empty = {
    status: 'no_open_stations', feasible: false, openStations, closedStations, stations: openStations,
    tasks, assignment: [], loads: [], cycleTime: null, moves: [], unassignedCount: backlog.length,
    minWorkersForTakt: null, theoreticalMinWorkers: null, precedenceSafe: true, reason: null,
  };
  if (!openStations.length) return empty;
  if (!inLine.length) return { ...empty, status: 'empty_line', tasks };
  const order = topologicalOrder(inLine);
  if (!order) return { ...empty, status: 'invalid_graph', tasks, reason: { code: 'precedence_cycle' } };

  const totalWork = order.reduce((sum, task) => sum + task.duration, 0);
  const longestTask = Math.max(...order.map((task) => task.duration));
  const theoreticalMinWorkers = taktTimeSeconds > 0 ? Math.ceil(totalWork / taktTimeSeconds) : null;

  const cycleTime = minimumCycleTime(order, openStations.length);
  const packing = cycleTime === null ? null : attempt(order, openStations.length, cycleTime);
  if (!packing) return { ...empty, status: 'invalid_graph', tasks };

  // Headcount needed for takt, searched over every physical station, so an answer can
  // legitimately say "you need a station that is closed today". Each candidate is
  // verified by building the plan for that many stations.
  let minWorkersForTakt = null;
  if (taktTimeSeconds > 0) {
    for (let count = 1; count <= stations.length; count++) {
      const candidate = minimumCycleTime(order, count);
      if (candidate !== null && candidate <= taktTimeSeconds + 1e-9) { minWorkersForTakt = count; break; }
    }
  }

  const originalIndex = new Map(stations.map((station, index) => [station.id, index]));
  const moves = [];
  const assignment = [];
  const reassigned = tasks.map((task) => {
    const index = packing.stationOf.get(task.id);
    if (index === undefined) return task; // backlog stays backlog, never silently promoted
    const station = openStations[index];
    const previous = task.assignedStationId;
    if (previous && previous !== station.id) {
      const from = stations.find((candidate) => candidate.id === previous);
      moves.push({
        taskId: task.id, taskCode: task.code, taskName: task.name, duration: task.duration,
        fromStationId: previous, fromStationCode: from?.code ?? '',
        toStationId: station.id, toStationCode: station.code,
        direction: (originalIndex.get(station.id) ?? 0) < (originalIndex.get(previous) ?? 0) ? 'earlier' : 'later',
      });
    }
    assignment.push({ taskId: task.id, taskCode: task.code, stationId: station.id, stationCode: station.code, duration: task.duration });
    return { ...task, assignedStationId: station.id };
  });

  const loads = openStations.map((station, index) => ({
    stationId: station.id, stationCode: station.code, stationName: station.name,
    load: packing.loads[index],
    taskCount: assignment.filter((entry) => entry.stationId === station.id).length,
    utilizationPercent: taktTimeSeconds > 0 ? (packing.loads[index] / taktTimeSeconds) * 100 : null,
  }));

  // Independent precedence check on the produced assignment, not a promise.
  const stationIndexOf = new Map(openStations.map((station, index) => [station.id, index]));
  const assignedById = new Map(reassigned.map((task) => [task.id, task]));
  let precedenceSafe = true;
  for (const task of reassigned) {
    if (!task.assignedStationId) continue;
    for (const predecessorId of task.predecessors ?? []) {
      const predecessor = assignedById.get(predecessorId);
      if (!predecessor || !predecessor.assignedStationId) continue;
      if (stationIndexOf.get(predecessor.assignedStationId) > stationIndexOf.get(task.assignedStationId)) {
        precedenceSafe = false;
      }
    }
  }

  let status = 'ok';
  let reason = null;
  if (!(taktTimeSeconds > 0)) {
    status = 'unknown_takt';
    reason = { code: 'takt_unknown' };
  } else if (cycleTime > taktTimeSeconds + 1e-9) {
    const fullStaff = minimumCycleTime(order, stations.length);
    if (minWorkersForTakt === null || (fullStaff !== null && fullStaff > taktTimeSeconds + 1e-9)) {
      status = 'demand_unreachable';
      reason = { code: 'full_staff_over_takt', fullStaffCycleTime: fullStaff };
    } else {
      status = 'over_takt';
      reason = {
        code: 'needs_more_workers',
        minWorkersForTakt,
        availableWorkers: openStations.length,
      };
    }
  }

  return {
    status,
    feasible: status === 'ok',
    openStations, closedStations, stations: openStations, tasks: reassigned,
    assignment, loads, cycleTime, moves, unassignedCount: backlog.length,
    minWorkersForTakt, theoreticalMinWorkers, precedenceSafe, reason,
    totals: { totalWork, longestTask, openStationCount: openStations.length, closedStationCount: closedStations.length },
  };
}

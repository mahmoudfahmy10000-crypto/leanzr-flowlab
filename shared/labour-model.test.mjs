import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SKILL_LEVELS, evaluateLabourModel, planAbsence, stationBaseTime, workerFactor,
} from './labour-model.mjs';

const levels = DEFAULT_SKILL_LEVELS;
const stations = [
  { id: 's1', code: 'ST-01', name: 'Cut', operatorCount: 1, labourMode: 'fixed' },
  { id: 's2', code: 'ST-02', name: 'Weld', operatorCount: 2, labourMode: 'variable' },
  { id: 's3', code: 'ST-03', name: 'Pack', operatorCount: 1, labourMode: 'fixed' },
];
const tasks = [
  { id: 't1', code: 'T1', name: 'cut', duration: 60, predecessors: [], assignedStationId: 's1' },
  { id: 't2', code: 'T2', name: 'weld', duration: 100, predecessors: ['t1'], assignedStationId: 's2' },
  { id: 't3', code: 'T3', name: 'pack', duration: 50, predecessors: ['t2'], assignedStationId: 's3' },
];
const workers = [
  { id: 'w1', name: 'Ali', stationLevels: { s1: 'expert' } },
  { id: 'w2', name: 'Hassan', stationLevels: { s2: 'intermediate' } },
  { id: 'w3', name: 'Mona', stationLevels: { s2: 'expert' } },
  { id: 'w4', name: 'Sara', stationLevels: { s3: 'beginner' } },
  { id: 'w5', name: 'Omar', stationLevels: { s1: 'intermediate', s2: 'intermediate' } },
];
const stationWorkers = { s1: ['w1'], s2: ['w2', 'w3'], s3: ['w4'] };

test('labour: a recorded level sets the stage time, and two people raise throughput not unit time', () => {
  const result = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers, availableSecondsPerShift: 27600, taktTimeSeconds: 60 });
  const weld = result.stations.find((station) => station.stationId === 's2');
  assert.equal(weld.baseTime, 100);
  // 100 / (1/1.0 + 1/0.85) = 100 / 2.1765
  assert.ok(Math.abs(weld.effectiveCycle - 45.9459) < 0.001, String(weld.effectiveCycle));
  // one unit still spends 100 * slowest factor (1.0) at the stage
  assert.equal(weld.elapsedPerUnit, 100);
  assert.equal(result.complete, true);
});

test('labour: an unrecorded level is unknown, not defaulted to 1', () => {
  const partial = [{ id: 'w9', name: 'Nabil', stationLevels: {} }];
  const result = evaluateLabourModel({ stations, tasks, workers: partial, levels, stationWorkers: { s1: ['w9'] }, taktTimeSeconds: 60 });
  const cut = result.stations.find((station) => station.stationId === 's1');
  assert.equal(cut.effectiveCycle, null);
  assert.ok(cut.flags.includes('unknown_level'));
  assert.deepEqual(cut.unknownWorkers, [{ id: 'w9', name: 'Nabil' }]);
  assert.equal(result.complete, false);
  assert.equal(workerFactor(partial[0], 's1', levels), null);
});

test('labour: an unmanned stage stops the line, so the cycle and the capacity are unavailable', () => {
  const result = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers: { s1: ['w1'], s3: ['w4'] }, taktTimeSeconds: 60, availableSecondsPerShift: 27600 });
  assert.ok(result.unmannedStations.some((station) => station.stationId === 's2'));
  assert.equal(result.flags.includes('unmanned_stations'), true);
  // The station that emptied still has work, so units cannot flow past it: the line stops rather
  // than running at the rate of whatever stations happen to be staffed.
  assert.equal(result.lineDown, true);
  assert.equal(result.flags.includes('line_down'), true);
  assert.equal(result.lineCycle, null);
  assert.equal(result.capacityPerHour, null);
  assert.equal(result.capacityPerShift, null);
});

test('labour: capacity follows the slowest stage and is stated per hour and per shift', () => {
  const result = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers, availableSecondsPerShift: 27600, taktTimeSeconds: 60 });
  const worst = Math.max(...result.stations.map((station) => station.effectiveCycle));
  assert.ok(Math.abs(result.lineCycle - worst) < 1e-9);
  assert.ok(Math.abs(result.capacityPerHour - 3600 / worst) < 1e-9);
  assert.ok(Math.abs(result.capacityPerShift - 27600 / worst) < 1e-9);
});

test('absence: a vacancy is filled by a recorded level and the delay is reported', () => {
  const plan = planAbsence({
    stations, tasks, workers, levels, stationWorkers, absentWorkerIds: ['w3'],
    availableSecondsPerShift: 27600, taktTimeSeconds: 60,
  });
  const weld = plan.changes.find((change) => change.stationId === 's2');
  assert.equal(weld.lost[0].name, 'Mona');
  assert.equal(weld.filled[0].name, 'Omar');
  assert.equal(weld.filled[0].sameLevel, false, 'the replacement is reported with its own level');
  assert.equal(plan.status === 'ok' || plan.status === 'over_takt', true);
  assert.ok(plan.after.lineCycle !== null);
  assert.ok(plan.delaySeconds !== null);
});

test('absence: a worker with no recorded level is offered as a decision, never assumed', () => {
  const roster = [
    { id: 'w1', name: 'Ali', stationLevels: { s1: 'expert' } },
    { id: 'w6', name: 'Khaled', stationLevels: {} },
  ];
  const plan = planAbsence({
    stations: [stations[0]], tasks: [tasks[0]], workers: roster, levels,
    stationWorkers: { s1: ['w1'] }, absentWorkerIds: ['w1'], taktTimeSeconds: 60,
  });
  assert.equal(plan.status, 'needs_decision');
  assert.equal(plan.decisions.length, 1);
  assert.equal(plan.decisions[0].candidates[0].name, 'Khaled');
  assert.equal(plan.decisions[0].reason, 'level_not_recorded');
  assert.equal(plan.uncoveredCount, 1);
});

test('absence: an uncoverable stage names itself and the minimum level that would work', () => {
  const plan = planAbsence({
    stations: [stations[0]], tasks: [tasks[0]], workers: [{ id: 'w1', name: 'Ali', stationLevels: { s1: 'expert' } }],
    levels, stationWorkers: { s1: ['w1'] }, absentWorkerIds: ['w1'], taktTimeSeconds: 55,
  });
  assert.equal(plan.status, 'uncovered_stations');
  const change = plan.changes[0];
  assert.equal(change.uncovered.length, 1);
  // 60s of work against a 55s takt: only an expert (0.85) fits with one person
  assert.equal(change.uncovered[0].minLevel.levelId, 'expert');
  assert.equal(plan.after.lineCycle, null);
});

test('absence: nobody absent changes nothing and says so', () => {
  const plan = planAbsence({ stations, tasks, workers, levels, stationWorkers, absentWorkerIds: [], taktTimeSeconds: 60 });
  assert.equal(plan.status, 'nobody_absent');
  assert.equal(plan.changes.length, 0);
  assert.deepEqual(plan.stationWorkers, stationWorkers);
});

test('labour: base time only counts the tasks assigned to the stage', () => {
  assert.equal(stationBaseTime('s2', tasks), 100);
  assert.equal(stationBaseTime('missing', tasks), 0);
});

// ── Covering a gap in the order the factory uses ─────────────────────────────────────────────
const line = [
  { id: 'a1', code: 'ST-01', name: 'Cut', operatorCount: 2, labourMode: 'fixed' },
  { id: 'a2', code: 'ST-02', name: 'Weld', operatorCount: 1, labourMode: 'fixed' },
  { id: 'a3', code: 'ST-03', name: 'Paint', operatorCount: 1, labourMode: 'fixed' },
  { id: 'a4', code: 'ST-04', name: 'Pack', operatorCount: 1, labourMode: 'fixed' },
];
const lineTasks = [
  { id: 'k1', code: 'OP-010', name: 'cut', duration: 40, predecessors: [], assignedStationId: 'a1' },
  { id: 'k2', code: 'OP-020', name: 'weld', duration: 50, predecessors: ['k1'], assignedStationId: 'a2' },
  { id: 'k3', code: 'OP-030', name: 'paint', duration: 40, predecessors: ['k2'], assignedStationId: 'a3' },
  { id: 'k4', code: 'OP-040', name: 'pack', duration: 30, predecessors: ['k3'], assignedStationId: 'a4' },
];
const crew = [
  { id: 'w1', name: 'Ali', stationLevels: { a1: 'expert', a2: 'intermediate' } },
  { id: 'w2', name: 'Hassan', stationLevels: { a2: 'expert' } },
  { id: 'w3', name: 'Mona', stationLevels: { a3: 'expert' } },
  { id: 'w4', name: 'Sara', stationLevels: { a4: 'expert' } },
  { id: 'w5', name: 'Omar', stationLevels: { a1: 'intermediate', a2: 'intermediate' } },
];
const crewPlaces = { a1: ['w1', 'w5'], a2: ['w2'], a3: ['w3'], a4: ['w4'] };

test('absence: the gap is covered from another station before any split, and the donor keeps one person', () => {
  const plan = planAbsence({
    stations: line, tasks: lineTasks, workers: crew, levels, stationWorkers: crewPlaces,
    absentWorkerIds: ['w2'], taktTimeSeconds: 60, availableSecondsPerShift: 27600,
  });
  const weld = plan.changes.find((change) => change.stationId === 'a2');
  assert.equal(weld.filled.length, 1, 'the empty station is covered by a person, not by a split');
  assert.equal(weld.filled[0].workerId, 'w5');
  assert.equal(weld.filled[0].fromCode, 'ST-01');
  assert.equal(plan.stationWorkers.a1.length, 1, 'the donor station keeps the person it cannot lose');
  assert.equal(plan.stationWorkers.a2.length, 1);
  assert.equal(plan.lineDown, false);
});

test('absence: the bottleneck station never gives a person up to cover another one', () => {
  // ST-01 sets the pace here, and both of its people are qualified on the empty station.
  const heavy = [
    { id: 'a1', code: 'ST-01', name: 'Cut', operatorCount: 2, labourMode: 'fixed' },
    { id: 'a2', code: 'ST-02', name: 'Weld', operatorCount: 1, labourMode: 'fixed' },
  ];
  const heavyTasks = [
    { id: 'h1', code: 'OP-010', name: 'cut', duration: 200, predecessors: [], assignedStationId: 'a1' },
    { id: 'h2', code: 'OP-020', name: 'weld', duration: 30, predecessors: ['h1'], assignedStationId: 'a2' },
  ];
  const plan = planAbsence({
    stations: heavy, tasks: heavyTasks, workers: crew, levels,
    stationWorkers: { a1: ['w1', 'w5'], a2: ['w2'] }, absentWorkerIds: ['w2'], taktTimeSeconds: 60,
  });
  const weld = plan.changes.find((change) => change.stationId === 'a2');
  assert.equal(weld.filled.length, 0, 'nobody is pulled out of the station that sets the pace');
  assert.ok(plan.stationWorkers.a1.length === 2);
});

test('absence: with nobody to move, the station steps move to the neighbouring station', () => {
  const pair = [
    { id: 'a1', code: 'ST-01', name: 'Cut', operatorCount: 1, labourMode: 'fixed' },
    { id: 'a2', code: 'ST-02', name: 'Weld', operatorCount: 1, labourMode: 'fixed' },
  ];
  const pairTasks = [
    { id: 'p1', code: 'OP-010', name: 'cut', duration: 30, predecessors: [], assignedStationId: 'a1' },
    { id: 'p2', code: 'OP-020', name: 'weld', duration: 30, predecessors: ['p1'], assignedStationId: 'a2' },
  ];
  const plan = planAbsence({
    stations: pair, tasks: pairTasks,
    workers: [{ id: 'w1', name: 'Ali', stationLevels: { a1: 'expert' } }, { id: 'w2', name: 'Hassan', stationLevels: { a2: 'expert' } }],
    levels, stationWorkers: { a1: ['w1'], a2: ['w2'] }, absentWorkerIds: ['w2'],
    taktTimeSeconds: 60, availableSecondsPerShift: 27600,
  });
  const weld = plan.changes.find((change) => change.stationId === 'a2');
  assert.equal(weld.splits.length, 1);
  assert.equal(weld.splits[0].toCode, 'ST-01');
  assert.equal(plan.tasks.find((task) => task.id === 'p2').assignedStationId, 'a1');
  assert.equal(plan.lineDown, false, 'a station covered by its neighbour is not a stopped line');
  assert.ok(plan.after.capacityPerShift !== null);
});

test('absence: when nothing can take the steps the station is down, and the plan says so', () => {
  const pair = [
    { id: 'a1', code: 'ST-01', name: 'Cut', operatorCount: 1, labourMode: 'fixed', capabilities: ['press'] },
    { id: 'a2', code: 'ST-02', name: 'Weld', operatorCount: 1, labourMode: 'fixed', capabilities: ['welder'] },
  ];
  const pairTasks = [
    { id: 'p1', code: 'OP-010', name: 'cut', duration: 30, predecessors: [], assignedStationId: 'a1', toolsAndFixtures: ['press'] },
    { id: 'p2', code: 'OP-020', name: 'weld', duration: 30, predecessors: ['p1'], assignedStationId: 'a2', toolsAndFixtures: ['welder'] },
  ];
  const plan = planAbsence({
    stations: pair, tasks: pairTasks,
    workers: [{ id: 'w1', name: 'Ali', stationLevels: { a1: 'expert' } }, { id: 'w2', name: 'Hassan', stationLevels: { a2: 'expert' } }],
    levels, stationWorkers: { a1: ['w1'], a2: ['w2'] }, absentWorkerIds: ['w2'],
    taktTimeSeconds: 60, availableSecondsPerShift: 27600,
  });
  const weld = plan.changes.find((change) => change.stationId === 'a2');
  assert.equal(weld.splits.length, 0);
  assert.equal(weld.uncovered.length, 1);
  assert.equal(plan.lineDown, true);
  assert.equal(plan.after.capacityPerShift, null);
  assert.equal(plan.status, 'uncovered_stations');
});

test('absence: a station covered by a move is not reported as having no replacement', () => {
  // ST-02 loses its person and is covered by Omar, but the station still runs slower than takt
  // with him there. That is a slower line, not a vacancy nobody filled.
  const slow = planAbsence({
    stations: line, tasks: lineTasks, workers: crew, levels, stationWorkers: crewPlaces,
    absentWorkerIds: ['w2'], taktTimeSeconds: 10, availableSecondsPerShift: 27600,
  });
  const weld = slow.changes.find((change) => change.stationId === 'a2');
  assert.equal(weld.filled.length, 1, 'the station is covered');
  assert.equal(weld.uncovered.length, 0, 'nothing is reported as unfilled');
  assert.equal(slow.status !== 'uncovered_stations', true);
});

test('absence: an emptied station merges into its neighbour in one move, even when its steps are ordered', () => {
  // Two steps that must run in order inside ST-01: neither can travel alone (its successor is still
  // behind it), so the station has to move as a whole. Moving them one at a time reported the
  // station as stopped while the line could simply absorb it.
  const trio = [
    { id: 'b1', code: 'ST-01', name: 'Cut', operatorCount: 1, labourMode: 'fixed' },
    { id: 'b2', code: 'ST-02', name: 'Weld', operatorCount: 1, labourMode: 'fixed' },
  ];
  const trioTasks = [
    { id: 'q1', code: 'OP-010', name: 'cut A', duration: 20, predecessors: [], assignedStationId: 'b1' },
    { id: 'q2', code: 'OP-020', name: 'cut B', duration: 20, predecessors: ['q1'], assignedStationId: 'b1' },
    { id: 'q3', code: 'OP-030', name: 'weld', duration: 30, predecessors: ['q2'], assignedStationId: 'b2' },
  ];
  const plan = planAbsence({
    stations: trio, tasks: trioTasks,
    workers: [{ id: 'x1', name: 'Ali', stationLevels: { b2: 'expert' } }, { id: 'x2', name: 'Sara', stationLevels: { b1: 'expert' } }],
    levels, stationWorkers: { b1: ['x2'], b2: ['x1'] }, absentWorkerIds: ['x2'],
    taktTimeSeconds: 60, availableSecondsPerShift: 27600,
  });
  const cut = plan.changes.find((change) => change.stationId === 'b1');
  assert.equal(plan.lineDown, false, 'the station merged instead of stopping the line');
  assert.equal(cut.splits.length, 2, 'both steps moved together');
  assert.ok(cut.splits.every((split) => split.toCode === 'ST-02'));
  assert.equal(plan.tasks.find((task) => task.id === 'q1').assignedStationId, 'b2');
  assert.ok(plan.after.capacityPerShift !== null);
});

test('absence: work only moves onto a station that has somebody standing on it', () => {
  const three = [
    { id: 'c1', code: 'ST-01', name: 'Cut', operatorCount: 1, labourMode: 'fixed' },
    { id: 'c2', code: 'ST-02', name: 'Weld', operatorCount: 1, labourMode: 'fixed' },
    { id: 'c3', code: 'ST-03', name: 'Pack', operatorCount: 1, labourMode: 'fixed' },
  ];
  const threeTasks = [
    { id: 'r1', code: 'OP-010', name: 'cut', duration: 20, predecessors: [], assignedStationId: 'c1' },
    { id: 'r2', code: 'OP-020', name: 'weld', duration: 20, predecessors: ['r1'], assignedStationId: 'c2' },
    { id: 'r3', code: 'OP-030', name: 'pack', duration: 20, predecessors: ['r2'], assignedStationId: 'c3' },
  ];
  const crewOf = [
    { id: 'z1', name: 'Ali', stationLevels: { c1: 'expert' } },
    { id: 'z2', name: 'Sara', stationLevels: { c2: 'expert' } },
    { id: 'z3', name: 'Omar', stationLevels: { c3: 'expert' } },
  ];
  const plan = planAbsence({
    stations: three, tasks: threeTasks, workers: crewOf, levels,
    stationWorkers: { c1: ['z1'], c2: ['z2'], c3: ['z3'] }, absentWorkerIds: ['z1'],
    taktTimeSeconds: 60, availableSecondsPerShift: 27600,
  });
  const cut = plan.changes.find((change) => change.stationId === 'c1');
  assert.equal(cut.splits.length, 1);
  assert.equal(cut.splits[0].toCode, 'ST-02', 'the step lands where somebody stands');
  assert.equal(plan.lineDown, false);

  // A neighbouring station with nobody on it, and a tool the others do not have: there is nowhere
  // to put the work, so the line stops at that station instead of piling steps onto an empty one.
  const tooled = [
    { ...three[0], capabilities: ['press'] },
    { ...three[1], capabilities: ['welder'] },
    { ...three[2], capabilities: ['bench'] },
  ];
  const tooledTasks = [
    { ...threeTasks[0], toolsAndFixtures: ['press'] },
    { ...threeTasks[1], toolsAndFixtures: ['welder'] },
    { ...threeTasks[2], toolsAndFixtures: ['bench'] },
  ];
  const noNeighbour = planAbsence({
    stations: tooled, tasks: tooledTasks, workers: crewOf, levels,
    stationWorkers: { c1: ['z1'], c2: [], c3: ['z3'] }, absentWorkerIds: ['z1'],
    taktTimeSeconds: 60, availableSecondsPerShift: 27600,
  });
  const stuck = noNeighbour.changes.find((change) => change.stationId === 'c1');
  assert.equal(stuck.splits.length, 0, 'nothing is moved onto an empty or unable station');
  assert.equal(noNeighbour.tasks.find((task) => task.id === 'r1').assignedStationId, 'c1');
  assert.equal(noNeighbour.lineDown, true, 'and the line is reported as stopped at that station');
});

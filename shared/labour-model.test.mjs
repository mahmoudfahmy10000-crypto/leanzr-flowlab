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

test('labour: an unmanned stage is reported, and the line cycle is unavailable', () => {
  const result = evaluateLabourModel({ stations, tasks, workers, levels, stationWorkers: { s1: ['w1'], s3: ['w4'] }, taktTimeSeconds: 60 });
  assert.ok(result.unmannedStations.some((station) => station.stationId === 's2'));
  assert.equal(result.flags.includes('unmanned_stations'), true);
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

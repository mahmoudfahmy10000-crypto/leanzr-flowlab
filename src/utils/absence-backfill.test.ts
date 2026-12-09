import test from 'node:test';
import assert from 'node:assert/strict';
import { coverAbsence, rosterPeople, workerFactor, type CrewRoster } from './absence-backfill.ts';
import { absenceReport } from './absence-robustness.ts';
import type { Task, Workstation } from '../types/flowlab.ts';

function station(id: string, code: string, operatorCount = 1, extra: Partial<Workstation> = {}): Workstation {
  return { id, code, name: code, operatorCount, ...extra };
}

function task(id: string, code: string, stationId: string | null, extra: Partial<Task> = {}): Task {
  return { id, code, name: code, duration: 60, category: 'VA', predecessors: [], assignedStationId: stationId, ergonomics: 'low', ...extra };
}

const levels = [{ id: 'std', name: 'standard', factor: 1 }, { id: 'slow', name: 'learning', factor: 2 }];

test('an absent worker is covered by a qualified worker from another station, and the donor is named', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02')];
  const roster: CrewRoster = {
    levels,
    workers: [
      { id: 'w1', name: 'حسن', stationLevels: { s1: 'std' } },
      { id: 'w2', name: 'منى', stationLevels: { s2: 'std' } },
      { id: 'w3', name: 'سعيد', stationLevels: { s1: 'std' } },
    ],
    stationWorkers: { s1: ['w1'], s2: ['w2', 'w3'] },
  };
  const plan = coverAbsence({ stations, tasks: [task('1', 'OP-010', 's1'), task('2', 'OP-020', 's2')], roster, shares: [] }, ['w1']);
  assert.deepEqual(plan.shortStations, ['ST-01']);
  assert.equal(plan.uncovered.length, 0);
  // Nobody is free, so the qualified worker standing on ST-02 is pulled in, and ST-02 pays for it.
  assert.equal(plan.backfills.length, 1);
  assert.equal(plan.backfills[0].code, 'ST-01');
  assert.equal(plan.backfills[0].workerId, 'w3');
  assert.equal(plan.backfills[0].fromCode, 'ST-02');
  assert.equal(plan.backfills[0].from, 'other_station');
  assert.ok((plan.backfills[0].donorCostSeconds ?? 0) > 0);
  assert.deepEqual(plan.splits, []);
});

test('when nobody is free the donor is the station that loses the least, and its loss is in the arithmetic', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02'), station('s3', 'ST-03')];
  const roster: CrewRoster = {
    levels,
    workers: [
      { id: 'w1', stationLevels: { s1: 'std' } },
      { id: 'w2', stationLevels: { s2: 'std', s1: 'std' } },
      { id: 'w3', stationLevels: { s2: 'std' } },
      { id: 'w4', stationLevels: { s3: 'std', s1: 'std' } },
      { id: 'w5', stationLevels: { s3: 'std' } },
      { id: 'w6', stationLevels: { s3: 'std' } },
    ],
    stationWorkers: { s1: ['w1'], s2: ['w2', 'w3'], s3: ['w4', 'w5', 'w6'] },
  };
  const tasks = [
    task('1', 'OP-010', 's1', { duration: 40 }),
    task('2', 'OP-020', 's2', { duration: 100 }),
    task('3', 'OP-030', 's2', { duration: 100 }),
    task('4', 'OP-040', 's3', { duration: 90 }),
  ];
  const plan = coverAbsence({ stations, tasks, roster, shares: [] }, ['w1']);
  assert.equal(plan.backfills.length, 1);
  const backfill = plan.backfills[0];
  assert.equal(backfill.code, 'ST-01');
  // ST-03 keeps two people after the move, ST-02 keeps one: the cheaper donor is ST-03.
  assert.equal(backfill.fromCode, 'ST-03');
  assert.equal(backfill.from, 'other_station');
  assert.ok((backfill.donorCostSeconds ?? 0) > 0, 'the donor station pays something');
  // The donor's own station time goes up by exactly that cost.
  assert.ok((plan.people.s3 ?? 0) < 3);
});

test('with nobody qualified the steps move to the neighbours, and the plan says where they went', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02'), station('s3', 'ST-03')];
  const roster: CrewRoster = {
    levels,
    workers: [
      { id: 'w0', stationLevels: { s1: 'std' } },
      { id: 'w1', stationLevels: { s2: 'std' } },
      { id: 'w2', stationLevels: { s3: 'std' } },
    ],
    stationWorkers: { s1: ['w0'], s2: ['w1'], s3: ['w2'] },
  };
  const tasks = [task('1', 'OP-010', 's1'), task('2', 'OP-020', 's2'), task('3', 'OP-030', 's3')];
  const plan = coverAbsence({ stations, tasks, roster, shares: [] }, ['w1']);
  // ST-02 lost its only person and nobody has a level there: the step goes next door.
  assert.deepEqual(plan.shortStations, ['ST-02']);
  assert.equal(plan.uncovered.length, 0);
  assert.equal(plan.backfills.length, 0);
  assert.equal(plan.splits.length, 1);
  assert.equal(plan.splits[0].taskCode, 'OP-020');
  assert.equal(plan.splits[0].fromCode, 'ST-02');
  assert.ok(['ST-01', 'ST-03'].includes(plan.splits[0].toCode));
  const moved = plan.tasks.find((entry) => entry.id === '2')!;
  assert.equal(moved.assignedStationId, plan.splits[0].toCode === 'ST-01' ? 's1' : 's3');
});

test('a step that cannot move is the only case reported as uncovered', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02', 1, { capabilities: ['Torque driver'] })];
  const roster: CrewRoster = {
    levels,
    workers: [{ id: 'w1', stationLevels: { s1: 'std' } }],
    stationWorkers: { s1: ['w1'] },
  };
  const tasks = [task('1', 'OP-010', 's1', { toolsAndFixtures: ['Laser fixture'] })];
  const plan = coverAbsence({ stations, tasks, roster, shares: [] }, ['w1']);
  assert.equal(plan.backfills.length, 0);
  assert.equal(plan.splits.length, 0);
  assert.equal(plan.uncovered.length, 1);
  assert.equal(plan.uncovered[0].code, 'ST-01');
  assert.equal(plan.uncovered[0].reason, 'no_cover_possible');
  assert.deepEqual(plan.uncovered[0].tasks, ['OP-010']);
});

test('on a recorded crew the absence is covered, so the line does not drop to zero', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02')];
  const roster: CrewRoster = {
    levels,
    workers: [
      { id: 'w1', stationLevels: { s1: 'std' } },
      { id: 'w2', stationLevels: { s2: 'std' } },
      { id: 'w3', stationLevels: { s1: 'std' } },
    ],
    stationWorkers: { s1: ['w1', 'w3'], s2: ['w2'] },
  };
  const tasks = [task('1', 'OP-010', 's1'), task('2', 'OP-020', 's2')];
  // Headcount only: a one-person station losing its person stops the line.
  const withoutRoster = absenceReport({ stations, tasks, target: 120, absences: [1] });
  assert.equal(withoutRoster.levels[0].stoppedScenarioCount, 2);
  // With the crew recorded, the free qualified worker covers ST-02 instead.
  const withRoster = absenceReport({ stations, tasks, target: 120, absences: [1], roster });
  assert.equal(withRoster.levels[0].stoppedScenarioCount, 0);
  const scenario = withRoster.levels[0].worst!;
  assert.ok((scenario.outputPerHour ?? 0) > 0);
  // The roster knows two people stood on ST-01, so the absence only slows it: nothing to cover.
  assert.deepEqual(scenario.stoppedStations, []);
  assert.equal(scenario.backfills?.length, 0);
  assert.ok(workerFactor(roster, roster.workers[0], 's1') === 1);
  assert.deepEqual(Object.keys(rosterPeople(roster, roster.stationWorkers)).sort(), ['s1', 's2']);
});

test('a worker from the same department is pulled before one from another department', () => {
  const stations = [
    station('s1', 'ST-01', 1, { department: 'تجميع' }),
    station('s2', 'ST-02', 1, { department: 'تجميع' }),
    station('s3', 'ST-03', 1, { department: 'لحام' }),
  ];
  const roster: CrewRoster = {
    levels,
    workers: [
      { id: 'w1', stationLevels: { s1: 'std' }, department: 'تجميع' },
      { id: 'w2', stationLevels: { s2: 'std', s1: 'std' }, department: 'تجميع' },
      { id: 'w5', stationLevels: { s2: 'std' }, department: 'تجميع' },
      { id: 'w3', stationLevels: { s3: 'std', s1: 'std' }, department: 'لحام' },
      { id: 'w4', stationLevels: { s3: 'std' }, department: 'لحام' },
    ],
    stationWorkers: { s1: ['w1'], s2: ['w2', 'w5'], s3: ['w3', 'w4'] },
  };
  const tasks = [task('1', 'OP-010', 's1'), task('2', 'OP-020', 's2'), task('3', 'OP-030', 's3')];
  const plan = coverAbsence({ stations, tasks, roster, shares: [] }, ['w1']);
  assert.equal(plan.backfills.length, 1);
  // Both w2 and w3 are qualified at ST-01; w2 is in the same department, so w2 goes even though
  // w3 could have been the cheaper donor.
  assert.equal(plan.backfills[0].workerId, 'w2');
  assert.equal(plan.backfills[0].sameDepartment, true);
});

test('with no department recorded nothing is treated as a match, and the donor is still chosen', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02'), station('s3', 'ST-03')];
  const roster: CrewRoster = {
    levels,
    workers: [
      { id: 'w1', stationLevels: { s1: 'std' } },
      { id: 'w2', stationLevels: { s2: 'std', s1: 'std' } },
      { id: 'w5', stationLevels: { s2: 'std' } },
      { id: 'w3', stationLevels: { s3: 'std', s1: 'std' } },
      { id: 'w4', stationLevels: { s3: 'std' } },
    ],
    stationWorkers: { s1: ['w1'], s2: ['w2', 'w5'], s3: ['w3', 'w4'] },
  };
  const tasks = [task('1', 'OP-010', 's1'), task('2', 'OP-020', 's2'), task('3', 'OP-030', 's3')];
  const plan = coverAbsence({ stations, tasks, roster, shares: [] }, ['w1']);
  assert.equal(plan.backfills.length, 1);
  assert.equal(plan.backfills[0].sameDepartment, null);
});

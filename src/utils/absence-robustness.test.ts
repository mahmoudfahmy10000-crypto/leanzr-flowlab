import test from 'node:test';
import assert from 'node:assert/strict';
import {
  absenceReport,
  enumerateAbsenceScenarios,
  MAX_SCENARIOS,
} from './absence-robustness.ts';
import { mixBalance, mixShares } from './mix-balancing.ts';
import type { ProductModel, Task, Workstation } from '../types/flowlab.ts';

function station(id: string, code: string, operatorCount: number): Workstation {
  return { id, code, name: code, operatorCount };
}

function task(id: string, duration: number, stationId: string, predecessors: string[] = [], kind: Task['kind'] = 'manual'): Task {
  return {
    id, code: `T${id}`, name: `T${id}`, duration, category: 'VA',
    predecessors, assignedStationId: stationId, ergonomics: 'low', kind,
  };
}

// Two people on every station, 100s of manual work on each, so a station runs at 50s and one
// person missing doubles it. This is the shape where an absence has a number, not a stop.
const twoPerStation: Workstation[] = [station('s1', 'ST-01', 2), station('s2', 'ST-02', 2)];
const evenTasks: Task[] = [task('1', 100, 's1'), task('2', 100, 's2')];

test('one person missing is scored once per station, and two missing are every distinct pair', () => {
  const crew = [station('s1', 'ST-01', 2), station('s2', 'ST-02', 1), station('s3', 'ST-03', 3)];
  const one = enumerateAbsenceScenarios(crew, {}, 1);
  assert.equal(one.scenarios.length, 3);
  assert.equal(one.reduced, false);
  // Two from the same station is a different case from one from each of two stations.
  const two = enumerateAbsenceScenarios(crew, {}, 2);
  const keys = two.scenarios.map((losses) => losses.map((loss) => `${loss.code}:${loss.lost}`).join('|'));
  // ST-02 stands one person, so it has no two-people case of its own.
  assert.deepEqual(keys, ['ST-01:1|ST-02:1', 'ST-01:1|ST-03:1', 'ST-01:2', 'ST-02:1|ST-03:1', 'ST-03:2']);
});

test('a station loses one person-equivalent and slows by exactly the engine rule', () => {
  const report = absenceReport({ stations: twoPerStation, tasks: evenTasks, target: 100, absences: [1] });
  // Full crew: 100s of manual work shared between two people is 50s a unit.
  assert.equal(report.fullCrewPeakSeconds, 50);
  assert.equal(report.fullCrewOutputPerHour, 72);
  const level = report.levels[0];
  assert.equal(level.absences, 1);
  assert.equal(level.scenarioCount, 2);
  assert.equal(level.stoppedScenarioCount, 0);
  assert.equal(level.worst?.peakSeconds, 100);
  assert.equal(level.worst?.outputPerHour, 36);
  assert.equal(level.worst?.outputPercentOfFullCrew, 50);
  assert.equal(level.worst?.stoppedStations.length, 0);
});

test('a station left with nobody stops the line, and that is zero output with the station named', () => {
  const single: Workstation[] = [station('s1', 'ST-01', 1), station('s2', 'ST-02', 2)];
  const tasks = [task('1', 60, 's1'), task('2', 80, 's2')];
  const report = absenceReport({ stations: single, tasks, target: 90, absences: [1] });
  const worst = report.levels[0].worst!;
  assert.deepEqual(worst.losses.map((loss) => loss.code), ['ST-01']);
  assert.deepEqual(worst.stoppedStations, ['ST-01']);
  assert.equal(worst.peakSeconds, null, 'a stopped line has no bottleneck to report');
  assert.equal(worst.outputPerHour, 0);
  assert.equal(report.levels[0].stoppedScenarioCount, 1);
  assert.ok(report.flags.includes('single_operator_stations') === false, 'one staffed station is enough to rule the flag out');
});

test('a line staffed one person per station is flagged: every absence empties a station', () => {
  const oneEach: Workstation[] = [station('s1', 'ST-01', 1), station('s2', 'ST-02', 1)];
  const report = absenceReport({ stations: oneEach, tasks: [task('1', 40, 's1'), task('2', 40, 's2')], target: 45, absences: [1, 2] });
  assert.ok(report.flags.includes('single_operator_stations'));
  assert.equal(report.levels[0].stoppedScenarioCount, 2);
  assert.equal(report.levels[0].meanOutputPerHour, 0);
  assert.equal(report.score, 0);
});

test('a mixed line is scored on the mix-weighted peak, the same number the mix screen shows', () => {
  const models: ProductModel[] = [
    { id: 'm1', name: 'A', mixPercent: 70, partsPerModel: 1, modelTimes: {} } as ProductModel,
    { id: 'm2', name: 'B', mixPercent: 30, partsPerModel: 1, modelTimes: {} } as ProductModel,
  ];
  const tasks: Task[] = [
    { ...task('1', 100, 's1'), modelTimes: { m1: 100, m2: 200 } },
    task('2', 100, 's2'),
  ];
  const report = absenceReport({ stations: twoPerStation, tasks, models, target: 100, absences: [1] });
  const { shares } = mixShares(models);
  const balance = mixBalance(twoPerStation, tasks, shares, {}, 100);
  assert.equal(report.fullCrewPeakSeconds, balance.peakSeconds);
  assert.equal(report.fullCrewOutputPerHour, 3600 / balance.peakSeconds);
  // 70% of 100s plus 30% of 200s is 130s of work on ST-01, shared by two people.
  assert.equal(report.fullCrewPeakSeconds, 65);
});

test('an unknown time for a model is never counted as zero', () => {
  const models: ProductModel[] = [
    { id: 'm1', name: 'A', mixPercent: 100, partsPerModel: 1, modelTimes: {} } as ProductModel,
  ];
  const tasks: Task[] = [{ ...task('1', 0, 's1'), duration: 0, modelTimes: {} }];
  const report = absenceReport({ stations: [station('s1', 'ST-01', 1)], tasks, models, target: 60, absences: [1] });
  assert.equal(report.fullCrewPeakSeconds, 0);
  assert.equal(report.fullCrewOutputPerHour, null);
  assert.ok(report.flags.includes('no_full_crew_output'));
});

test('the same distribution always scores the same, scenario for scenario', () => {
  const first = absenceReport({ stations: twoPerStation, tasks: evenTasks, target: 100, absences: [1, 2] });
  const second = absenceReport({ stations: twoPerStation, tasks: evenTasks, target: 100, absences: [1, 2] });
  assert.deepEqual(first, second);
});

test('a crew too large to enumerate is narrowed to one person per station, and says so', () => {
  const wide: Workstation[] = Array.from({ length: 65 }, (_, index) => station(`s${index}`, `ST-${index}`, 2));
  const tasks: Task[] = wide.map((entry, index) => task(String(index), 40, entry.id));
  const report = absenceReport({ stations: wide, tasks, target: 60, absences: [2] });
  assert.ok(report.flags.includes('scenarios_reduced'));
  assert.ok(report.levels[0].scenarioCount <= MAX_SCENARIOS);
  assert.ok(report.levels[0].scenarioCount > 0);
});

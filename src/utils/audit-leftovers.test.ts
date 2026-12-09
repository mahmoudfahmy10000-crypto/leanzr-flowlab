/**
 * What the audit left open: the leveling heuristic can be worse than RPW and has to say so,
 * a stop is charged at the line's own cycle when it runs slower than takt, and a line with
 * many bad task categories reports one grouped line instead of one line per task.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { Task, Workstation } from '../types/flowlab.ts';
import { validateLineModel } from './project-validation.ts';
import {
  runRPWOptimization,
  runSmoothnessLeveling,
  compareProposals,
} from './line-balancing-optimizer.ts';
import { buildChangeoverPlan } from './changeover-engine.ts';

const stations: Workstation[] = [
  { id: 'st-1', code: 'ST-01', name: 'ST-01', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'ST-02', operatorCount: 1 },
  { id: 'st-3', code: 'ST-03', name: 'ST-03', operatorCount: 1 },
];

const task = (id: string, code: string, duration: number, predecessors: string[], stationId: string): Task => ({
  id, code, name: code, duration, category: 'VA', predecessors, assignedStationId: stationId, ergonomics: 'moderate',
});

test('a line with seven bad task categories reports one grouped line, not seven', () => {
  const tasks = Array.from({ length: 7 }, (_, index) =>
    ({ ...task(`t${index}`, `OP-0${index + 1}0`, 30, [], 'st-1'), category: 'BAD' }));
  const categoryIssues = validateLineModel(stations, tasks).filter((issue) => issue.code === 'task.category');
  assert.equal(categoryIssues.length, 1, 'one grouped message per problem, not one per task');
  assert.match(categoryIssues[0].message, /^7 tasks have a category/);
  assert.match(categoryIssues[0].message, /OP-010/);
  assert.doesNotMatch(categoryIssues[0].message, /OP-060/, 'the list stops at five codes');
  assert.match(categoryIssues[0].message, /and 2 more like it/);
});

test('leveling that lands on a worse balance than RPW is named as the worse one', () => {
  // A and B are independent, C follows A, D follows B, 30 s each, target 120 s.
  const tasks = [
    task('t1', 'A', 30, [], 'st-1'),
    task('t2', 'B', 30, [], 'st-1'),
    task('t3', 'C', 30, ['t1'], 'st-2'),
    task('t4', 'D', 30, ['t2'], 'st-3'),
  ];
  const rpw = runRPWOptimization(tasks, 120, stations);
  const leveling = runSmoothnessLeveling(stations, tasks, 120);
  assert.equal(rpw.stationsCount, 1, 'RPW packs the whole line into one station at a 120 s target');
  assert.equal(leveling.stationsCount, 3, 'leveling keeps the stations it was given');

  const comparison = compareProposals(leveling, rpw, 120);
  assert.equal(comparison.better, 'baseline');
  assert.ok(comparison.worseOn.includes('stations'));
  assert.ok(comparison.worseOn.includes('efficiency'));
  assert.equal(compareProposals(rpw, leveling, 120).better, 'chosen', 'RPW is not worse than leveling');
  assert.deepEqual(compareProposals(rpw, rpw, 120).worseOn, []);
});

test('a stop is charged at the line cycle when the line runs slower than takt', () => {
  const base = {
    fromModelName: 'موديل أ',
    toModelName: 'موديل ب',
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'ST-01', operatorCount: 1 },
      { id: 'st-2', code: 'ST-02', name: 'ST-02', operatorCount: 1 },
      { id: 'st-3', code: 'ST-03', name: 'ST-03', operatorCount: 1 },
      { id: 'st-4', code: 'ST-04', name: 'ST-04', operatorCount: 1 },
    ],
    taktSeconds: 200,
    fromOperators: 4,
    toOperators: 4,
    smedStations: [{ stationId: 'st-1', internalSetupSec: 420, externalSetupSec: 0 }],
  };
  const slow = buildChangeoverPlan({ ...base, lineCycleSeconds: 400 });
  const slowWave = slow.scenarios.find((scenario) => scenario.id === 'rolling_wave')!;
  // 420 s of setup on a line that builds one unit every 400 s costs 2 units, not 3.
  assert.equal(slowWave.lostUnits, 2);
  assert.equal(slow.lossBaseSeconds, 400);
  assert.equal(slow.lossBasis, 'line_cycle');

  const fast = buildChangeoverPlan({ ...base, lineCycleSeconds: 150 });
  const fastWave = fast.scenarios.find((scenario) => scenario.id === 'rolling_wave')!;
  assert.equal(fastWave.lostUnits, 3, 'a line faster than takt is charged at takt');
  assert.equal(fast.lossBasis, 'takt');
});

test('the break-aligned card stops claiming a zero loss when the heaviest setup does not fit', () => {
  const plan = buildChangeoverPlan({
    fromModelName: 'موديل أ',
    toModelName: 'موديل ب',
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'ST-01', operatorCount: 1 },
      { id: 'st-2', code: 'ST-02', name: 'ST-02', operatorCount: 1 },
    ],
    taktSeconds: 200,
    fromOperators: 2,
    toOperators: 2,
    breakStartsAtMinute: 180,
    breakDurationMinutes: 5,
    smedStations: [
      { stationId: 'st-1', internalSetupSec: 420, externalSetupSec: 600 },
      { stationId: 'st-2', internalSetupSec: 180, externalSetupSec: 240 },
    ],
  });
  const aligned = plan.scenarios.find((scenario) => scenario.id === 'break_aligned')!;
  assert.equal(aligned.lostMinutes, 5, '2 minutes past the break plus the second setup');
  assert.match(aligned.summary, /مش داخل في البريك/);
  assert.doesNotMatch(aligned.summary, /تقارب الصفر/);
});

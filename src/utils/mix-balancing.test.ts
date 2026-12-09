/**
 * Balancing on the average unit: the mix decides the objective, and every model's own numbers
 * are reported beside the weighted total so a station that is only bad for the small-volume
 * model cannot hide.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { mixBalance, mixShares, taskMixTime, taskRunsForModel } from './mix-balancing.ts';
import { runRPWOptimization, runSmoothnessLeveling } from './line-balancing-optimizer.ts';

const models: ProductModel[] = [
  { id: 'mA', name: 'موديل أ', mixPercent: 50 },
  { id: 'mB', name: 'موديل ب', mixPercent: 50 },
];
const station = (id: string, code: string, operatorCount = 1): Workstation => ({ id, code, name: code, operatorCount });
const task = (id: string, duration: number, overrides: Partial<Task> = {}): Task => ({
  id, code: id.toUpperCase(), name: id, duration, category: 'VA', predecessors: [],
  assignedStationId: null, ergonomics: 'low', ...overrides,
});

test('the mix share is the recorded percentage, normalised and never silently zeroed', () => {
  const normal = mixShares(models);
  assert.deepEqual(normal.shares.map((entry) => entry.share), [0.5, 0.5]);
  assert.deepEqual(normal.flags, []);
  const short = mixShares([{ id: 'a', name: 'a', mixPercent: 70 }, { id: 'b', name: 'b', mixPercent: 20 }]);
  assert.deepEqual(short.shares.map((entry) => entry.share), [70 / 90, 20 / 90]);
  assert.deepEqual(short.flags, ['mix_not_100']);
  assert.deepEqual(mixShares([{ id: 'a', name: 'a', mixPercent: Number.NaN }]).flags, ['unknown_mix', 'no_mix']);
  assert.deepEqual(mixShares([]).shares, []);
});

test('a task time is weighted by the mix, and a task outside a model does not run in it', () => {
  const both = task('t', 100, { modelTimes: { mA: 100, mB: 10 } });
  assert.equal(taskMixTime(both, mixShares(models).shares), 55);
  const onlyA = task('t2', 100, { modelIds: ['mA'], modelTimes: { mA: 100, mB: 10 } });
  assert.equal(taskRunsForModel(onlyA, 'mB'), false);
  assert.equal(taskMixTime(onlyA, mixShares(models).shares), 50);
  // No models recorded: exactly the task's own duration, the pre-existing behaviour.
  assert.equal(taskMixTime(both, []), 100);
});

test('per-model station loads and the weighted peak come from the engine rule', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02')];
  const tasks = [
    task('x', 100, { assignedStationId: 's1', modelTimes: { mA: 100, mB: 10 } }),
    task('y', 10, { assignedStationId: 's2', modelTimes: { mA: 10, mB: 100 } }),
  ];
  const report = mixBalance(stations, tasks, mixShares(models).shares, {}, 60);
  assert.deepEqual(report.models.map((model) => model.cycle), [100, 100]);
  assert.deepEqual(report.models.map((model) => model.meetsTarget), [false, false]);
  assert.deepEqual(report.stations.map((entry) => entry.seconds), [55, 55]);
  assert.equal(report.peakSeconds, 55);
  assert.equal(report.peakStationCode, 'ST-01');
  assert.equal(report.meetsTarget, true);
  assert.ok(report.efficiencyPercent > 0 && report.efficiencyPercent <= 100);
  assert.equal(report.workContentSeconds, 110);
});

test('the optimizer balances the average unit, so a mix can meet a target one model alone cannot', () => {
  const tasks = [
    task('x', 100, { modelTimes: { mA: 100, mB: 10 } }),
    task('y', 10, { modelTimes: { mA: 10, mB: 100 } }),
  ];
  const mixed = runRPWOptimization(tasks, 60, [], { models });
  assert.ok(mixed.mix, 'the proposal reports the mix it was judged on');
  assert.equal(mixed.mix!.models.length, 2);
  assert.equal(mixed.mix!.peakSeconds, 55);
  assert.equal(mixed.maxCycleTime, 55);
  assert.equal(mixed.assessment.status, 'valid');
  assert.equal(mixed.mix!.meetsTarget, true);
  // Each model on its own still cannot meet 60s: that is reported, not hidden by the average.
  assert.deepEqual(mixed.mix!.models.map((model) => model.meetsTarget), [false, false]);

  // Without the mix the same line is judged on the largest single duration and misses the target.
  const single = runRPWOptimization(tasks, 60, []);
  assert.equal(single.mix, null);
  assert.equal(single.maxCycleTime, 100);
  assert.equal(single.assessment.status, 'infeasible');
});

test('the mix proposal is deterministic and re-checked by the engine', () => {
  const tasks = [
    task('a', 40, { modelTimes: { mA: 40, mB: 10 } }),
    task('b', 30, { predecessors: ['a'], modelTimes: { mA: 10, mB: 30 } }),
    task('c', 30, { modelTimes: { mA: 30, mB: 30 } }),
  ];
  const first = runRPWOptimization(tasks, 60, [], { models });
  const second = runRPWOptimization(tasks, 60, [], { models });
  assert.deepEqual(
    first.tasks.map((entry) => `${entry.id}:${entry.assignedStationId}`),
    second.tasks.map((entry) => `${entry.id}:${entry.assignedStationId}`),
  );
  assert.equal(first.mix!.peakSeconds, second.mix!.peakSeconds);
  assert.equal(first.assessment.status, second.assessment.status);
});

test('a malformed line stays invalid even when a mix is recorded', () => {
  const tasks = [task('a', 40, { predecessors: ['a'], modelTimes: { mA: 40, mB: 10 } })];
  const result = runRPWOptimization(tasks, 60, [station('s1', 'ST-01')], { models });
  assert.equal(result.assessment.status, 'invalid');
  assert.ok(result.assessment.reasons.length > 0);
});

test('leveling evens the average unit load, not one model at a time', () => {
  const stations = [station('s1', 'ST-01'), station('s2', 'ST-02')];
  const tasks = [
    task('x', 100, { assignedStationId: 's1', modelTimes: { mA: 100, mB: 10 } }),
    task('y', 10, { assignedStationId: 's1', modelTimes: { mA: 10, mB: 100 } }),
  ];
  const leveled = runSmoothnessLeveling(stations, tasks, 200, { models });
  const byStation = new Map(leveled.mix!.stations.map((entry) => [entry.code, entry.seconds]));
  assert.equal(byStation.get('ST-01'), 55);
  assert.equal(byStation.get('ST-02'), 55);
  assert.equal(leveled.mix!.smoothnessIndex, 0);
});

test('a task recorded for one model does not load the other model station times', () => {
  const stations = [station('s1', 'ST-01')];
  const tasks = [task('x', 100, { assignedStationId: 's1', modelIds: ['mA'], modelTimes: { mA: 100, mB: 100 } })];
  const report = mixBalance(stations, tasks, mixShares(models).shares, {}, 200);
  assert.deepEqual(report.models.map((model) => model.cycle), [100, 0]);
  assert.equal(report.stations[0].seconds, 50);
});

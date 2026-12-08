import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateMix, taskTimeForModel } from './multi-model.mjs';

const stations = [{ id: 's1', code: 'ST-01' }, { id: 's2', code: 'ST-02' }];
const task = (id, station, duration, modelTimes) => ({ id, code: id, duration, assignedStationId: station, ...(modelTimes ? { modelTimes } : {}) });

test('a task falls back to its shared duration when a model has no specific time', () => {
  const base = task('A', 's1', 40, { X: 50 });
  assert.equal(taskTimeForModel(base, 'X'), 50);
  assert.equal(taskTimeForModel(base, 'Y'), 40);
  assert.equal(taskTimeForModel({ ...base, duration: 0 }, 'Y'), null);
});

test('the peak station is the mix-weighted load, not the busiest single model', () => {
  // Model X is 80% and heavy on s1; model Y is 20% and heavy on s2.
  const tasks = [task('A', 's1', 40, { X: 60, Y: 10 }), task('B', 's2', 10, { X: 10, Y: 60 })];
  const mix = evaluateMix({ tasks, stations, models: [{ id: 'X', mixPercent: 80 }, { id: 'Y', mixPercent: 20 }] });
  assert.equal(mix.models.find((m) => m.modelId === 'X').cycle, 60);
  assert.equal(mix.models.find((m) => m.modelId === 'Y').cycle, 60);
  // s1 carries 0.8*60 + 0.2*10 = 50, s2 carries 0.8*10 + 0.2*60 = 20.
  assert.equal(mix.peakStationCode, 'ST-01');
  assert.equal(mix.peakWeightedSeconds, 50);
  assert.equal(mix.weightedCycle, 60);
});

test('a mix that does not add up to 100 is reported, and shares are normalised for the load', () => {
  const tasks = [task('A', 's1', 30)];
  const mix = evaluateMix({ tasks, stations, models: [{ id: 'X', mixPercent: 60 }, { id: 'Y', mixPercent: 20 }] });
  assert.ok(mix.flags.includes('mix_not_100'));
  assert.equal(mix.peakWeightedSeconds, 30);
});

test('a model with no recorded mix is unknown, never a silent zero', () => {
  const tasks = [task('A', 's1', 30)];
  const mix = evaluateMix({ tasks, stations, models: [{ id: 'X', mixPercent: 100 }, { id: 'Y', mixPercent: Number.NaN }] });
  assert.ok(mix.flags.includes('unknown_mix'));
  assert.equal(mix.complete, false);
});

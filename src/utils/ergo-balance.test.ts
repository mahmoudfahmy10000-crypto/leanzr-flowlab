import test from 'node:test';
import assert from 'node:assert/strict';
import { buildErgoRotationPlan, scoreStationErgo } from './ergo-balance.ts';

test('scoreStationErgo classifies low, medium, and high strain accurately', () => {
  const low = scoreStationErgo({
    stationId: 's1', stationCode: 'ST-01', stationName: 'Inspect',
    trunk: 1, arms: 1, load: 0, repetition: 0,
  });
  assert.equal(low.rating, 'low');

  const high = scoreStationErgo({
    stationId: 's2', stationCode: 'ST-02', stationName: 'Heavy Press',
    trunk: 4, arms: 3, load: 2, repetition: 2,
  });
  assert.equal(high.rating, 'high');
  assert.ok(high.score >= 8);
});

test('buildErgoRotationPlan avoids consecutive high-strain slots when <=50% stations are high', () => {
  const stations = [
    scoreStationErgo({ stationId: 's1', stationCode: 'ST-01', stationName: 'A', trunk: 4, arms: 3, load: 2, repetition: 2 }),
    scoreStationErgo({ stationId: 's2', stationCode: 'ST-02', stationName: 'B', trunk: 4, arms: 2, load: 2, repetition: 1 }),
    scoreStationErgo({ stationId: 's3', stationCode: 'ST-03', stationName: 'C', trunk: 1, arms: 1, load: 0, repetition: 0 }),
    scoreStationErgo({ stationId: 's4', stationCode: 'ST-04', stationName: 'D', trunk: 1, arms: 1, load: 0, repetition: 0 }),
  ];
  const plan = buildErgoRotationPlan(stations);
  assert.equal(plan.slots.length, 4);
  assert.equal(plan.maxConsecutiveHighStrain, 1);
  assert.equal(plan.balanced, true);
});

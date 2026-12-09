import test from 'node:test';
import assert from 'node:assert/strict';
import type { Workstation } from '../types/flowlab.ts';
import { COUNTER_ROUTES, COUNTER_SOURCES, normalizeCounts } from './counter-source.ts';

const stations: Workstation[] = [
  { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1 },
  { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1 },
];

test('no counter source is registered until the plant says how its counters surface', () => {
  assert.equal(COUNTER_SOURCES.length, 0, 'an empty registry is the honest state, not a stub that pretends');
  assert.equal(COUNTER_ROUTES.length, 3, 'the routes worth asking about are documented');
});

test('a reading is accepted only when the station, the count and the time are all real', () => {
  const { readings, errors } = normalizeCounts([
    { stationCode: 'ST-01', count: 231, at: '2026-12-09T14:00:00Z', shiftId: 'sh1' },
  ], stations);
  assert.deepEqual(errors, []);
  assert.equal(readings[0].count, 231);
  assert.equal(readings[0].shiftId, 'sh1');
});

test('a bad reading is named and none of the batch is applied', () => {
  const { readings, errors } = normalizeCounts([
    { stationCode: 'ST-01', count: 231, at: '2026-12-09T14:00:00Z' },
    { stationCode: 'ST-09', count: 200, at: '2026-12-09T14:00:00Z' },
    { stationCode: 'ST-02', count: 12.5, at: '2026-12-09T14:00:00Z' },
    { stationCode: 'ST-02', count: 200, at: 'yesterday' },
  ], stations);
  assert.equal(readings.length, 0);
  assert.equal(errors.length, 3);
  assert.match(errors[0], /ST-09/);
  assert.match(errors[1], /whole number/);
  assert.match(errors[2], /ISO date/);
});

test('something that is not a list is refused as a whole', () => {
  const { errors } = normalizeCounts({ readings: [] }, stations);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /not a list/);
});

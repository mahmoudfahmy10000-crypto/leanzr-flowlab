import test from 'node:test';
import assert from 'node:assert/strict';
import type { LossDay } from '../types/flowlab.ts';
import { measuredOee, monthPerformance } from './oee.ts';

const day = (over: Partial<LossDay> = {}): LossDay => ({
  date: '2026-12-09', shiftId: 'sh1', absentNames: [], plannedUnits: 400, actualUnits: 400,
  madeUnits: 360, rejectedUnits: 18, downMinutes: 60, lostUnits: 0, unmannedUnits: 400,
  savedUnits: 0, overtimeMinutes: 0, worstStationCode: null,
  labourRatePerHour: 60, pricePerUnit: 50, materialPerUnit: 10,
  ...over,
});

test('measured OEE is availability times performance times quality, from the typed figures', () => {
  // 480 planned minutes less 60 stopped is 420 run minutes; a 30-second ideal cycle allows 840
  // pieces in that time, and 360 were made, 18 of them rejected.
  const oee = measuredOee(day(), 480, 30);
  assert.equal(oee.runMinutes, 420);
  assert.equal(oee.availability, 0.875);
  assert.equal(oee.good, 342);
  assert.ok(Math.abs((oee.performance as number) - 360 / 840) < 1e-9);
  assert.equal(oee.quality, 342 / 360);
  assert.ok(Math.abs((oee.oee as number) - 0.875 * (360 / 840) * (342 / 360)) < 1e-9);
  assert.equal(oee.deviation, -40);
  assert.deepEqual(oee.missing, []);
});

test('a shift with no count has no OEE and says which figure is missing', () => {
  const oee = measuredOee(day({ madeUnits: null, rejectedUnits: undefined, downMinutes: undefined }), 480, 30);
  assert.equal(oee.oee, null);
  assert.equal(oee.availability, null);
  assert.equal(oee.quality, null);
  assert.deepEqual(oee.missing, ['made', 'rejected', 'down']);
});

test('no ideal cycle means no performance figure rather than a made-up one', () => {
  const oee = measuredOee(day(), 480, null);
  assert.equal(oee.performance, null);
  assert.equal(oee.oee, null);
  assert.ok(oee.missing.includes('ideal_cycle'));
  assert.equal(oee.availability, 0.875, 'what could be measured still is');
});

test('a month averages only the shifts that could be measured, and counts the rest', () => {
  const result = monthPerformance([day(), day({ date: '2026-12-10', madeUnits: null, rejectedUnits: undefined, downMinutes: undefined })], 480, 30);
  assert.equal(result.shifts.length, 2);
  assert.equal(result.missingShifts, 1);
  assert.ok(result.averageOee !== null && Math.abs(result.averageOee - (0.875 * (360 / 840) * (342 / 360))) < 1e-9);
  assert.equal(result.totalDeviation, -40, 'only the shift with a count contributes a deviation');
});

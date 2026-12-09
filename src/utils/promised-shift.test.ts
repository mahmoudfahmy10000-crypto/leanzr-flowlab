import assert from 'node:assert/strict';
import test from 'node:test';
import { promisedShift } from './promised-shift.ts';

test('the four cards close: the promise less the output equals the loss', () => {
  // 135.4 planned and 93.6 after absences at 92.7% availability is the morning screen's own sample.
  const out = promisedShift({
    planUnitsPerShift: 135.4, nowUnitsPerShift: 93.6, lostUnits: 41.8,
    recoveryMinutes: 100, lineCycleSeconds: 140, factor: 0.927,
  });
  assert.equal(out.plan, 125);
  assert.equal(out.now, 86);
  assert.equal(out.lost, 39, 'the loss is measured against the promise, so the cards add up');
  assert.equal(out.lost, out.plan! - out.now!);
  assert.equal(out.recoveryMinutes, Math.ceil((39 * 140) / 60));
});

test('without breakdown figures the nominal numbers stand and the factor stays null', () => {
  const out = promisedShift({
    planUnitsPerShift: 135.4, nowUnitsPerShift: 93.6, lostUnits: 41.8,
    recoveryMinutes: 100, lineCycleSeconds: 140, factor: null,
  });
  assert.equal(out.factor, null);
  assert.equal(out.plan, 135);
  assert.equal(out.now, 93);
  assert.equal(out.lost, 41);
  assert.equal(out.recoveryMinutes, 100, 'the engine figure is passed through untouched');
});

test('a missing input stays missing instead of becoming a zero', () => {
  const out = promisedShift({
    planUnitsPerShift: null, nowUnitsPerShift: null, lostUnits: null,
    recoveryMinutes: null, lineCycleSeconds: null, factor: 0.9,
  });
  assert.equal(out.plan, null);
  assert.equal(out.now, null);
  assert.equal(out.lost, null);
  assert.equal(out.recoveryMinutes, null);
});

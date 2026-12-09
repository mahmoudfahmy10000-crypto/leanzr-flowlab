import test from 'node:test';
import assert from 'node:assert/strict';
import type { ProductModel } from '../types/flowlab.ts';
import { changeoverPlan } from './changeover.ts';

const models: ProductModel[] = [
  { id: 'a', name: 'موديل أ', mixPercent: 50, changeoverMinutes: 30 },
  { id: 'b', name: 'موديل ب', mixPercent: 30, changeoverMinutes: 10 },
  { id: 'c', name: 'موديل ج', mixPercent: 20, changeoverMinutes: 60 },
];

test('the longest changeover runs first, because the first model is free', () => {
  const plan = changeoverPlan({ models, perHour: 60, availableSecondsPerShift: 26_100 });
  assert.deepEqual(plan.order.map((step) => step.modelId), ['c', 'a', 'b']);
  assert.equal(plan.totalMinutes, 40, 'every model except the first one pays its changeover');
  assert.equal(plan.asListedMinutes, 70, 'in the listed order the line pays for the big switch');
  assert.equal(plan.savedMinutes, 30);
});

test('the cost of the switches is said in time, in share of the shift and in pieces', () => {
  const plan = changeoverPlan({ models, perHour: 60, availableSecondsPerShift: 26_100 });
  assert.equal(plan.shiftMinutes, 435);
  assert.ok(plan.shareOfShiftPercent !== null && Math.abs(plan.shareOfShiftPercent - (40 / 435) * 100) < 1e-9);
  assert.equal(plan.lostPieces, 40, 'forty minutes at sixty an hour is forty pieces');
});

test('an unknown output leaves the pieces empty instead of calling them zero', () => {
  const plan = changeoverPlan({ models, perHour: null, availableSecondsPerShift: 26_100 });
  assert.equal(plan.lostPieces, null);
  assert.equal(plan.totalMinutes, 40, 'the minutes are still known');
});

test('a line with no changeover recorded costs nothing to switch, and says zero rather than guessing', () => {
  const plan = changeoverPlan({
    models: [{ id: 'a', name: 'أ', mixPercent: 100 }],
    perHour: 60,
    availableSecondsPerShift: 26_100,
  });
  assert.equal(plan.totalMinutes, 0);
  assert.equal(plan.savedMinutes, 0);
  assert.equal(plan.lostPieces, 0);
});

test('a single model is never charged for a switch', () => {
  const plan = changeoverPlan({
    models: [{ id: 'a', name: 'أ', mixPercent: 100, changeoverMinutes: 45 }],
    perHour: 60,
    availableSecondsPerShift: 26_100,
  });
  assert.equal(plan.totalMinutes, 0);
  assert.equal(plan.order.length, 1);
});

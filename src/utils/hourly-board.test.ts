import test from 'node:test';
import assert from 'node:assert/strict';
import { hourlyBoard } from './hourly-board.ts';

const eightHours = { hoursPerShift: 8, shiftStartHour: 8, perHourTarget: 60 };

test('an untouched shift is a row of hours waiting for a number', () => {
  const board = hourlyBoard({ ...eightHours, actuals: [] });
  assert.equal(board.slots.length, 8);
  assert.equal(board.slots[0].label, '08:00 - 09:00');
  assert.equal(board.slots[7].label, '15:00 - 16:00');
  assert.equal(board.slots[0].target, 60);
  assert.equal(board.totalTarget, 480);
  assert.equal(board.totalActual, null);
  assert.equal(board.gap, null);
  assert.equal(board.state, 'pending');
  assert.equal(board.currentIndex, 0);
});

test('the board says where the shift stands against the target at the last closed hour', () => {
  const board = hourlyBoard({ ...eightHours, actuals: [55, 65] });
  assert.equal(board.slots[0].state, 'behind');
  assert.equal(board.slots[1].state, 'ahead');
  assert.equal(board.slots[2].state, 'pending');
  assert.equal(board.slots[1].cumulativeActual, 120);
  assert.equal(board.slots[1].cumulativeTarget, 120);
  assert.equal(board.totalActual, 120);
  assert.equal(board.gap, 0);
  assert.equal(board.state, 'on_track');
  assert.equal(board.currentIndex, 2, 'the board points at the hour nobody has recorded yet');
});

test('a shift that is behind says by how much, and one that is ahead says that too', () => {
  const behind = hourlyBoard({ ...eightHours, actuals: [40, 50] });
  assert.equal(behind.gap, -30);
  assert.equal(behind.state, 'behind');

  const ahead = hourlyBoard({ ...eightHours, actuals: [70, 75] });
  assert.equal(ahead.gap, 25);
  assert.equal(ahead.state, 'ahead');
});

test('no target means no gap is invented', () => {
  const board = hourlyBoard({ ...eightHours, perHourTarget: null, actuals: [40] });
  assert.equal(board.totalTarget, null);
  assert.equal(board.gap, null);
  assert.equal(board.state, 'on_track');
  assert.equal(board.slots[0].target, 0);
});

test('a negative or broken entry is not a measurement', () => {
  const board = hourlyBoard({ ...eightHours, actuals: [-5, Number.NaN, 60] });
  assert.equal(board.slots[0].actual, null);
  assert.equal(board.slots[1].actual, null);
  assert.equal(board.slots[2].actual, 60);
  assert.equal(board.totalActual, 60, 'only the hour that was actually recorded counts');
});

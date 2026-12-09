import test from 'node:test';
import assert from 'node:assert/strict';
import type { FactoryCalendar, ProductModel } from '../types/flowlab.ts';
import { finiteCapacity, ordersFromModels, workingDayList, workingDaysBetween } from './finite-capacity.ts';

const calendar: FactoryCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [] };
const start = new Date('2026-12-06T00:00:00Z'); // a Sunday

const orders = [
  { modelId: 'a', name: 'موديل أ', units: 480, changeoverMinutes: 30, dueDate: '2026-12-07' },
  { modelId: 'b', name: 'موديل ب', units: 240, changeoverMinutes: 60, dueDate: '2026-12-10' },
];

test('the sequence is walked through working days at the engine rate', () => {
  // 60 pieces an hour is one a minute, and a 480-minute day.
  const plan = finiteCapacity({ orders, perHour: 60, dayMinutes: 480, calendar, start });
  assert.equal(plan.totalMinutes, 480 + 60 + 240, 'changeover of the first model is free');
  assert.equal(plan.steps[0].runMinutes, 480);
  assert.equal(plan.steps[0].finishDate, '2026-12-06', 'the first model fills the first day');
  assert.equal(plan.steps[1].startDate, '2026-12-07', 'the second starts the next working day');
  assert.equal(plan.daysNeeded, 2);
  assert.equal(plan.lastFinishDate, '2026-12-07');
  assert.deepEqual(plan.lateModels, []);
});

test('a due date the run cannot reach is reported as late, in working days', () => {
  const tight = [{ ...orders[0], dueDate: '2026-12-06' }, { ...orders[1], dueDate: '2026-12-06' }];
  const plan = finiteCapacity({ orders: tight, perHour: 60, dayMinutes: 480, calendar, start });
  assert.deepEqual(plan.lateModels, ['موديل ب']);
  assert.equal(plan.steps[1].daysAgainstDue, 1);
  assert.equal(plan.steps[1].late, true);
  assert.ok(plan.flags.includes('late_against_due_date'));
});

test('without a rate or a day length nothing is promised', () => {
  const plan = finiteCapacity({ orders, perHour: null, dayMinutes: 480, calendar, start });
  assert.equal(plan.steps[0].finishDate, null);
  assert.equal(plan.steps[0].late, null);
  assert.ok(plan.flags.includes('no_rate'));
  const noDays = finiteCapacity({ orders, perHour: 60, dayMinutes: null, calendar, start });
  assert.ok(noDays.flags.includes('no_day_minutes'));
  assert.equal(noDays.daysNeeded, null);
});

test('a plant with no calendar is walked day by day and says so', () => {
  const plan = finiteCapacity({ orders, perHour: 60, dayMinutes: 480, calendar: null, start });
  assert.ok(plan.flags.includes('calendar_not_recorded'));
  assert.equal(plan.steps[0].finishDate, '2026-12-06');
});

test('holidays and the working week move the finish, and the order list comes from the models', () => {
  const withHoliday: FactoryCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: ['2026-12-07'] };
  assert.deepEqual(workingDayList(withHoliday, start, 3), ['2026-12-06', '2026-12-08', '2026-12-09']);
  assert.equal(workingDaysBetween(calendar, '2026-12-06', '2026-12-10'), 4, 'Sunday to Thursday is four working days');
  assert.equal(workingDaysBetween(calendar, '2026-12-10', '2026-12-06'), -4);
  const models: ProductModel[] = [
    { id: 'a', name: 'أ', mixPercent: 60, changeoverMinutes: 30, dueDate: '2026-12-07' },
    { id: 'b', name: 'ب', mixPercent: 40, changeoverMinutes: 60 },
  ];
  const list = ordersFromModels(models, 800);
  assert.equal(list[0].units, 480);
  assert.equal(list[1].units, 320);
  assert.equal(list[0].dueDate, '2026-12-07');
  assert.equal(ordersFromModels(models, null)[0].units, null, 'no demand means no quantity, not zero');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { FactoryCalendar, FlowProject, ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { deliveryPlan } from './capacity-plan.ts';
import { availableMinutesPerDay } from './shifts.ts';

const stations: Workstation[] = [
  { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1, performanceRate: 100 },
  { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1, performanceRate: 100 },
];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low' },
  { id: 'b', code: 'OP-020', name: 'تغليف', duration: 20, category: 'VA', predecessors: ['a'], assignedStationId: 's2', ergonomics: 'low' },
];
const models: ProductModel[] = [
  { id: 'm1', name: 'موديل أ', mixPercent: 60, changeoverMinutes: 0, dueDate: '2026-12-10' },
  { id: 'm2', name: 'موديل ب', mixPercent: 40, changeoverMinutes: 60, dueDate: '2026-12-12' },
];
const calendar: FactoryCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [] };

const project = (over: Partial<FlowProject> = {}): FlowProject => ({
  id: 'p1', name: 'خط الجدولة', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    shiftLengthsMinutes: [480], plannedDowntimeMinutesPerShift: 60, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  stations, tasks, models, calendar, scenarios: [],
  ...over,
});

// Sunday, so the first working day of the week.
const start = new Date('2026-12-06T00:00:00Z');

test('the run is sized on one period of demand, split by each model share, in the optimiser order', () => {
  const delivery = deliveryPlan(project(), start);
  const { plan, runUnits, perHour, dayMinutes } = delivery;
  assert.equal(runUnits, 480);
  // The bottleneck is ST-01 at 30 s, so 120 pieces an hour.
  assert.equal(perHour, 120);
  // 480 minutes scheduled less the hour of planned downtime.
  assert.equal(dayMinutes, 420);
  // The optimiser runs the longest changeover first, where it is free: MOD-B (60 minutes) then MOD-A.
  assert.deepEqual(delivery.sequence, ['موديل ب', 'موديل أ']);
  assert.equal(delivery.changeoverSavedMinutes, 60, 'the optimiser order pays one changeover less than the list order');
  assert.equal(plan.steps[0].name, 'موديل ب');
  assert.equal(plan.steps[0].units, 192, '40% of the period demand');
  assert.equal(plan.steps[1].units, 288, '60% of the period demand');
  // 192 pieces at two a minute is 96 minutes, then a 60-minute changeover and 144 more minutes:
  // the whole run fits the first working day's 420 minutes.
  assert.equal(plan.steps[0].changeoverMinutes, 0, 'the model that runs first pays no changeover');
  assert.equal(plan.steps[1].changeoverMinutes, 0, 'and the optimiser put the free model second, so no changeover is paid at all');
  assert.equal(plan.steps[0].finishDate, '2026-12-06');
  assert.equal(plan.steps[1].finishDate, '2026-12-06');
  assert.equal(plan.totalMinutes, 96 + 144);
  assert.equal(plan.daysNeeded, 1);
});

test('a due date the run cannot reach is reported late in working days, not hidden', () => {
  const tight = models.map((model) => ({ ...model, dueDate: '2026-12-06' }));
  // A four-hour shift with an hour of downtime leaves 180 minutes, so the second model spills over.
  const shortDay = project({ models: tight });
  shortDay.operatingParams = { ...shortDay.operatingParams, shiftLengthsMinutes: [240], plannedDowntimeMinutesPerShift: 60 };
  const { plan } = deliveryPlan(shortDay, start);
  // 180 minutes a day: MOD-B's 96 minutes fit, then MOD-A's 60-minute changeover and 144 minutes
  // spill into the next working day, and its due date is the start day.
  assert.equal(plan.steps[0].finishDate, '2026-12-06');
  assert.equal(plan.steps[1].name, 'موديل أ');
  assert.equal(plan.steps[1].finishDate, '2026-12-07');
  assert.deepEqual(plan.lateModels, ['موديل أ']);
  assert.equal(plan.steps[1].daysAgainstDue, 1);
  assert.ok(plan.flags.includes('late_against_due_date'));
});

test('a part number with no due date is named instead of treated as on time', () => {
  const partial = [{ ...models[0], dueDate: undefined }, models[1]];
  const { plan, modelsWithoutDueDate, flags } = deliveryPlan(project({ models: partial }), start);
  assert.deepEqual(modelsWithoutDueDate, ['موديل أ']);
  assert.ok(flags.includes('models_without_due_date'));
  const withoutDate = plan.steps.find((step) => step.name === 'موديل أ');
  assert.equal(withoutDate?.late, null, 'nothing is claimed about a date nobody recorded');
  assert.equal(withoutDate?.finishDate, '2026-12-06', 'but the finish day is still computed');
});

test('with no shift length recorded there is no day to schedule into', () => {
  const bare = project();
  bare.operatingParams = { ...bare.operatingParams, shiftLengthsMinutes: undefined, hoursPerShift: 0, shiftsPerDay: 0 };
  assert.equal(availableMinutesPerDay(bare.operatingParams), null);
  const { plan, dayMinutes } = deliveryPlan(bare, start);
  assert.equal(dayMinutes, null);
  assert.ok(plan.steps.every((step) => step.finishDate === null), 'no date is promised on an unknown day length');
  assert.ok(plan.flags.includes('no_day_minutes'));
});

test('a line with no calendar says so, and a station with no rate is named', () => {
  const noCalendar = project({ calendar: undefined, stations: [{ ...stations[0], performanceRate: undefined }, stations[1]] });
  const { flags, stationsWithoutRate: noRate } = deliveryPlan(noCalendar, start);
  assert.ok(flags.includes('calendar_not_recorded'));
  assert.deepEqual(noRate, ['ST-01']);
  assert.ok(flags.includes('stations_without_rate'));
});

test('a balance that misses takt is flagged rather than quietly scheduled', () => {
  const tight = project();
  // 480 a day over a 7.5-hour day needs a 56-second takt; this line's bottleneck is 30 s, so make
  // the demand impossible instead.
  tight.operatingParams = { ...tight.operatingParams, demandUnitsPerPeriod: 2400 };
  const { flags } = deliveryPlan(tight, start);
  assert.ok(flags.includes('balance_not_valid'), 'the schedule still shows days but the balance is called out');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { CostingSettings, FlowProject, Task, Workstation } from '../types/flowlab.ts';
import { inspectionPoints, lineAvailability, reliabilityPlan } from './reliability.ts';

const stations: Workstation[] = [
  { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 2, mtbfHours: 40, mttrMinutes: 60 },
  { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1 },
];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low', inspectionPoint: true },
  { id: 'b', code: 'OP-020', name: 'تغليف', duration: 20, category: 'VA', predecessors: ['a'], assignedStationId: 's2', ergonomics: 'low' },
];
const costing: CostingSettings = {
  labourRatePerHour: 60, overheadPercent: 0, materialPerUnit: 0, paidHoursPerShift: 8,
  shiftsPerDay: 1, workingDaysPerMonth: 26, currency: 'EGP', pricePerUnit: 50,
};
const project: FlowProject = {
  id: 'p1', name: 'خط الأعطال', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    shiftLengthsMinutes: [480], plannedDowntimeMinutesPerShift: 60, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  stations, tasks, costing, scenarios: [],
};

test('a breakdown costs the minutes it stands still, in labour and in pieces', () => {
  const plan = reliabilityPlan(project);
  const line = plan.lines[0];
  // 420 available minutes over a 40-hour MTBF is 0.175 breakdowns a day, each an hour long.
  assert.ok(Math.abs((line.breakdownsPerDay as number) - 0.175) < 1e-9);
  assert.ok(Math.abs((line.downtimeMinutesPerDay as number) - 10.5) < 1e-9);
  // The line's bottleneck is ST-02 at 20 seconds, so 180 pieces an hour: 10.5 minutes of repair
  // loses 31.5 pieces at 50 each, plus 10.5 minutes of two people at 60 an hour.
  assert.ok(Math.abs((line.downtimeCostPerDay as number) - (10.5 / 60 * 60 * 2 + 31.5 * 50)) < 1e-6);
  assert.ok(Math.abs((line.availability as number) - (2400 / 2460)) < 1e-9);
});

test('a station with no MTBF or MTTR is named, not costed at zero', () => {
  const plan = reliabilityPlan(project);
  assert.deepEqual(plan.missing, ['ST-02']);
  assert.equal(plan.lines[1].downtimeCostPerDay, null);
  assert.equal(plan.lines[1].availability, null);
  assert.ok(plan.flags.includes('reliability_not_recorded'));
});

test('the line total only adds the stations that recorded their figures', () => {
  const plan = reliabilityPlan(project);
  assert.ok(plan.totalDowntimeMinutes !== null && plan.totalDowntimeMinutes > 10.4 && plan.totalDowntimeMinutes < 10.6);
  assert.equal(plan.lines.length, 2, 'every station is listed, recorded or not');
});

test('inspection points are the steps marked as one, and empty stations are named', () => {
  const { points, stationsWithout, flags } = inspectionPoints(project);
  assert.deepEqual(points.map((point) => point.taskCode), ['OP-010']);
  assert.deepEqual(stationsWithout, ['ST-02']);
  assert.deepEqual(flags, []);
});

test('a line with no inspection point says so', () => {
  const bare = { ...project, tasks: tasks.map((task) => ({ ...task, inspectionPoint: undefined })) };
  const { points, flags } = inspectionPoints(bare);
  assert.equal(points.length, 0);
  assert.ok(flags.includes('no_inspection_point'));
});

test('the line availability multiplies the stations that recorded figures, and names the rest', () => {
  const { factor, included, excluded } = lineAvailability(project);
  // 40 hours between breakdowns and an hour to repair is 2400/2460.
  assert.deepEqual(included, ['ST-01']);
  assert.deepEqual(excluded, ['ST-02']);
  assert.ok(factor !== null && Math.abs(factor - (2400 / 2460)) < 1e-9);
});

test('a line with no breakdown figures anywhere has no availability at all', () => {
  const bare = { ...project, stations: stations.map((station) => ({ ...station, mtbfHours: undefined, mttrMinutes: undefined })) };
  const { factor, included, excluded } = lineAvailability(bare);
  assert.equal(factor, null, 'no factor rather than a free 100%');
  assert.equal(included.length, 0);
  assert.deepEqual(excluded, ['ST-01', 'ST-02']);
});

test('two recorded stations multiply, because the line stops when either stops', () => {
  const both = {
    ...project,
    stations: [
      { ...stations[0], mtbfHours: 40, mttrMinutes: 60 },
      { ...stations[1], mtbfHours: 20, mttrMinutes: 60 },
    ],
  };
  const { factor, excluded } = lineAvailability(both);
  assert.deepEqual(excluded, []);
  assert.ok(factor !== null && Math.abs(factor - (2400 / 2460) * (1200 / 1260)) < 1e-9);
});

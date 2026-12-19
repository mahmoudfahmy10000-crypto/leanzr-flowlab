import test from 'node:test';
import assert from 'node:assert/strict';
import type { CostingSettings, FlowProject, LossDay } from '../types/flowlab.ts';
import { sampleProjects } from './sample-projects.ts';
import { withDefaults } from './project-defaults.ts';
import { dayKey, deviationOf, logKey, monthlyLoss, snapshotDay } from './loss-report.ts';

const day = (over: Partial<LossDay>): LossDay => ({
  date: '2026-12-01', absentNames: [], plannedUnits: 300, actualUnits: 300, lostUnits: 0,
  unmannedUnits: 300, savedUnits: 0, overtimeMinutes: 0, worstStationCode: null,
  labourRatePerHour: 60, pricePerUnit: 100, materialPerUnit: 40,
  ...over,
});

const project = (log: LossDay[]): FlowProject => {
  const base = withDefaults(sampleProjects[0]);
  return {
    ...base,
    costing: { ...base.costing, labourRatePerHour: 60, materialPerUnit: 40, pricePerUnit: 100 },
    lossLog: Object.fromEntries(log.map((entry) => [entry.date, entry])),
  };
};

const log: LossDay[] = [
  day({ date: '2026-12-01', lostUnits: 100, savedUnits: 40, overtimeMinutes: 30, worstStationCode: 'ST-04' }),
  day({ date: '2026-12-02', lostUnits: 50, savedUnits: 0, overtimeMinutes: 0, worstStationCode: 'ST-04' }),
  day({ date: '2026-12-03', lostUnits: 25, savedUnits: 10, pricePerUnit: 0, worstStationCode: 'ST-02' }),
  day({ date: '2026-11-30', lostUnits: 999, savedUnits: 0 }),
];

test('a month adds up the days that belong to it and nothing else', () => {
  const report = monthlyLoss(project(log), '2026-12');
  assert.equal(report.recordedDays, 3);
  assert.equal(report.lostUnits, 175);
  assert.equal(report.savedUnits, 50);
  assert.equal(report.overtimeMinutes, 30);
});

test('money is contribution lost at the day\'s own price, falling back to the line price', () => {
  // A day keeps the price it was recorded at; a day recorded before a price existed is valued at
  // the line's current price, so an old entry does not blank the month.
  const report = monthlyLoss(project(log), '2026-12');
  assert.equal(report.lostMoney, 175 * 60);
  assert.equal(report.savedMoney, 50 * 60);
  assert.equal(report.overtimeMoney, 30, 'half an hour at sixty an hour');
});

test('a month with no price recorded claims no money at all', () => {
  const unpriced = log.map((entry) => ({ ...entry, pricePerUnit: 0 }));
  const base = project(unpriced);
  const report = monthlyLoss({ ...base, costing: { ...base.costing, pricePerUnit: 0, priceIsDefault: false } as CostingSettings }, '2026-12');
  assert.equal(report.lostMoney, null);
  assert.equal(report.savedMoney, null);
  assert.equal(report.lostUnits, 175, 'the pieces are still counted');
});

test('the seeded selling price is reported as an assumption until the plant edits it', () => {
  const base = project(log);
  const seeded = monthlyLoss({ ...base, costing: { ...base.costing, pricePerUnit: 50, priceIsDefault: true } as CostingSettings }, '2026-12');
  assert.equal(seeded.priceIsDefault, true);
  const owned = monthlyLoss({ ...base, costing: { ...base.costing, pricePerUnit: 50, priceIsDefault: false } as CostingSettings }, '2026-12');
  assert.equal(owned.priceIsDefault, false);
});

test('the station that cost the most is named, by pieces', () => {
  const report = monthlyLoss(project(log), '2026-12');
  assert.deepEqual(report.worstStation, { code: 'ST-04', lostUnits: 150 });
});

test('a day is recorded with the engine the morning screen uses', () => {
  // A two-station line with a recorded crew on both stations. Every station that carries work has
  // somebody standing on it: a station left empty stops the line, so a day cannot be recorded from
  // a roster that staffs only half the line.
  const seed: FlowProject = withDefaults({
    id: 'p-day', name: 'خط', partNumber: 'P-1', plantLocation: 'المصنع',
    lastModified: '2026-12-09T00:00:00.000Z',
    operatingParams: {
      demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
      plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
    },
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2 },
      { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
    ],
    tasks: [
      { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
      { id: 't-2', code: 'OP-020', name: 'لحام', duration: 50, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
    ],
    models: [],
    scenarios: [],
    skillLevels: [
      { id: 'beginner', name: 'مبتدئ', factor: 1.3 },
      { id: 'intermediate', name: 'متوسط', factor: 1 },
    ],
    workers: [
      { id: 'w1', name: 'أحمد', stationLevels: { 'st-1': 'intermediate' } },
      { id: 'w2', name: 'سيد', stationLevels: { 'st-1': 'intermediate' } },
      { id: 'w3', name: 'منى', stationLevels: { 'st-2': 'intermediate' } },
    ],
    stationWorkers: { 'st-1': ['w1', 'w2'], 'st-2': ['w3'] },
  });
  const withPeople: FlowProject = {
    ...seed,
    costing: { ...(seed.costing as CostingSettings), labourRatePerHour: 60, materialPerUnit: 40, pricePerUnit: 100 },
  };
  const today = new Date(2026, 11, 9);
  const full = snapshotDay(withPeople, [], today);
  assert.equal(full.date, '2026-12-09');
  assert.equal(dayKey(today), full.date);
  assert.equal(full.absentNames.length, 0);
  assert.ok(full.plannedUnits !== null && full.plannedUnits > 0);

  const short = snapshotDay(withPeople, ['w2'], today);
  assert.deepEqual(short.absentNames, ['سيد']);
  assert.ok(short.actualUnits !== null);
  assert.ok(short.lostUnits !== null && short.lostUnits >= 0);
  assert.equal(short.pricePerUnit, 100, 'the rates at the time travel with the day');
});

test('a two-shift day keeps one line per shift, and the made figure is compared to the plan', () => {
  const morning = { ...day({ date: '2026-12-09' }), shiftId: 'sh1', madeUnits: 240 };
  const evening = { ...day({ date: '2026-12-09' }), shiftId: 'sh2', madeUnits: 200 };
  const fixture = project([]);
  const report = monthlyLoss({
    ...fixture,
    lossLog: { [logKey('2026-12-09', 'sh1')]: morning, [logKey('2026-12-09', 'sh2')]: evening },
  }, '2026-12');
  assert.equal(report.days.length, 2, 'both shifts of the day are kept');
  assert.equal(logKey('2026-12-09'), '2026-12-09', 'a plant with no shift plan keeps the plain day key');
  assert.notEqual(logKey('2026-12-09', 'sh1'), logKey('2026-12-09', 'sh2'));
  assert.equal(deviationOf(morning), 240 - (morning.plannedUnits as number));
  assert.equal(deviationOf({ ...morning, madeUnits: null }), null, 'nothing made recorded means no difference, not zero');
  assert.equal(deviationOf({ ...morning, madeUnits: undefined }), null);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject, ShiftPlanEntry, Task, Workstation } from '../types/flowlab.ts';
import { applyShiftResults, parseShiftResults, shiftImportTemplate } from './shift-import.ts';
import { snapshotDay } from './loss-report.ts';

const shifts: ShiftPlanEntry[] = [
  { id: 'sh1', name: 'صباحي', startMinute: 480, lengthMinutes: 480 },
  { id: 'sh2', name: 'مسائي', startMinute: 960, lengthMinutes: 450 },
];
const stations: Workstation[] = [{ id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1 }];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low' },
];
const project: FlowProject = {
  id: 'p1', name: 'خط الاستيراد', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 2, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  shiftPlan: shifts, stations, tasks, scenarios: [],
};

test('the template is the import it expects', () => {
  const csv = shiftImportTemplate();
  assert.equal(csv.split('\r\n')[0], 'Date,Shift,Made,Rejected,Down_Minutes');
  const parsed = parseShiftResults(csv, shifts);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[1].shiftId, 'sh2');
});

test('a row that is wrong is named by its line, and nothing is accepted', () => {
  const csv = ['Date,Shift,Made,Rejected,Down_Minutes',
    '2026-12-09,صباحي,231,9,35',
    '2026-02-30,صباحي,200,0,10',
    '2026-12-10,ليلي,200,0,10',
    '2026-12-11,صباحي,200,300,10',
  ].join('\r\n');
  const parsed = parseShiftResults(csv, shifts);
  assert.equal(parsed.rows.length, 0, 'a file with any bad row imports nothing');
  assert.equal(parsed.errors.length, 3);
  assert.match(parsed.errors[0], /Row 3.*2026-02-30/);
  assert.match(parsed.errors[1], /Row 4.*ليلي/);
  assert.match(parsed.errors[2], /Row 5.*300 pieces rejected/);
});

test('a blank shift is refused when the line records shifts, and the same day twice is refused', () => {
  const blank = ['Date,Shift,Made', '2026-12-09,,200'].join('\r\n');
  assert.match(parseShiftResults(blank, shifts).errors[0], /shift is blank/);
  const twice = ['Date,Shift,Made', '2026-12-09,صباحي,200', '2026-12-09,صباحي,210'].join('\r\n');
  assert.match(parseShiftResults(twice, shifts).errors[0], /appears twice/);
});

test('a line with no shift plan takes a date on its own', () => {
  const parsed = parseShiftResults(['Date,Made,Rejected,Down_Minutes', '2026-12-09,200,4,12'].join('\r\n'), []);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.rows[0].shiftId, null);
});

test('the applied log takes the plan from the engine, never from the file', () => {
  const parsed = parseShiftResults(['Date,Shift,Made', '2026-12-09,صباحي,231'].join('\r\n'), shifts);
  const { log, created, updated } = applyShiftResults(project, parsed.rows);
  assert.equal(created, 1);
  assert.equal(updated, 0);
  const day = log['2026-12-09#sh1'];
  assert.equal(day.madeUnits, 231);
  assert.equal(day.rejectedUnits, 0);
  // The plan is whatever the engine computes for that shift, and a line with no crew recorded has
  // no planned figure: the file never supplies one.
  const expected = snapshotDay(project, [], new Date('2026-12-09T00:00:00Z'), 'sh1');
  assert.equal(day.plannedUnits, expected.plannedUnits);
  assert.notEqual(day.plannedUnits, 231, 'the made figure is not used as a plan');
});

test('importing over a recorded shift updates it instead of adding a second one', () => {
  const first = applyShiftResults(project, parseShiftResults(['Date,Shift,Made', '2026-12-09,صباحي,231'].join('\r\n'), shifts).rows);
  const second = applyShiftResults({ ...project, lossLog: first.log }, parseShiftResults(['Date,Shift,Made', '2026-12-09,صباحي,205'].join('\r\n'), shifts).rows);
  assert.equal(second.updated, 1);
  assert.equal(second.created, 0);
  assert.equal(Object.keys(second.log).length, 1);
  assert.equal(second.log['2026-12-09#sh1'].madeUnits, 205);
});

/**
 * The plant's clock. A recorded shift plan, calendar and station rate have to reach the engine, and
 * anything not recorded has to leave the numbers exactly as they were.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { FactoryCalendar, OperatingParameters, ShiftPlanEntry, Task, Workstation } from '../types/flowlab.ts';
import { calculateAvailableTime, calculateLineMetrics } from './engineering-math.ts';
import { calendarWorkingDaysFor, minuteLabel, recordedShifts, shiftCapacity, shiftLengths, shiftWindow, stationPace, stationsWithoutRate, workingDaysInMonth } from './shifts.ts';

const params = (overrides: Partial<OperatingParameters> = {}): OperatingParameters => ({
  demandUnitsPerPeriod: 360, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 1,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0, ...overrides,
});
const shift = (name: string, startMinute: number, lengthMinutes: number): ShiftPlanEntry => ({ id: name, name, startMinute, lengthMinutes });
const stations = (rate?: number): Workstation[] => [{ id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1, performanceRate: rate }];
const tasks: Task[] = [{
  id: 'a', code: 'OP-010', name: 'تجميع', duration: 10, category: 'VA',
  predecessors: [], assignedStationId: 's1', ergonomics: 'low',
}];

test('a recorded shift plan sets the day, shift by shift, each losing its own downtime', () => {
  const plan = [shift('صباحي', 480, 480), shift('مسائي', 960, 450)];
  assert.deepEqual(shiftLengths(plan), [480, 450]);
  assert.equal(recordedShifts([shift('فاضي', 0, 0)]).length, 0, 'a zero-length shift is not a recorded shift');
  // Two shifts, 40 minutes of planned downtime each: (480-40) + (450-40) minutes of work.
  const withPlan = params({ plannedDowntimeMinutesPerShift: 40, shiftLengthsMinutes: [480, 450] });
  assert.equal(calculateAvailableTime(withPlan), (480 - 40 + 450 - 40) * 60);
  // Without a plan the typed hours and shift count stand, unchanged.
  assert.equal(calculateAvailableTime(params({ hoursPerShift: 8, shiftsPerDay: 2 })), 8 * 3600 * 2);
});

test('a recorded calendar gives the month its working days and takes the holidays out', () => {
  const calendar: FactoryCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: ['2026-12-07'] };
  // December 2026 has 31 days; Sundays to Thursdays in it are 23 days, less one holiday on a Monday.
  assert.equal(workingDaysInMonth(calendar, 2026, 12), 22);
  assert.equal(workingDaysInMonth({ workingDays: [0, 1, 2, 3, 4, 5, 6] }, 2026, 12), 31);
  assert.equal(workingDaysInMonth(undefined, 2026, 12), null, 'no calendar means no derived number');
  assert.equal(calendarWorkingDaysFor({ calendar }, new Date('2026-12-15T00:00:00Z')), 22);
});

test('a station rate scales that station, and an unrecorded rate leaves it nominal', () => {
  const standard = calculateLineMetrics(stations(), tasks, params());
  const slower = calculateLineMetrics(stations(80), tasks, params());
  assert.equal(standard.bottleneckCycleTime, 10);
  assert.equal(slower.bottleneckCycleTime, 12.5, '80% pace takes 1/0.8 as long');
  assert.deepEqual(stationPace({ id: 's1', code: 'ST-01', name: '', operatorCount: 1 }), { factor: 1, recorded: false });
  assert.deepEqual(stationPace({ id: 's1', code: 'ST-01', name: '', operatorCount: 1, performanceRate: 125 }), { factor: 0.8, recorded: true });
  assert.deepEqual(stationsWithoutRate(stations()), ['ST-01']);
  assert.deepEqual(stationsWithoutRate(stations(90)), []);
});

test('a rate never rescues an invalid model and never invents a takt claim', () => {
  const broken: Task[] = [{ ...tasks[0], assignedStationId: null }];
  const metrics = calculateLineMetrics(stations(80), broken, params());
  assert.equal(metrics.assessment.status, 'incomplete');
  assert.equal(metrics.taktAttainmentAchieved, false);
});

test('one shift is measured on its own, and a shift with no length claims nothing', () => {
  const plan = [shift('صباحي', 480, 480), shift('مسائي', 960, 450)];
  assert.deepEqual(shiftWindow(plan[0]), { startMinute: 480, endMinute: 960 });
  assert.equal(minuteLabel(960, (value, digits = 0) => String(value).padStart(Math.max(digits, 1), '0')), '16:00');
  // Arabic digits pad in Arabic: 8:05 must not come back as a Latin zero beside Arabic-Indic digits.
  assert.equal(minuteLabel(485, (value, digits = 0) => value.toLocaleString('ar-EG', { minimumFractionDigits: digits, maximumFractionDigits: digits })), '٨:٠٥');
  const single = shiftCapacity({
    stations: stations(), tasks, params: params({ plannedDowntimeMinutesPerShift: 40 }), shift: plan[0],
  });
  assert.ok(single);
  // 480 minutes less 40 of downtime gives 26,400 seconds; at a 10s bottleneck that is 2,640
  // pieces, and 85% OEE takes it to 2,244 for the shift.
  assert.equal(single!.availableSeconds, (480 - 40) * 60);
  assert.equal(single!.outputPerShift, Math.floor(Math.floor(((480 - 40) * 60) / 10) * 0.85));
  // Two shifts share the day's demand, so each shift's takt is the day's takt doubled.
  const twoShifts = shiftCapacity({
    stations: stations(), tasks, params: params({ shiftsPerDay: 2, hoursPerShift: 8 }), shift: plan[0],
  });
  assert.ok(twoShifts);
  assert.ok(twoShifts!.taktSeconds > single!.taktSeconds * 1.5, 'one shift is not judged against the whole day demand');
  assert.equal(shiftCapacity({ stations: stations(), tasks, params: params(), shift: null }), null);
  assert.equal(shiftCapacity({ stations: stations(), tasks, params: params(), shift: shift('فاضي', 0, 0) }), null);
});

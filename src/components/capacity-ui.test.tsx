/**
 * The delivery screen has to say which day each part number finishes, and it has to be honest
 * about what it does not know: a line with no cycle time gets dashes, not a date, and a part number
 * with no due date is not quietly counted as on time.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FactoryCalendar, FlowProject, ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { CapacityPanel } from './CapacityPanel.tsx';

const stations: Workstation[] = [
  { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1, performanceRate: 100 },
  { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1, performanceRate: 100 },
];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low' },
  { id: 'b', code: 'OP-020', name: 'تغليف', duration: 20, category: 'VA', predecessors: ['a'], assignedStationId: 's2', ergonomics: 'low' },
];
const calendar: FactoryCalendar = { workingDays: [0, 1, 2, 3, 4], holidays: [] };
const models: ProductModel[] = [
  { id: 'm1', name: 'MOD-A', mixPercent: 60, changeoverMinutes: 0, dueDate: '2026-12-20' },
  { id: 'm2', name: 'MOD-B', mixPercent: 40, changeoverMinutes: 60, dueDate: '2026-12-09' },
];

const project = (over: Partial<FlowProject> = {}): FlowProject => ({
  id: 'p1', name: 'خط التسليم', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    shiftLengthsMinutes: [480], plannedDowntimeMinutesPerShift: 60, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  stations, tasks, models, calendar, scenarios: [],
  ...over,
});

// A four-hour shift with an hour of downtime leaves 180 minutes, so the second model spills into
// the next working day and misses a due date of the start day.
const shortDay = (over: Partial<FlowProject> = {}): FlowProject => {
  const base = project(over);
  return { ...base, operatingParams: { ...base.operatingParams, shiftLengthsMinutes: [240], plannedDowntimeMinutesPerShift: 60 } };
};

const render = (fixture: FlowProject) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: 'ar',
    children: React.createElement(CapacityPanel, { project: fixture, readOnly: false, onChange: () => {} }),
  }),
);

test('the schedule is shown in Arabic, with the engine rate and the run volume', () => {
  const html = render(project());
  assert.match(html, /كل موديل يخلص امتى؟/);
  // The bottleneck is 30 s, so 120 pieces an hour, and 480 minutes less an hour of downtime.
  assert.match(html, /١٢٠ قطعة في الساعة/);
  assert.match(html, /٤٢٠ دقيقة في اليوم/);
  assert.match(html, /MOD-A/);
  assert.match(html, /MOD-B/);
});

test('a part number that misses its due date is called out, and one that beats it says so', (t) => {
  // The screen starts the run on the day it is opened, so the day is pinned here: on 9 Dec 2026 the
  // run spills one working day past MOD-A's due date, and beats MOD-B's by seven.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-09T08:00:00Z') });
  // The optimiser runs MOD-B first, so MOD-A is the one that spills into the next day.
  const html = render(shortDay({ models: [{ ...models[0], dueDate: '2026-12-09' }, { ...models[1], dueDate: '2026-12-20' }] }));
  assert.match(html, /متأخر عن ميعاد التسليم: MOD-A/, 'the red banner names the late part number');
  assert.match(html, /متأخر ١ يوم شغل/);
  assert.match(html, /قبل الميعاد بـ ٧ يوم شغل/, 'the one that beats its date says by how much');
});

test('with no cycle time the days are dashes and the screen says why', () => {
  const html = render(project({ tasks: [], models: [] }));
  assert.match(html, /الخط مفيش له زمن دورة متسجل/);
  assert.doesNotMatch(html, /ديسمبر ٢٠٢٦<\/span>/, 'no delivery day is promised');
});

test('a run that lands on its due date says so instead of claiming zero days early', (t) => {
  // One model, one working day of work, started on the due date itself.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-09T08:00:00Z') });
  const html = render(project({ models: [{ ...models[0], dueDate: '2026-12-09' }] }));
  assert.match(html, /في الميعاد بالظبط/);
  assert.doesNotMatch(html, /٠ يوم شغل/);
});

test('a part number with no due date is not counted as on time', () => {
  const partial = [{ ...models[0], dueDate: undefined }];
  const html = render(project({ models: partial }));
  assert.match(html, /مفيش ميعاد تسليم متسجل/);
  assert.doesNotMatch(html, /متأخر عن ميعاد التسليم/);
});

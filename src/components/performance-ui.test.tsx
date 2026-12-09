/**
 * The measured performance screen must show the OEE a shift really delivered, in Arabic, and must
 * never dress a shift with no count up as a measured one.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProject, LossDay, Task, Workstation } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { PerformancePanel } from './PerformancePanel.tsx';

const stations: Workstation[] = [{ id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1 }];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low' },
];
const today = new Date().toISOString().slice(0, 10);
const day = (over: Partial<LossDay> = {}): LossDay => ({
  date: today, shiftId: 'sh1', absentNames: [], plannedUnits: 400, actualUnits: 400,
  madeUnits: 360, rejectedUnits: 18, downMinutes: 60, lostUnits: 0, unmannedUnits: 400,
  savedUnits: 0, overtimeMinutes: 0, worstStationCode: null,
  labourRatePerHour: 60, pricePerUnit: 50, materialPerUnit: 10,
  ...over,
});
const project = (log: LossDay[]): FlowProject => ({
  id: 'p1', name: 'خط الأداء', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    shiftLengthsMinutes: [480], plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  shiftPlan: [{ id: 'sh1', name: 'صباحي', startMinute: 480, lengthMinutes: 480 }],
  activeShiftId: 'sh1',
  stations, tasks, scenarios: [],
  lossLog: Object.fromEntries(log.map((entry) => [`${entry.date}#${entry.shiftId}`, entry])),
});

const render = (fixture: FlowProject) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: 'ar',
    children: React.createElement(PerformancePanel, { project: fixture }),
  }),
);

test('the measured OEE of a recorded shift is shown in Arabic', () => {
  const html = render(project([day()]));
  assert.match(html, /OEE المقاس/);
  assert.match(html, /٨٧٫٥%/, 'availability in Arabic digits');
  assert.match(html, /٩٥٫٠%/, 'quality in Arabic digits');
  assert.match(html, /٨٥/, 'the target from the operating parameters');
});

test('a shift with no count is not presented as measured', () => {
  const html = render(project([day({ madeUnits: null, rejectedUnits: undefined, downMinutes: undefined })]));
  assert.match(html, /ملهاش OEE/);
  assert.match(html, /١ وردية/);
});

test('a month with nothing recorded says so instead of showing zeros', () => {
  const html = render(project([]));
  assert.match(html, /مفيش وردية متسجلة الشهر ده/);
  assert.doesNotMatch(html, /٠٫٠%/);
});

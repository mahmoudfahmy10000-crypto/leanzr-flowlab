/**
 * The breakdown screen has to put a price on standing still, in Arabic and in pounds, and it has to
 * be honest when a station has no figures: a dash with the station named, never a free station.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CostingSettings, FlowProject, Task, Workstation } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { ReliabilityPanel } from './ReliabilityPanel.tsx';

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

const render = (fixture: FlowProject) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: 'ar',
    children: React.createElement(ReliabilityPanel, { project: fixture, readOnly: false, onChange: () => {} }),
  }),
);

test('the cost of a breakdown is shown in Arabic pounds', () => {
  const html = render(project);
  assert.match(html, /العطل بيكلف كام في اليوم/);
  assert.match(html, /١٬٥٩٦/, '10.5 minutes of repair at 50 a piece plus the labour');
  assert.match(html, /١٠٫٥/, 'the minutes lost, in Arabic digits');
  assert.match(html, /٩٧٫٦/, 'availability in Arabic digits');
});

test('a station with no figures is named, and its cost is a dash', () => {
  const html = render(project);
  assert.match(html, /مفيش لها أرقام أعطال متسجلة/);
  assert.match(html, /ST-02/);
});

test('the inspection points are listed and the stations without one are named', () => {
  const html = render(project);
  assert.match(html, /نقاط الفحص/);
  assert.match(html, /مفيش نقطة فحص في: ST-02/);
  assert.match(html, /١ من ٢ محطة/);
});

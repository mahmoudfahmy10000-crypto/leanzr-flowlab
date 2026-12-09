/** What the screens show after the audit: an honest mix label and a capped reason list. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProject, OperatingParameters, Workstation } from '../types/flowlab.ts';
import { withDefaults } from '../utils/project-defaults.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { ModelsPanel } from './ModelsPanel.tsx';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 300, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
};
const stations: Workstation[] = [
  { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
];

const project = (): FlowProject => withDefaults({
  id: 'p1', name: 'خط', partNumber: 'P-1', plantLocation: 'المصنع', lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: params,
  stations,
  tasks: [
    { id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't-2', code: 'OP-020', name: 'لحام', duration: 20, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'moderate' },
  ],
  models: [{ id: 'mA', name: 'موديل أ', mixPercent: 50 }, { id: 'mB', name: 'موديل ب', mixPercent: 50 }],
  scenarios: [],
});

const wrap = (element: React.ReactElement) => renderToStaticMarkup(
  React.createElement(I18nProvider, { initialLocale: 'en', children: element }),
);

test('the mix screen names the average for what it is and sizes capacity from the peak load', () => {
  const html = wrap(React.createElement(ModelsPanel, { project: project(), readOnly: true, onChange: () => {} }));
  assert.match(html, /Average of the models&#x27; own bottlenecks/, 'the old label implied the line cycle');
  assert.doesNotMatch(html, /Weighted average cycle/);
  assert.match(html, /Units per shift at the peak load/);
  // 28,800 s of shift at a 100 s peak load is 288 units.
  assert.match(html, />288</, `capacity from the peak load: ${html.slice(0, 400)}`);
});

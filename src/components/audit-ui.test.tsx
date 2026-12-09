/** What the screens show after the audit: an honest mix label and a capped reason list. */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProject, OperatingParameters, Workstation } from '../types/flowlab.ts';
import { withDefaults } from '../utils/project-defaults.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { ModelsPanel } from './ModelsPanel.tsx';
import { KPIRow } from './KPIRow.tsx';
import { OptimizerModal } from './OptimizerModal.tsx';
import { ChangeoverPanel } from './ChangeoverPanel.tsx';
import { calculateLineMetrics } from '../utils/engineering-math.ts';
import type { LineCalculations, Task } from '../types/flowlab.ts';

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

test('the status box lists five reasons at most and explains the OEE gap', () => {
  const real = calculateLineMetrics(stations, project().tasks, params);
  const reasons = Array.from({ length: 7 }, (_, index) => ({
    code: `r${index}`, status: 'invalid' as const, message: `reason ${index}`,
  }));
  const metrics = { ...real, assessment: { ...real.assessment, status: 'invalid', reasons } } as unknown as LineCalculations;
  const html = wrap(React.createElement(KPIRow, { metrics, params, onOpenParams: () => {} }));
  assert.equal((html.match(/reason \d/g) ?? []).length, 5, 'five reasons on screen, the rest counted');
  assert.doesNotMatch(html, /reason 5/);
  assert.match(html, /and 2 more like it/);
  assert.match(html, /not a staffing plan/, 'the labor bound is not offered as a staffing plan');
  assert.match(html, /differ by the OEE input/, 'the takt and capacity gap is explained on screen');
});

test('a leveling proposal that is worse than RPW says so and offers the RPW one', () => {
  const chained: Task[] = [
    { id: 't1', code: 'A', name: 'A', duration: 30, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't2', code: 'B', name: 'B', duration: 30, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't3', code: 'C', name: 'C', duration: 30, category: 'VA', predecessors: ['t1'], assignedStationId: 'st-2', ergonomics: 'moderate' },
    { id: 't4', code: 'D', name: 'D', duration: 30, category: 'VA', predecessors: ['t2'], assignedStationId: 'st-3', ergonomics: 'moderate' },
  ];
  const lineStations: Workstation[] = [
    { id: 'st-1', code: 'ST-01', name: 'ST-01', operatorCount: 1 },
    { id: 'st-2', code: 'ST-02', name: 'ST-02', operatorCount: 1 },
    { id: 'st-3', code: 'ST-03', name: 'ST-03', operatorCount: 1 },
  ];
  const demand: OperatingParameters = { ...params, demandUnitsPerPeriod: 240 };
  const currentMetrics = calculateLineMetrics(lineStations, chained, demand);
  assert.equal(currentMetrics.taktTimeSeconds, 120, 'the target the dialog opens on');
  const html = wrap(React.createElement(OptimizerModal, {
    isOpen: true,
    onClose: () => {},
    tasks: chained,
    stations: lineStations,
    params: demand,
    currentMetrics,
    onApplyOptimization: () => true,
    onSaveAsScenario: () => true,
    initialAlgorithm: 'leveling',
  }));
  assert.match(html, /A better balance exists on this line/);
  assert.match(html, /Show the RPW proposal/);
  assert.match(html, /Bottleneck 60.0s against 120.0s/);
  assert.match(html, /stations 3 against 1/);
});

test('the changeover tab says which cycle the lost units are charged at', () => {
  const html = wrap(React.createElement(ChangeoverPanel, {
    project: project(), taktSeconds: 200, lineCycleSeconds: 400, readOnly: true, onChange: () => {},
  }));
  assert.match(html, /زمن دورة الخط الفعلي/);
  assert.match(html, /400\.0/);
});

test('the optimizer dialog caps its reason list at five and counts the rest', () => {
  const broken: Task[] = Array.from({ length: 8 }, (_, index) => ({
    id: `t${index + 1}`, code: `OP-0${index + 1}0`, name: 'خطوة', duration: 30, category: 'VA',
    predecessors: [`ghost-${index + 1}`], assignedStationId: 'st-1', ergonomics: 'moderate',
  }));
  const brokenMetrics = calculateLineMetrics(stations, broken, params);
  const html = wrap(React.createElement(OptimizerModal, {
    isOpen: true,
    onClose: () => {},
    tasks: broken,
    stations,
    params,
    currentMetrics: brokenMetrics,
    onApplyOptimization: () => true,
    onSaveAsScenario: () => true,
  }));
  assert.equal((html.match(/references missing predecessor/g) ?? []).length, 5, 'five reasons, the rest counted');
  assert.match(html, /and \d+ more like it/);
});

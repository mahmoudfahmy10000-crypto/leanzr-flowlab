/**
 * Money beside output. Each candidate line has to show what it makes in a shift next to what it
 * costs in a month, in the reader's own digits, and a dash where the input was never recorded.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CostingSettings, FlowProject, OperatingParameters, Scenario, Task, Workstation } from '../types/flowlab.ts';
import { calculateLineMetrics } from '../utils/engineering-math.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { ScenarioCompare } from './ScenarioCompare.tsx';
import { OptimizerModal } from './OptimizerModal.tsx';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 360, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 1,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0,
};
const stations: Workstation[] = [{ id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1 }];
const tasks: Task[] = [{
  id: 'a', code: 'OP-010', name: 'تجميع', duration: 10, category: 'VA',
  predecessors: [], assignedStationId: 's1', ergonomics: 'low',
}];
const costing: CostingSettings = {
  labourRatePerHour: 60, overheadPercent: 0, materialPerUnit: 0, paidHoursPerShift: 8,
  shiftsPerDay: 1, workingDaysPerMonth: 26, currency: 'EGP',
};
const scenario: Scenario = {
  id: 'sc1', name: 'خط أسرع', description: '', createdAt: '2026-12-09T00:00:00.000Z',
  stations, tasks: [{ ...tasks[0], duration: 8 }], operatingParams: params,
};
const project = (overrides: Partial<FlowProject> = {}): FlowProject => ({
  id: 'p1', name: 'Economics fixture', partNumber: 'P1', plantLocation: 'Test',
  lastModified: '2026-12-09T00:00:00.000Z', operatingParams: params, stations, tasks,
  scenarios: [scenario], ...overrides,
});
const noop = () => {};

const renderCompare = (fixture: FlowProject, locale: 'ar' | 'en') => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: locale,
    children: React.createElement(ScenarioCompare, {
      project: fixture,
      currentMetrics: calculateLineMetrics(fixture.stations, fixture.tasks, fixture.operatingParams),
      onActivateScenario: noop, onCreateScenario: noop, onDeleteScenario: noop,
    }),
  }),
);

test('the Arabic comparison shows output a shift and cost a month in Arabic-Indic digits', () => {
  const html = renderCompare(project({ costing }), 'ar');
  assert.match(html, /التكلفة في الشهر مقابل الإنتاج في الوردية/);
  // 306 pieces a shift after 85% OEE, and 60 × 1 person × 8 paid hours × 26 working days a month.
  assert.match(html, /٣٠٦/, 'output a shift in Arabic digits');
  assert.match(html, /١٢٬٤٨٠|١٢٤٨٠/, 'monthly labour in Arabic digits');
  assert.doesNotMatch(html, />306</);
  assert.doesNotMatch(html, />12480</);
});

test('with no labour rate the cost column is a dash and the screen says what to enter', () => {
  const html = renderCompare(project(), 'ar');
  assert.match(html, /—/, 'a missing figure is a dash, never a zero');
  assert.doesNotMatch(html, /0٫00 ج\.م/, 'no invented cost');
  assert.match(html, /اكتب أجر الساعة في تاب الفلوس/);
});

test('the optimizer candidate table carries the same two figures in Arabic', () => {
  const html = renderToStaticMarkup(
    React.createElement(I18nProvider, {
      initialLocale: 'ar',
      children: React.createElement(OptimizerModal, {
        isOpen: true, onClose: noop, tasks, stations, params,
        currentMetrics: calculateLineMetrics(stations, tasks, params),
        onApplyOptimization: () => true, onSaveAsScenario: () => true,
        initialAlgorithm: 'robust' as never, costing,
      }),
    }),
  );
  assert.match(html, /الإنتاج في الوردية/);
  assert.match(html, /التكلفة في الشهر/);
  assert.doesNotMatch(html, /Output a shift/);
});

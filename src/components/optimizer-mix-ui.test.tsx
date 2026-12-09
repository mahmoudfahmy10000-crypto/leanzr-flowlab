/**
 * The optimizer dialog on a mixed line: the per-model evidence and the weighted row are on the
 * screen, in the reader's language, and the weighted row is the one the target is judged on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OperatingParameters, ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { calculateLineMetrics } from '../utils/engineering-math.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { OptimizerModal } from './OptimizerModal.tsx';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
};
const stations: Workstation[] = [
  { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
];
const models: ProductModel[] = [
  { id: 'mA', name: 'موديل أ', mixPercent: 50 },
  { id: 'mB', name: 'موديل ب', mixPercent: 50 },
];
const tasks: Task[] = [
  { id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate', modelTimes: { mA: 100, mB: 10 } },
  { id: 't-2', code: 'OP-020', name: 'لحام', duration: 10, category: 'VA', predecessors: [], assignedStationId: 'st-2', ergonomics: 'moderate', modelTimes: { mA: 10, mB: 100 } },
];

const render = (locale: 'ar' | 'en') => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: locale,
    children: React.createElement(OptimizerModal, {
      isOpen: true,
      onClose: () => {},
      tasks,
      stations,
      params,
      models,
      stationPeople: {},
      currentMetrics: calculateLineMetrics(stations, tasks, params),
      onApplyOptimization: () => true,
      onSaveAsScenario: () => true,
    }),
  }),
);

test('the dialog shows each model and the weighted row it is judged on', () => {
  const html = render('en');
  assert.match(html, /Balanced on the average unit across the model mix/);
  assert.match(html, /موديل أ/);
  assert.match(html, /موديل ب/);
  assert.match(html, /Weighted average/);
  assert.match(html, /Meets target/);
  assert.match(html, /100\.0s/);
  assert.match(html, /55\.0s/);
});

test('the Arabic dialog says the same thing in Arabic', () => {
  const html = render('ar');
  assert.match(html, /الموازنة على الوحدة المتوسطة/);
  assert.match(html, /المتوسط المرجّح/);
  assert.match(html, /مطابق للهدف/);
  assert.doesNotMatch(html, /Weighted average/);
});

test('a line with no recorded models does not show a mix panel at all', () => {
  const html = renderToStaticMarkup(
    React.createElement(I18nProvider, {
      initialLocale: 'en',
      children: React.createElement(OptimizerModal, {
        isOpen: true, onClose: () => {}, tasks, stations, params,
        currentMetrics: calculateLineMetrics(stations, tasks, params),
        onApplyOptimization: () => true, onSaveAsScenario: () => true,
      }),
    }),
  );
  assert.doesNotMatch(html, /Balanced on the average unit across the model mix/);
});

/**
 * The optimizer dialog has to speak one language at a time. Its section labels and its own
 * proposal sentence were hardcoded English inside an otherwise Arabic screen.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { calculateLineMetrics } from '../utils/engineering-math.ts';
import { runRPWOptimization } from '../utils/line-balancing-optimizer.ts';
import { I18nProvider, setActiveLocale } from '../i18n/index.tsx';
import { OptimizerModal } from './OptimizerModal.tsx';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
};

const stations: Workstation[] = [
  { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
];

const tasks: Task[] = [
  { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
  { id: 't-2', code: 'OP-020', name: 'لحام', duration: 50, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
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
      currentMetrics: calculateLineMetrics(stations, tasks, params),
      onApplyOptimization: () => true,
      onSaveAsScenario: () => true,
    }),
  }),
);

test('the Arabic dialog has no English labels left in it', () => {
  const html = render('ar');
  for (const label of ['Select Balancing Algorithm', 'Target Cycle Time Limit', 'Customer Takt', 'Target CT with Buffer', 'Optimization Impact Comparison']) {
    assert.doesNotMatch(html, new RegExp(label), `untranslated label: ${label}`);
  }
  assert.match(html, /اختار طريقة الموازنة/);
  assert.match(html, /حد زمن الدورة المستهدف/);
  assert.match(html, /تاكت العميل/);
  assert.match(html, /الزمن المستهدف مع الاحتياطي/);
});

test('the English dialog still shows the English labels', () => {
  const html = render('en');
  assert.match(html, /Select Balancing Algorithm/);
  assert.match(html, /Target Cycle Time Limit/);
  assert.match(html, /Customer Takt \(/);
});

test('the proposal sentence is translated, not glued English', () => {  const metrics = calculateLineMetrics(stations, tasks, params);
  const result = runRPWOptimization(tasks, metrics.taktTimeSeconds, stations);
  setActiveLocale('ar');
  try {
    const arabic = runRPWOptimization(tasks, metrics.taktTimeSeconds, stations).summary;
    assert.match(arabic, /مقترح/, `summary should be Arabic: ${arabic}`);
    assert.doesNotMatch(arabic, /proposal:/, `no English template left: ${arabic}`);
  } finally {
    setActiveLocale('en');
  }
  assert.match(result.summary, /proposal:/, 'English stays the source language');
});

test('a precedence complaint is Arabic in Arabic, English in English', () => {
  const reversedStations: Workstation[] = [
    { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
    { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
  ];
  const reversed: Task[] = [
    { ...tasks[0], assignedStationId: 'st-2' },
    { ...tasks[1], assignedStationId: 'st-1' },
  ];
  const english = calculateLineMetrics(reversedStations, reversed, params).assessment.reasons.map((reason) => reason.message).join(' | ');
  assert.match(english, /Sequence violation/, 'English stays the source language');
  setActiveLocale('ar');
  try {
    const arabic = calculateLineMetrics(reversedStations, reversed, params).assessment.reasons.map((reason) => reason.message).join(' | ');
    assert.doesNotMatch(arabic, /Sequence violation/, `the dialog would show English inside an Arabic screen: ${arabic}`);
    assert.match(arabic, /تسلسل غلط/);
  } finally {
    setActiveLocale('en');
  }
});

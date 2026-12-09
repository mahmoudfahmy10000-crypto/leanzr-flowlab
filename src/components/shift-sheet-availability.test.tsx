/**
 * The sheet the supervisor carries has to say that its capacity is after availability, and what the
 * availability cost, so nobody reads the nominal figure as the promise.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProject } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { ShiftSheet } from '../report/ShiftSheet.tsx';

const project: FlowProject = {
  id: 'p1', name: 'خط الوردية', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  stations: [{ id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1 }],
  tasks: [], scenarios: [],
};

const render = (props: Record<string, unknown>) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: 'ar',
    children: React.createElement(ShiftSheet, {
      project, rows: [], takt: null, outputPerShift: 165, ...props,
    } as never),
  }),
);

test('the sheet states the capacity is after availability, and the nominal figure it came from', () => {
  const html = render({ nominalOutput: 178, availabilityPercent: 92.68, availabilityExcluded: ['ST-02'] });
  assert.match(html, /القدرة بعد غياب النهاردة وبعد الجاهزية/);
  assert.match(html, /١٦٥/);
  assert.match(html, /اسمي ١٧٨ بجاهزية ٩٢٫٧%/);
  assert.match(html, /ST-02/, 'the station with no breakdown figures is named on the sheet');
});

test('with no breakdown figures the sheet says only what it knows', () => {
  const html = render({});
  assert.match(html, /القدرة بعد غياب النهاردة:/);
  assert.doesNotMatch(html, /الجاهزية/);
});

test('the absence sentence quotes the same promise the plan cards show', async () => {
  const { absenceSentence } = await import('./AbsencePanel.tsx');
  const { absencePlan } = await import('../utils/evaluate.ts');
  const line = {
    ...project,
    stations: [
      { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1 },
      { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1 },
    ],
    tasks: [
      { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA' as const, predecessors: [], assignedStationId: 's1', ergonomics: 'low' as const },
      { id: 'b', code: 'OP-020', name: 'تغليف', duration: 20, category: 'VA' as const, predecessors: ['a'], assignedStationId: 's2', ergonomics: 'low' as const },
    ],
    workers: [
      { id: 'w1', name: 'أحمد', stationLevels: { s1: 'lvl' } },
      { id: 'w2', name: 'منى', stationLevels: { s2: 'lvl' } },
    ],
    stationWorkers: { s1: ['w1'], s2: ['w2'] },
    skillLevels: [{ id: 'lvl', name: 'قياسي', factor: 1 }],
    absentWorkerIds: ['w1'],
  };
  // Nobody absent, so the sentence quotes the shift's capacity and nothing else moves it.
  const plan = absencePlan(line as unknown as Parameters<typeof absencePlan>[0], []).plan;
  const plain = absenceSentence(plan, (key: string, params: Record<string, string | number> = {}) =>
    key.replace(/\{(\w+)\}/g, (_m, name: string) => String(params[name] ?? '')), (value: number | null | undefined) => String(Math.floor(value ?? 0)));
  const discounted = absenceSentence(plan, (key: string, params: Record<string, string | number> = {}) =>
    key.replace(/\{(\w+)\}/g, (_m, name: string) => String(params[name] ?? '')), (value: number | null | undefined) => String(Math.floor(value ?? 0)), 0.5);
  const numberIn = (text: string) => Number((text.match(/(\d+) units/) ?? [])[1] ?? NaN);
  const plainUnits = numberIn(plain);
  const discountedUnits = numberIn(discounted);
  assert.ok(Number.isFinite(plainUnits) && plainUnits > 0, `the sentence quotes the shift capacity: ${plain}`);
  assert.equal(discountedUnits, Math.floor(plainUnits * 0.5), 'and after availability it quotes the promise, not the nominal figure');
});

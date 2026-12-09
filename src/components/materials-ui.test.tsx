/**
 * The materials screen has to answer two things in Arabic: what the shift consumes, and how much
 * work in progress the line is allowed to hold. Anything the plant has not recorded is a dash with
 * its name, so nobody reads a total as complete when it is not.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProject, Task, Workstation } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { MaterialsPanel } from './MaterialsPanel.tsx';

const stations: Workstation[] = [
  { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1, bufferLimit: 50, containerSize: 10 },
  { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1 },
];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low', materialPerUnit: 2 },
  { id: 'b', code: 'OP-020', name: 'تغليف', duration: 20, category: 'VA', predecessors: ['a'], assignedStationId: 's2', ergonomics: 'low' },
];

const project: FlowProject = {
  id: 'p1', name: 'خط الخامات', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    shiftLengthsMinutes: [480], plannedDowntimeMinutesPerShift: 60, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  shiftPlan: [{ id: 'sh1', name: 'صباحي', startMinute: 480, lengthMinutes: 480 }],
  activeShiftId: 'sh1',
  stations, tasks, scenarios: [],
};

const render = (fixture: FlowProject) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: 'ar',
    children: React.createElement(MaterialsPanel, { project: fixture, readOnly: false, onChange: () => {} }),
  }),
);

test('the shift requirement is measured on the shift plan, in Arabic', () => {
  const html = render(project);
  assert.match(html, /الخامات اللي الوردية محتاجاها/);
  assert.match(html, /صباحي/);
  // 420 minutes at the 30-second bottleneck is 840 pieces, times two units of material on the first step.
  assert.match(html, /٨٤٠/);
  assert.match(html, /١٬٦٨٠/);
});

test('a step with no material is named instead of counted as zero', () => {
  const html = render(project);
  assert.match(html, /مفيش لها خامات متسجلة/);
  assert.match(html, /OP-020/);
});

test('the buffers are shown as limits and kanban cards', () => {
  const html = render(project);
  assert.match(html, /البوافر والكانبان بين المحطات/);
  assert.match(html, /حد البافر/);
  assert.match(html, /كروت الكانبان/);
  assert.match(html, /٥/, 'fifty pieces in tens is five cards');
});

test('with no shift recorded the pieces of a shift are unknown, not guessed', () => {
  const html = render({ ...project, shiftPlan: [], activeShiftId: undefined });
  assert.match(html, /مفيش ورديات متسجلة/);
  assert.doesNotMatch(html, /١٬٦٨٠/);
});

test('an imported shift row is refused in Arabic, by its line number', async () => {
  const { parseShiftResults } = await import('../utils/shift-import.ts');
  const arabic = (key: string, params: Record<string, string | number> = {}) =>
    key.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name] ?? ''));
  const result = parseShiftResults(
    ['Date,Shift,Made', '2026-12-09,صباحي,200', '2026-02-30,صباحي,10'].join('\r\n'),
    [{ id: 'sh1', name: 'صباحي', startMinute: 480, lengthMinutes: 480 }],
    arabic,
  );
  assert.equal(result.rows.length, 0);
  assert.match(result.errors[0], /Row 3: the date "2026-02-30"/);
});

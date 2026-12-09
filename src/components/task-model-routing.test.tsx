/**
 * A step that only one part number goes through: the task editor has to be able to say so, and
 * the saved task has to carry it, otherwise per-model routing exists only in the engine.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ProductModel, Task, Workstation } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { TaskModal, buildTaskCandidate } from './TaskModal.tsx';

const models: ProductModel[] = [
  { id: 'mA', name: 'موديل أ', mixPercent: 70 },
  { id: 'mB', name: 'موديل ب', mixPercent: 30 },
];
const stations: Workstation[] = [{ id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 }];
const task: Task = {
  id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [],
  assignedStationId: 'st-1', ergonomics: 'moderate', modelIds: ['mA'],
};

const render = (locale: 'ar' | 'en', withTask: Task | null = task) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: locale,
    children: React.createElement(TaskModal, {
      isOpen: true, onClose: () => {}, task: withTask, stations, allTasks: [], models,
      onSaveTask: () => true,
    }),
  }),
);

test('the editor shows which models the step runs in, ticked from the recorded route', () => {
  const html = render('en');
  assert.match(html, /Runs in/);
  const boxes = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map((match) => match[0]);
  // The pinned-to-station box is rendered before the routing row, so the route boxes are last.
  const routeBoxes = boxes.slice(-2);
  assert.equal(boxes.length, 3, 'one pinned box and one box per model');
  assert.match(routeBoxes[0], /checked/, 'the recorded model is ticked');
  assert.doesNotMatch(routeBoxes[1], /checked/, 'the other model is not ticked');
});

test('a step with no recorded route is ticked for every model', () => {
  const html = render('en', { ...task, modelIds: undefined });
  const boxes = [...html.matchAll(/<input[^>]*type="checkbox"[^>]*>/g)].map((match) => match[0]).slice(-2);
  assert.equal(boxes.filter((box) => /checked/.test(box)).length, 2);
});

test('the routing row is not offered on a single-model line', () => {
  const html = renderToStaticMarkup(
    React.createElement(I18nProvider, {
      initialLocale: 'en',
      children: React.createElement(TaskModal, {
        isOpen: true, onClose: () => {}, task, stations, allTasks: [],
        models: [models[0]], onSaveTask: () => true,
      }),
    }),
  );
  assert.doesNotMatch(html, /Runs in/);
});

test('a partial route is saved, and a full route is saved as no route at all', () => {
  const partial = buildTaskCandidate(task, { ...task, modelIds: ['mA'] }, []);
  assert.deepEqual(partial.modelIds, ['mA']);
  const full = buildTaskCandidate(task, { ...task, modelIds: undefined }, []);
  assert.equal(full.modelIds, undefined);
});

test('the Arabic editor names the routing row', () => {
  assert.match(render('ar'), /بيتنفذ في/);
});

/**
 * The Changeover tab reads its inputs from the project, so reopening the line shows what the
 * engineer typed instead of the built-in guesses.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FlowProject } from '../types/flowlab.ts';
import { withDefaults } from '../utils/project-defaults.ts';
import { ChangeoverPanel } from './ChangeoverPanel.tsx';

const project = (overrides: Partial<FlowProject> = {}): FlowProject => withDefaults({
  id: 'p1',
  name: 'خط التجميع',
  partNumber: 'P-1',
  plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 300, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 40, oeeTargetPercent: 85, targetBufferPercent: 5,
  },
  stations: [
    { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2 },
    { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1, fixed: true },
  ],
  tasks: [
    { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't-2', code: 'OP-020', name: 'لحام', duration: 60, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
  ],
  models: [
    { id: 'm1', name: 'موديل أ', mixPercent: 60 },
    { id: 'm2', name: 'موديل ب', mixPercent: 40 },
  ],
  scenarios: [],
  ...overrides,
});

const render = (target: FlowProject, readOnly = false) =>
  renderToStaticMarkup(React.createElement(ChangeoverPanel, { project: target, taktSeconds: 90, readOnly, onChange: () => {} }));

test('the tab shows the values saved on the line, not the built-in guesses', () => {
  const html = render(project({
    changeover: {
      fromModelName: 'غسالة ٧ كيلو',
      toModelName: 'غسالة ٩ كيلو',
      fromOperators: 34,
      toOperators: 21,
      breakStartsAtMinute: 240,
      pitCrewLeadStations: 4,
      smedStations: [{ stationId: 'st-2', internalSetupSec: 90, externalSetupSec: 150 }],
    },
  }));
  assert.match(html, /value="غسالة ٧ كيلو"/);
  assert.match(html, /value="غسالة ٩ كيلو"/);
  assert.match(html, /value="34"/);
  assert.match(html, /value="21"/);
  assert.match(html, /value="240"/);
  assert.match(html, /value="4"/);
  assert.match(html, /value="90"/, 'the quick-swap pause that was saved');
  assert.match(html, /value="150"/, 'and its external prep');
  assert.doesNotMatch(html, /value="موديل أ"/, 'the guessed name is gone once the line has its own');
});

test('a line that has never saved a changeover still opens, with the defaults in the fields', () => {
  const html = render(project());
  assert.match(html, /value="موديل أ"/);
  assert.match(html, /value="موديل ب"/);
  assert.match(html, /value="180"/, 'the default break');
  assert.match(html, /value="3"/, 'the default pit-crew lead');
});

test('a viewer sees the same numbers but cannot type into them', () => {
  const html = render(project({ changeover: {
    fromModelName: 'أ', toModelName: 'ب', fromOperators: 2, toOperators: 1,
    breakStartsAtMinute: 200, pitCrewLeadStations: 2, smedStations: [],
  } }), true);
  assert.match(html, /value="200"/);
  assert.match(html, /disabled=""/, 'the inputs are disabled for a read-only member');
});

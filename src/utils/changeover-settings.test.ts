import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject } from '../types/flowlab.ts';
import { withDefaults } from './project-defaults.ts';
import { validateProject } from './project-validation.ts';
import { CHANGEOVER_DEFAULTS, changeoverOf, defaultChangeover, pruneChangeover } from './changeover-settings.ts';
import { buildChangeoverPlan } from './changeover-engine.ts';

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
    { id: 'st-3', code: 'ST-03', name: 'تجميع', operatorCount: 1 },
  ],
  tasks: [
    { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't-2', code: 'OP-020', name: 'لحام', duration: 60, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
    { id: 't-3', code: 'OP-030', name: 'تجميع', duration: 50, category: 'VA', predecessors: ['t-2'], assignedStationId: 'st-3', ergonomics: 'moderate' },
  ],
  models: [
    { id: 'm1', name: 'موديل أ', mixPercent: 60, changeoverMinutes: 30 },
    { id: 'm2', name: 'موديل ب', mixPercent: 40, changeoverMinutes: 45 },
  ],
  workBlocks: [{ id: 'wb-1', parentTaskIds: ['t-3'], mode: 'pinned', fixedStationId: 'st-3' }],
  scenarios: [],
  ...overrides,
});

const saved = () => ({
  fromModelName: 'موديل أ',
  toModelName: 'موديل ب',
  fromOperators: 4,
  toOperators: 2,
  breakStartsAtMinute: 240,
  pitCrewLeadStations: 4,
  smedStations: [
    { stationId: 'st-2', internalSetupSec: 90, externalSetupSec: 150, fixtureNote: 'فيكتشر اللحام' },
    { stationId: 'st-3', internalSetupSec: 60, externalSetupSec: 120 },
  ],
});

test('a line that never saved a changeover opens with what its own stations imply', () => {
  const defaults = defaultChangeover(project());
  assert.equal(defaults.fromModelName, 'موديل أ');
  assert.equal(defaults.toModelName, 'موديل ب');
  assert.equal(defaults.fromOperators, 4, 'the people already on the line');
  assert.equal(defaults.toOperators, 2, 'half of them, as the tab always proposed');
  assert.equal(defaults.breakStartsAtMinute, CHANGEOVER_DEFAULTS.breakStartsAtMinute);
  assert.equal(defaults.pitCrewLeadStations, CHANGEOVER_DEFAULTS.pitCrewLeadStations);
  assert.deepEqual(defaults.smedStations.map((entry) => entry.stationId), ['st-2', 'st-3'], 'the fixed station and the pinned one');
});

test('a project saved before the changeover existed still opens, with defaults and a clean validation', () => {
  const old = project();
  assert.equal(old.changeover, undefined);
  assert.deepEqual(validateProject(old).issues, []);
  assert.deepEqual(changeoverOf(old), defaultChangeover(old));
});

test('the settings that were saved are the settings that come back', () => {
  const withChangeover = project({ changeover: saved() });
  assert.deepEqual(changeoverOf(withChangeover), saved());
  assert.deepEqual(validateProject(withChangeover).issues, []);
});

test('saving and reopening the line reproduces the same changeover plan, number for number', () => {
  const before = project({ changeover: saved() });
  const reopened = validateProject(JSON.parse(JSON.stringify(before)));
  assert.equal(reopened.valid, true);
  if (!reopened.valid) return;
  const after = reopened.value;

  assert.deepEqual(changeoverOf(after), saved(), 'every typed value survived the round trip');
  const planOf = (target: FlowProject) => buildChangeoverPlan({
    ...changeoverOf(target),
    stations: target.stations,
    taktSeconds: 90,
    unitValue: 100,
  });
  assert.deepEqual(planOf(after), planOf(before), 'so the tab shows the same lost units, minutes and money');
  assert.equal(planOf(after).recommendedLastUnitMinute, planOf(before).recommendedLastUnitMinute);
});

test('a quick-swap station that the line no longer has is dropped instead of haunting the changeover', () => {
  const line = project();
  const pruned = pruneChangeover({
    ...saved(),
    smedStations: [
      { stationId: 'st-2', internalSetupSec: 90, externalSetupSec: 150 },
      { stationId: 'st-9', internalSetupSec: 30, externalSetupSec: 30 },
      { stationId: 'st-2', internalSetupSec: 45, externalSetupSec: 60 },
    ],
  }, line);
  assert.deepEqual(pruned.smedStations.map((entry) => entry.stationId), ['st-2']);
  assert.equal(pruned.smedStations[0].internalSetupSec, 90, 'the first entry for a station wins');
});

test('numbers that arrive out of range are pulled back to something the engine can use', () => {
  const pruned = pruneChangeover({
    fromModelName: 'أ', toModelName: 'ب',
    fromOperators: Number.NaN, toOperators: 0,
    breakStartsAtMinute: -5, pitCrewLeadStations: 0.4,
    smedStations: [{ stationId: 'st-1', internalSetupSec: Number.NaN, externalSetupSec: -20 }],
  }, project());
  assert.equal(pruned.fromOperators, 1);
  assert.equal(pruned.toOperators, 1);
  assert.equal(pruned.breakStartsAtMinute, 10);
  assert.equal(pruned.pitCrewLeadStations, 1);
  assert.equal(pruned.smedStations[0].internalSetupSec, 0);
  assert.equal(pruned.smedStations[0].externalSetupSec, 0);
});

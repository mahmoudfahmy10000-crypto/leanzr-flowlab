/**
 * The crew-size what-if: take a person off the line and say who holds every card afterwards, what
 * each station takes, and what the shift still makes. The numbers come from the same engine the
 * morning screen uses, so a planner cannot see one figure here and another on the line board.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject } from '../types/flowlab.ts';
import { withDefaults } from './project-defaults.ts';
import { crewWhatIf } from './crew-what-if.ts';

const line = (): FlowProject => withDefaults({
  id: 'p-crew', name: 'خط سخانات', partNumber: 'WH-80', plantLocation: 'المصنع',
  lastModified: '2026-12-19T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 210, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 40, oeeTargetPercent: 85, targetBufferPercent: 5,
  },
  stations: [
    { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
    { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
    { id: 'st-3', code: 'ST-03', name: 'تجميع', operatorCount: 1 },
  ],
  tasks: [
    { id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't-2', code: 'OP-020', name: 'لحام', duration: 110, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
    { id: 't-3', code: 'OP-030', name: 'تجميع', duration: 90, category: 'VA', predecessors: ['t-2'], assignedStationId: 'st-3', ergonomics: 'low' },
  ],
  models: [],
  scenarios: [],
  skillLevels: [
    { id: 'beginner', name: 'مبتدئ', factor: 1.3 },
    { id: 'intermediate', name: 'متوسط', factor: 1 },
    { id: 'expert', name: 'خبير', factor: 0.85 },
  ],
  workers: [
    { id: 'w1', name: 'أحمد', stationLevels: { 'st-1': 'expert', 'st-2': 'intermediate', 'st-3': 'intermediate' } },
    { id: 'w2', name: 'سيد', stationLevels: { 'st-1': 'intermediate', 'st-2': 'expert', 'st-3': 'intermediate' } },
    { id: 'w3', name: 'هدى', stationLevels: { 'st-1': 'intermediate', 'st-2': 'intermediate', 'st-3': 'expert' } },
    { id: 'w4', name: 'نهى', stationLevels: { 'st-1': 'intermediate', 'st-2': 'intermediate', 'st-3': 'expert' } },
  ],
  stationWorkers: { 'st-1': ['w1'], 'st-2': ['w2'], 'st-3': ['w3', 'w4'] },
});

test('taking one person off names every card holder and what each station takes', () => {
  const what = crewWhatIf(line(), { removeWorkerIds: ['w4'] });
  assert.equal(what.fromWorkers, 4);
  assert.equal(what.toWorkers, 3);
  assert.equal(what.cards.length, 3, 'every step is reported, none dropped');
  for (const card of what.cards) {
    assert.ok(card.stationCode, `card ${card.code} still sits on a station`);
    assert.ok(card.holders.length > 0, `card ${card.code} still has a holder`);
  }
  const assembly = what.after.stations.find((station) => station.code === 'ST-03');
  assert.ok(assembly && assembly.workers.length >= 1, 'the station that lost a person keeps the other');
  assert.equal(assembly?.unmanned, false);
});

test('removing the only person on a station moves somebody in, and the output never rises', () => {
  const what = crewWhatIf(line(), { removeWorkerIds: ['w2'] });
  assert.equal(what.moves.length, 1, 'one person is moved to cover the empty station');
  assert.equal(what.moves[0].toCode, 'ST-02');
  assert.equal(what.moves[0].fromCode, 'ST-03', 'the station with two people gives one up');
  assert.equal(what.lineDown, false);
  assert.ok(what.after.capacityPerShift !== null);
  assert.ok(
    (what.after.capacityPerShift ?? 0) <= (what.before.capacityPerShift ?? 0),
    'losing a person never makes the line faster',
  );
  assert.ok((what.difference.units ?? 0) <= 0, 'the difference from the plan is a loss or zero');
});

test('a headcount the planner picks removes the person whose absence costs least', () => {
  const what = crewWhatIf(line(), { targetWorkers: 3 });
  assert.equal(what.removed.length, 1);
  assert.equal(what.toWorkers, 3);
  assert.ok(['هدى', 'نهى'].includes(what.removed[0].name),
    'the person taken off is one of the two on the station that can spare one');
  assert.ok((what.after.capacityPerShift ?? 0) <= (what.before.capacityPerShift ?? 0));
});

test('when the last person on a station cannot be replaced the plan says the line stops and by how much', () => {
  const thin: FlowProject = {
    ...line(),
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1, capabilities: ['press'] },
      { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1, capabilities: ['welder'] },
      { id: 'st-3', code: 'ST-03', name: 'تجميع', operatorCount: 1, capabilities: ['bench'] },
    ],
    tasks: [
      { id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate', toolsAndFixtures: ['press'] },
      { id: 't-2', code: 'OP-020', name: 'لحام', duration: 110, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high', toolsAndFixtures: ['welder'] },
      { id: 't-3', code: 'OP-030', name: 'تجميع', duration: 90, category: 'VA', predecessors: ['t-2'], assignedStationId: 'st-3', ergonomics: 'low', toolsAndFixtures: ['bench'] },
    ],
    workers: [
      { id: 'w1', name: 'أحمد', stationLevels: { 'st-1': 'expert' } },
      { id: 'w2', name: 'سيد', stationLevels: { 'st-2': 'expert' } },
      { id: 'w3', name: 'هدى', stationLevels: { 'st-3': 'expert' } },
    ],
    stationWorkers: { 'st-1': ['w1'], 'st-2': ['w2'], 'st-3': ['w3'] },
  };
  const what = crewWhatIf(thin, { removeWorkerIds: ['w2'] });
  assert.ok((what.before.capacityPerShift ?? 0) > 0, 'the line runs before the change');
  assert.equal(what.lineDown, true);
  assert.equal(what.after.capacityPerShift, 0);
  assert.equal(what.difference.units, -(what.before.capacityPerShift ?? 0), 'the whole shift is lost');
  assert.ok(what.cards.some((card) => card.holders.length === 0), 'the card nobody holds is still listed');
});

/**
 * The morning banner has to describe the station that is actually short. Marking one of two
 * people off a staffed station used to print "ST-01 has nobody ... 288 units instead of 288":
 * the station still had somebody and the line lost nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject } from '../types/flowlab.ts';
import { withDefaults } from '../utils/project-defaults.ts';
import { absencePlan } from '../utils/evaluate.ts';
import { ar } from '../i18n/messages.ts';
import { absenceSentence } from './AbsencePanel.tsx';

const fill = (text: string, params?: Record<string, string | number>) =>
  params ? text.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match)) : text;

const t = (key: string, params?: Record<string, string | number>) => fill(key, params);
const tAr = (key: string, params?: Record<string, string | number>) => fill(ar[key] ?? key, params);

const project = (overrides: Partial<FlowProject> = {}): FlowProject => withDefaults({
  id: 'p1',
  name: 'خط',
  partNumber: 'P-1',
  plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
  },
  stations: [
    { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2 },
    { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
  ],
  tasks: [
    { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't-2', code: 'OP-020', name: 'لحام', duration: 100, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
  ],
  skillLevels: [{ id: 'std', name: 'Standard', factor: 1 }],
  workers: [
    { id: 'w1', name: 'أحمد', stationLevels: { 'st-1': 'std' } },
    { id: 'w2', name: 'محمد', stationLevels: { 'st-1': 'std' } },
    { id: 'w3', name: 'سارة', stationLevels: { 'st-2': 'std' } },
  ],
  stationWorkers: { 'st-1': ['w1', 'w2'], 'st-2': ['w3'] },
  models: [],
  scenarios: [],
  ...overrides,
});

test('one of two people off a station that still holds takt is covered by the person standing there', () => {
  const result = absencePlan(project(), ['w1']);
  const entry = result.plan.changes[0].uncovered[0];
  assert.equal(entry, undefined, 'the station is covered, so nothing is left uncovered');
  assert.equal(result.plan.changes[0].coveredByExisting, true, 'the person left on ST-01 still holds takt');
  assert.equal(result.planUnitsPerShift, 288, 'planned output');
  assert.equal(result.nowUnitsPerShift, 288, 'and nothing was lost');

  const sentence = absenceSentence(result.plan, t);
  assert.doesNotMatch(sentence, /has nobody/, 'the station is still staffed');
  assert.doesNotMatch(sentence, /288 units instead of 288/, 'a comparison of equal numbers says nothing');
  assert.match(sentence, /ST-01 is covered by the people already standing there/);
  assert.match(sentence, /makes 288 units today/);
});

test('the same banner in Arabic names the station and claims no loss', () => {
  const sentence = absenceSentence(absencePlan(project(), ['w1']).plan, tAr);
  assert.match(sentence, /ST-01/);
  assert.match(sentence, /مغطاة باللي واقف عليها/);
  assert.doesNotMatch(sentence, /مفيهاش حد/, 'the station still has somebody on it');
  assert.doesNotMatch(sentence, /[a-z]{4,}/i, `no English left in the Arabic sentence: ${sentence}`);
});

test('a station nobody is left on hands its steps to the neighbouring station', () => {
  const result = absencePlan(project(), ['w1', 'w2']);
  const sentence = absenceSentence(result.plan, t);
  assert.equal(result.plan.changes[0].down, false, 'the neighbour took the work, so the station is not down');
  assert.match(sentence, /the steps of ST-01 go to ST-02/);
  assert.match(sentence, /The line makes \d+ units instead of 288/);
});

test('a station that cannot be covered at all is reported down with the units it costs', () => {
  const blocked = project({
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2, capabilities: ['press'] },
      { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1, capabilities: ['welder'] },
    ],
    tasks: [
      { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate', toolsAndFixtures: ['press'] },
      { id: 't-2', code: 'OP-020', name: 'لحام', duration: 100, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high', toolsAndFixtures: ['welder'] },
    ],
  });
  const result = absencePlan(blocked, ['w1', 'w2']);
  const sentence = absenceSentence(result.plan, t, undefined, null, result.lineDown);
  assert.equal(result.lineDown, true);
  assert.equal(result.nowUnitsPerShift, 0, 'a stopped line makes nothing');
  assert.ok((result.lostUnits ?? 0) > 0, 'and the units it costs are a number');
  assert.match(sentence, /ST-01 is down: nobody can cover it/);
  assert.match(sentence, /288 units are lost today/);
});

test('a real loss still quotes both numbers', () => {
  const single = project({
    stations: [{ id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2 }],
    tasks: [{ id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' }],
    workers: [
      { id: 'w1', name: 'أحمد', stationLevels: { 'st-1': 'std' } },
      { id: 'w2', name: 'محمد', stationLevels: { 'st-1': 'std' } },
    ],
    stationWorkers: { 'st-1': ['w1', 'w2'] },
  });
  const result = absencePlan(single, ['w1']);
  const sentence = absenceSentence(result.plan, t);
  assert.ok((result.nowUnitsPerShift ?? 0) < (result.planUnitsPerShift ?? 0), 'this line does lose output');
  assert.match(sentence, /ST-01 is one short/);
  assert.match(sentence, /You need a Standard there\./);
  assert.match(sentence, new RegExp(`${Math.floor(result.nowUnitsPerShift ?? 0)} units instead of ${Math.floor(result.planUnitsPerShift ?? 0)}`));
});

test('the sentence names the bottleneck the engine computed, with its cycle and the takt', () => {
  // Two people on a 166s station, takt 264.5s: losing one leaves 166s on one person, which is
  // inside the takt but becomes the line's bottleneck, so output falls while takt still holds.
  const line = project({
    operatingParams: {
      demandUnitsPerPeriod: 200, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
      plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
    },
    stations: [
      { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2 },
      { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 2 },
    ],
    tasks: [
      { id: 't-1', code: 'OP-010', name: 'قص', duration: 166, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
      { id: 't-2', code: 'OP-020', name: 'لحام', duration: 120, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' },
    ],
    workers: [
      { id: 'w1', name: 'أحمد', stationLevels: { 'st-1': 'std' } },
      { id: 'w2', name: 'محمد', stationLevels: { 'st-1': 'std' } },
      { id: 'w3', name: 'سارة', stationLevels: { 'st-2': 'std' } },
      { id: 'w4', name: 'هدى', stationLevels: { 'st-2': 'std' } },
    ],
    stationWorkers: { 'st-1': ['w1', 'w2'], 'st-2': ['w3', 'w4'] },
  });
  const result = absencePlan(line, ['w1']);
  const after = result.plan.after;
  const bottleneck = after.stations.find((station) => station.stationId === after.bottleneckStationId);
  assert.ok(bottleneck, 'the engine names a bottleneck after the absence');
  const sentence = absenceSentence(result.plan, t);
  assert.match(sentence, /ST-01 is one short/);
  // The sentence has to agree with the engine's own after-state, not with a note about the station.
  assert.ok(sentence.includes(bottleneck!.code), `names the computed bottleneck ${bottleneck!.code}: ${sentence}`);
  assert.ok(sentence.includes(String(Math.floor(bottleneck!.effectiveCycle ?? 0))), `quotes its cycle: ${sentence}`);
  assert.ok(sentence.includes(String(Math.floor(after.taktTimeSeconds ?? 0))), `quotes the takt: ${sentence}`);
  if (after.meetsTakt) {
    assert.match(sentence, /inside the takt of/, 'takt is held, and the sentence says so plainly');
  } else {
    assert.match(sentence, /against a takt of/, 'takt is missed, and the sentence does not claim otherwise');
  }
  assert.doesNotMatch(sentence, /The people left there still hold takt/, 'no blanket claim about the station');
});

test('the Arabic sentence carries the numbers in Arabic-Indic digits', () => {
  const result = absencePlan(project(), ['w1']);
  const arabic = (value: number | null | undefined, digits = 0) => (value === null || value === undefined
    ? '—'
    : value.toLocaleString('ar-EG', { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  const sentence = absenceSentence(result.plan, tAr, arabic);
  // Station codes stay Latin by design; every other number must be in the reader's digits.
  const withoutCodes = sentence.replace(/ST-\d+/g, '');
  assert.doesNotMatch(withoutCodes, /[0-9]/, `no Latin digits left outside the station codes: ${sentence}`);
});

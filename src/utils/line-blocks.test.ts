import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLinePlan, buildStationPlan, MAX_STAGES_PER_BLOCK, phaseOf, subjectOf, type LineStage } from './line-blocks.ts';
import type { Worker } from '../types/flowlab.ts';

const stages: LineStage[] = [
  { stage: 1, name: 'Outer Cabinet De-stacking', elements: ['أ', 'ب'] },
  { stage: 2, name: 'Cabinet Fixture Loading', elements: ['ج'] },
  { stage: 3, name: 'Drain Hose Holder Clips', elements: ['د'] },
  { stage: 4, name: 'Motor Assembly to Drum', elements: ['ه'] },
  { stage: 5, name: 'LQC Test Run 1', elements: ['و'] },
  { stage: 6, name: 'Packing Insert Back Cover', elements: ['ز'] },
  { stage: 7, name: 'Packing Assembly Back Cover Screws', elements: ['ح'] },
];

test('consecutive stages on the same subject become one block, and a change of subject starts a new one', () => {
  const plan = buildLinePlan(stages);
  assert.deepEqual(
    plan.blocks.map((block) => [block.subject, block.stageFrom, block.stageTo]),
    [
      ['الكابينة', 1, 2],
      ['الخراطيم', 3, 3],
      ['الموتور', 4, 4],
      ['فحص الجودة', 5, 5],
      ['التغليف', 6, 7],
    ],
  );
  assert.equal(plan.blocks[0].elementCount, 3, 'the block counts the actions it contains');
  assert.equal(plan.blocks[4].stageCount, 2);
});

test('a long run is cut into blocks of at most the cap, so no block swallows half the line', () => {
  const many: LineStage[] = Array.from({ length: 13 }, (_, index) => ({
    stage: index + 1,
    name: `LQC Check ${index + 1}`,
    elements: ['خطوة'],
  }));
  const plan = buildLinePlan(many);
  assert.ok(plan.blocks.every((block) => block.stageCount <= MAX_STAGES_PER_BLOCK));
  assert.equal(plan.blocks.length, Math.ceil(13 / MAX_STAGES_PER_BLOCK));
  assert.equal(plan.blocks.reduce((sum, block) => sum + block.stageCount, 0), 13, 'every stage lands in a block');
});

test('the ordering rules come from the recorded sequence: each block before the next, and the reverse forbidden', () => {
  const plan = buildLinePlan(stages);
  assert.equal(plan.precedence.length, plan.blocks.length - 1);
  assert.equal(plan.precedence[0].block, 1);
  assert.equal(plan.precedence[0].other, 2);
  assert.equal(plan.precedence[0].blockSubject, 'الكابينة');
  assert.equal(plan.forbidden[0].kind, 'not_before');
  assert.equal(plan.forbidden[0].block, 2);
  assert.equal(plan.forbidden[0].other, 1);
  assert.equal(plan.forbidden[0].reason, 'sequence');
  // The cabinet appears once here, so no repeat rule; a repeated subject adds one.
  const repeated = buildLinePlan([...stages, { stage: 8, name: 'Cabinet Re-check', elements: ['ط'] }]);
  assert.ok(repeated.forbidden.some((rule) => rule.reason === 'repeat'));
});

test('every block gets a staff name, and the staff list is the distinct names used', () => {
  const plan = buildLinePlan(stages);
  assert.ok(plan.blocks.every((block) => block.worker.length > 0));
  assert.equal(plan.workers.length, new Set(plan.blocks.map((block) => block.worker)).size);
});

test('the phase of a stage is read from its name', () => {
  assert.equal(phaseOf('LQC Final Check 1'), 'quality');
  assert.equal(phaseOf('Packing Insert Drain Hose'), 'packing');
  assert.equal(phaseOf('Drum Insertion into Cabinet'), 'assembly');
  assert.equal(subjectOf('Nothing matches here'), 'عام');
});

// ── Blocks read from the project itself ──────────────────────────────────────────────────────
const projectStations = [
  { id: 'st-1', code: 'ST-01', name: 'قص الصاج', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'لحام الجسم', operatorCount: 1 },
  { id: 'st-3', code: 'ST-03', name: 'التغليف', operatorCount: 1 },
];
const projectTasks = [
  { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA' as const, predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' as const },
  { id: 't-2', code: 'OP-020', name: 'لحام', duration: 50, category: 'VA' as const, predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'high' as const },
  { id: 't-3', code: 'OP-030', name: 'تغليف', duration: 30, category: 'VA' as const, predecessors: ['t-2'], assignedStationId: 'st-3', ergonomics: 'low' as const },
];
const projectWorkers: Worker[] = [
  { id: 'w1', name: 'أحمد شعبان', stationLevels: { 'st-1': 'expert' } },
  { id: 'w2', name: 'سيد رجب', stationLevels: { 'st-2': 'expert' } },
];
const projectPlaces = { 'st-1': ['w1'], 'st-2': ['w2'], 'st-3': [] };

test('blocks read the project: one per station, with the people actually standing there', () => {
  const plan = buildStationPlan({
    stations: projectStations, tasks: projectTasks, workers: projectWorkers, stationWorkers: projectPlaces,
  });
  assert.deepEqual(plan.blocks.map((block) => block.code), ['ST-01', 'ST-02', 'ST-03']);
  assert.deepEqual(plan.blocks.map((block) => block.workers), [['أحمد شعبان'], ['سيد رجب'], []]);
  assert.equal(plan.totalTasks, 3, 'every step is counted once');
  assert.equal(plan.totalSeconds, 120);
  assert.deepEqual(plan.workers, ['أحمد شعبان', 'سيد رجب'], 'no invented names: only the recorded crew');
  assert.equal(plan.blocks[2].taskCount, 1, 'a station keeps its own steps');
});

test('a step that must follow a step on another station becomes a rule, and the reverse is forbidden', () => {
  const plan = buildStationPlan({
    stations: projectStations, tasks: projectTasks, workers: projectWorkers, stationWorkers: projectPlaces,
  });
  assert.deepEqual(plan.precedence.map((rule) => `${rule.blockCode}->${rule.otherCode}`), ['ST-01->ST-02', 'ST-02->ST-03']);
  assert.deepEqual(plan.forbidden.map((rule) => `${rule.blockCode}->${rule.otherCode}`), ['ST-02->ST-01', 'ST-03->ST-02']);
});

test('a project with no steps produces no blocks to show, rather than an empty table with numbers', () => {
  const plan = buildStationPlan({
    stations: projectStations, tasks: [], workers: projectWorkers, stationWorkers: projectPlaces,
  });
  assert.equal(plan.totalTasks, 0);
  assert.equal(plan.blocks.length, 3, 'the stations are still the line');
});

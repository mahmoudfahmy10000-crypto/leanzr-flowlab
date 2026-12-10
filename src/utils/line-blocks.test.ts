import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLinePlan, MAX_STAGES_PER_BLOCK, phaseOf, subjectOf, type LineStage } from './line-blocks.ts';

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

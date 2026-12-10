import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateFmeaEntry, summarizeFmea } from './fmea.ts';

test('evaluateFmeaEntry computes RPN and flags critical quality gates', () => {
  const crit = evaluateFmeaEntry({
    id: 'f1', stepCode: 'OP-010', stepName: 'Torque bolt',
    failureMode: 'Under-torqued fastener', severity: 9, occurrence: 4, detection: 4,
  });
  assert.equal(crit.rpn, 144);
  assert.equal(crit.riskLevel, 'critical');
  assert.equal(crit.isCriticalGate, true);

  const low = evaluateFmeaEntry({
    id: 'f2', stepCode: 'OP-020', stepName: 'Label box',
    failureMode: 'Slightly crooked sticker', severity: 2, occurrence: 3, detection: 2,
  });
  assert.equal(low.rpn, 12);
  assert.equal(low.riskLevel, 'low');
  assert.equal(low.isCriticalGate, false);
});

test('summarizeFmea sorts descending by RPN and aggregates counts', () => {
  const summary = summarizeFmea([
    { id: '1', stepCode: 'OP-1', stepName: 'A', failureMode: 'Minor', severity: 2, occurrence: 2, detection: 2 },
    { id: '2', stepCode: 'OP-2', stepName: 'B', failureMode: 'Severe', severity: 8, occurrence: 5, detection: 5 },
  ]);
  assert.equal(summary.entries[0].id, '2');
  assert.equal(summary.maxRpn, 200);
  assert.equal(summary.criticalCount, 1);
  assert.equal(summary.averageRpn, 104);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MOST_PRESETS,
  calculateControlledMove,
  calculateGeneralMove,
  calculatePreset,
  calculateToolUse,
} from './most-calculator.ts';

test('calculateGeneralMove computes exact BasicMOST TMU and seconds', () => {
  // A1 B0 G1 A1 B0 P1 A0 => sum=4 => 40 TMU => 1.44s normal
  const res = calculateGeneralMove({ a1: 1, b1: 0, g: 1, a2: 1, b2: 0, p: 1, a3: 0 }, 10);
  assert.equal(res.notation, 'A1 B0 G1 A1 B0 P1 A0');
  assert.equal(res.tmu, 40);
  assert.equal(res.normalSeconds, 1.44);
  assert.equal(res.standardSeconds, 1.58);
});

test('calculateControlledMove and calculateToolUse match TMU * 0.036', () => {
  const ctrl = calculateControlledMove({ a1: 1, b1: 0, g: 1, m: 3, x: 6, i: 1, a2: 0 }, 0);
  assert.equal(ctrl.tmu, 120);
  assert.equal(ctrl.normalSeconds, 4.32);

  const tool = calculateToolUse({ a1: 1, b1: 0, g: 1, a2: 1, b2: 0, p1: 3, toolIndex: 6, a3: 1, b3: 0, p2: 1, a4: 0 }, 15);
  assert.equal(tool.tmu, 140);
  assert.equal(tool.normalSeconds, 5.04);
  assert.equal(tool.standardSeconds, 5.8);
});

test('all MOST presets produce positive standard times', () => {
  assert.ok(MOST_PRESETS.length >= 6);
  for (const preset of MOST_PRESETS) {
    const out = calculatePreset(preset, 12);
    assert.ok(out.tmu > 0 && out.standardSeconds > out.normalSeconds);
  }
});

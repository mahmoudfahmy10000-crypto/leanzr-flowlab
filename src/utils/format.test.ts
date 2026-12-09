import test from 'node:test';
import assert from 'node:assert/strict';
import { LEFT_TO_RIGHT_MARK, signedText } from './format.ts';

const arabic = (value: number, digits = 0) => value.toLocaleString('ar-EG', { minimumFractionDigits: digits, maximumFractionDigits: digits });

test('a minus keeps its place in an Arabic sentence', () => {
  // Without the mark the RTL paragraph puts the sign after the digits, which reads as a positive.
  assert.equal(signedText(-80, arabic), `${LEFT_TO_RIGHT_MARK}-٨٠`);
  assert.equal(signedText(12, arabic), '١٢');
  assert.equal(signedText(0, arabic), '٠');
});

test('a missing difference is a dash, never a zero', () => {
  assert.equal(signedText(null, arabic), '—');
  assert.equal(signedText(undefined, arabic), '—');
  assert.equal(signedText(Number.NaN, arabic), '—');
});

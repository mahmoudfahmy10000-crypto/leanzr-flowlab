import test from 'node:test';
import assert from 'node:assert/strict';
import { LEFT_TO_RIGHT_ISOLATE, POP_DIRECTIONAL_ISOLATE, signedText } from './format.ts';

const arabic = (value: number, digits = 0) => value.toLocaleString('ar-EG', { minimumFractionDigits: digits, maximumFractionDigits: digits });

test('a minus keeps its place in an Arabic sentence', () => {
  // An LTR mark alone was not enough: the Arabic-Indic digits still pulled the sign to their right.
  // The run is isolated so the minus stays where it was written, on the left.
  assert.equal(signedText(-80, arabic), `${LEFT_TO_RIGHT_ISOLATE}-٨٠${POP_DIRECTIONAL_ISOLATE}`);
  assert.equal(signedText(12, arabic), '١٢');
  assert.equal(signedText(0, arabic), '٠');
});

test('a missing difference is a dash, never a zero', () => {
  assert.equal(signedText(null, arabic), '—');
  assert.equal(signedText(undefined, arabic), '—');
  assert.equal(signedText(Number.NaN, arabic), '—');
});

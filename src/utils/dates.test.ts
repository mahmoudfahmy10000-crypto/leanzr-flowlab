import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLongDate, formatShortTime } from './dates.ts';

const day = new Date('2026-12-09T09:30:00.000Z');

test('the morning date speaks the language the screen is in', () => {
  const english = formatLongDate(day, 'en');
  const arabic = formatLongDate(day, 'ar');
  assert.doesNotMatch(english, /[\u0600-\u06FF]/, 'no Arabic left on an English screen');
  assert.match(english, /December/);
  assert.match(english, /9/);
  assert.match(english, /Wednesday/);
  assert.match(arabic, /[\u0600-\u06FF]/, 'and the Arabic screen stays Arabic');
  assert.notEqual(english, arabic);
});

test('the cached-plan time follows the same language', () => {
  assert.doesNotMatch(formatShortTime(day, 'en'), /[\u0600-\u06FF]/);
  assert.match(formatShortTime(day, 'ar'), /[\u0600-\u06FF]/);
});

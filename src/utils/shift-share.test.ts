import test from 'node:test';
import assert from 'node:assert/strict';
import { shiftShareLines, shiftShareText, shiftHasGap, type ShiftShareInput } from './shift-share.ts';
import type { Translate } from '../i18n/index.tsx';

// The real translator is a lookup table; here the key plus its params is enough to see the shape.
const echo: Translate = (key, params) =>
  (params ? key.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match)) : key);

const clean: ShiftShareInput = {
  absentNames: [],
  moves: [],
  beforePerHour: 60,
  afterPerHour: 60,
  lostUnits: 0,
  overtimeMinutes: 0,
  bottleneckCode: 'ST-02',
};

test('a full line still produces a card a supervisor can read', () => {
  const lines = shiftShareLines(clean);
  const keys = lines.map((line) => line.key);
  assert.deepEqual(keys, ['Nobody is absent today.', 'Nobody moves station.', 'Hourly target: {now}', 'No overtime needed.', 'Bottleneck: {station}']);
  assert.equal(shiftHasGap(clean), false);
});

test('the card names who is missing, who moved, and what it will take to catch up', () => {
  const input: ShiftShareInput = {
    absentNames: ['أحمد', 'مصطفى'],
    moves: [{ workerName: 'سيد', fromCode: 'ST-02', toCode: 'ST-04' }],
    beforePerHour: 60,
    afterPerHour: 48,
    lostUnits: 96,
    overtimeMinutes: 12.4,
    bottleneckCode: 'ST-04',
  };
  const lines = shiftShareLines(input);
  assert.deepEqual(lines[0], { key: 'Absent today: {names}', params: { names: 'أحمد، مصطفى' } });
  assert.deepEqual(lines[1], { key: 'Moves: {moves}', params: { moves: 'سيد: ST-02 ← ST-04' } });
  assert.deepEqual(lines[2], { key: 'Hourly target: {now} (was {before})', params: { now: 48, before: 60 } });
  assert.deepEqual(lines[3], { key: 'Units short this shift: {units}', params: { units: 96 } });
  assert.deepEqual(lines[4], { key: 'Overtime needed: {minutes} minutes', params: { minutes: 13 } });
  assert.equal(shiftHasGap(input), true);
});

test('an unknown number is left off the card instead of printed as a zero', () => {
  const lines = shiftShareLines({ ...clean, afterPerHour: null, lostUnits: null, overtimeMinutes: null, bottleneckCode: null });
  const keys = lines.map((line) => line.key);
  assert.equal(keys.some((key) => key.startsWith('Hourly target')), false, 'no target line when there is no target');
  assert.equal(keys.includes('Units short this shift: {units}'), false);
  assert.equal(keys.includes('No overtime needed.'), false, 'silence is not the same as zero overtime');
  assert.equal(shiftHasGap({ ...clean, lostUnits: null, overtimeMinutes: null }), false);
});

test('the text version carries the headline and every line', () => {
  const lines = shiftShareLines(clean);
  const text = shiftShareText('خط التغليف — الأربعاء', lines, echo);
  assert.equal(text.split('\n')[0], '*خط التغليف — الأربعاء*');
  assert.equal(text.split('\n').filter((row) => row.startsWith('• ')).length, lines.length);
  assert.match(text, /• Hourly target: 60/);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assignTemplateNames,
  buildTemplate,
  mergeSegments,
  splitSegment,
  type MeasuredSegment,
} from './element-templates.ts';

const template = buildTemplate({
  id: 'tpl-1',
  operationName: 'تجهيز ماكينة غسيل',
  savedAt: '2026-12-10T16:00:00.000Z',
  elements: [
    { name: 'فتح الباب', durationSec: 2.4 },
    { name: 'شيك', durationSec: 4.1 },
    { name: 'قفل', durationSec: 1.8 },
  ],
  motion: { elementCount: 3, mean: [0.12, 0.31, 0.18], peak: [0.4, 0.9, 0.5] },
});

const measured: MeasuredSegment[] = [
  { startSec: 0.2, endSec: 2.6, durationSec: 2.4 },
  { startSec: 2.6, endSec: 6.7, durationSec: 4.1 },
  { startSec: 6.7, endSec: 8.6, durationSec: 1.9 },
];

test('the saved names are assigned in order, with the template time and the measured time side by side', () => {
  const result = assignTemplateNames(template, measured);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.rows.map((row) => row.name), ['فتح الباب', 'شيك', 'قفل']);
  assert.deepEqual(result.rows.map((row) => row.measuredSeconds), [2.4, 4.1, 1.9]);
  assert.deepEqual(result.rows.map((row) => row.templateSeconds), [2.4, 4.1, 1.8]);
  assert.equal(result.rows[2].diffSeconds, 0.1, 'a slower closing is visible as +0.1 s');
  assert.equal(result.rows[0].diffSeconds, 0, 'an unchanged element reads zero, not blank');
});

test('a different segment count names nothing at all, and says how far off it is', () => {
  const extra = [...measured, { startSec: 8.6, endSec: 9.4, durationSec: 0.8 }];
  const result = assignTemplateNames(template, extra);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, 'count_mismatch');
  assert.equal(result.templateCount, 3);
  assert.equal(result.measuredCount, 4);
  assert.equal(result.difference, 1, 'one extra segment, so one merge is needed before naming');
});

test('merging a segment makes a longer take fit the template, and splitting makes a shorter one fit', () => {
  const four = [...measured, { startSec: 8.6, endSec: 9.4, durationSec: 0.8 }];
  const merged = mergeSegments(four, 2);
  assert.equal(merged.length, 3);
  assert.equal(merged[2].startSec, 6.7);
  assert.equal(merged[2].endSec, 9.4);
  assert.equal(merged[2].durationSec, 2.7, 'the merged element keeps the whole span it covers');
  const assigned = assignTemplateNames(template, merged);
  assert.equal(assigned.ok, true);

  const two = measured.slice(0, 2);
  const split = splitSegment(two, 1, 4.6);
  assert.equal(split.length, 3);
  assert.equal(split[1].endSec, 4.6);
  assert.equal(split[2].startSec, 4.6);
  assert.equal(assignTemplateNames(template, split).ok, true, 'a split take now matches the template');
});

test('a split point on the edge of a segment is refused instead of creating a zero-length element', () => {
  assert.throws(() => splitSegment(measured, 1, 2.61), /split_point_too_close_to_edge/);
  assert.throws(() => splitSegment(measured, 1, 6.69), /split_point_too_close_to_edge/);
});

test('a template cannot be saved with an unnamed element or without an operation name', () => {
  assert.throws(
    () => buildTemplate({ id: 'x', operationName: ' ', savedAt: '2026-12-10T16:00:00.000Z', elements: [{ name: 'فتح', durationSec: 1 }] }),
    /template_operation_name_required/,
  );
  assert.throws(
    () => buildTemplate({ id: 'x', operationName: 'تجهيز', savedAt: '2026-12-10T16:00:00.000Z', elements: [{ name: 'فتح', durationSec: 1 }, { name: '  ', durationSec: 2 }] }),
    /template_element_name_required:1/,
  );
  assert.throws(
    () => buildTemplate({ id: 'x', operationName: 'تجهيز', savedAt: '2026-12-10T16:00:00.000Z', elements: [{ name: 'فتح', durationSec: 0 }] }),
    /template_element_duration_invalid/,
  );
});

test('the motion signature keeps the element count it was saved with', () => {
  assert.equal(template.motion.elementCount, 3);
  assert.deepEqual(template.motion.peak, [0.4, 0.9, 0.5]);
  assert.equal(template.entries[0].typicalSeconds, 2.4);
});

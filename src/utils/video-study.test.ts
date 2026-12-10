import test from 'node:test';
import assert from 'node:assert/strict';
import type { StudyElementPayload } from '../api.ts';
import {
  adaptiveFrameQuality,
  appendVideoCut,
  computeVideoCut,
  formatVideoClock,
  nextElementId,
} from './video-study.ts';

const baseElements: StudyElementPayload[] = [
  { id: 'el-1', name: 'Pick housing', rating: 100, allowance: 10, frequency: 1, cycles: [] },
  { id: 'el-2', name: 'Fasten screws', rating: 100, allowance: 10, frequency: 1, cycles: [4.2] },
];

test('computeVideoCut rounds duration to 0.01s and rejects invalid ranges', () => {
  const valid = computeVideoCut(1.123, 5.456, 0);
  assert.deepEqual(valid, {
    durationSec: 4.33,
    mark: { startSec: 1.12, endSec: 5.46, cycleIndex: 0 },
  });
  assert.equal(computeVideoCut(5, 5, 0), null);
  assert.equal(computeVideoCut(5, 4.9, 0), null);
  assert.equal(computeVideoCut(1, 1.02, 0), null);
  assert.equal(computeVideoCut(-1, 2, 0), null);
});

test('appendVideoCut records cycle and mark without mutating source array', () => {
  const res = appendVideoCut(baseElements, 'el-2', 10.0, 14.75);
  assert.ok(res);
  assert.deepEqual(baseElements[1].cycles, [4.2]);
  assert.deepEqual(res.elements[1].cycles, [4.2, 4.75]);
  assert.deepEqual(res.elements[1].videoMarks, [{ startSec: 10, endSec: 14.75, cycleIndex: 1 }]);
});

test('nextElementId cycles cleanly across study elements', () => {
  assert.equal(nextElementId(baseElements, null), 'el-1');
  assert.equal(nextElementId(baseElements, 'el-1'), 'el-2');
  assert.equal(nextElementId(baseElements, 'el-2'), 'el-1');
  assert.equal(nextElementId([], 'el-1'), null);
});

test('formatVideoClock formats mm:ss.cc accurately', () => {
  assert.equal(formatVideoClock(0), '00:00.00');
  assert.equal(formatVideoClock(65.439), '01:05.43');
  assert.equal(formatVideoClock(Number.NaN), '00:00.00');
});

test('adaptiveFrameQuality reduces JPEG quality when study has 25+ photos', () => {
  const manyPhotos: StudyElementPayload[] = Array.from({ length: 25 }, (_, i) => ({
    id: `el-${i}`,
    name: `Step ${i}`,
    rating: 100,
    allowance: 10,
    frequency: 1,
    cycles: [],
    photo: 'data:image/jpeg;base64,abc',
  }));
  assert.equal(adaptiveFrameQuality(baseElements), 0.65);
  assert.equal(adaptiveFrameQuality(manyPhotos), 0.48);
});

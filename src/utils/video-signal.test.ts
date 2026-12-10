import assert from 'node:assert/strict';
import test from 'node:test';
import { greyscaleFromImageData } from './video-signal.ts';

test('a frame is reduced to luma, so colour does not decide the motion', () => {
  // pure red, pure green, pure blue, white: luma keeps the eye's weighting
  const data = new Uint8ClampedArray([
    255, 0, 0, 255,
    0, 255, 0, 255,
    0, 0, 255, 255,
    255, 255, 255, 255,
  ]);
  const grey = greyscaleFromImageData(data);
  assert.equal(grey.length, 4);
  assert.ok(grey[1] > grey[0] && grey[0] > grey[2], 'green is brighter than red, red brighter than blue');
  assert.equal(grey[3], 255);
});

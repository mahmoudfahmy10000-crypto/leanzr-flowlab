import assert from 'node:assert/strict';
import test from 'node:test';
import { JUMP_FRACTION, trackQuality, wristMotionSignal, type PoseTrack } from './pose-tracker.ts';

/** A synthetic track: a wrist at x that moves by `step` per frame, or jumps when told to. */
function track(steps: number[], fps = 10, width = 640): PoseTrack {
  let x = 0.4;
  const samples = steps.map((step, index) => {
    x += step;
    const landmarks = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, visibility: 1 }));
    landmarks[16] = { x, y: 0.5, visibility: 1 };
    return { atSec: Math.round((index / fps) * 100) / 100, landmarks };
  });
  return { fps, samples, detectedFrames: samples.length, totalFrames: samples.length, width, height: 360, workingWrist: 'right' };
}

test('a smooth wrist path is usable, and a jumping one is not', () => {
  const smooth = track(Array.from({ length: 30 }, () => 0.01));
  const smoothQuality = trackQuality(smooth);
  assert.equal(smoothQuality.usable, true);
  assert.ok(smoothQuality.stableShare > 0.9);
  assert.ok(smoothQuality.longestRunSec >= 2.9);

  // A single glitch bigger than 8% of the frame breaks the run.
  const jumping = track([0.01, 0.01, 0.3, 0.01, 0.01]);
  const jumpingQuality = trackQuality(jumping);
  assert.ok(jumpingQuality.longestRunSec < 0.4, `longest run ${jumpingQuality.longestRunSec}s`);
  assert.equal(jumpingQuality.usable, false, 'a jump is not a movement');
});

test('a path that keeps breaking never becomes a measurement', () => {
  // Alternating smooth and jumping frames, like the close-up footage: never a whole second together.
  const steps = Array.from({ length: 40 }, (_, index) => (index % 4 === 3 ? 0.25 : 0.01));
  const quality = trackQuality(track(steps));
  assert.equal(quality.usable, false);
  assert.ok(quality.stableShare < 0.9);
});

test('the stable mask marks the frames a skeleton may be drawn over', () => {
  const steps = Array.from({ length: 12 }, (_, index) => (index === 5 ? 0.5 : 0.01));
  const quality = trackQuality(track(steps));
  assert.equal(quality.stableMask.length, 12);
  assert.equal(quality.stableMask[5], false, 'the frame after the jump is not stable');
  assert.equal(quality.stableMask[0], true);
});

test('the wrist signal keeps the same length as the track and is zero where nothing is known', () => {
  const t = track(Array.from({ length: 10 }, () => 0.01));
  const signal = wristMotionSignal(t)!;
  assert.equal(signal.values.length, 10);
  assert.equal(signal.fps, 10);
  assert.ok(signal.values[0] === 0, 'the first sample has no previous point');
  assert.ok(signal.values.slice(1).every((value) => value > 0));
  assert.ok(Math.abs(signal.values[1] - (0.01 * 640) / Math.hypot(640, 360)) < 1e-6);
  assert.ok(JUMP_FRACTION > 0);
});

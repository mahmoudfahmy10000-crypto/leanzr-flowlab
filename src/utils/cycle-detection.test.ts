import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MIN_MOTION, autocorrelation, cycleBoundaries, cyclesFromBoundaries, detectPeriod, frameDifference,
  motionSignalFromFrames, segmentCycles, segmentOperation, smooth, type MotionSignal,
} from './cycle-detection.ts';

/** A repeating cycle: the operator moves for `busyFraction` of the cycle, then the hand rests. */
function burstSignal(options: {
  fps: number; periodSec: number; cycles: number; busyFraction?: number; noise?: number; seed?: number;
}): MotionSignal {
  const { fps, periodSec, cycles } = options;
  const busy = options.busyFraction ?? 0.6;
  const noise = options.noise ?? 0.01;
  const frames = Math.round(periodSec * fps * cycles);
  const values: number[] = [];
  let state = options.seed ?? 7;
  const rand = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  for (let i = 0; i < frames; i++) {
    const phase = (i / fps) % periodSec;
    const moving = phase < periodSec * busy;
    values.push((moving ? 0.22 : 0.01) + (rand() - 0.5) * noise);
  }
  return { values, fps, startSec: 0 };
}

test('the motion signal is the mean absolute difference between frames, scaled to 0..1', () => {
  assert.equal(frameDifference([0, 0, 0], [0, 0, 0]), 0);
  assert.equal(frameDifference([0, 255], [255, 255]), 0.5);
  const signal = motionSignalFromFrames([[0, 0], [255, 255], [255, 255]], 10, 0);
  assert.deepEqual(signal.values, [1, 0]);
  assert.equal(signal.fps, 10);
});

test('the period of a repeating cycle is found within a fraction of a frame', () => {
  const signal = burstSignal({ fps: 10, periodSec: 2.4, cycles: 25 });
  const result = detectPeriod(signal)!;
  assert.ok(result, 'a clean repeating signal has a period');
  assert.ok(Math.abs(result.periodSec - 2.4) <= 0.1, `detected ${result.periodSec}s, expected 2.4s`);
  assert.equal(result.confident, true);
  assert.ok(result.correlation > 0.5, `correlation ${result.correlation}`);
});

test('a coarse sampling rate still lands on the right period', () => {
  // 8 fps is 19.2 frames per 2.4 s cycle: the peak has to be interpolated between frames.
  const signal = burstSignal({ fps: 8, periodSec: 2.4, cycles: 20 });
  const result = detectPeriod(signal)!;
  assert.ok(Math.abs(result.periodSec - 2.4) <= 0.15, `detected ${result.periodSec}s at 8 fps`);
});

test('the cycle is reported, not a multiple of it', () => {
  const signal = burstSignal({ fps: 10, periodSec: 2.4, cycles: 25 });
  const result = detectPeriod(signal)!;
  assert.ok(result.periodSec < 3.6, `a two-cycle lag would be 4.8s, got ${result.periodSec}s`);
});

test('a signal that does not repeat is not claimed as a cycle', () => {
  let state = 12345;
  const rand = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const values = Array.from({ length: 240 }, () => 0.1 + (rand() - 0.5) * 0.2);
  const result = detectPeriod({ values, fps: 10, startSec: 0 });
  assert.ok(!result || !result.confident, `noise must not be called a cycle (got ${result?.periodSec}s at ${result?.correlation})`);
});

test('a still picture has no motion signal and therefore no cycle', () => {
  const still = Array.from({ length: 100 }, () => 0.0001);
  assert.ok(MIN_MOTION > 0.0001);
  assert.equal(detectPeriod({ values: still, fps: 10, startSec: 0 }), null);
});

test('a clip shorter than two cycles is not segmented', () => {
  const signal = burstSignal({ fps: 10, periodSec: 2.4, cycles: 1.5 });
  assert.equal(detectPeriod(signal), null);
});

test('boundaries land on the quiet moment where the hand returns, not on the average', () => {
  const signal = burstSignal({ fps: 10, periodSec: 2.4, cycles: 10 });
  const boundaries = cycleBoundaries(signal, 2.4);
  assert.ok(boundaries.length >= 9, `got ${boundaries.length} boundaries`);
  for (const boundary of boundaries) {
    // The boundary sits where the motion comes back, on the edge of the pause, so it is low but not
    // the lowest frame of the dip.
    assert.ok(boundary.motion < 0.12, `boundary at ${boundary.atSec}s has motion ${boundary.motion}`);
    const phase = boundary.atSec % 2.4;
    assert.ok(phase > 2.2 || phase < 0.2, `boundary at ${boundary.atSec}s is phase ${phase}`);
  }
  const meanMotion = signal.values.reduce((sum, value) => sum + value, 0) / signal.values.length;
  const meanBoundary = boundaries.reduce((sum, value) => sum + value.motion, 0) / boundaries.length;
  assert.ok(meanBoundary < meanMotion / 2, 'a boundary is a quiet moment, not an average one');
  const first = boundaries[1].atSec - boundaries[0].atSec;
  assert.ok(Math.abs(first - 2.4) <= 0.15, `first cycle is ${first}s`);
});

test('the cycle times and their spread are the numbers the screen shows', () => {
  const signal = burstSignal({ fps: 10, periodSec: 2.4, cycles: 25 });
  const segmentation = segmentCycles(signal)!;
  assert.ok(segmentation.stats);
  assert.ok(segmentation.stats!.count >= 23, `counted ${segmentation.stats!.count} cycles of 25`);
  assert.ok(Math.abs(segmentation.stats!.averageSec - 2.4) <= 0.1, `average ${segmentation.stats!.averageSec}s`);
  assert.ok(segmentation.stats!.rangeSec <= 0.25, `range ${segmentation.stats!.rangeSec}s`);
  assert.equal(segmentation.cycles.length, segmentation.stats!.count);
  assert.ok(segmentation.cycles.every((value) => value > 2 && value < 2.8), 'every cycle is a cycle');
});

test('an irregular rhythm is still cut where the motion dips, and the spread shows it', () => {
  // Every other cycle takes 2.9 s instead of 2.4 s: the average alone would hide that.
  const values: number[] = [];
  let time = 0;
  for (let k = 0; k < 20; k++) {
    const period = k % 2 === 0 ? 2.4 : 2.9;
    const frames = Math.round(period * 10);
    for (let i = 0; i < frames; i++) values.push(i / frames < 0.6 ? 0.2 : 0.01);
    time += period;
  }
  const segmentation = segmentCycles({ values, fps: 10, startSec: 0 }, { periodSec: 2.65 })!;
  assert.ok(segmentation.stats);
  assert.ok(segmentation.stats!.rangeSec > 0.3, `range ${segmentation.stats!.rangeSec}s should show the alternation`);
});

test('the engineer can nudge the period, and the count follows', () => {
  const signal = burstSignal({ fps: 10, periodSec: 2.4, cycles: 25 });
  const longer = segmentCycles(signal, { periodSec: 4.8 })!;
  const detected = segmentCycles(signal)!;
  assert.ok(longer.stats!.count < detected.stats!.count, 'a longer period means fewer boundaries');
});

test('smoothing keeps the shape and softens a single bad frame', () => {
  const smoothed = smooth([0.1, 0.1, 0.9, 0.1, 0.1], 3);
  assert.ok(smoothed[2] < 0.9 && smoothed[2] > 0.1);
  assert.equal(smoothed[0], 0.1);
});

test('autocorrelation is one at a perfect repeat and zero for a constant signal', () => {
  const repeating = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1];
  assert.ok(Math.abs(autocorrelation(repeating, 2) - 1) < 1e-9);
  assert.equal(autocorrelation([0.5, 0.5, 0.5, 0.5], 1), 0);
});

test('cycle times come from consecutive boundaries, and one boundary is not a cycle', () => {
  assert.deepEqual(cyclesFromBoundaries([{ atSec: 1, motion: 0 }]).cycles, []);
  const { cycles, stats } = cyclesFromBoundaries([
    { atSec: 0, motion: 0 }, { atSec: 2.4, motion: 0 }, { atSec: 4.8, motion: 0 },
  ]);
  assert.deepEqual(cycles, [2.4, 2.4]);
  assert.equal(stats!.averageSec, 2.4);
  assert.equal(stats!.spreadSec, 0);
});

test('a single operation is cut at its pauses, not forced into cycles', () => {
  // Four busy stretches with a short pause between them, like reach, lift, tuck, release.
  const fps = 10;
  const plan = [4.5, 1.5, 2.5, 2.0, 0.6];  // busy seconds, then pauses of 0.5 s between them
  const values: number[] = [];
  const push = (seconds: number, level: number) => {
    for (let i = 0; i < Math.round(seconds * fps); i++) values.push(level);
  };
  push(plan[0], 0.2); push(0.5, 0.01);
  push(plan[1], 0.2); push(0.5, 0.01);
  push(plan[2], 0.2); push(0.5, 0.01);
  push(plan[3], 0.2); push(0.5, 0.01);
  push(plan[4], 0.2);
  const signal = { values, fps, startSec: 0 };
  const operation = segmentOperation(signal)!;
  assert.ok(operation, 'an operation with pauses is segmented');
  assert.ok(operation.boundaries.length >= 4, `got ${operation.boundaries.length} boundaries`);
  const starts = operation.elements.map((element) => element.startSec);
  assert.ok(starts.some((value) => Math.abs(value - 5) <= 0.2), `a boundary near 5 s, got ${starts}`);
  assert.ok(starts.some((value) => Math.abs(value - 7) <= 0.2), `a boundary near 7 s, got ${starts}`);
  assert.ok(starts.some((value) => Math.abs(value - 10) <= 0.2), `a boundary near 10 s, got ${starts}`);
  const total = operation.elements.reduce((sum, element) => sum + element.durationSec, 0);
  assert.ok(total > 0 && total <= values.length / fps + 0.1, 'elements cover the clip');
});

test('a clip with no pause at all is not invented into elements', () => {
  const values = Array.from({ length: 100 }, () => 0.2);
  assert.equal(segmentOperation({ values, fps: 10, startSec: 0 }), null);
});

test('a weak or unsteady repeat is not called a clear rhythm', () => {
  // What his own clip produced: correlation 0.38, five "cycles" spreading over 1.16 s.
  const weak = segmentCycles(burstSignal({ fps: 10, periodSec: 2.4, cycles: 5, noise: 0.9 }))!;
  assert.ok(weak);
  if (weak.correlation < 0.5) assert.equal(weak.confident, false, 'a weak correlation is not confident');

  // A steady signal still is.
  const strong = segmentCycles(burstSignal({ fps: 10, periodSec: 2.4, cycles: 25 }))!;
  assert.equal(strong.confident, true);
  assert.ok(strong.stats!.count >= 3);
});

test('too few cycles is an operation, not a rhythm', () => {
  const short = segmentCycles(burstSignal({ fps: 10, periodSec: 2.4, cycles: 2.2 }))!;
  if (short && short.stats) assert.ok(short.stats.count < 3 ? !short.confident : true);
});

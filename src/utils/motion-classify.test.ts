import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMotion, DEFAULT_MOTION_THRESHOLDS, MOTION_LABELS, type WristSample } from './motion-classify.ts';

const FPS = 10;

/** A still wrist at a point. */
function rest(t0: number, seconds: number, x: number, y: number, stable = true): WristSample[] {
  const out: WristSample[] = [];
  for (let i = 0; i < Math.round(seconds * FPS); i++) out.push({ t: t0 + i / FPS, x, y, stable });
  return out;
}

/** A travel from one point to another. `ease` slows into and out of the move like a real hand. */
function travel(t0: number, seconds: number, from: [number, number], to: [number, number], ease = true): WristSample[] {
  const out: WristSample[] = [];
  const n = Math.round(seconds * FPS);
  for (let i = 0; i < n; i++) {
    const raw = i / (n - 1);
    const p = ease ? 0.5 - Math.cos(Math.PI * raw) / 2 : raw;
    out.push({ t: t0 + i / FPS, x: from[0] + (to[0] - from[0]) * p, y: from[1] + (to[1] - from[1]) * p, stable: true });
  }
  return out;
}

/** A turn: an arc around a centre, sweeping `degrees`. */
function arc(t0: number, seconds: number, centre: [number, number], radius: number, degrees: number): WristSample[] {
  const out: WristSample[] = [];
  const n = Math.round(seconds * FPS);
  for (let i = 0; i < n; i++) {
    const angle = (degrees * Math.PI * (i / (n - 1))) / 180;
    out.push({ t: t0 + i / FPS, x: centre[0] + radius * Math.cos(angle), y: centre[1] + radius * Math.sin(angle), stable: true });
  }
  return out;
}

test('a wrist that starts at rest and stops at the end of the travel is a reach', () => {
  const samples = [...rest(0, 0.4, 0.2, 0.5), ...travel(0.4, 1.0, [0.2, 0.5], [0.5, 0.5]), ...rest(1.4, 0.4, 0.5, 0.5)];
  const result = classifyMotion(samples, [{ startSec: 0.4, endSec: 1.4 }]);
  assert.equal(result.ran, true);
  if (!result.ran) return;
  assert.equal(result.segments[0].key, 'reach');
  assert.equal(result.segments[0].label, MOTION_LABELS.reach);
  assert.ok(result.segments[0].confidence >= DEFAULT_MOTION_THRESHOLDS.confidenceFloor);
});

test('a wrist that arrives still moving is a move, not a reach', () => {
  const samples = [...travel(0, 1.0, [0.2, 0.5], [0.5, 0.5], false), ...travel(1.0, 1.0, [0.5, 0.5], [0.8, 0.5], false)];
  const result = classifyMotion(samples, [{ startSec: 0, endSec: 1.0 }, { startSec: 1.0, endSec: 2.0 }]);
  assert.equal(result.ran, true);
  if (!result.ran) return;
  assert.equal(result.segments[0].key, 'move');
});

test('a hold after a travel into it and before a travel away is a grasp, and the last hold is a release', () => {
  const samples = [
    ...rest(0, 0.3, 0.2, 0.5),
    ...travel(0.3, 0.8, [0.2, 0.5], [0.5, 0.5]),
    ...rest(1.1, 0.4, 0.5, 0.5),
    ...travel(1.5, 0.8, [0.5, 0.5], [0.8, 0.5]),
    ...rest(2.3, 0.4, 0.8, 0.5),
  ];
  const result = classifyMotion(samples, [
    { startSec: 0.3, endSec: 1.1 },
    { startSec: 1.1, endSec: 1.5 },
    { startSec: 1.5, endSec: 2.3 },
    { startSec: 2.3, endSec: 2.7 },
  ]);
  assert.equal(result.ran, true);
  if (!result.ran) return;
  assert.equal(result.segments[1].key, 'grasp', 'the hold between two travels closes the hand on arrival');
  assert.equal(result.segments[3].key, 'release', 'the hold at the end of the operation lets go');
});

test('a path that sweeps an arc around a centre is a turn', () => {
  const samples = arc(0, 1.2, [0.5, 0.5], 0.15, 140);
  const result = classifyMotion(samples, [{ startSec: 0, endSec: 1.2 }]);
  assert.equal(result.ran, true);
  if (!result.ran) return;
  assert.equal(result.segments[0].key, 'turn');
});

test('small displacement over a long window is an inspect', () => {
  const jitter: WristSample[] = [];
  for (let i = 0; i < 14; i++) jitter.push({ t: i / FPS, x: 0.5 + (i % 2 === 0 ? 0.002 : -0.002), y: 0.5, stable: true });
  const result = classifyMotion(jitter, [{ startSec: 0, endSec: 1.3 }]);
  assert.equal(result.ran, true);
  if (!result.ran) return;
  assert.equal(result.segments[0].key, 'inspect');
});

test('an unstable wrist path is not classified at all, and says so', () => {
  const samples: WristSample[] = [];
  for (let i = 0; i < 30; i++) samples.push({ t: i / FPS, x: 0.2 + i * 0.01, y: 0.5, stable: i % 4 === 0 });
  const result = classifyMotion(samples, [{ startSec: 0, endSec: 2 }]);
  assert.equal(result.ran, false);
  if (result.ran) return;
  assert.equal(result.reason, 'weak_tracking');
  assert.ok(result.stableShare < DEFAULT_MOTION_THRESHOLDS.minStableShare);
});

test('a segment with too few tracked frames keeps its time and is labelled unclear, never guessed', () => {
  const samples = [...travel(0, 1.0, [0.2, 0.5], [0.5, 0.5]), ...travel(1.0, 1.0, [0.5, 0.5], [0.8, 0.5])];
  const result = classifyMotion(samples, [
    { startSec: 0, endSec: 1.0 },
    { startSec: 1.02, endSec: 1.06 },
  ]);
  assert.equal(result.ran, true);
  if (!result.ran) return;
  assert.equal(result.segments[1].key, 'unclear');
  assert.equal(result.segments[1].startSec, 1.02, 'the time is kept even when the motion is not known');
  assert.equal(result.segments[1].endSec, 1.06);
});

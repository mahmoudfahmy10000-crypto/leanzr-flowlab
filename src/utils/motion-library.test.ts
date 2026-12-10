import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_FACTOR, MIN_FACTOR, SEEDED_MOTIONS, calibrateElement, composeOperation, median,
  motionSeconds, resolveLibrary, calibrateComposition, calibrateSteps, calibrationModeOf,
} from './motion-library.ts';
import { TMU_TO_SECONDS, applyAllowance, round2 } from './most-calculator.ts';

test('every seeded motion carries a stated source, so none of it reads as a licensed table', () => {
  assert.ok(SEEDED_MOTIONS.length >= 9);
  for (const element of SEEDED_MOTIONS) {
    assert.ok(['dod-5010', 'walking-speed', 'hand-speed', 'assumption'].includes(element.source), element.id);
    assert.ok(element.labelAr.length > 0 && element.labelEn.length > 0, element.id);
    assert.ok(element.baseSeconds >= 0 && element.secondsPerCm >= 0 && element.secondsPerKg >= 0, element.id);
    // A transport motion scales with distance; an event does not. One of the two has to be true.
    assert.ok(element.secondsPerCm > 0 || element.baseSeconds > 0, element.id);
  }
});

test('a transport motion grows with distance and an event does not', () => {
  const library = resolveLibrary();
  const reach = library.find((element) => element.id === 'reach')!;
  const near = motionSeconds(reach, { distanceCm: 20 });
  const far = motionSeconds(reach, { distanceCm: 60 });
  assert.equal(near.seconds, round2(0.06 + 0.012 * 20));
  assert.equal(far.seconds, round2(0.06 + 0.012 * 60));
  assert.ok(far.seconds > near.seconds);

  const grasp = library.find((element) => element.id === 'grasp')!;
  assert.equal(motionSeconds(grasp, { distanceCm: 0 }).seconds, 0.2);
  assert.equal(motionSeconds(grasp, { distanceCm: 80 }).seconds, 0.2, 'a grasp does not care how far the part was');
});

test('weight costs time on the motions that carry something, and only there', () => {
  const library = resolveLibrary();
  const move = library.find((element) => element.id === 'move')!;
  const empty = motionSeconds(move, { distanceCm: 30 }).seconds;
  const loaded = motionSeconds(move, { distanceCm: 30, weightKg: 5 }).seconds;
  assert.equal(loaded, round2(empty + 0.03 * 5));
  const grasp = library.find((element) => element.id === 'grasp')!;
  assert.equal(motionSeconds(grasp, { weightKg: 5 }).seconds, 0.2, 'a grasp is not a carry');
});

test('precision and control add time, and only to the motions that take them', () => {
  const library = resolveLibrary();
  const position = library.find((element) => element.id === 'position')!;
  assert.equal(motionSeconds(position, { precision: 'loose' }).seconds, 0.15);
  assert.equal(motionSeconds(position, { precision: 'tight' }).seconds, 0.27);
  assert.equal(motionSeconds(position, { precision: 'exact' }).seconds, 0.45);
  assert.equal(motionSeconds(position, { precision: 'exact', control: 'guided' }).seconds, 0.6);

  const walk = library.find((element) => element.id === 'walk')!;
  assert.equal(motionSeconds(walk, { distanceCm: 100, precision: 'exact', control: 'guided' }).seconds, 0.71,
    'walking takes neither: the operator is not positioning anything by hand');
  const release = library.find((element) => element.id === 'release')!;
  assert.equal(motionSeconds(release, { precision: 'exact' }).seconds, 0.1);
});

test('an operation is the sum of its motions, and the standard time adds the allowance', () => {
  const library = resolveLibrary();
  const composition = composeOperation({
    library,
    allowancePercent: 12,
    steps: [
      { elementId: 'reach', count: 1, distanceCm: 30 },
      { elementId: 'grasp', count: 1 },
      { elementId: 'move', count: 1, distanceCm: 30, weightKg: 2, precision: 'tight' },
      { elementId: 'release', count: 1 },
    ],
  });
  // reach 0.06+0.36 = 0.42, grasp 0.20, move 0.06+0.36+0.06+0.12 = 0.60, release 0.10
  assert.deepEqual(composition.steps.map((step) => step.seconds), [0.42, 0.2, 0.6, 0.1]);
  assert.equal(composition.normalSeconds, 1.32);
  assert.equal(composition.standardSeconds, applyAllowance(1.32, 12));
  assert.equal(composition.tmu, Math.round(1.32 / TMU_TO_SECONDS), 'the same normal time in the MOST unit');
  assert.equal(composition.seeded.length, 4);
  assert.equal(composition.calibrated.length, 0);
});

test('a repeat count multiplies the motion, and a zero count does not delete it', () => {
  const library = resolveLibrary();
  const composition = composeOperation({
    library,
    steps: [{ elementId: 'grasp', count: 3 }, { elementId: 'release', count: 0 }],
  });
  assert.equal(composition.steps[0].totalSeconds, 0.6);
  assert.equal(composition.steps[1].count, 1, 'a zero is read as one repetition, not as a missing motion');
  assert.equal(composition.normalSeconds, 0.7);
});

test('an unknown motion is dropped instead of being counted as free time', () => {
  const composition = composeOperation({ library: resolveLibrary(), steps: [{ elementId: 'teleport', count: 1 }] });
  assert.equal(composition.steps.length, 0);
  assert.equal(composition.normalSeconds, 0);
});

test('a study calibrates one element and leaves the rest on the reference', () => {
  // His own study: the reach took 0.55 s measured at a rating of 100, against a reference of 0.42.
  const override = calibrateElement({
    elementId: 'reach', referenceSeconds: 0.42, measuredCycles: [0.55, 0.56, 0.54], rating: 100,
    now: new Date('2026-12-10T08:00:00.000Z'),
  });
  assert.ok(override);
  assert.equal(override.samples, 3);
  assert.equal(override.measuredSeconds, 0.55);
  assert.equal(override.factor, 1.31);

  const library = resolveLibrary([override]);
  const reach = library.find((element) => element.id === 'reach')!;
  assert.equal(reach.calibrated, true);
  assert.equal(reach.samples, 3);
  assert.equal(motionSeconds(reach, { distanceCm: 30 }).seconds, round2(0.42 * 1.31), 'the measured factor moves the motion');

  const composition = composeOperation({ library, steps: [{ elementId: 'reach', count: 1, distanceCm: 30 }, { elementId: 'grasp', count: 1 }] });
  assert.deepEqual(composition.calibrated, ['تمد إيدك للقطعة']);
  assert.deepEqual(composition.seeded, ['تقبض على القطعة']);
});

test('the rating turns measured seconds into a normal time, which is what the library holds', () => {
  const override = calibrateElement({
    elementId: 'move', referenceSeconds: 0.4, measuredCycles: [0.5], rating: 80, now: new Date('2026-12-10T08:00:00.000Z'),
  });
  assert.ok(override);
  assert.equal(override.measuredSeconds, 0.4, '0.5 s at an 80 rating is a normal time of 0.4 s');
  assert.equal(override.factor, 1);
});

test('a study with no usable cycles leaves the element on the reference', () => {
  assert.equal(calibrateElement({ elementId: 'grasp', referenceSeconds: 0.2, measuredCycles: [], rating: 100 }), null);
  assert.equal(calibrateElement({ elementId: 'grasp', referenceSeconds: 0.2, measuredCycles: [0, -1, Number.NaN], rating: 100 }), null);
  assert.equal(calibrateElement({ elementId: 'grasp', referenceSeconds: 0, measuredCycles: [0.3], rating: 100 }), null,
    'nothing to compare against');
});

test('the middle cycle decides, so one odd measurement cannot move the library', () => {
  assert.equal(median([0.4, 0.42, 9]), 0.42);
  assert.equal(median([0.4, 0.42, 0.44, 0.46]), 0.43);
  assert.equal(median([]), null);
});

test('a measurement can move an element, but not turn it into a different motion', () => {
  const wild = calibrateElement({ elementId: 'grasp', referenceSeconds: 0.2, measuredCycles: [5], rating: 100 })!;
  assert.equal(wild.factor, 25, 'the stored ratio is what was measured');
  const library = resolveLibrary([wild]);
  const grasp = library.find((element) => element.id === 'grasp')!;
  assert.equal(grasp.factor, MAX_FACTOR, 'but the library only lets it go so far');
  const fast = calibrateElement({ elementId: 'grasp', referenceSeconds: 0.2, measuredCycles: [0.01], rating: 100 })!;
  assert.equal(resolveLibrary([fast]).find((element) => element.id === 'grasp')!.factor, MIN_FACTOR);
});

test('a study that timed the whole operation corrects every motion in it, and says so', () => {
  const library = resolveLibrary();
  const steps = [{ elementId: 'reach', count: 1, distanceCm: 30 }, { elementId: 'grasp', count: 1 }];
  const reference = composeOperation({ steps, library }).normalSeconds;
  const result = calibrateComposition({
    steps, library, measuredCycles: [reference * 1.2, reference * 1.25, reference * 1.1], rating: 100,
    now: new Date('2026-12-10T08:00:00.000Z'),
  });
  assert.ok(result);
  assert.equal(result.factor, 1.2, 'the middle cycle is the one that decides');
  assert.deepEqual(result.overrides.map((entry) => entry.elementId), ['reach', 'grasp']);
  assert.equal(result.referenceSeconds, reference);
  // Applying it moves the composed time by the same ratio.
  const after = composeOperation({ steps, library: resolveLibrary(result.overrides) });
  assert.equal(after.normalSeconds, round2(reference * 1.2));
});

test('a composition with nothing measurable produces no calibration at all', () => {
  const library = resolveLibrary();
  assert.equal(calibrateComposition({ steps: [], library, measuredCycles: [1], rating: 100 }), null);
  assert.equal(calibrateComposition({ steps: [{ elementId: 'grasp', count: 1 }], library, measuredCycles: [], rating: 100 }), null);
  assert.equal(calibrateComposition({ steps: [{ elementId: 'teleport', count: 1 }], library, measuredCycles: [1], rating: 100 }), null);
});

test('a study that timed each motion separately calibrates each one on its own', () => {
  const library = resolveLibrary();
  // The reach took 0.60 s against a reference of 0.42; the grasp stayed at its reference of 0.20.
  const steps = [
    { elementId: 'reach', count: 1, distanceCm: 30, cycles: [0.6, 0.61, 0.59] },
    { elementId: 'grasp', count: 1, cycles: [0.2, 0.2, 0.21] },
  ];
  assert.equal(calibrationModeOf(steps), 'per-motion');
  const result = calibrateSteps({ steps, library, rating: 100, now: new Date('2026-12-10T08:00:00.000Z') });
  assert.deepEqual(result.overrides.map((entry) => entry.elementId), ['reach', 'grasp']);
  assert.equal(result.overrides[0].factor, 1.43, '0.60 measured against 0.42');
  assert.equal(result.overrides[1].factor, 1, 'the grasp is already right and says so');
  assert.deepEqual(result.skipped, []);
});

test('one slow motion does not drag the others, which is the whole point of calibrating per motion', () => {
  const library = resolveLibrary();
  const steps = [
    { elementId: 'reach', count: 1, distanceCm: 30, cycles: [0.6, 0.6] },
    { elementId: 'grasp', count: 1, cycles: [0.2, 0.2] },
  ];
  const perMotion = resolveLibrary(calibrateSteps({ steps, library, rating: 100 }).overrides);
  assert.equal(perMotion.find((element) => element.id === 'reach')!.factor, 1.43);
  assert.equal(perMotion.find((element) => element.id === 'grasp')!.factor, 1);
  // Shared across the whole operation, the same measurements would have moved both motions.
  const shared = calibrateComposition({ steps, library, measuredCycles: [0.8, 0.8], rating: 100 })!;
  assert.ok(shared.overrides.every((entry) => entry.factor > 1), 'the shared ratio moves every motion in the element');
});

test('an element with several motions and no per-motion times falls back to the whole-operation ratio', () => {
  const library = resolveLibrary();
  const steps = [
    { elementId: 'reach', count: 1, distanceCm: 30 },
    { elementId: 'grasp', count: 1 },
  ];
  assert.equal(calibrationModeOf(steps), 'whole-operation');
  // One motion measured and one not is not enough to calibrate motion by motion.
  const partial = [{ ...steps[0], cycles: [0.5] }, steps[1]];
  assert.equal(calibrationModeOf(partial), 'whole-operation');
});

test('a single-motion element uses its own cycles as that motion time', () => {
  const library = resolveLibrary();
  const result = calibrateSteps({
    steps: [{ elementId: 'grasp', count: 1 }], library, elementCycles: [0.3, 0.31], rating: 100,
  });
  assert.equal(result.overrides.length, 1);
  assert.equal(result.overrides[0].factor, 1.55);
  assert.equal(result.overrides[0].samples, 2);
});

test('a motion with no measured cycles is named as skipped instead of being given a factor', () => {
  const library = resolveLibrary();
  const result = calibrateSteps({
    steps: [
      { elementId: 'reach', count: 1, distanceCm: 30, cycles: [0.5] },
      { elementId: 'grasp', count: 1, cycles: [] },
    ],
    library, rating: 100,
  });
  assert.deepEqual(result.overrides.map((entry) => entry.elementId), ['reach']);
  assert.deepEqual(result.skipped, ['تقبض على القطعة']);
});

test('a DoD-sourced element carries its element code and its published TMU value', () => {
  const sourced = SEEDED_MOTIONS.filter((element) => element.source === 'dod-5010');
  assert.ok(sourced.length >= 2, 'walk and inspect are sourced from DoD 5010.15.1-M');
  for (const element of sourced) {
    assert.ok(element.dod, `${element.id} carries the element it came from`);
    assert.match(element.dod!.code, /^U[A-Z0-9]{7}$/, `${element.id} carries a DWMSTDP element code`);
    assert.ok(element.dod!.tmu > 0, element.id);
    assert.ok(element.dod!.unitAr.length > 0 && element.dod!.unitEn.length > 0, element.id);
    // The published value and the seconds in the table have to be the same number, or the table is
    // quoting a source it does not follow.
    const fromTmu = round2(element.dod!.tmu * TMU_TO_SECONDS);
    if (element.secondsPerCm === 0) {
      assert.equal(round2(element.baseSeconds), fromTmu, `${element.id}: base seconds are the published TMU`);
    }
  }
  // Every other element says it is an assumption rather than borrowing a source it does not have.
  for (const element of SEEDED_MOTIONS.filter((entry) => entry.source !== 'dod-5010')) {
    assert.equal(element.dod, undefined, `${element.id} must not carry a DoD element it does not map to`);
  }
});

test('the walk element follows the published pace: 15 TMU for 2.5 ft, 600 TMU for 100 ft', () => {
  const walk = resolveLibrary().find((element) => element.id === 'walk')!;
  assert.equal(walk.dod?.code, 'UBBMW001');
  // 15 TMU a pace is 0.54 s a pace, and the manual's 40 paces to 100 ft gives 0.71 s a metre.
  assert.equal(motionSeconds(walk, { distanceCm: 76.2 }).seconds, 0.54, 'one pace of 2.5 ft');
  // 100 ft is the manual's own worked value, 600 TMU. The per-centimetre figure is rounded, so the
  // two agree to within a tenth of a second rather than exactly.
  const hundredFeet = motionSeconds(walk, { distanceCm: 3048 }).seconds;
  assert.ok(Math.abs(hundredFeet - 21.6) < 0.1, `100 ft is 600 TMU = 21.6 s, got ${hundredFeet}`);
});

test('the visual inspection follows the published element instead of the old half-second guess', () => {
  const inspect = resolveLibrary().find((element) => element.id === 'inspect')!;
  assert.equal(inspect.dod?.code, 'UTIT0ECB');
  assert.equal(inspect.baseSeconds, 4.21);
  assert.equal(round2(117 * TMU_TO_SECONDS), 4.21, '117 TMU is the published inspection time');
});

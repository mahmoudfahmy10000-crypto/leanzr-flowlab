import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleProjects } from './sample-projects.ts';
import { withDefaults } from './project-defaults.ts';
import { headcountLadder, DEFAULT_HEADCOUNTS } from './headcount-ladder.ts';

const project = () => {
  const base = sampleProjects[0];
  return {
    ...base,
    costing: {
      labourRatePerHour: 60, overheadPercent: 0, materialPerUnit: 12,
      paidHoursPerShift: 8, shiftsPerDay: 1, workingDaysPerMonth: 26, currency: 'EGP',
    },
  };
};

test('the ladder tries every headcount asked for, on the same work', () => {
  const ladder = headcountLadder(project(), { demandLow: 120, demandHigh: 200 });
  assert.deepEqual(ladder.rows.map((row) => row.operators), DEFAULT_HEADCOUNTS);
  assert.ok(ladder.totalWorkSeconds > 0);
  assert.ok(ladder.availableSecondsPerShift > 0);
  for (const row of ladder.rows) {
    assert.ok(row.stations > 0, `${row.operators} operators still needs stages`);
    assert.ok(row.cycleSeconds !== null && row.cycleSeconds > 0, `${row.operators} has a cycle`);
    assert.ok(row.capacityPerShift !== null && row.capacityPerShift > 0);
    assert.ok(row.lineOperators > 0, 'somebody stands on the line');
    assert.ok(row.costPerPiece !== null && row.costPerPiece > 0);
  }
});

test('more people never make the shift smaller', () => {
  const ladder = headcountLadder(project(), { demandLow: 120, demandHigh: 200 });
  const capacities = ladder.rows.map((row) => row.capacityPerShift ?? 0);
  for (let index = 1; index < capacities.length; index += 1) {
    assert.ok(capacities[index] >= capacities[index - 1], `capacity fell from ${capacities[index - 1]} to ${capacities[index]}`);
  }
});

test('the recommendation is the fewest people that still cover the peak week', () => {
  const ladder = headcountLadder(project(), { demandLow: 120, demandHigh: 200 });
  if (ladder.recommended !== null) {
    const row = ladder.rows.find((entry) => entry.operators === ladder.recommended);
    assert.ok(row?.coversHigh, 'the recommended row covers the high demand');
    const cheaper = ladder.rows.filter((entry) => entry.operators < ladder.recommended!);
    assert.equal(cheaper.every((entry) => !entry.coversHigh), true, 'nothing below it covers the high demand');
  }
});

test('a demand nothing can reach leaves no recommendation', () => {
  const ladder = headcountLadder(project(), { demandLow: 50_000, demandHigh: 90_000 });
  assert.equal(ladder.recommended, null);
  assert.equal(ladder.rows.every((row) => !row.coversHigh), true);
});

test('covering the low week comes with covering the high week', () => {
  const ladder = headcountLadder(project(), { demandLow: 120, demandHigh: 200 });
  for (const row of ladder.rows) {
    if (row.coversHigh) assert.equal(row.coversLow, true, `${row.operators} covers the peak, so it covers the low week`);
  }
});

test('cost per piece is the labour for that headcount plus the material, never material alone', () => {
  const ladder = headcountLadder(project(), { demandLow: 120, demandHigh: 200 });
  const material = withDefaults(project()).costing.materialPerUnit;
  for (const row of ladder.rows) {
    assert.ok(row.labourPerPiece !== null && row.labourPerPiece > 0);
    assert.ok(Math.abs((row.costPerPiece ?? 0) - ((row.labourPerPiece ?? 0) + material)) < 1e-9);
  }
});

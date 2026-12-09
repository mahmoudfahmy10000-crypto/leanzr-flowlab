import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildChangeoverPlan } from './changeover-engine.ts';
import type { Workstation } from '../types/flowlab.ts';

const mkStations = (count: number): Workstation[] =>
  Array.from({ length: count }, (_, idx) => ({
    id: `s${idx + 1}`,
    code: `ST-${String(idx + 1).padStart(2, '0')}`,
    name: `Station ${idx + 1}`,
    operatorCount: 1,
    position: idx + 1,
  }));

describe('Zero-Teardown Changeover Engine', () => {
  it('saves massive units with Rolling Wave vs Full Drain on a 40-station Top Load -> Front Load switch', () => {
    const stations = mkStations(40);
    const plan = buildChangeoverPlan({
      fromModelName: 'Top Load',
      toModelName: 'Front Load',
      stations,
      taktSeconds: 45,
      fromOperators: 40,
      toOperators: 20,
      smedStations: [
        { stationId: 's15', internalSetupSec: 180, externalSetupSec: 300, fixtureNote: 'Drum jig' },
        { stationId: 's25', internalSetupSec: 90, externalSetupSec: 180, fixtureNote: 'Control panel' },
      ],
      breakStartsAtMinute: 180,
      unitValue: 500,
    });

    const drain = plan.scenarios.find((s) => s.id === 'drain_fill')!;
    const wave = plan.scenarios.find((s) => s.id === 'rolling_wave')!;
    const breakAligned = plan.scenarios.find((s) => s.id === 'break_aligned')!;

    assert.equal(plan.totalStations, 40);
    assert.equal(plan.smedSwapCount, 2);
    assert.equal(plan.crewDelta, -20);
    assert.ok(drain.lostUnits >= 40);
    assert.equal(wave.lostUnits, 4); // 180s / 45s = 4 units
    assert.ok(wave.savedUnitsVsDrain >= 36);
    assert.equal(breakAligned.lostUnits, 2); // 90s / 45s = 2 units (heaviest 180s happens in break!)
    assert.equal(plan.heaviestSmedStationCode, 'ST-15');
    // Travel to ST-15 = 14 * 45 / 60 = 10.5 min -> launch at 180 - 10.5 = 169.5 min
    assert.equal(plan.recommendedLastUnitMinute, 169.5);
  });

  it('allocates expansion pockets when scaling up from 40 to 50 operators', () => {
    const stations = mkStations(40);
    const plan = buildChangeoverPlan({
      fromModelName: 'Model A (40)',
      toModelName: 'Model B (50)',
      stations,
      taktSeconds: 40,
      fromOperators: 40,
      toOperators: 50,
      smedStations: [{ stationId: 's10', internalSetupSec: 120, externalSetupSec: 200 }],
    });

    assert.equal(plan.crewDelta, 10);
    assert.equal(plan.flexAccordionCount, 10);
    assert.equal(plan.commonCoreCount, 29);
    assert.ok(plan.smedChecklist.some((c) => c.includes('10')));
  });

  it('keeps pit-crew prep lead ahead of the rolling wave flag', () => {
    const stations = mkStations(10);
    const plan = buildChangeoverPlan({
      fromModelName: 'A',
      toModelName: 'B',
      stations,
      taktSeconds: 60,
      fromOperators: 10,
      toOperators: 10,
      smedStations: [],
      pitCrewLeadStations: 3,
    });

    const st6 = plan.waveTimeline.find((r) => r.stationCode === 'ST-06')!;
    assert.equal(st6.flagArrivesAtMin, 5);
    assert.equal(st6.pitCrewPrepAtMin, 2);
  });
});

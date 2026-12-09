import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { runBlockLayoutOptimization, validateBeforeSolve } from './block-constraints.ts';
import { analyzeMixedModelDrift, balanceOfflineFeeders, cleanTimeStudyReadings, computeUCellCrossOver, explainDeadlocks, generateFlexManningTable, generateRampUpPlan, findMinDisruptionPlan, simulateLineVariability, solveBottleneckKaizenOptions, suggestAutoClusters } from './line-balancing-automation.ts';
import type { FlowProject, Task, Workstation } from '../types/flowlab.ts';

const st = (id: string, code: string, position: number, side: 'L' | 'R' | 'center' = 'center', capabilities: string[] = []): Workstation => ({
  id, code, name: code, operatorCount: 1, position, side, capabilities,
});

const task = (id: string, code: string, duration: number, overrides: Partial<Task> = {}): Task => ({
  id, code, name: code, duration, category: 'VA', predecessors: [], assignedStationId: null, ergonomics: 'low', ...overrides,
});

const mkStation = (id: string, code: string, overrides: Partial<Workstation> = {}): Workstation => ({
  id, code, name: code, operatorCount: 1, ...overrides,
});

const mkTask = (id: string, code: string, duration: number, assignedStationId: string | null = null): Task => ({
  id, code, name: code, duration, category: 'VA', predecessors: [], assignedStationId, ergonomics: 'low',
});

describe('block-constraints pre-solve & layout optimizer', () => {
  it('anchors the drum on ST-04, keeps ST-04 partially open, and places bracket before drum and final bolt after drum', () => {
    const project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'> = {
      layout: { type: 'two-sided' },
      stations: [
        st('s1', 'ST-01', 1, 'L', ['air']),
        st('s2', 'ST-02', 2, 'L', ['air']),
        st('s3', 'ST-03', 3, 'L', ['air']),
        st('s4', 'ST-04', 4, 'L', ['air', 'drum_hoist']),
        st('s5', 'ST-05', 5, 'L', ['air']),
      ],
      tasks: [
        task('t_bracket', 'OP-030', 30, {
          elements: [
            { id: 'e1', name: 'Step 1', humanSec: 5 },
            { id: 'e2', name: 'Step 2', humanSec: 5 },
            { id: 'e3', name: 'Step 3', humanSec: 4 },
            { id: 'e4', name: 'Step 4', humanSec: 4 },
            { id: 'e5', name: 'Step 5', humanSec: 4 },
            { id: 'e6', name: 'Final bolt 1', humanSec: 4 },
            { id: 'e7', name: 'Final bolt 2', humanSec: 4 },
          ],
        }),
        task('t_drum', 'OP-040', 25, { assignedStationId: 's4' }),
      ],
      workBlocks: [
        {
          id: 'blk_holder',
          name: 'بلوك هولدر البراكت (5 خطوات)',
          parentTaskIds: ['t_bracket'],
          elementIds: ['e1', 'e2', 'e3', 'e4', 'e5'],
          mode: 'windowed',
          side: 'L',
          requiredCapabilities: ['air'],
          window: { beforeBlockIds: ['blk_drum'] },
        },
        {
          id: 'blk_drum',
          name: 'حطّ الدرام',
          parentTaskIds: ['t_drum'],
          mode: 'pinned',
          side: 'L',
          fixedStationId: 's4',
          requiredCapabilities: ['drum_hoist'],
        },
        {
          id: 'blk_final',
          name: 'ربط نهائي بعد الدرام',
          parentTaskIds: ['t_bracket'],
          elementIds: ['e6', 'e7'],
          mode: 'windowed',
          side: 'L',
          window: { afterBlockIds: ['blk_drum'] },
        },
      ],
    };

    const result = runBlockLayoutOptimization(project, 60);
    assert.equal(result.ok, true, JSON.stringify(result.preSolve.issues));
    assert.equal(result.preSolve.remainingCapacity.s4, 35);
    const holder = result.schedule.find((s) => s.blockId === 'blk_holder')!;
    const drum = result.schedule.find((s) => s.blockId === 'blk_drum')!;
    const finalBolt = result.schedule.find((s) => s.blockId === 'blk_final')!;
    assert.ok(holder.position <= 4);
    assert.equal(drum.stationId, 's4');
    assert.ok(finalBolt.position >= 4);
  });

  it('captures hidden L/R synchronization wait time on mated two-sided stations', () => {
    const result = runBlockLayoutOptimization({
      layout: { type: 'two-sided' },
      stations: [st('s1l', 'ST-01L', 1, 'L'), st('s1r', 'ST-01R', 1, 'R')],
      tasks: [task('t1', 'OP-01', 20), task('t2', 'OP-02', 15)],
      workBlocks: [
        { id: 'b_left', name: 'Left prep', parentTaskIds: ['t1'], mode: 'atomic', side: 'L' },
        { id: 'b_right', name: 'Right mount', parentTaskIds: ['t2'], mode: 'atomic', side: 'R' },
      ],
      blockEdges: [{ fromBlockId: 'b_left', toBlockId: 'b_right', kind: 'hard' }],
    }, 60);

    assert.equal(result.ok, true);
    const right = result.schedule.find((s) => s.blockId === 'b_right')!;
    assert.equal(right.startSec, 20);
    assert.equal(right.endSec, 35);
    assert.equal(right.waitSec, 20);
    assert.equal(result.totalWaitSec, 20);
  });

  it('rejects a pinned block placed on the wrong side of a two-sided line', () => {
    const report = validateBeforeSolve({
      layout: { type: 'two-sided' },
      stations: [st('s1', 'ST-01', 1, 'R')],
      tasks: [task('t1', 'OP-010', 20)],
      workBlocks: [{ id: 'b1', name: 'Left motor', parentTaskIds: ['t1'], mode: 'pinned', side: 'L', fixedStationId: 's1' }],
    }, 60);
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((i) => i.code === 'pinned_side_conflict'));
  });

  it('detects a block-level cycle before the optimizer runs', () => {
    const report = validateBeforeSolve({
      stations: [st('s1', 'ST-01', 1), st('s2', 'ST-02', 2)],
      tasks: [task('t1', 'OP-010', 10), task('t2', 'OP-020', 10)],
      workBlocks: [
        { id: 'b1', name: 'B1', parentTaskIds: ['t1'], mode: 'atomic' },
        { id: 'b2', name: 'B2', parentTaskIds: ['t2'], mode: 'atomic' },
      ],
      blockEdges: [
        { fromBlockId: 'b1', toBlockId: 'b2', kind: 'hard' },
        { fromBlockId: 'b2', toBlockId: 'b1', kind: 'hard' },
      ],
    }, 60);
    assert.equal(report.ok, false);
    assert.ok(report.issues.some((i) => i.code === 'block_cycle'));
  });

  it('suggests parallel station when an indivisible block exceeds takt', () => {
    const result = runBlockLayoutOptimization({
      stations: [st('s1', 'ST-01', 1)],
      tasks: [task('t1', 'OP-BIG', 75)],
    }, 60);
    assert.equal(result.ok, false);
    assert.ok(result.suggestions.some((s) => s.kind === 'parallel_station'));
  });
});

test('Product orientation prevents placing a bottom block on an upright station and catches pinned mismatch', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1, orientation: 'upright' });
  const s2 = mkStation('s2', 'ST-02', { position: 2, orientation: 'bottom' });
  const tBottom = mkTask('t1', 'OP-BOT', 20);
  const res = runBlockLayoutOptimization({
    stations: [s1, s2],
    tasks: [tBottom],
    workBlocks: [
      { id: 'b_bot', name: 'Bottom Feet', parentTaskIds: ['t1'], mode: 'atomic', orientation: 'bottom' },
    ],
  }, 40);
  assert.equal(res.ok, true);
  assert.equal(res.schedule.find((b) => b.blockId === 'b_bot')?.stationId, 's2');

  const badPre = validateBeforeSolve({
    stations: [s1, s2],
    tasks: [tBottom],
    workBlocks: [
      { id: 'b_bot_bad', name: 'Bottom Feet', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1', orientation: 'bottom' },
    ],
  }, 40);
  assert.equal(badPre.ok, false);
  assert.ok(badPre.issues.some((i) => i.code === 'pinned_orientation_conflict'));
});

test('Zone collision on two-sided mated stations serializes same-zone L/R blocks and counts wait time', () => {
  const sL = mkStation('sL', 'ST-1L', { position: 1, side: 'L' });
  const sR = mkStation('sR', 'ST-1R', { position: 1, side: 'R' });
  const t1 = mkTask('t1', 'OP-L-TOP', 25);
  const t2 = mkTask('t2', 'OP-R-TOP', 20);
  const res = runBlockLayoutOptimization({
    stations: [sL, sR],
    tasks: [t1, t2],
    layout: { type: 'two-sided' },
    workBlocks: [
      { id: 'bL', name: 'Top Panel Left', parentTaskIds: ['t1'], mode: 'atomic', side: 'L', zone: 'top' },
      { id: 'bR', name: 'Top Panel Right', parentTaskIds: ['t2'], mode: 'atomic', side: 'R', zone: 'top' },
    ],
  }, 60);
  assert.equal(res.ok, true);
  assert.equal(res.zoneCollisions.length, 1);
  assert.equal(res.zoneCollisions[0].waitSec, 25);
  const rightRow = res.schedule.find((r) => r.blockId === 'bR')!;
  assert.equal(rightRow.startSec, 25);
  assert.equal(rightRow.endSec, 45);
});

test('Offline sub-assembly suggests pulling over-takt block and auto-pulls when enabled', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const tPin = mkTask('t1', 'OP-DRUM', 35);
  const tBrk = mkTask('t2', 'OP-BRACKET', 25);
  const baseProject = {
    stations: [s1],
    tasks: [tPin, tBrk],
    workBlocks: [
      { id: 'b_pin', name: 'Drum', parentTaskIds: ['t1'], mode: 'pinned' as const, fixedStationId: 's1' },
      { id: 'b_brk', name: 'Bracket 5-Step', parentTaskIds: ['t2'], mode: 'atomic' as const, canMoveOffline: true },
    ],
  };

  const suggestOnly = runBlockLayoutOptimization(baseProject, 45);
  assert.equal(suggestOnly.ok, false);
  assert.ok(suggestOnly.suggestions.some((sg) => sg.kind === 'offline_subassembly'));

  const autoPull = runBlockLayoutOptimization(baseProject, 45, { autoOfflineOverTakt: true });
  assert.equal(autoPull.ok, true);
  assert.equal(autoPull.offlineBlocks.length, 1);
  assert.equal(autoPull.offlineBlocks[0].blockId, 'b_brk');
  assert.equal(autoPull.bottleneckSec, 35);
});

test('Time lag (minLagSec & maxLagSec) and immediate adjacency are enforced', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const s2 = mkStation('s2', 'ST-02', { position: 2 });
  const t1 = mkTask('t1', 'OP-GLUE', 10);
  const t2 = mkTask('t2', 'OP-PRESS', 10);
  const res = runBlockLayoutOptimization({
    stations: [s1, s2],
    tasks: [t1, t2],
    workBlocks: [
      { id: 'b1', name: 'Apply Glue', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1' },
      { id: 'b2', name: 'Press Cover', parentTaskIds: ['t2'], mode: 'atomic' },
    ],
    blockEdges: [
      { fromBlockId: 'b1', toBlockId: 'b2', kind: 'time_lag', minLagSec: 15, maxLagSec: 20 },
    ],
  }, 50);
  assert.equal(res.ok, true);
  const b2 = res.schedule.find((r) => r.blockId === 'b2')!;
  assert.equal(b2.stationId, 's1');
  assert.equal(b2.startSec, 25); // 10s glue + 15s minLagSec cure
});

test('Tool-change penalty and Ergonomic high-strain cap keep stations clean and sustainable', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const s2 = mkStation('s2', 'ST-02', { position: 2 });
  const t1 = mkTask('t1', 'OP-HEAVY-1', 20);
  const t2 = mkTask('t2', 'OP-HEAVY-2', 20);
  const res = runBlockLayoutOptimization({
    stations: [s1, s2],
    tasks: [t1, t2],
    layout: { type: 'single', toolChangeSec: 5, maxHighErgoPerStation: 1 },
    workBlocks: [
      { id: 'h1', name: 'Lift Motor', parentTaskIds: ['t1'], mode: 'atomic', toolId: 'hoist', ergonomics: 'high' },
      { id: 'h2', name: 'Lift Drum', parentTaskIds: ['t2'], mode: 'atomic', toolId: 'air_gun', ergonomics: 'high' },
    ],
  }, 50);
  assert.equal(res.ok, true);
  const st1 = res.schedule.find((r) => r.blockId === 'h1')!.stationId;
  const st2 = res.schedule.find((r) => r.blockId === 'h2')!.stationId;
  assert.notEqual(st1, st2); // maxHighErgoPerStation=1 separates heavy lifts
  assert.equal(res.totalToolChangeSec, 0);
});

test('Auto Man-Machine Overlap schedules manual block inside automatic machine window', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const tMach = mkTask('t1', 'OP-PRESS', 25);
  tMach.kind = 'machine';
  const tMan = mkTask('t2', 'OP-PREP', 15);
  const res = runBlockLayoutOptimization({
    stations: [s1],
    tasks: [tMach, tMan],
    workBlocks: [
      { id: 'bm', name: 'Auto Press', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1' },
      { id: 'bh', name: 'Manual Prep', parentTaskIds: ['t2'], mode: 'atomic' },
    ],
  }, 30);
  assert.equal(res.ok, true);
  assert.equal(res.bottleneckSec, 25);
  assert.equal(res.totalOverlapSavedSec, 15);
});

test('Auto QA / Poka-Yoke places inspection strictly after critical and before cover', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const s2 = mkStation('s2', 'ST-02', { position: 2 });
  const s3 = mkStation('s3', 'ST-03', { position: 3 });
  const tCrit = mkTask('t1', 'OP-WELD', 20);
  const tInsp = mkTask('t2', 'OP-LEAK-QA', 15);
  const tCov = mkTask('t3', 'OP-COVER', 20);
  const res = runBlockLayoutOptimization({
    stations: [s1, s2, s3],
    tasks: [tCrit, tInsp, tCov],
    workBlocks: [
      { id: 'bc', name: 'Weld', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1', qaRole: 'critical' },
      { id: 'bi', name: 'Leak Check', parentTaskIds: ['t2'], mode: 'atomic', qaRole: 'inspection' },
      { id: 'bv', name: 'Close Cover', parentTaskIds: ['t3'], mode: 'pinned', fixedStationId: 's3', qaRole: 'cover' },
    ],
  }, 30);
  assert.equal(res.ok, true);
  const posCrit = res.schedule.find((r) => r.blockId === 'bc')!.position;
  const posInsp = res.schedule.find((r) => r.blockId === 'bi')!.position;
  const posCov = res.schedule.find((r) => r.blockId === 'bv')!.position;
  assert.ok(posInsp >= posCrit && posInsp <= posCov);
});

test('Automation suite: Feeder balancing, U-Cell cross-over, Ramp-Up, Flex-Manning, and Time Study cleaner', () => {
  const benches = balanceOfflineFeeders([
    { blockId: 'a', label: 'A', durationSec: 25 },
    { blockId: 'b', label: 'B', durationSec: 25 },
    { blockId: 'c', label: 'C', durationSec: 15 },
  ], 40);
  assert.equal(benches.length, 2);

  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const s2 = mkStation('s2', 'ST-02', { position: 2 });
  const pairs = computeUCellCrossOver({ s1: 18, s2: 17 }, [s1, s2], 40, 2.5);
  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].combinedSec, 37.5);

  const t1 = mkTask('t1', 'OP-1', 20);
  const t2 = mkTask('t2', 'OP-2', 20);
  const proj = { stations: [s1, s2], tasks: [t1, t2] };
  const ramp = generateRampUpPlan(proj, 30);
  assert.equal(ramp.length, 3);
  assert.ok(ramp[0].effectiveBottleneckSec > ramp[2].effectiveBottleneckSec);

  const flex = generateFlexManningTable(proj, 30);
  assert.equal(flex.length, 5);

  const cleaned = cleanTimeStudyReadings([20, 21, 20, 22, 19, 85]);
  assert.deepEqual(cleaned.outliers, [85]);
  assert.ok(cleaned.meanSec >= 20 && cleaned.meanSec <= 21);
});

test('Periodic tasks (everyNUnits) amortize per-unit load and warn when two periodic tasks share a station', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const t1 = mkTask('t1', 'OP-BOX', 30);
  const t2 = mkTask('t2', 'OP-GAUGE', 40);
  const res = runBlockLayoutOptimization({
    stations: [s1],
    tasks: [t1, t2],
    workBlocks: [
      { id: 'p1', name: 'Swap Carton', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1', everyNUnits: 10 },
      { id: 'p2', name: 'QA Gauge', parentTaskIds: ['t2'], mode: 'pinned', fixedStationId: 's1', everyNUnits: 20 },
    ],
  }, 20);
  assert.equal(res.ok, true);
  assert.equal(res.bottleneckSec, 5); // 30/10 + 40/20 = 5s amortized
  assert.ok(res.suggestions.some((sg) => sg.kind === 'periodic_spike'));
});

test('Conveyor pitch limit flags conveyor_drift when station exceeds moving conveyor boundary', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const t1 = mkTask('t1', 'OP-1', 38);
  const res = runBlockLayoutOptimization({
    stations: [s1],
    tasks: [t1],
    layout: { type: 'single', conveyorPitchSec: 35 },
  }, 40);
  assert.ok(res.suggestions.some((sg) => sg.kind === 'conveyor_drift'));
});

test('Mixed-Model Drift & Auto Heijunka generates smoothed sequence and flags heavy-model overrun', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const t1 = mkTask('t1', 'OP-INV', 30, 's1');
  t1.modelTimes = { m1: 25, m2: 45 };
  const report = analyzeMixedModelDrift({
    stations: [s1],
    tasks: [t1],
    models: [
      { id: 'm1', name: 'Standard 7kg', mixPercent: 70 },
      { id: 'm2', name: 'Inverter 9kg', mixPercent: 30 },
    ],
  }, 35);
  assert.equal(report.hasMultipleModels, true);
  assert.equal(report.heijunkaSequence.length, 10);
  assert.equal(report.stationDrifts[0].atRisk, true);
  assert.equal(report.stationDrifts[0].threeConsecutiveDriftSec, 30);
});

test('Auto-Cluster, 120-Cycle Variability Simulation, and Deadlock Explainer work accurately', () => {
  const t1 = mkTask('t1', 'OP-1', 12);
  t1.toolsAndFixtures = ['air_gun_8mm'];
  const t2 = mkTask('t2', 'OP-2', 14);
  t2.toolsAndFixtures = ['air_gun_8mm'];
  const clusters = suggestAutoClusters({ tasks: [t1, t2], layout: { type: 'single', toolChangeSec: 4 } });
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].estimatedSavedSec, 4);

  const s1 = mkStation('s1', 'ST-01', { position: 1, side: 'L' });
  const s2 = mkStation('s2', 'ST-02', { position: 2 });
  const sim = simulateLineVariability({ s1: 30, s2: 30 }, [s1, s2], 35, 10, 120);
  assert.ok(sim.theoreticalHourly > 0);
  assert.ok(sim.effectiveHourly <= sim.theoreticalHourly);
  assert.ok(sim.recommendedBuffers.length >= 1);

  const bad = validateBeforeSolve({
    stations: [s1],
    tasks: [t1],
    workBlocks: [{ id: 'bad', name: 'Wrong Side', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1', side: 'R' }],
  }, 40);
  const fixes = explainDeadlocks(bad, { stations: [s1] });
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].issueCode, 'pinned_side_conflict');
});

test('Auto-Kaizen Bottleneck Solver ranks cheapest-to-most-expensive options and Min-Disruption finds minimal move', () => {
  const s1 = mkStation('s1', 'ST-01', { position: 1 });
  const s2 = mkStation('s2', 'ST-02', { position: 2 });
  const t1 = mkTask('t1', 'OP-1', 30, 's1');
  const t2 = mkTask('t2', 'OP-2', 20, 's1');
  const kaizen = solveBottleneckKaizenOptions({
    stations: [s1],
    tasks: [t1, t2],
    workBlocks: [
      { id: 'b1', name: 'Drum', parentTaskIds: ['t1'], mode: 'pinned', fixedStationId: 's1' },
      { id: 'b2', name: 'Bracket', parentTaskIds: ['t2'], mode: 'atomic', canMoveOffline: true },
    ],
  }, 40);
  assert.ok(kaizen.length >= 3);
  assert.equal(kaizen[0].kind, 'offline_feeder');
  assert.equal(kaizen[0].meetsTakt, true);

  const minPlan = findMinDisruptionPlan({ stations: [s1, s2], tasks: [t1, t2] }, 35);
  assert.equal(minPlan.found, true);
  assert.equal(minPlan.minMovesRequired, 1);
  assert.equal(minPlan.movedBlocks[0].toStationCode, 'ST-02');
});

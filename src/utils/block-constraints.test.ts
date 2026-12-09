import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runBlockLayoutOptimization, validateBeforeSolve } from './block-constraints.ts';
import type { FlowProject, Task, Workstation } from '../types/flowlab.ts';

const st = (id: string, code: string, position: number, side: 'L' | 'R' | 'center' = 'center', capabilities: string[] = []): Workstation => ({
  id, code, name: code, operatorCount: 1, position, side, capabilities,
});

const task = (id: string, code: string, duration: number, overrides: Partial<Task> = {}): Task => ({
  id, code, name: code, duration, category: 'VA', predecessors: [], assignedStationId: null, ergonomics: 'low', ...overrides,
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

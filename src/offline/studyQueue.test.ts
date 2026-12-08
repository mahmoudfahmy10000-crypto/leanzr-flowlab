/**
 * The offline queue, tested where it matters: what happens to a study when the push succeeds,
 * when the server refuses it, and when there is no connection at all.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { flushQueuedStudies, memoryStore, queueStudy, queuedStudies, type QueuedStudy } from './studyQueue.ts';

const entry = (studyId: string, cycles: number[] = [4.2]): QueuedStudy => ({
  studyId,
  name: `دراسة ${studyId}`,
  elements: [{ id: 'el-1', name: 'عنصر', rating: 100, allowance: 0, frequency: 1, cycles }],
  queuedAt: '2026-12-08T00:00:00.000Z',
  attempts: 1,
  revision: 1,
});

test('a queued study is held until it is pushed', async () => {
  const store = memoryStore();
  await queueStudy(entry('std_1'), store);
  await queueStudy(entry('std_2'), store);
  assert.deepEqual((await queuedStudies(store)).map((held) => held.studyId).sort(), ['std_1', 'std_2']);
});

test('a study that reaches the server leaves the queue', async () => {
  const store = memoryStore([entry('std_1')]);
  const pushed: string[] = [];
  const result = await flushQueuedStudies(async (held) => { pushed.push(held.studyId); return 'saved'; }, store);
  assert.deepEqual(pushed, ['std_1']);
  assert.equal(result.synced, 1);
  assert.equal(result.pending, 0);
  assert.deepEqual(await queuedStudies(store), []);
});

test('a push that cannot go through stays in the queue', async () => {
  const store = memoryStore([entry('std_1')]);
  const result = await flushQueuedStudies(async () => 'retry', store);
  assert.equal(result.synced, 0);
  assert.equal(result.pending, 1);
  const held = await queuedStudies(store);
  assert.equal(held.length, 1);
  assert.deepEqual(held[0].elements[0].cycles, [4.2], 'the measurement is still there');
});

test('a refused push is reported as a conflict and is never dropped', async () => {
  const store = memoryStore([entry('std_1'), entry('std_2')]);
  const result = await flushQueuedStudies(async (held) => (held.studyId === 'std_2' ? 'conflict' : 'saved'), store);
  assert.equal(result.synced, 1);
  assert.equal(result.pending, 1);
  assert.equal(result.conflictStudyId, 'std_2');
  assert.deepEqual((await queuedStudies(store)).map((held) => held.studyId), ['std_2']);
});

test('a second flush after the connection returns drains what is left', async () => {
  const store = memoryStore([entry('std_1')]);
  const first = await flushQueuedStudies(async () => 'retry', store);
  assert.equal(first.pending, 1);
  const second = await flushQueuedStudies(async () => 'saved', store);
  assert.equal(second.synced, 1);
  assert.deepEqual(await queuedStudies(store), []);
});

test('an empty queue is a no-op, not an error', async () => {
  const result = await flushQueuedStudies(async () => 'saved', memoryStore());
  assert.deepEqual(result, { synced: 0, pending: 0, conflictStudyId: null, reason: null });
});

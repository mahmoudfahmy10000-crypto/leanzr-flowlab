import test from 'node:test';
import assert from 'node:assert/strict';
import { runRPWOptimization, runSmoothnessLeveling } from './line-balancing-optimizer.ts';
import type { Task, Workstation } from '../types/flowlab.ts';
import { stationRefusal } from './optimizer-constraints.ts';

const task = (id: string, duration: number, station: string | null = null, extra: Partial<Task> = {}): Task => ({
  id, code: `OP-${id}`, name: `Task ${id}`, duration, category: 'VA', predecessors: [],
  assignedStationId: station, ergonomics: 'low', ...extra,
});
const station = (id: string, extra: Partial<Workstation> = {}): Workstation => ({
  id, code: `ST-${id.toUpperCase()}`, name: `Station ${id}`, operatorCount: 1, ...extra,
});
const stationOf = (tasks: Task[], id: string) => tasks.find((entry) => entry.id === id)?.assignedStationId ?? null;

test('a task tied to its station is never moved by packing', () => {
  const stations = [station('s1'), station('s2')];
  const tasks = [task('A', 40, 's1'), task('B', 40, 's1', { fixedStation: true }), task('C', 40, null)];
  const result = runRPWOptimization(tasks, 80, stations);
  assert.equal(stationOf(result.tasks, 'B'), 's1');
  assert.equal(result.assessment.status === 'invalid', false);
});

test('a machine cell keeps its own tasks and receives nothing', () => {
  const stations = [station('s1'), station('s2', { fixed: true })];
  const tasks = [task('A', 40, 's2'), task('B', 40, null), task('C', 40, null)];
  const result = runRPWOptimization(tasks, 80, stations);
  assert.equal(stationOf(result.tasks, 'A'), 's2', 'the machine cell keeps its task');
  assert.equal(result.tasks.filter((entry) => entry.assignedStationId === 's2').length, 1, 'and receives no other task');
});

test('tasks in one zone land on the same station', () => {
  const stations = [station('s1'), station('s2')];
  const tasks = [
    task('A', 30, null, { zoneId: 'weld' }), task('B', 30, null, { zoneId: 'weld' }),
    task('C', 30, null), task('D', 30, null),
  ];
  const result = runRPWOptimization(tasks, 100, stations);
  assert.equal(stationOf(result.tasks, 'A'), stationOf(result.tasks, 'B'));
});

test('tasks that must stay apart never share a station', () => {
  const stations = [station('s1'), station('s2')];
  const tasks = [task('A', 20, null, { apartFrom: ['B'] }), task('B', 20, null), task('C', 20, null)];
  const result = runRPWOptimization(tasks, 100, stations);
  assert.notEqual(stationOf(result.tasks, 'A'), stationOf(result.tasks, 'B'));
});

test('a skill requirement keeps work off a station that does not have the skill', () => {
  const stations = [station('s1', { skills: ['welding'] }), station('s2', { skills: ['packing'] })];
  const tasks = [task('A', 20, null, { requiredSkills: ['welding'] }), task('B', 20, null)];
  const result = runRPWOptimization(tasks, 100, stations);
  assert.equal(stationOf(result.tasks, 'A'), 's1');
});

test('a task no station can take is left unassigned and the refusal is reported', () => {
  const stations = [station('s1', { skills: ['packing'] })];
  const tasks = [task('A', 20, null, { requiredSkills: ['welding'] })];
  const result = runRPWOptimization(tasks, 100, stations);
  assert.equal(stationOf(result.tasks, 'A'), null);
  assert.ok(result.assessment.reasons.some((reason) => reason.code === 'optimizer_constraint'));
});

test('leveling leaves a pinned task where it stands', () => {
  const stations = [station('s1'), station('s2')];
  const tasks = [task('A', 40, 's1'), task('B', 10, 's1', { fixedStation: true }), task('C', 50, 's2')];
  const result = runSmoothnessLeveling(stations, tasks, 100);
  assert.equal(stationOf(result.tasks, 'B'), 's1');
});

test('leveling refuses to split a zone across stations', () => {
  const stations = [station('s1'), station('s2')];
  const tasks = [
    task('A', 30, 's1', { zoneId: 'weld' }), task('B', 30, 's1', { zoneId: 'weld' }),
    task('C', 10, 's1'), task('D', 60, 's2'),
  ];
  const result = runSmoothnessLeveling(stations, tasks, 100);
  assert.equal(stationOf(result.tasks, 'A'), stationOf(result.tasks, 'B'));
});

test('the optimizer refuses a station that does not mount the tool the step needs', () => {
  const station: Workstation = { id: 's1', code: 'ST-01', name: 'ST-01', operatorCount: 1, capabilities: ['Torque driver'] };
  const needsLaser: Task = {
    id: '1', code: 'OP-010', name: 'OP-010', duration: 60, category: 'VA', predecessors: [],
    assignedStationId: null, ergonomics: 'low', toolsAndFixtures: ['Laser fixture'],
  };
  const refusal = stationRefusal(
    { id: '1', duration: 60, members: [needsLaser], predecessors: [], pinnedStationId: null },
    station, new Map(), [needsLaser],
  );
  assert.equal(refusal?.code, 'tool');
  assert.match(refusal!.message, /Laser fixture/);
  assert.match(refusal!.message, /ST-01/);
  // A station that records no capabilities is unknown, so the move is allowed.
  const silent: Workstation = { id: 's2', code: 'ST-02', name: 'ST-02', operatorCount: 1 };
  assert.equal(stationRefusal(
    { id: '1', duration: 60, members: [needsLaser], predecessors: [], pinnedStationId: null },
    silent, new Map(), [needsLaser],
  ), null);
});

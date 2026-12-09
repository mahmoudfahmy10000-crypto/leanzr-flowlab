import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject, OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { skillMatrix } from './skill-matrix.ts';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 400, demandPeriodDays: 1, shiftsPerDay: 1,
  hoursPerShift: 8, plannedDowntimeMinutesPerShift: 0,
  oeeTargetPercent: 100, targetBufferPercent: 0,
};

const station = (id: string): Workstation => ({ id, code: id.toUpperCase(), name: id, operatorCount: 1, labourMode: 'fixed' });
const task = (id: string, stationId: string): Task => ({
  id, code: `OP-${id}`, name: id, duration: 20, category: 'VA', predecessors: [],
  assignedStationId: stationId, ergonomics: 'low',
});

const project = (): FlowProject => ({
  id: 'p1', name: 'خط', partNumber: '', plantLocation: '', lastModified: new Date().toISOString(),
  operatingParams: params,
  stations: [station('st1'), station('st2'), station('st3'), station('st4')],
  tasks: [task('t1', 'st1'), task('t2', 'st2'), task('t3', 'st3'), task('t4', 'st4')],
  scenarios: [],
  skillLevels: [
    { id: 'l1', name: 'مبتدئ', factor: 0.8 },
    { id: 'l2', name: 'متوسط', factor: 1 },
  ],
  workers: [
    { id: 'w1', name: 'أحمد', stationLevels: { st1: 'l2', st2: 'l2' } },
    { id: 'w2', name: 'سيد', stationLevels: { st1: 'l2' } },
    { id: 'w3', name: 'مصطفى', stationLevels: {} },
  ],
  // st2 has one person, st3 has one person with no recorded level, st4 has nobody at all.
  stationWorkers: { st1: ['w1', 'w2'], st2: ['w1'], st3: ['w3'] },
});

test('the matrix reads each person against every station', () => {
  const matrix = skillMatrix(project());
  assert.equal(matrix.rows.length, 3);
  const ahmed = matrix.rows.find((row) => row.workerId === 'w1');
  assert.equal(ahmed?.cells.st1.levelName, 'متوسط');
  assert.equal(ahmed?.cells.st3.levelName, null, 'a station with no recorded level is empty, not zero');
  assert.equal(ahmed?.coveredCount, 2);
  assert.equal(matrix.rows.find((row) => row.workerId === 'w3')?.coveredCount, 0);
});

test('a station one person can run is a single point of failure, and a station with nobody is worse', () => {
  const matrix = skillMatrix(project());
  const single = matrix.singleCovered.map((entry) => entry.code);
  assert.deepEqual(single.sort(), ['ST2', 'ST3'], 'two people on a stage is not a single point of failure');
  assert.deepEqual(matrix.uncovered.map((entry) => entry.code), ['ST4']);
});

test('the training plan never suggests the person who is already the only cover, or one who already has the level', () => {
  const matrix = skillMatrix(project());
  assert.ok(matrix.suggestions.length > 0, 'a gap with somebody else on the line gets a suggestion');
  for (const suggestion of matrix.suggestions) {
    const station = matrix.stations.find((entry) => entry.stationId === suggestion.stationId);
    const covering = (station?.workers ?? []).map((person) => person.id);
    assert.equal(covering.includes(suggestion.workerId), false, `${suggestion.workerName} already covers ${suggestion.stationCode}`);
    const row = matrix.rows.find((entry) => entry.workerId === suggestion.workerId);
    assert.equal(row?.cells[suggestion.stationId].levelName ?? null, null, 'training is only suggested where the level is missing');
  }
});

test('the worst gap is listed first', () => {
  const matrix = skillMatrix(project());
  const rank = (value: number | null) => (value === null ? Number.POSITIVE_INFINITY : value);
  const losses = matrix.suggestions.map((suggestion) => rank(suggestion.lostUnits));
  assert.deepEqual(losses, [...losses].sort((a, b) => b - a), 'biggest loss first');
});

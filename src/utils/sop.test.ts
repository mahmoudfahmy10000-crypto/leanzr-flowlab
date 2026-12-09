import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject, OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { buildSop } from './sop.ts';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 400, demandPeriodDays: 1, shiftsPerDay: 1,
  hoursPerShift: 8, plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
};
const station = (id: string, code: string): Workstation => ({ id, code, name: `محطة ${code}`, operatorCount: 1 });
const task = (id: string, stationId: string | null, category: 'VA' | 'NVA'): Task => ({
  id, code: `OP-${id}`, name: id, duration: 20, category, predecessors: [],
  assignedStationId: stationId, ergonomics: 'low',
});

const project = (): FlowProject => ({
  id: 'p1', name: 'خط السخان', partNumber: 'HX-30', plantLocation: '', lastModified: new Date().toISOString(),
  operatingParams: params,
  stations: [station('st1', 'ST-01'), station('st2', 'ST-02'), station('st3', 'ST-03')],
  tasks: [task('t1', 'st1', 'VA'), task('t2', 'st2', 'NVA'), task('t3', null, 'VA')],
  scenarios: [],
});

test('steps are cut into the stages of the line, in the line order, not the typing order', () => {
  const doc = buildSop({
    project: project(),
    studyName: 'دراسة الصبح',
    elements: [
      { id: 'e3', name: 'تركيب الغطاء', taskId: 't2' },
      { id: 'e1', name: 'فتح الصاج', taskId: 't1' },
      { id: 'e2', name: 'قياس', taskId: 't1' },
    ],
    standardTimes: { e1: 10, e2: 5, e3: 20 },
    taktSeconds: 60,
  });
  assert.deepEqual(doc.stations.map((entry) => entry.code), ['ST-01', 'ST-02', 'ST-03']);
  assert.deepEqual(doc.stations[0].steps.map((step) => step.name), ['فتح الصاج', 'قياس']);
  assert.deepEqual(doc.stations[1].steps.map((step) => step.name), ['تركيب الغطاء']);
  assert.equal(doc.stations[2].steps.length, 0, 'a stage with nothing recorded is empty, not invented');
  assert.equal(doc.stations[2].totalTime, null);
});

test('the times add up along the stage and stop being a total when one is missing', () => {
  const doc = buildSop({
    project: project(),
    studyName: 'دراسة',
    elements: [
      { id: 'e1', name: 'أ', taskId: 't1' },
      { id: 'e2', name: 'ب', taskId: 't1' },
    ],
    standardTimes: { e1: 10, e2: 5 },
    taktSeconds: 60,
  });
  assert.deepEqual(doc.stations[0].steps.map((step) => step.cumulativeTime), [10, 15]);
  assert.equal(doc.stations[0].totalTime, 15);

  const partial = buildSop({
    project: project(),
    studyName: 'دراسة',
    elements: [{ id: 'e1', name: 'أ', taskId: 't1' }, { id: 'e2', name: 'ب', taskId: 't1' }],
    standardTimes: { e1: 10, e2: null },
    taktSeconds: 60,
  });
  assert.equal(partial.stations[0].totalTime, null, 'a stage whose times are incomplete has no total');
});

test('an element that names no task, or a task with no station, is listed as not on any instruction', () => {
  const doc = buildSop({
    project: project(),
    studyName: 'دراسة',
    elements: [
      { id: 'e1', name: 'مهمة بلا محطة', taskId: 't3' },
      { id: 'e2', name: 'عنصر بلا مهمة' },
    ],
    standardTimes: { e1: 4, e2: 6 },
    taktSeconds: null,
  });
  assert.equal(doc.unassigned.length, 2);
  assert.equal(doc.unassigned[0].taskCode, 'OP-t3');
  assert.equal(doc.unassigned[1].taskCode, null);
  assert.equal(doc.totalSteps, 2);
});

test('the classification comes from the element, and falls back to what the task is', () => {
  const doc = buildSop({
    project: project(),
    studyName: 'دراسة',
    elements: [
      { id: 'e1', name: 'أ', taskId: 't1' },
      { id: 'e2', name: 'ب', taskId: 't1', classification: 'walk' },
    ],
    standardTimes: { e1: 1, e2: 2 },
    taktSeconds: 60,
  });
  assert.equal(doc.stations[0].steps[0].classification, 'VA', 'the task says value-adding');
  assert.equal(doc.stations[0].steps[1].classification, 'walk', 'the study overrides it');
  assert.equal(doc.stations[0].vaSteps, 1);
});

test('the sheet counts the photos it has and the steps still missing one', () => {
  const doc = buildSop({
    project: project(),
    studyName: 'دراسة',
    elements: [
      { id: 'e1', name: 'أ', taskId: 't1', photo: 'data:image/jpeg;base64,AAA' },
      { id: 'e2', name: 'ب', taskId: 't1' },
    ],
    standardTimes: { e1: 1, e2: 2 },
    taktSeconds: 60,
  });
  assert.equal(doc.photoCount, 1);
  assert.equal(doc.stepsWithoutPhoto, 1);
  assert.equal(doc.stations[0].photoCount, 1);
  assert.equal(doc.stations[0].steps[0].photo, 'data:image/jpeg;base64,AAA');
});

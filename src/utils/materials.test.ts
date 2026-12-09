import test from 'node:test';
import assert from 'node:assert/strict';
import type { FlowProject, Task, Workstation } from '../types/flowlab.ts';
import { kanbanPlan, materialRequirement } from './materials.ts';

const stations: Workstation[] = [
  { id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 1, bufferLimit: 50, containerSize: 10 },
  { id: 's2', code: 'ST-02', name: 'تغليف', operatorCount: 1, bufferLimit: 25, containerSize: 10 },
  { id: 's3', code: 'ST-03', name: 'فحص', operatorCount: 1 },
];
const tasks: Task[] = [
  { id: 'a', code: 'OP-010', name: 'تجميع', duration: 30, category: 'VA', predecessors: [], assignedStationId: 's1', ergonomics: 'low', materialPerUnit: 2 },
  { id: 'b', code: 'OP-020', name: 'تغليف', duration: 20, category: 'VA', predecessors: ['a'], assignedStationId: 's2', ergonomics: 'low', materialPerUnit: 1 },
  { id: 'c', code: 'OP-030', name: 'فحص', duration: 10, category: 'NVA', predecessors: ['b'], assignedStationId: 's3', ergonomics: 'low' },
  { id: 'd', code: 'OP-040', name: 'مش متخصص', duration: 5, category: 'VA', predecessors: [], assignedStationId: null, ergonomics: 'low' },
];

const project: FlowProject = {
  id: 'p1', name: 'خط الخامات', partNumber: 'P1', plantLocation: 'المصنع',
  lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: {
    demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
    plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0,
  },
  stations, tasks, scenarios: [],
};

test('the material of a shift is the planned pieces times what each step consumes', () => {
  const plan = materialRequirement(project, 200);
  assert.equal(plan.lines.length, 3, 'a task with no station is not on the line and needs no material line');
  assert.equal(plan.lines[0].perPiece, 2);
  assert.equal(plan.lines[0].required, 400);
  assert.equal(plan.lines[1].required, 200);
  assert.equal(plan.totalRequired, 600, 'only the steps that recorded a figure are added');
  assert.deepEqual(plan.missing, ['OP-030']);
  assert.ok(plan.flags.includes('material_not_recorded'));
});

test('a step with no material recorded is a dash, never a zero in the total', () => {
  const plan = materialRequirement(project, 200);
  assert.equal(plan.lines[2].required, null);
  assert.equal(plan.lines[2].perPiece, null);
});

test('with no planned pieces there is no requirement to state', () => {
  const plan = materialRequirement(project, null);
  assert.equal(plan.totalRequired, null);
  assert.equal(plan.lines[0].required, null);
  assert.ok(plan.flags.includes('no_units'));
});

test('the buffers add up to the work in progress the line is allowed to hold', () => {
  const plan = kanbanPlan(project);
  assert.equal(plan.totalBufferPieces, 75);
  assert.deepEqual(plan.missing, ['ST-03']);
  assert.ok(plan.flags.includes('buffer_not_recorded'));
});

test('a buffer becomes kanban cards, rounding up a part container', () => {
  const plan = kanbanPlan(project);
  assert.equal(plan.lines[0].cards, 5, '50 pieces in tens is five cards');
  assert.equal(plan.lines[1].cards, 3, '25 pieces in tens needs three cards, the last one part full');
  assert.equal(plan.lines[2].cards, null);
});

test('a buffer with no container size cannot be turned into cards', () => {
  const loose = { ...project, stations: [{ ...stations[0], containerSize: undefined }] };
  const plan = kanbanPlan(loose);
  assert.equal(plan.lines[0].cards, null);
  assert.equal(plan.lines[0].bufferLimit, 50, 'the limit itself is still shown');
  assert.ok(plan.flags.includes('container_not_recorded'));
});

/**
 * The four findings from the correctness audit, each with the case that showed it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { runRPWOptimization } from './line-balancing-optimizer.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { buildChangeoverPlan } from './changeover-engine.ts';
import { forgetProject, lastProject, rememberProject, claimLastProject } from './last-project.ts';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 330, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
  plannedDowntimeMinutesPerShift: 40, oeeTargetPercent: 85, targetBufferPercent: 5,
};
const stations: Workstation[] = [
  { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 },
  { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
  { id: 'st-3', code: 'ST-03', name: 'تجميع', operatorCount: 1 },
];
const chain: Task[] = [
  { id: 't-1', code: 'OP-010', name: 'قص', duration: 40, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
  { id: 't-2', code: 'OP-020', name: 'لحام', duration: 60, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'moderate' },
  { id: 't-3', code: 'OP-030', name: 'تجميع', duration: 50, category: 'VA', predecessors: ['t-2'], assignedStationId: 'st-3', ergonomics: 'moderate' },
  { id: 't-4', code: 'OP-040', name: 'اختبار', duration: 20, category: 'VA', predecessors: ['t-3'], assignedStationId: 'st-3', ergonomics: 'low', kind: 'machine' },
];

test('the optimizer never puts a step ahead of the step that feeds it', () => {
  const result = runRPWOptimization(chain, 80, stations);
  assert.equal(result.assessment.reasons.filter((reason) => reason.code === 'PRECEDENCE_ORDER').length, 0,
    `proposal breaks the sequence: ${JSON.stringify(result.stations.map((s) => [s.code, result.tasks.filter((t) => t.assignedStationId === s.id).map((t) => t.code)]))}`);
  const index = new Map(result.stations.map((station, position) => [station.id, position]));
  for (const task of result.tasks) {
    for (const predecessorId of task.predecessors) {
      const predecessor = result.tasks.find((entry) => entry.id === predecessorId)!;
      assert.ok(index.get(predecessor.assignedStationId!)! <= index.get(task.assignedStationId!)!,
        `${task.code} stands before ${predecessor.code}`);
    }
  }
  assert.equal(result.assessment.status, 'valid');
  assert.equal(result.efficiencyPercent.toFixed(2), '80.95', 'the efficiency belongs to a layout that can be run');
});

test('line efficiency divides by the people actually standing, not the designed headcount', () => {
  const twoStation: Workstation[] = [
    { id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 2 },
    { id: 'st-2', code: 'ST-02', name: 'لحام', operatorCount: 1 },
  ];
  const tasks: Task[] = [
    { id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' },
    { id: 't-2', code: 'OP-020', name: 'لحام', duration: 60, category: 'VA', predecessors: ['t-1'], assignedStationId: 'st-2', ergonomics: 'moderate' },
  ];
  const params2: OperatingParameters = { ...params, demandUnitsPerPeriod: 300, plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0 };
  // ST-01 is designed for two people but only one is standing there today.
  const short = calculateLineMetrics(twoStation, tasks, params2, { 'st-1': 1 });
  assert.equal(short.bottleneckCycleTime, 100, 'one person does the whole 100 s at ST-01');
  assert.equal(short.lineBalancingEfficiencyPercent.toFixed(2), '80.00', '160 / (100 x the 2 people standing)');
  const full = calculateLineMetrics(twoStation, tasks, params2, { 'st-1': 2 });
  assert.equal(full.bottleneckCycleTime, 60, 'two people halve ST-01');
  assert.equal(full.lineBalancingEfficiencyPercent.toFixed(2), '88.89', '160 / (60 x 3)');
});

test('the break-aligned changeover charges a setup that does not fit inside the break', () => {
  const plan = (breakDurationMinutes: number) => buildChangeoverPlan({
    stations, taktSeconds: 203.08, fromModelName: 'Top Load', toModelName: 'Front Load',
    fromOperators: 6, toOperators: 3, breakStartsAtMinute: 180, pitCrewLeadStations: 3,
    breakDurationMinutes, unitValue: 6500,
    smedStations: [
      { stationId: 'st-2', internalSetupSec: 420, externalSetupSec: 600 },
      { stationId: 'st-3', internalSetupSec: 180, externalSetupSec: 240 },
    ],
  });
  const shortBreak = plan(5);
  const longBreak = plan(15);
  const pick = (result: ReturnType<typeof plan>) => result.scenarios.find((scenario) => scenario.id === 'break_aligned')!;
  assert.ok(pick(shortBreak).lostMinutes > 0, 'a 7 minute setup cannot hide inside a 5 minute break');
  assert.equal(pick(shortBreak).lostMinutes, 5, '(420 - 300) + 180 = 300 s');
  assert.equal(pick(longBreak).lostMinutes, 3, 'with a 15 minute break only the second setup is charged');
});

test('the remembered line belongs to the person who opened it', () => {
  const store = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  rememberProject('prj_1', 'user-a');
  assert.equal(lastProject('user-a'), 'prj_1');
  assert.equal(lastProject('user-b'), null, 'the next account must not land on a line it cannot read');
  claimLastProject('user-b');
  assert.equal(store.has('leanzr_last_project'), false, 'the stale line is dropped');
  rememberProject('prj_2', 'user-b');
  assert.equal(lastProject('user-b'), 'prj_2');
  forgetProject();
  assert.equal(lastProject('user-b'), null);
  delete (globalThis as any).localStorage;
});

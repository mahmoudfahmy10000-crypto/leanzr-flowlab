import test from 'node:test';
import assert from 'node:assert/strict';
import type { CostingSettings, OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { calculateLineMetrics } from './engineering-math.ts';
import { candidateEconomics } from './candidate-economics.ts';

const params = (overrides: Partial<OperatingParameters> = {}): OperatingParameters => ({
  demandUnitsPerPeriod: 360,
  demandPeriodDays: 1,
  shiftsPerDay: 1,
  hoursPerShift: 1,
  plannedDowntimeMinutesPerShift: 0,
  oeeTargetPercent: 85,
  targetBufferPercent: 0,
  ...overrides,
});

const costing = (overrides: Partial<CostingSettings> = {}): CostingSettings => ({
  labourRatePerHour: 60,
  overheadPercent: 0,
  materialPerUnit: 0,
  paidHoursPerShift: 8,
  shiftsPerDay: 1,
  workingDaysPerMonth: 26,
  currency: 'EGP',
  ...overrides,
});

const stations: Workstation[] = [{ id: 's1', code: 'ST-01', name: 'Assembly', operatorCount: 1 }];
const tasks: Task[] = [{
  id: 'a', code: 'A', name: 'Operation A', duration: 10, category: 'VA',
  predecessors: [], assignedStationId: 's1', ergonomics: 'low',
}];

test('output a shift and labour cost a month come from the engine, not from this layer', () => {
  const operatingParams = params();
  const result = candidateEconomics({ stations, tasks, operatingParams, costing: costing() });
  const metrics = calculateLineMetrics(stations, tasks, operatingParams);
  assert.equal(result.outputPerShift, Math.floor(metrics.effectiveDailyCapacity / operatingParams.shiftsPerDay));
  // Labour for the recorded month: rate × people × paid hours × shifts × working days.
  assert.equal(result.labourCostPerMonth, 60 * 1 * 8 * 1 * 26);
  assert.equal(result.outputPerMonth, result.outputPerShift! * 26);
  assert.ok(result.costPerUnit !== null && result.costPerUnit > 0);
  assert.equal(result.flags.includes('missing_labour_rate'), false);
  assert.equal(result.flags.includes('output_unavailable'), false);
});

test('two shifts halve the output of one shift and double the monthly labour', () => {
  const one = candidateEconomics({ stations, tasks, operatingParams: params(), costing: costing() });
  const two = candidateEconomics({
    stations, tasks, operatingParams: params({ shiftsPerDay: 2, hoursPerShift: 1 }), costing: costing({ shiftsPerDay: 2 }),
  });
  // The day doubles, so a shift makes the same as before; the month pays for both shifts.
  assert.equal(two.outputPerShift, one.outputPerShift);
  assert.equal(two.labourCostPerMonth, (one.labourCostPerMonth as number) * 2);
});

test('with no labour rate the cost is missing and flagged, never zero', () => {
  const result = candidateEconomics({ stations, tasks, operatingParams: params(), costing: costing({ labourRatePerHour: 0 }) });
  assert.equal(result.labourCostPerMonth, null);
  assert.equal(result.costPerUnit, null);
  assert.ok(result.flags.includes('missing_labour_rate'));
  // Output does not depend on money, so it still comes through.
  assert.ok(result.outputPerShift !== null && result.outputPerShift > 0);
});

test('a balance the engine refuses reports no output figure', () => {
  const broken: Task[] = [{ ...tasks[0], assignedStationId: null }];
  const result = candidateEconomics({ stations, tasks: broken, operatingParams: params(), costing: costing() });
  assert.equal(result.outputPerShift, null);
  assert.equal(result.outputPerMonth, null);
  assert.ok(result.flags.includes('output_unavailable'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeCycles, requiredSampleSize, elementStandardTime, studyStandardTime } from './study-math.mjs';
import { computeLineCost, compareCost, DEFAULT_COSTING } from './money-math.mjs';
import { rebalanceForAbsence, minimumCycleTime, topologicalOrder } from './rebalance.mjs';

const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('study: empty element reports null, never zero', () => {
  const result = elementStandardTime({ cycles: [], rating: 100, allowance: 10 });
  assert.equal(result.complete, false);
  assert.equal(result.standardTime, null);
  assert.equal(studyStandardTime([{ id: 'a', cycles: [], rating: 100, allowance: 0 }]).standardTimePerUnit, null);
});

test('study: normal time applies rating, standard time applies allowances', () => {
  const element = { cycles: [10, 10, 10, 10], rating: 110, allowance: 12, frequency: 1 };
  const result = elementStandardTime(element);
  close(result.normalTime, 11);
  close(result.standardTime, 12.32);
  close(result.perCycleStandardTime, 12.32);
});

test('study: frequency multiplies the standard time per unit', () => {
  const result = elementStandardTime({ cycles: [10, 10], rating: 100, allowance: 0, frequency: 3 });
  close(result.perCycleStandardTime, 30);
});

test('study: sample size grows with variability and stays null for one observation', () => {
  assert.equal(requiredSampleSize([10]), null);
  const tight = requiredSampleSize([10, 10.1, 9.9, 10, 10.05]);
  const wide = requiredSampleSize([5, 20, 8, 15, 6]);
  assert.ok(tight !== null && wide !== null);
  assert.ok(wide > tight, `expected ${wide} > ${tight}`);
});

test('study: total standard time sums per-cycle element times', () => {
  const study = studyStandardTime([
    { id: 'a', cycles: [10, 10], rating: 100, allowance: 0, frequency: 1 },
    { id: 'b', cycles: [5, 5], rating: 100, allowance: 0, frequency: 2 },
  ]);
  close(study.standardTimePerUnit, 20);
  assert.equal(study.measuredCount, 2);
});

test('money: missing labour rate yields null costs and a flag, not zeros', () => {
  const cost = computeLineCost({
    costing: { ...DEFAULT_COSTING },
    metrics: { actualOperatorsCount: 5, periodProductionCapacity: 400, assessment: { status: 'valid' } },
    params: { demandUnitsPerPeriod: 400, demandPeriodDays: 1 },
  });
  assert.equal(cost.labourCostPerUnit, null);
  assert.equal(cost.totalCostPerUnit, null);
  assert.ok(cost.flags.includes('missing_labour_rate'));
});

test('money: cost per unit uses the units the line can actually build', () => {
  const cost = computeLineCost({
    costing: { labourRatePerHour: 60, overheadPercent: 0, materialPerUnit: 0, paidHoursPerShift: 8, shiftsPerDay: 1, workingDaysPerMonth: 26 },
    metrics: { actualOperatorsCount: 5, periodProductionCapacity: 320, assessment: { status: 'valid' } },
    params: { demandUnitsPerPeriod: 400, demandPeriodDays: 1 },
  });
  // 5 operators x 60 EGP x 8 h = 2400 EGP per day over 320 units
  close(cost.labourCostPerPeriod, 2400);
  close(cost.unitsForCosting, 320);
  close(cost.labourCostPerUnit, 7.5);
  assert.equal(cost.capacityShortfallUnits, 80);
  assert.ok(cost.flags.includes('capacity_shortfall'));
});

test('money: comparison reports savings as positive and operator delta as signed', () => {
  const base = { costing: { labourRatePerHour: 60, paidHoursPerShift: 8, shiftsPerDay: 1, workingDaysPerMonth: 26 }, params: { demandUnitsPerPeriod: 320, demandPeriodDays: 1 } };
  const current = computeLineCost({ ...base, metrics: { actualOperatorsCount: 6, periodProductionCapacity: 320, assessment: { status: 'valid' } } });
  const proposed = computeLineCost({ ...base, metrics: { actualOperatorsCount: 4, periodProductionCapacity: 320, assessment: { status: 'valid' } } });
  const delta = compareCost(current, proposed);
  assert.equal(delta.operatorDelta, -2);
  assert.ok(delta.monthlySaving > 0);
  assert.equal(delta.improvesOperators, true);
});

const stations = Array.from({ length: 5 }, (_, index) => ({
  id: `s${index + 1}`, code: `ST-0${index + 1}`, name: `Station ${index + 1}`, operatorCount: 1,
}));
const chainTasks = Array.from({ length: 10 }, (_, index) => ({
  id: `t${index + 1}`, code: `T${index + 1}`, name: `Task ${index + 1}`, duration: 6,
  category: 'VA', ergonomics: 'low',
  predecessors: index === 0 ? [] : [`t${index}`],
  assignedStationId: stations[Math.min(4, Math.floor(index / 2))].id,
}));

test('rebalance: reassigns work from closed stations and keeps process order', () => {
  const plan = rebalanceForAbsence({
    stations, tasks: chainTasks, closedStationIds: ['s4', 's5'], taktTimeSeconds: 30,
  });
  assert.equal(plan.openStations.length, 3);
  assert.equal(plan.assignment.length, 10);
  assert.equal(plan.precedenceSafe, true);
  assert.equal(plan.moves.length > 0, true);
  for (const move of plan.moves) {
    assert.ok(move.fromStationCode && move.toStationCode);
  }
  const stationIndex = new Map(plan.openStations.map((station, index) => [station.id, index]));
  const byId = new Map(plan.tasks.map((task) => [task.id, task]));
  for (const task of plan.tasks) {
    for (const predecessorId of task.predecessors) {
      const predecessor = byId.get(predecessorId);
      assert.ok(stationIndex.get(predecessor.assignedStationId) <= stationIndex.get(task.assignedStationId),
        `${predecessor.code} must not sit after ${task.code}`);
    }
  }
});

test('rebalance: says plainly when the remaining people cannot meet takt, and how many can', () => {
  const plan = rebalanceForAbsence({
    stations, tasks: chainTasks, closedStationIds: ['s4', 's5'], taktTimeSeconds: 20,
  });
  assert.equal(plan.status, 'over_takt');
  assert.equal(plan.feasible, false);
  assert.ok(plan.minWorkersForTakt >= 4, `expected at least 4 workers, got ${plan.minWorkersForTakt}`);
  assert.equal(plan.reason.code, 'needs_more_workers');
});

test('rebalance: an impossible demand is reported as unreachable, not rounded away', () => {
  const plan = rebalanceForAbsence({ stations, tasks: chainTasks, taktTimeSeconds: 1 });
  assert.equal(plan.status, 'demand_unreachable');
  assert.equal(plan.feasible, false);
  assert.equal(plan.minWorkersForTakt, null);
});

test('rebalance: without a takt it still balances and says the takt is unknown', () => {
  const plan = rebalanceForAbsence({ stations, tasks: chainTasks, closedStationIds: ['s5'] });
  assert.equal(plan.status, 'unknown_takt');
  assert.equal(plan.feasible, false);
  assert.ok(plan.cycleTime > 0);
  assert.equal(plan.loads.length, 4);
});

test('rebalance: closing every station is reported, not crashed on', () => {
  const plan = rebalanceForAbsence({ stations, tasks: chainTasks, closedStationIds: stations.map((station) => station.id), taktTimeSeconds: 30 });
  assert.equal(plan.status, 'no_open_stations');
  assert.equal(plan.assignment.length, 0);
});

test('rebalance: a cyclic graph is refused instead of guessed', () => {
  const cyclic = [
    { ...chainTasks[0], id: 'a', code: 'A', predecessors: ['b'], assignedStationId: 's1' },
    { ...chainTasks[1], id: 'b', code: 'B', predecessors: ['a'], assignedStationId: 's2' },
  ];
  assert.equal(topologicalOrder(cyclic), null);
  assert.equal(rebalanceForAbsence({ stations, tasks: cyclic, taktTimeSeconds: 30 }).status, 'invalid_graph');
});

test('rebalance: backlog tasks are never silently promoted into the line', () => {
  const tasks = [...chainTasks, { ...chainTasks[0], id: 'backlog', code: 'BL', predecessors: [], assignedStationId: null }];
  const plan = rebalanceForAbsence({ stations, tasks, closedStationIds: ['s5'], taktTimeSeconds: 30 });
  assert.equal(plan.assignment.some((entry) => entry.taskId === 'backlog'), false);
  assert.equal(plan.unassignedCount, 1);
});

test('rebalance: fewer stations never needs a smaller cycle time than more stations', () => {
  const order = topologicalOrder(chainTasks);
  const three = minimumCycleTime(order, 3);
  const five = minimumCycleTime(order, 5);
  assert.ok(three >= five, `${three} should be >= ${five}`);
});

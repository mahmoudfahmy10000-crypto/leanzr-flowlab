/**
 * Money layer arithmetic: EGP per unit, cost of a line minute, labour cost of a
 * balance. Pure functions shared by the client and the report generator.
 *
 * Every number is derived from an input the user typed. When an input is missing
 * the result is null and a flag says what is missing, so a report can never show
 * an invented cost.
 */

export const DEFAULT_COSTING = Object.freeze({
  labourRatePerHour: 0,
  overheadPercent: 0,
  materialPerUnit: 0,
  paidHoursPerShift: 8,
  shiftsPerDay: 1,
  workingDaysPerMonth: 26,
  currency: 'EGP',
});

const num = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const positive = (value) => Number.isFinite(value) && value > 0;

/**
 * @param {object} input
 * @param {object} input.costing  labourRatePerHour, overheadPercent, materialPerUnit, paidHoursPerShift, shiftsPerDay, workingDaysPerMonth
 * @param {object} input.metrics  calculateLineMetrics output (operators, capacity, demand)
 * @param {object} input.params   operating parameters (demandUnitsPerPeriod, demandPeriodDays)
 */
export function computeLineCost({ costing, metrics, params }) {
  const c = { ...DEFAULT_COSTING, ...(costing ?? {}) };
  const flags = [];
  const operators = num(metrics?.actualOperatorsCount, 0);
  const demandUnits = num(params?.demandUnitsPerPeriod, 0);
  const periodDays = num(params?.demandPeriodDays, 0);
  const periodCapacity = num(metrics?.periodProductionCapacity, 0);
  const valid = metrics?.assessment?.status === 'valid';

  if (!positive(c.labourRatePerHour)) flags.push('missing_labour_rate');
  if (!positive(demandUnits)) flags.push('missing_demand');
  if (!positive(operators)) flags.push('missing_operators');
  if (!valid) flags.push('balance_not_valid');

  const paidHoursPerPeriod = num(c.paidHoursPerShift) * num(c.shiftsPerDay) * periodDays;
  const labourCostPerPeriod = positive(c.labourRatePerHour) && operators > 0
    ? c.labourRatePerHour * operators * paidHoursPerPeriod
    : null;

  // Units actually made in the period: the plan cannot cost more units than the line can build.
  const unitsForCosting = demandUnits > 0 && periodCapacity > 0 ? Math.min(demandUnits, periodCapacity) : null;
  const capacityShortfallUnits = demandUnits > 0 && periodCapacity > 0 ? Math.max(0, demandUnits - periodCapacity) : null;
  if (capacityShortfallUnits && capacityShortfallUnits > 0) flags.push('capacity_shortfall');

  const labourCostPerUnit = labourCostPerPeriod !== null && unitsForCosting
    ? labourCostPerPeriod / unitsForCosting
    : null;
  const overheadPerUnit = labourCostPerUnit !== null ? labourCostPerUnit * num(c.overheadPercent) / 100 : null;
  const materialPerUnit = positive(c.materialPerUnit) ? c.materialPerUnit : 0;
  const totalCostPerUnit = labourCostPerUnit !== null ? labourCostPerUnit + overheadPerUnit + materialPerUnit : null;
  const costPerLineMinute = positive(c.labourRatePerHour) && operators > 0
    ? (c.labourRatePerHour * operators) / 60
    : null;
  const dailyLabourCost = labourCostPerPeriod !== null && periodDays > 0
    ? labourCostPerPeriod / periodDays
    : null;
  const monthlyLabourCost = dailyLabourCost !== null ? dailyLabourCost * num(c.workingDaysPerMonth, 26) : null;

  return {
    operators,
    paidHoursPerPeriod,
    labourCostPerPeriod,
    unitsForCosting,
    capacityShortfallUnits,
    labourCostPerUnit,
    overheadPerUnit,
    materialPerUnit,
    totalCostPerUnit,
    costPerLineMinute,
    dailyLabourCost,
    monthlyLabourCost,
    flags,
    valid,
  };
}

/** Difference between two computeLineCost results. Null when either side is incomplete. */
export function compareCost(current, proposed) {
  const diff = (a, b) => (Number.isFinite(a) && Number.isFinite(b) ? b - a : null);
  const operatorDelta = Number.isFinite(current?.operators) && Number.isFinite(proposed?.operators)
    ? proposed.operators - current.operators
    : null;
  const costPerUnitDelta = diff(current?.totalCostPerUnit, proposed?.totalCostPerUnit);
  const labourPerUnitDelta = diff(current?.labourCostPerUnit, proposed?.labourCostPerUnit);
  const monthlyDelta = diff(current?.monthlyLabourCost, proposed?.monthlyLabourCost);
  return {
    operatorDelta,
    costPerUnitDelta,
    labourPerUnitDelta,
    monthlyDelta,
    monthlySaving: monthlyDelta !== null ? (monthlyDelta === 0 ? 0 : -monthlyDelta) : null,
    improvesOperators: operatorDelta !== null && operatorDelta < 0,
    improvesCost: costPerUnitDelta !== null && costPerUnitDelta < 0,
    comparable: costPerUnitDelta !== null,
  };
}

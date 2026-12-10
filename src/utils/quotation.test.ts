import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateQuotation } from './quotation.ts';

test('calculateQuotation computes unit cost, changeover amortization, and margin price', () => {
  const res = calculateQuotation({
    productName: 'Harness A1',
    currency: 'EGP',
    standardSecondsPerUnit: 120, // 2 min
    batchQuantity: 1000,
    oeePercent: 80,              // effective 2.5 min
    hourlyLaborRate: 120,        // 2 EGP/min
    changeoverMinutes: 50,       // 100 EGP / 1000 = 0.10 EGP/unit
    materialCostPerUnit: 20,
    overheadPercent: 20,         // 20% of (5 + 0.1) = 1.02
    targetMarginPercent: 25,     // price = cost / 0.75
  });
  assert.equal(res.effectiveMinutesPerUnit, 2.5);
  assert.equal(res.directLaborPerUnit, 5);
  assert.equal(res.changeoverCostPerUnit, 0.1);
  assert.equal(res.overheadPerUnit, 1.02);
  assert.equal(res.totalUnitCost, 26.12);
  assert.equal(res.quotedUnitPrice, 34.83);
  assert.equal(res.batchTotalCost, 26120);
});

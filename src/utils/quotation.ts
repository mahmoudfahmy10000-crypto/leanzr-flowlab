/**
 * Production Quotation Cost Sheet engine — closes the AVIX Quotation gap.
 * Combines standard work content (from Time Study / BasicMOST), OEE, labor rate,
 * SMED changeover amortization, material cost, overhead, and target margin.
 */

export interface QuotationInput {
  productName: string;
  currency: string;
  /** Total standard work content per unit in seconds (sum of element standard times). */
  standardSecondsPerUnit: number;
  /** Number of units in the quoted order/batch. */
  batchQuantity: number;
  /** Effective line OEE percentage (e.g., 85). */
  oeePercent: number;
  /** Direct labor hourly cost per operator. */
  hourlyLaborRate: number;
  /** SMED changeover time in minutes per batch. */
  changeoverMinutes: number;
  /** Direct material cost per unit. */
  materialCostPerUnit: number;
  /** Factory overhead percentage applied on conversion cost (labor + setup). */
  overheadPercent: number;
  /** Target profit margin percentage on selling price (0..80). */
  targetMarginPercent: number;
}

export interface QuotationResult {
  effectiveMinutesPerUnit: number;
  directLaborPerUnit: number;
  changeoverCostPerUnit: number;
  overheadPerUnit: number;
  totalUnitCost: number;
  quotedUnitPrice: number;
  unitProfit: number;
  batchTotalCost: number;
  batchQuotedRevenue: number;
  batchTotalProfit: number;
}

function r2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function calculateQuotation(input: QuotationInput): QuotationResult {
  const stdSec = Math.max(0, Number.isFinite(input.standardSecondsPerUnit) ? input.standardSecondsPerUnit : 0);
  const qty = Math.max(1, Math.round(Number.isFinite(input.batchQuantity) ? input.batchQuantity : 1));
  const oee = Math.max(0.1, Math.min(1, (Number.isFinite(input.oeePercent) ? input.oeePercent : 85) / 100));
  const ratePerMin = Math.max(0, Number.isFinite(input.hourlyLaborRate) ? input.hourlyLaborRate : 0) / 60;
  const smedMin = Math.max(0, Number.isFinite(input.changeoverMinutes) ? input.changeoverMinutes : 0);
  const mat = Math.max(0, Number.isFinite(input.materialCostPerUnit) ? input.materialCostPerUnit : 0);
  const overheadFactor = Math.max(0, Number.isFinite(input.overheadPercent) ? input.overheadPercent : 0) / 100;
  const margin = Math.max(0, Math.min(0.85, (Number.isFinite(input.targetMarginPercent) ? input.targetMarginPercent : 20) / 100));

  const effectiveMinutesPerUnit = (stdSec / 60) / oee;
  const directLaborPerUnit = effectiveMinutesPerUnit * ratePerMin;
  const changeoverCostPerUnit = (smedMin * ratePerMin) / qty;
  const conversionCost = directLaborPerUnit + changeoverCostPerUnit;
  const overheadPerUnit = conversionCost * overheadFactor;
  const totalUnitCost = mat + conversionCost + overheadPerUnit;
  const quotedUnitPrice = margin < 1 ? totalUnitCost / (1 - margin) : totalUnitCost;
  const unitProfit = quotedUnitPrice - totalUnitCost;

  return {
    effectiveMinutesPerUnit: r2(effectiveMinutesPerUnit),
    directLaborPerUnit: r2(directLaborPerUnit),
    changeoverCostPerUnit: r2(changeoverCostPerUnit),
    overheadPerUnit: r2(overheadPerUnit),
    totalUnitCost: r2(totalUnitCost),
    quotedUnitPrice: r2(quotedUnitPrice),
    unitProfit: r2(unitProfit),
    batchTotalCost: r2(totalUnitCost * qty),
    batchQuotedRevenue: r2(quotedUnitPrice * qty),
    batchTotalProfit: r2(unitProfit * qty),
  };
}

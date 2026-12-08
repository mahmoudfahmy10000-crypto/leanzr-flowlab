/**
 * Time-study arithmetic shared by the server and the phone UI.
 * Pure functions, no DOM, no clock: the same numbers are produced everywhere.
 * Nothing here invents data. Missing observations produce null, never zero.
 */

/** @typedef {{cycles: number[], rating: number, allowance: number, frequency: number}} ElementStudy */

/** @param {number[]} cycles observed element times in seconds */
export function summarizeCycles(cycles) {
  const values = (Array.isArray(cycles) ? cycles : []).filter((value) => Number.isFinite(value) && value >= 0);
  const n = values.length;
  if (n === 0) {
    return { n: 0, mean: null, min: null, max: null, sd: null, cvPercent: null, sum: 0, sumSquares: 0 };
  }
  const sum = values.reduce((total, value) => total + value, 0);
  const sumSquares = values.reduce((total, value) => total + value * value, 0);
  const mean = sum / n;
  const variance = n > 1 ? Math.max(0, (sumSquares - (n * mean * mean)) / (n - 1)) : 0;
  const sd = Math.sqrt(variance);
  return {
    n,
    mean,
    min: Math.min(...values),
    max: Math.max(...values),
    sd,
    cvPercent: mean > 0 ? (sd / mean) * 100 : null,
    sum,
    sumSquares,
  };
}

/**
 * Observations needed for a 95% confidence interval within +/- 5% of the mean
 * (the standard industrial-engineering formula n = (40 * sqrt(n*sum(x^2) - sum(x)^2) / sum(x))^2).
 * Returns null when the sample is too small to estimate variability.
 */
export function requiredSampleSize(cycles) {
  const summary = summarizeCycles(cycles);
  if (summary.n < 2 || summary.sum <= 0) return null;
  const numerator = 40 * Math.sqrt(Math.max(0, summary.n * summary.sumSquares - summary.sum * summary.sum));
  const n = Math.pow(numerator / summary.sum, 2);
  if (!Number.isFinite(n)) return null;
  return Math.max(1, Math.ceil(n));
}

/**
 * Observed mean -> normal time (rating applied) -> standard time (allowances applied).
 * Standard time is per occurrence of the element; frequency multiplies it per cycle.
 * @param {ElementStudy} element
 */
export function elementStandardTime(element) {
  const summary = summarizeCycles(element?.cycles ?? []);
  const rating = Number.isFinite(element?.rating) && element.rating > 0 ? element.rating : 100;
  const allowance = Number.isFinite(element?.allowance) && element.allowance >= 0 ? element.allowance : 0;
  const frequency = Number.isFinite(element?.frequency) && element.frequency > 0 ? element.frequency : 1;
  if (summary.mean === null) {
    return {
      n: 0, observedMean: null, normalTime: null, standardTime: null, perCycleStandardTime: null,
      rating, allowance, frequency, requiredSamples: null, cvPercent: null, complete: false,
    };
  }
  const normalTime = summary.mean * (rating / 100);
  const standardTime = normalTime * (1 + allowance / 100);
  return {
    n: summary.n,
    observedMean: summary.mean,
    normalTime,
    standardTime,
    perCycleStandardTime: standardTime * frequency,
    rating,
    allowance,
    frequency,
    requiredSamples: requiredSampleSize(element.cycles),
    cvPercent: summary.cvPercent,
    complete: true,
  };
}

/** Total standard time per unit across every element that has observations. */
export function studyStandardTime(elements) {
  const rows = (Array.isArray(elements) ? elements : []).map((element) => ({
    id: element?.id ?? null,
    name: element?.name ?? '',
    ...elementStandardTime(element ?? {}),
  }));
  const measured = rows.filter((row) => row.complete);
  const total = measured.reduce((sum, row) => sum + row.perCycleStandardTime, 0);
  return {
    elements: rows,
    measuredCount: measured.length,
    totalCount: rows.length,
    standardTimePerUnit: measured.length ? total : null,
    needsMoreCycles: measured.filter((row) => row.requiredSamples !== null && row.n < row.requiredSamples).map((row) => row.id),
  };
}

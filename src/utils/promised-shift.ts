/**
 * The four figures the morning screen puts in front of the shift leader have to add up on screen.
 * Availability is deducted from the promise, so the loss and the recovery time have to be measured
 * against the promise too: otherwise the cards show a plan of 125, an output of 86 and a loss of 41,
 * and the shift leader has to work out which one is wrong.
 *
 * Everything here comes from the engine's own numbers. A null factor means no station recorded
 * breakdown figures, so the nominal figures stand and the screen says so.
 */
export type PromisedShift = {
  factor: number | null;
  plan: number | null;
  now: number | null;
  lost: number | null;
  recoveryMinutes: number | null;
};

export function promisedShift(input: {
  planUnitsPerShift: number | null;
  nowUnitsPerShift: number | null;
  lostUnits: number | null;
  recoveryMinutes: number | null;
  lineCycleSeconds: number | null;
  factor: number | null;
}): PromisedShift {
  const { planUnitsPerShift, nowUnitsPerShift, lostUnits, recoveryMinutes, lineCycleSeconds, factor } = input;
  const floor = (value: number | null) => (value === null ? null : Math.floor(value));
  if (factor === null) {
    return {
      factor: null,
      plan: floor(planUnitsPerShift),
      now: floor(nowUnitsPerShift),
      lost: floor(lostUnits),
      recoveryMinutes: recoveryMinutes === null ? null : Math.ceil(recoveryMinutes),
    };
  }
  const plan = planUnitsPerShift === null ? null : Math.floor(planUnitsPerShift * factor);
  const now = nowUnitsPerShift === null ? null : Math.floor(nowUnitsPerShift * factor);
  const lost = plan === null || now === null ? null : Math.max(0, plan - now);
  const recovery = lost === null || lineCycleSeconds === null ? null : Math.ceil((lost * lineCycleSeconds) / 60);
  return { factor, plan, now, lost, recoveryMinutes: recovery };
}

/**
 * The hour-by-hour board: what the shift should have made by now, and what it has actually made.
 *
 * The target per hour comes from the morning plan, which already accounts for who is missing and
 * where they moved. Actuals are typed in by the supervisor as the hour closes, because nothing on
 * a manual line reports itself; the board's job is to make the gap visible before the shift ends,
 * not after.
 */
export interface HourSlot {
  index: number;
  label: string;
  target: number;
  actual: number | null;
  cumulativeTarget: number;
  cumulativeActual: number | null;
  state: 'pending' | 'ahead' | 'on_track' | 'behind';
}

export type BoardState = 'pending' | 'ahead' | 'on_track' | 'behind';

export interface HourlyBoard {
  slots: HourSlot[];
  totalTarget: number | null;
  totalActual: number | null;
  /** Pieces behind (-) or ahead (+) of the target at the last recorded hour. Null when nothing is recorded. */
  gap: number | null;
  state: BoardState;
  /** The hour the board should be pointing at: the first one with nothing recorded yet. */
  currentIndex: number | null;
}

const two = (hour: number) => `${String(((hour % 24) + 24) % 24).padStart(2, '0')}:00`;

export function hourlyBoard(input: {
  hoursPerShift: number;
  shiftStartHour: number;
  perHourTarget: number | null;
  actuals: number[];
}): HourlyBoard {
  const hours = Math.max(0, Math.floor(input.hoursPerShift));
  const perHour = input.perHourTarget === null || !Number.isFinite(input.perHourTarget)
    ? null
    : Math.floor(input.perHourTarget);

  const slots: HourSlot[] = [];
  let running = 0;
  let recorded = 0;
  for (let index = 0; index < hours; index += 1) {
    const raw = input.actuals[index];
    const actual = typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
    if (actual !== null) {
      running += actual;
      recorded += 1;
    }
    const cumulativeTarget = perHour === null ? 0 : perHour * (index + 1);
    const state: HourSlot['state'] = actual === null
      ? 'pending'
      : perHour === null
        ? 'on_track'
        : actual > perHour
          ? 'ahead'
          : actual === perHour
            ? 'on_track'
            : 'behind';
    slots.push({
      index,
      label: `${two(input.shiftStartHour + index)} - ${two(input.shiftStartHour + index + 1)}`,
      target: perHour ?? 0,
      actual,
      cumulativeTarget,
      cumulativeActual: recorded ? running : null,
      state,
    });
  }

  const lastRecorded = [...slots].reverse().find((slot) => slot.actual !== null) ?? null;
  const gap = lastRecorded && perHour !== null
    ? (lastRecorded.cumulativeActual as number) - lastRecorded.cumulativeTarget
    : null;
  const state: BoardState = lastRecorded === null
    ? 'pending'
    : gap === null
      ? 'on_track'
      : gap > 0
        ? 'ahead'
        : gap === 0
          ? 'on_track'
          : 'behind';
  const currentIndex = slots.find((slot) => slot.actual === null)?.index ?? null;

  return {
    slots,
    totalTarget: perHour === null ? null : perHour * hours,
    totalActual: recorded ? running : null,
    gap,
    state,
    currentIndex,
  };
}

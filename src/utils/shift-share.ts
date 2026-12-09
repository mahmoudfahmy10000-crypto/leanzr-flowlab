/**
 * The morning plan as something a supervisor can put in the shift's WhatsApp group.
 *
 * The rules about what belongs on the card live here, away from the screen: what counts as a
 * gap, which lines appear when nothing went wrong, and the order they are read in. The words
 * themselves come from the translation table, so the same card works in Arabic and English.
 */
import type { Translate } from '../i18n/index.tsx';

export interface ShareLine {
  /** The English template, which is also the translation key. */
  key: string;
  params: Record<string, string | number>;
}

export interface MoveLine {
  workerName: string;
  fromCode: string;
  toCode: string;
}

export interface ShiftShareInput {
  absentNames: string[];
  moves: MoveLine[];
  beforePerHour: number | null;
  afterPerHour: number | null;
  lostUnits: number | null;
  overtimeMinutes: number | null;
  bottleneckCode: string | null;
}

const list = (names: string[]) => names.join('، ');

/**
 * The lines of the card, in the order a supervisor reads them: who is missing, who moved,
 * what the line makes per hour now, what it will take to catch up, and where the pinch is.
 *
 * A number that is not known is left out rather than printed as a zero: a card that says
 * "0 minutes of overtime" when the plan could not be calculated is worse than no line at all.
 */
export function shiftShareLines(input: ShiftShareInput): ShareLine[] {
  const lines: ShareLine[] = [];

  lines.push(input.absentNames.length
    ? { key: 'Absent today: {names}', params: { names: list(input.absentNames) } }
    : { key: 'Nobody is absent today.', params: {} });

  if (input.moves.length) {
    lines.push({
      key: 'Moves: {moves}',
      params: { moves: input.moves.map((move) => `${move.workerName}: ${move.fromCode} ← ${move.toCode}`).join(' · ') },
    });
  } else {
    lines.push({ key: 'Nobody moves station.', params: {} });
  }

  if (input.afterPerHour !== null) {
    lines.push(input.beforePerHour !== null && input.beforePerHour !== input.afterPerHour
      ? { key: 'Hourly target: {now} (was {before})', params: { now: Math.floor(input.afterPerHour), before: Math.floor(input.beforePerHour) } }
      : { key: 'Hourly target: {now}', params: { now: Math.floor(input.afterPerHour) } });
  }

  if (input.lostUnits !== null && input.lostUnits > 0) {
    lines.push({ key: 'Units short this shift: {units}', params: { units: Math.floor(input.lostUnits) } });
  }

  if (input.overtimeMinutes !== null && input.overtimeMinutes > 0) {
    lines.push({ key: 'Overtime needed: {minutes} minutes', params: { minutes: Math.ceil(input.overtimeMinutes) } });
  } else if (input.lostUnits !== null) {
    lines.push({ key: 'No overtime needed.', params: {} });
  }

  if (input.bottleneckCode) {
    lines.push({ key: 'Bottleneck: {station}', params: { station: input.bottleneckCode } });
  }

  return lines;
}

/** The plain-text version, with WhatsApp's own bold markers around the headline. */
export function shiftShareText(headline: string, lines: ShareLine[], t: Translate): string {
  const body = lines.map((line) => `• ${t(line.key, line.params)}`);
  return [`*${headline}*`, '', ...body].join('\n');
}

/** Whether the card carries anything the supervisor has to act on. */
export function shiftHasGap(input: ShiftShareInput): boolean {
  return input.absentNames.length > 0 || (input.lostUnits ?? 0) > 0 || (input.overtimeMinutes ?? 0) > 0;
}

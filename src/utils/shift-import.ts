/**
 * Shift results from a sheet: the figures a supervisor would type on the loss screen, imported from
 * an Excel or CSV export instead.
 *
 * The plan is never imported. Planned pieces, the absentees and the rates come from the engine and
 * the project, so a file can only say what actually happened: the pieces made, the pieces rejected
 * and the minutes the line stood still. Every bad row is named with its line number and nothing is
 * applied until the whole file is clean.
 */
import type { FlowProject, LossDay, ShiftPlanEntry } from '../types/flowlab.ts';
import { logKey, snapshotDay } from './loss-report.ts';
import { parseCSVRecords } from './export-import.ts';

export const SHIFT_HEADERS = ['Date', 'Shift', 'Made', 'Rejected', 'Down_Minutes'];

export interface ShiftRow {
  date: string;
  shiftId: string | null;
  made: number;
  rejected: number;
  down: number;
}

export function shiftImportTemplate(): string {
  const escape = (value: string) => (/[,"\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  const rows = [
    ['2026-12-09', 'صباحي', '231', '9', '35'],
    ['2026-12-09', 'مسائي', '198', '14', '95'],
  ];
  return [SHIFT_HEADERS.join(','), ...rows.map((row) => row.map(escape).join(','))].join('\r\n');
}

const FIELDS: Record<string, 'date' | 'shift' | 'made' | 'rejected' | 'down'> = {
  date: 'date', day: 'date', shift: 'shift', shift_name: 'shift',
  made: 'made', made_units: 'made', produced: 'made',
  rejected: 'rejected', rejected_units: 'rejected', rejects: 'rejected',
  down_minutes: 'down', stopped_minutes: 'down', downtime: 'down',
};

/** A real calendar day, so 2026-02-30 is refused rather than rolled into March. */
const isRealDate = (text: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

/** How a message is rendered: the app passes its own translator so the rows speak the screen's language. */
type Translate = (key: string, params?: Record<string, string | number>) => string;
const fill: Translate = (key, params = {}) => key.replace(/\{(\w+)\}/g, (_match, name: string) => String(params[name] ?? ''));

export function parseShiftResults(
  csvText: string,
  shifts: ShiftPlanEntry[],
  t: Translate = fill,
): { rows: ShiftRow[]; errors: string[] } {
  const parsed = parseCSVRecords(csvText);
  if (parsed.errors.length) return { rows: [], errors: parsed.errors };
  if (parsed.records.length < 2) return { rows: [], errors: [t('The file has a header but no rows under it.')] };

  const columns = new Map<'date' | 'shift' | 'made' | 'rejected' | 'down', number>();
  const errors: string[] = [];
  parsed.records[0].fields.forEach((header, index) => {
    const field = FIELDS[header.trim().toLowerCase().replace(/\s+/g, '_')];
    if (field) columns.set(field, index);
    else if (header.trim()) errors.push(t('Column {index}: "{header}" is not a column this import knows. Use the shift result template.', { index: index + 1, header }));
  });
  for (const required of ['date', 'made'] as const) {
    if (!columns.has(required)) {
      errors.push(required === 'date'
        ? t('The sheet has no Date column. The date and the made figure are both needed.')
        : t('The sheet has no Made column. The date and the made figure are both needed.'));
    }
  }
  if (errors.length) return { rows: [], errors };

  const rows: ShiftRow[] = [];
  const seen = new Set<string>();
  parsed.records.slice(1).forEach((record, index) => {
    const line = index + 2;
    const get = (field: 'date' | 'shift' | 'made' | 'rejected' | 'down') => {
      const at = columns.get(field);
      return at === undefined ? '' : (record.fields[at] ?? '').trim();
    };
    const date = get('date');
    if (!date && !get('made') && !get('rejected') && !get('down')) return; // a blank line is not an error
    if (!isRealDate(date)) {
      errors.push(t('Row {row}: the date "{value}" is not a real day in the form YYYY-MM-DD.', { row: line, value: date }));
      return;
    }
    const madeText = get('made');
    const made = Number(madeText);
    if (madeText === '' || !Number.isInteger(made) || made < 0) {
      errors.push(t('Row {row}: Made must be a whole number of pieces, and "{value}" is not.', { row: line, value: madeText }));
      return;
    }
    const shiftText = get('shift');
    let shiftId: string | null = null;
    if (shiftText) {
      const match = shifts.find((shift) => shift.id === shiftText || shift.name === shiftText);
      if (!match) {
        errors.push(t('Row {row}: the shift "{value}" is not one of this line\'s shifts ({shifts}).', {
          row: line, value: shiftText, shifts: shifts.map((shift) => shift.name).join(' · ') || t('none recorded'),
        }));
        return;
      }
      shiftId = match.id;
    } else if (shifts.length) {
      errors.push(t('Row {row}: the shift is blank, and this line records shifts ({shifts}). Name the shift or clear the shift plan.', {
        row: line, shifts: shifts.map((shift) => shift.name).join(' · '),
      }));
      return;
    }
    const numberOrZero = (field: 'rejected' | 'down', label: string): number | null => {
      const text = get(field);
      if (text === '') return 0;
      const value = Number(text);
      if (!Number.isInteger(value) || value < 0) {
        errors.push(t('Row {row}: {label} must be a whole number of minutes or pieces, and "{value}" is not.', { row: line, label, value: text }));
        return null;
      }
      return value;
    };
    const rejected = numberOrZero('rejected', 'Rejected');
    const down = numberOrZero('down', 'Down_Minutes');
    if (rejected === null || down === null) return;
    if (rejected > made) {
      errors.push(t('Row {row}: {rejected} pieces rejected is more than the {made} made.', { row: line, rejected, made }));
      return;
    }
    const key = logKey(date, shiftId);
    if (seen.has(key)) {
      errors.push(t('Row {row}: {date} {shift} appears twice in this file. Keep one row per shift.', {
        row: line, date, shift: shiftText,
      }));
      return;
    }
    seen.add(key);
    rows.push({ date, shiftId, made, rejected, down });
  });

  return { rows: errors.length ? [] : rows, errors };
}

/**
 * The parsed rows merged into the log. A day that is not recorded yet is snapshotted from the
 * engine first, so its plan comes from the line and not from the file.
 */
export function applyShiftResults(
  project: FlowProject,
  rows: ShiftRow[],
): { log: Record<string, LossDay>; created: number; updated: number } {
  const log: Record<string, LossDay> = { ...(project.lossLog ?? {}) };
  let created = 0;
  let updated = 0;
  for (const row of rows) {
    const key = logKey(row.date, row.shiftId);
    const existing = log[key];
    const base = existing ?? snapshotDay(project, project.absentWorkerIds ?? [], new Date(`${row.date}T00:00:00Z`), row.shiftId);
    if (existing) updated += 1; else created += 1;
    log[key] = { ...base, madeUnits: row.made, rejectedUnits: row.rejected, downMinutes: row.down };
  }
  return { log, created, updated };
}

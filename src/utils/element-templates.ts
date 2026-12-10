/**
 * Name-once element templates.
 *
 * The same operation is done the same way every time, so the engineer names the elements once on
 * the first video and the app assigns those names, in order, on every later video of the same
 * operation. The names are never guessed and never matched loosely: if the segment count differs
 * from the template, nothing is named at all, and the engineer merges or splits segments first.
 * A wrong name on a timing is worse than no name.
 */

export interface TemplateEntry {
  /** Egyptian Arabic name the engineer typed. */
  name: string;
  /** Typical duration of this element when the template was saved, in seconds. */
  typicalSeconds: number;
}

/** What the motion signal looked like per element when the template was saved. */
export interface MotionSignature {
  elementCount: number;
  /** Per-element mean of the motion signal. */
  mean: number[];
  /** Per-element peak of the motion signal. */
  peak: number[];
}

export interface ElementTemplate {
  id: string;
  operationName: string;
  entries: TemplateEntry[];
  motion: MotionSignature;
  /** ISO date the template was saved. */
  savedAt: string;
  /** The study the template was learned from, when there was one. */
  sourceStudyId?: string;
}

export interface MeasuredSegment {
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ComparisonRow {
  name: string;
  startSec: number;
  endSec: number;
  measuredSeconds: number;
  templateSeconds: number;
  /** measured minus template: positive means the element now takes longer than it did. */
  diffSeconds: number;
}

export type AssignmentResult =
  | { ok: true; rows: ComparisonRow[] }
  | {
      ok: false;
      reason: 'count_mismatch';
      templateCount: number;
      measuredCount: number;
      /** How many segments must be merged (negative) or split (positive) to match the template. */
      difference: number;
    };

const round1 = (value: number) => Math.round(value * 10) / 10;

export function buildTemplate(input: {
  id: string;
  operationName: string;
  elements: Array<{ name: string; durationSec: number }>;
  motion?: MotionSignature;
  savedAt: string;
  sourceStudyId?: string;
}): ElementTemplate {
  const operationName = input.operationName.trim();
  if (!operationName) throw new Error('template_operation_name_required');
  if (!input.elements.length) throw new Error('template_needs_elements');
  const entries = input.elements.map((item, index) => {
    const name = item.name.trim();
    if (!name) throw new Error(`template_element_name_required:${index}`);
    if (!Number.isFinite(item.durationSec) || item.durationSec <= 0) {
      throw new Error(`template_element_duration_invalid:${index}`);
    }
    return { name, typicalSeconds: round1(item.durationSec) };
  });
  const motion = input.motion ?? {
    elementCount: entries.length,
    mean: entries.map(() => 0),
    peak: entries.map(() => 0),
  };
  return {
    id: input.id,
    operationName,
    entries,
    motion: { ...motion, elementCount: entries.length },
    savedAt: input.savedAt,
    ...(input.sourceStudyId ? { sourceStudyId: input.sourceStudyId } : {}),
  };
}

/**
 * Assign the saved names to the measured segments, in order, and compare the times.
 * Refuses entirely when the counts differ: no element gets another element's name.
 */
export function assignTemplateNames(template: ElementTemplate, measured: MeasuredSegment[]): AssignmentResult {
  if (template.entries.length !== measured.length) {
    return {
      ok: false,
      reason: 'count_mismatch',
      templateCount: template.entries.length,
      measuredCount: measured.length,
      difference: measured.length - template.entries.length,
    };
  }
  const rows = measured.map((segment, index) => {
    const entry = template.entries[index];
    const measuredSeconds = round1(segment.durationSec);
    return {
      name: entry.name,
      startSec: round1(segment.startSec),
      endSec: round1(segment.endSec),
      measuredSeconds,
      templateSeconds: entry.typicalSeconds,
      diffSeconds: round1(measuredSeconds - entry.typicalSeconds),
    };
  });
  return { ok: true, rows };
}

/** Join segment `index` with the one after it, so a 6-segment take can match a 5-element template. */
export function mergeSegments(segments: MeasuredSegment[], index: number): MeasuredSegment[] {
  if (index < 0 || index + 1 >= segments.length) throw new Error('merge_index_out_of_range');
  const merged: MeasuredSegment = {
    startSec: segments[index].startSec,
    endSec: segments[index + 1].endSec,
    durationSec: round1(segments[index + 1].endSec - segments[index].startSec),
  };
  return [...segments.slice(0, index), merged, ...segments.slice(index + 2)];
}

/** Cut segment `index` in two at `atSec`, so a 5-segment take can match a 6-element template. */
export function splitSegment(segments: MeasuredSegment[], index: number, atSec: number): MeasuredSegment[] {
  const segment = segments[index];
  if (!segment) throw new Error('split_index_out_of_range');
  const gap = 0.05;
  if (!(atSec > segment.startSec + gap && atSec < segment.endSec - gap)) {
    throw new Error('split_point_too_close_to_edge');
  }
  const left: MeasuredSegment = {
    startSec: segment.startSec,
    endSec: round1(atSec),
    durationSec: round1(atSec - segment.startSec),
  };
  const right: MeasuredSegment = {
    startSec: round1(atSec),
    endSec: segment.endSec,
    durationSec: round1(segment.endSec - atSec),
  };
  return [...segments.slice(0, index), left, right, ...segments.slice(index + 1)];
}

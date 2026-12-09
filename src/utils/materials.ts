/**
 * Materials and the buffers between stations.
 *
 * Two questions the plant asks every shift: how much raw material does this shift consume, and how
 * many pieces are allowed to sit between stations before the line is burying money in work in
 * progress. Both answers come from fields the plant records, and a field nobody recorded shows as a
 * dash with its name, never as a zero.
 */
import type { FlowProject, Task, Workstation } from '../types/flowlab.ts';

export interface MaterialLine {
  stationCode: string;
  stationName: string;
  taskCode: string;
  taskName: string;
  /** Units of raw material this step consumes per finished piece. */
  perPiece: number | null;
  /** What the shift needs of it, from the planned pieces. */
  required: number | null;
}

export interface MaterialPlan {
  lines: MaterialLine[];
  /** Pieces the requirement was computed for, from the shift or the day. */
  units: number | null;
  /** Every line that did have a figure, added up. */
  totalRequired: number | null;
  /** Steps with no material recorded, by code, so the total is never read as complete. */
  missing: string[];
  flags: string[];
}

export interface BufferLine {
  stationCode: string;
  stationName: string;
  /** Pieces allowed to wait after this station. */
  bufferLimit: number | null;
  /** Pieces per kanban card at this station. */
  containerSize: number | null;
  /** Cards the limit comes to. A limit that is not a whole number of containers rounds up. */
  cards: number | null;
}

export interface KanbanPlan {
  lines: BufferLine[];
  /** Pieces the line holds in its buffers when every one is full. */
  totalBufferPieces: number | null;
  /** Stations with no buffer recorded: the line's work in progress is unknown for them. */
  missing: string[];
  flags: string[];
}

const positive = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;

/** Raw material for the planned pieces, one line per step that consumes material. */
export function materialRequirement(project: FlowProject, units: number | null): MaterialPlan {
  const stations = new Map(project.stations.map((station) => [station.id, station]));
  const lines: MaterialLine[] = [];
  const missing: string[] = [];

  for (const task of project.tasks) {
    if (!task.assignedStationId) continue;
    const station = stations.get(task.assignedStationId);
    if (!station) continue;
    const perPiece = positive(task.materialPerUnit);
    if (perPiece === null) missing.push(task.code);
    lines.push({
      stationCode: station.code,
      stationName: station.name,
      taskCode: task.code,
      taskName: task.name,
      perPiece,
      required: perPiece === null || units === null ? null : perPiece * units,
    });
  }

  const counted = lines.filter((line) => line.required !== null);
  const flags: string[] = [];
  if (units === null) flags.push('no_units');
  if (missing.length) flags.push('material_not_recorded');

  return {
    lines,
    units,
    totalRequired: counted.length ? counted.reduce((total, line) => total + (line.required as number), 0) : null,
    missing,
    flags,
  };
}

/** The buffer after each station, and the kanban cards that hold it. */
export function kanbanPlan(project: FlowProject): KanbanPlan {
  const lines: BufferLine[] = [];
  const missing: string[] = [];

  for (const station of project.stations) {
    const bufferLimit = positive(station.bufferLimit);
    const containerSize = positive(station.containerSize);
    if (bufferLimit === null) missing.push(station.code);
    lines.push({
      stationCode: station.code,
      stationName: station.name,
      bufferLimit,
      containerSize,
      cards: bufferLimit !== null && containerSize !== null ? Math.ceil(bufferLimit / containerSize) : null,
    });
  }

  const known = lines.filter((line) => line.bufferLimit !== null);
  const flags: string[] = [];
  if (missing.length) flags.push('buffer_not_recorded');
  if (lines.some((line) => line.bufferLimit !== null && line.containerSize === null)) flags.push('container_not_recorded');

  return {
    lines,
    totalBufferPieces: known.length ? known.reduce((total, line) => total + (line.bufferLimit as number), 0) : null,
    missing,
    flags,
  };
}

/** The steps of one station, so the panel can show where a material line belongs. */
export function tasksOf(stations: Workstation[], tasks: Task[], stationId: string): Task[] {
  return tasks.filter((task) => task.assignedStationId === stationId);
}

/**
 * The visual work instruction, built from a time study.
 *
 * A study is a list of elements with times; a work instruction is those elements cut into the
 * stages of the line, in the order the operator meets them, each with the photo taken during the
 * study and its classification (value-adding, necessary but not adding value, walking, waiting).
 * That is what gets printed and hung on the station, so the order and the totals have to be the
 * line's order, not the order the elements happened to be typed in.
 */
import type { FlowProject } from '../types/flowlab.ts';

export type SopClass = 'VA' | 'NVAR' | 'NVA' | 'walk' | 'wait';

export interface SopElement {
  id: string;
  name: string;
  taskId?: string | null;
  classification?: SopClass;
  photo?: string;
  notes?: string;
}

export interface SopStep {
  index: number;
  elementId: string;
  name: string;
  taskCode: string | null;
  classification: SopClass | null;
  photo: string | null;
  /** Standard time for one cycle of this element, as recorded in the study. */
  standardTime: number | null;
  /** Standard time of every step up to and including this one on the same station. */
  cumulativeTime: number | null;
  notes: string | null;
}

export interface SopStation {
  stationId: string | null;
  code: string;
  name: string;
  steps: SopStep[];
  totalTime: number | null;
  /** How many steps on this station add value, out of how many. */
  vaSteps: number;
  photoCount: number;
}

export interface SopDocument {
  title: string;
  projectName: string;
  partNumber: string;
  stations: SopStation[];
  /** Elements that name no task, or a task that stands on no station: they belong to no instruction. */
  unassigned: SopStep[];
  totalSteps: number;
  photoCount: number;
  stepsWithoutPhoto: number;
  taktSeconds: number | null;
}

const UNASSIGNED = 'unassigned';

/**
 * `standardTimes` maps an element id to its standard time, which the study already computes
 * (observed mean, rating and allowance applied). It is passed in rather than recomputed here so
 * the sheet can never disagree with the study screen.
 */
export function buildSop(input: {
  project: FlowProject;
  studyName: string;
  elements: SopElement[];
  standardTimes: Record<string, number | null>;
  taktSeconds: number | null;
}): SopDocument {
  const { project } = input;
  const stationOf = new Map(project.stations.map((station) => [station.id, station]));
  const taskOf = new Map(project.tasks.map((task) => [task.id, task]));

  const buckets = new Map<string, SopStep[]>();
  input.elements.forEach((element, position) => {
    const task = element.taskId ? taskOf.get(element.taskId) : undefined;
    const stationId = task?.assignedStationId ?? null;
    const key = stationId && stationOf.has(stationId) ? stationId : UNASSIGNED;
    const step: SopStep = {
      index: position + 1,
      elementId: element.id,
      name: element.name,
      taskCode: task?.code ?? null,
      classification: element.classification ?? (task?.category as SopClass | undefined) ?? null,
      photo: element.photo ?? null,
      standardTime: input.standardTimes[element.id] ?? null,
      cumulativeTime: null,
      notes: element.notes ?? null,
    };
    buckets.set(key, [...(buckets.get(key) ?? []), step]);
  });

  const stations: SopStation[] = project.stations.map((station) => {
    const steps = buckets.get(station.id) ?? [];
    buckets.delete(station.id);
    let running = 0;
    let complete = true;
    const timed = steps.map((step) => {
      if (step.standardTime === null) { complete = false; return step; }
      running += step.standardTime;
      return { ...step, cumulativeTime: running };
    });
    return {
      stationId: station.id,
      code: station.code,
      name: station.name,
      steps: timed,
      totalTime: complete && steps.length ? running : null,
      vaSteps: timed.filter((step) => step.classification === 'VA').length,
      photoCount: timed.filter((step) => step.photo).length,
    };
  });

  const unassigned = buckets.get(UNASSIGNED) ?? [];
  const allSteps = [...stations.flatMap((station) => station.steps), ...unassigned];

  return {
    title: input.studyName,
    projectName: project.name,
    partNumber: project.partNumber,
    stations,
    unassigned,
    totalSteps: allSteps.length,
    photoCount: allSteps.filter((step) => step.photo).length,
    stepsWithoutPhoto: allSteps.filter((step) => !step.photo).length,
    taktSeconds: input.taktSeconds,
  };
}

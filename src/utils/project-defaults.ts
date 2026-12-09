/** Project defaults and normalisation. Nothing here changes a value the user typed. */
import type { CostingSettings, FlowProject, SkillLevel, Worker } from '../types/flowlab.ts';
import { evBatteryModuleProject } from './sample-projects.ts';
import { egyptianSampleProject } from './sample-line.ts';
import { DEFAULT_COSTING } from '../../shared/money-math.mjs';
import { DEFAULT_SKILL_LEVELS } from '../../shared/labour-model.mjs';
import { calendarWorkingDaysFor } from './shifts.ts';

/** The default levels, named the way the people on the line say them. The ids stay stable. */
const LEVEL_NAMES_AR: Record<string, string> = { beginner: 'مبتدئ', intermediate: 'متوسط', expert: 'خبير' };

export const defaultSkillLevels = (): SkillLevel[] =>
  DEFAULT_SKILL_LEVELS.map((level) => ({ ...level, name: LEVEL_NAMES_AR[level.id] ?? level.name }));

/** The selling price we seed until the plant gives its own. Marked so no screen presents it as fact. */
export const DEFAULT_SELLING_PRICE = 50;

export const defaultCosting = (project: FlowProject): CostingSettings => ({
  ...DEFAULT_COSTING,
  paidHoursPerShift: project.operatingParams?.hoursPerShift ?? 8,
  shiftsPerDay: project.operatingParams?.shiftsPerDay ?? 1,
  pricePerUnit: DEFAULT_SELLING_PRICE,
  priceIsDefault: true,
  currency: 'EGP',
});

/** A project with the labour and costing fields guaranteed present. */
export interface PreparedProject extends FlowProject {
  skillLevels: SkillLevel[];
  workers: Worker[];
  stationWorkers: Record<string, string[]>;
  costing: CostingSettings;
}

/** Fill the labour and costing fields a project created before this model would not have. */
export function withDefaults(project: FlowProject, today: Date = new Date()): PreparedProject {
  // A recorded calendar is the truth about the month: its working days replace the typed number.
  const costingBase = project.costing ?? defaultCosting(project);
  const calendarDays = calendarWorkingDaysFor(project, today);
  return {
    ...project,
    skillLevels: project.skillLevels?.length ? project.skillLevels : defaultSkillLevels(),
    workers: project.workers ?? [],
    stationWorkers: project.stationWorkers ?? {},
    costing: calendarDays && calendarDays > 0 ? { ...costingBase, workingDaysPerMonth: calendarDays } : costingBase,
    stations: project.stations.map((station) => ({ ...station, labourMode: station.labourMode ?? 'fixed' })),
  };
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** A blank line: one station, one task, so the engine has something valid to evaluate. */
export function emptyProject(name: string): FlowProject {
  const now = new Date().toISOString();
  return withDefaults({
    id: `proj-${now}`,
    name,
    partNumber: '',
    plantLocation: '',
    lastModified: now,
    operatingParams: {
      demandUnitsPerPeriod: 400,
      demandPeriodDays: 1,
      shiftsPerDay: 1,
      hoursPerShift: 8,
      plannedDowntimeMinutesPerShift: 40,
      oeeTargetPercent: 85,
      targetBufferPercent: 5,
    },
    stations: [{ id: 'station-1', code: 'ST-01', name: 'محطة 1', operatorCount: 1, labourMode: 'fixed' }],
    tasks: [{
      id: 'task-1', code: 'OP-010', name: 'مهمة 1', duration: 30, category: 'VA',
      predecessors: [], assignedStationId: 'station-1', ergonomics: 'low',
    }],
    scenarios: [],
    models: [],
  });
}

export function sampleProject(): FlowProject {
  return withDefaults(clone(evBatteryModuleProject));
}

/** The line a new user should see first: stages, times, named workers with levels. */
export function starterProject(name?: string): FlowProject {
  return withDefaults(clone(egyptianSampleProject(name)));
}

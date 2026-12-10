/**
 * LEANZR FlowLab - Industrial Engineering & Lean Manufacturing Domain Models
 */

export type TaskCategory = 'VA' | 'NVAR' | 'NVA';
// VA = Value-Add (Direct transformation)
// NVAR = Non-Value-Add Required (Type 1 Waste / Incidental work: inspection, unwrapping, clamping)
// NVA = Non-Value-Add (Type 2 Waste: searching, excess walking, rework, waiting)

export type ErgonomicRating = 'low' | 'moderate' | 'high';

export type LineSide = 'L' | 'R' | 'E' | 'B';
export type LayoutType = 'single' | 'two-sided' | 'u-cell' | 'l-cell';
export type ProductOrientation = 'any' | 'upright' | 'back' | 'bottom' | 'tilted';
export type WorkZone = 'any' | 'top' | 'bottom' | 'front' | 'back' | 'inside';

export interface TaskElement {
  id: string;
  name: string;
  humanSec: number;
  machineAutoSec?: number;
  category?: TaskCategory;
}

export interface WorkBlockWindow {
  minPos?: number;
  maxPos?: number;
  beforeBlockIds?: string[];
  afterBlockIds?: string[];
}

export interface WorkBlock {
  id: string;
  name?: string;
  parentTaskIds: string[];
  elementIds?: string[];
  mode: 'pinned' | 'atomic' | 'windowed' | 'soft_splittable';
  side?: LineSide;
  fixedStationId?: string | null;
  window?: WorkBlockWindow;
  requiredCapabilities?: string[];
  incompatibleWith?: string[];
  splitPenaltySec?: number;
  /** Required product orientation (upright / back / bottom / tilted). */
  orientation?: ProductOrientation;
  /** Physical work zone around the product to prevent L/R hand collisions. */
  zone?: WorkZone;
  /** Whether this block can be pulled off the main conveyor as an offline sub-assembly/feeder. */
  canMoveOffline?: boolean;
  /** Primary hand tool / fixture id; switching tools within a station incurs toolChangeSec. */
  toolId?: string;
  /** Ergonomic strain level for heavy-lift / fatigue station caps. */
  ergonomics?: ErgonomicRating;
  /** Poka-Yoke / QA placement role: inspection blocks auto-place after critical and before cover. */
  qaRole?: 'none' | 'critical' | 'inspection' | 'cover';
  /** Periodic task frequency: e.g. 10 means this block runs once every 10 units (amortized per piece). */
  everyNUnits?: number;
}

export interface BlockEdge {
  fromBlockId: string;
  toBlockId: string;
  kind: 'hard' | 'immediate' | 'time_lag' | 'or_group';
  minLagSec?: number;
  maxLagSec?: number;
}

export interface LineLayout {
  type: LayoutType;
  stepWalkSec?: number;
  capabilityCaps?: Record<string, number>;
  /** Seconds lost when an operator switches between different toolIds on the same station. */
  toolChangeSec?: number;
  /** Max number of high-ergonomic-strain blocks allowed on a single station (e.g. 1). */
  maxHighErgoPerStation?: number;
  /** Moving conveyor station boundary time window (seconds) before operator drifts into next station. */
  conveyorPitchSec?: number;
}

export interface Task {
  id: string;
  code: string; // e.g. "OP-010"
  name: string;
  description?: string;
  duration: number; // in seconds
  category: TaskCategory;
  predecessors: string[]; // task IDs that must complete before this task
  assignedStationId: string | null; // null = in unassigned backlog
  ergonomics: ErgonomicRating;
  requiredSkills?: string[];
  toolsAndFixtures?: string[];
  /** Per-model time for this task. A model with no entry uses the shared duration. */
  modelTimes?: Record<string, number>;
  /**
   * The models this task runs in. Absent or empty means every model, which is the behaviour of
   * every line recorded before this field existed. A task listed for one model does not run in
   * the others, so each model has its own route through the same task list.
   */
  modelIds?: string[];
  /** 'machine' time is the machine's, not the operator's: it is not divided by the crew. Absent means manual work. */
  kind?: 'manual' | 'machine';
  /** Units of raw material this step consumes per finished piece. Absent means not recorded, not zero. */
  materialPerUnit?: number;
  /** This step is an inspection point: a piece is checked here before it moves on. */
  inspectionPoint?: boolean;
  /** Tied to its station (a machine, a fixture, a jig): the optimizer never moves it. */
  fixedStation?: boolean;
  /** Tasks sharing a zone id must stand on the same station. */
  zoneId?: string | null;
  /** Task ids that must not share a station with this one. */
  apartFrom?: string[];
  /** Sub-elements when a task can be split into independent work blocks. */
  elements?: TaskElement[];
  /** Required side on a two-sided line (L/R/E/B). */
  side?: LineSide;
  /** Required station utilities, fixtures, or tools. */
  requiredCapabilities?: string[];
}

/** A part number on a mixed-model line, and its share of the volume. */
export interface ProductModel {
  id: string;
  name: string;
  mixPercent: number;
  /** Minutes the line needs to switch *into* this model. The first model of a run pays none. */
  changeoverMinutes?: number;
  /** The day this model's order is due, as YYYY-MM-DD. Absent means no due date is recorded. */
  dueDate?: string;
}

export interface Workstation {
  id: string;
  name: string; // e.g. "Station 1: Cell Prep & QA"
  code: string; // e.g. "ST-01"
  operatorCount: number; // fixed: the exact headcount. variable: the maximum allowed
  maxWorkplaceCapacity?: number; // max allowable operators or limit
  description?: string;
  // fixed   = this stage always runs with operatorCount people (a machine station is 1)
  // variable = the stage may run with fewer; the engine reports the headcount it needs
  labourMode?: 'fixed' | 'variable';
  /** A machine cell: it keeps the tasks it has and receives nothing from the optimizer. */
  fixed?: boolean;
  /**
   * The pace the station really runs at, as a percentage of standard: 100 is standard, 90 means it
   * takes 1/0.9 as long. Absent means the rate is not recorded and the nominal time stands.
   */
  performanceRate?: number;
  /** Capabilities present at this station. Empty or absent means not recorded, not "no skills". */
  skills?: string[];
  /** Physical position along the conveyor/cell (1-based). */
  position?: number;
  /** Physical side on a two-sided line. */
  side?: 'L' | 'R' | 'center';
  /** Utilities, workbenches, and fixtures mounted at this station. */
  capabilities?: string[];
  /** Fully locks the station (optional; partial locks use pinned WorkBlocks). */
  locked?: boolean;
  /** Product orientation at this station (e.g. upright before flip station, bottom after flip). */
  orientation?: ProductOrientation;
  /** The department the station belongs to. Empty means unknown, not a department of its own. */
  department?: string;
  /** Pieces allowed to wait after this station before the line is piling up work in progress. */
  bufferLimit?: number;
  /** Pieces per kanban card at this station. Absent means the limit cannot be turned into cards. */
  containerSize?: number;
  /** Mean hours the station runs between breakdowns. Absent means not recorded. */
  mtbfHours?: number;
  /** Mean minutes it takes to bring the station back. Absent means not recorded. */
  mttrMinutes?: number;
}

/** A skill level and the speed factor it applies to a stage's base time (1 = standard). */
export interface SkillLevel {
  id: string;
  name: string;
  factor: number;
}

/** A named person. stationLevels maps a station id to a recorded level, or null/absent when unknown. */
export interface Worker {
  id: string;
  name: string;
  stationLevels: Record<string, string | null>;
  /** The department the worker belongs to. Empty means unknown, not a department of its own. */
  department?: string;
  notes?: string;
}

export interface CostingSettings {
  labourRatePerHour: number;
  /** What one piece sells for. Absent or zero means unknown, and no money is claimed. */
  pricePerUnit?: number;
  /**
   * True while the selling price is the default we seeded, not a number the plant gave us. The
   * screens label the money as an assumption until somebody edits it.
   */
  priceIsDefault?: boolean;
  overheadPercent: number;
  materialPerUnit: number;
  paidHoursPerShift: number;
  shiftsPerDay: number;
  workingDaysPerMonth: number;
  currency: string;
}

export interface OperatingParameters {
  demandUnitsPerPeriod: number; // e.g. 450 units
  demandPeriodDays: number; // typically 1 day
  shiftsPerDay: number; // e.g. 2 shifts
  /** The recorded length of each shift in the day. When present it sets the day's available time. */
  shiftLengthsMinutes?: number[];
  hoursPerShift: number; // e.g. 8.0 hours
  plannedDowntimeMinutesPerShift: number; // e.g. 40 minutes (lunch, 2x 10m breaks, 10m 5S)
  oeeTargetPercent: number; // e.g. 85%
  targetBufferPercent: number; // e.g. 10% safety margin under takt
}

export interface StationCalculation {
  station: Workstation;
  tasks: Task[];
  totalWorkContent: number; // sum of task times
  stationCycleTime: number; // manual work per operator plus machine time; machines are not accelerated by people
  stationOperators: number; // people-equivalent standing on the station
  manualWorkContent: number; // task time that people do
  machineWorkContent: number; // task time the machine does, sequential and not divided by operators
  vaTime: number;
  nvarTime: number;
  nvaTime: number;
  isBottleneck: boolean;
  isOverTakt: boolean;
  isOverTarget: boolean;
  idleTimeSeconds: number; // max(0, taktTime - stationCycleTime)
  utilizationPercent: number; // (stationCycleTime / taktTime) * 100
}

export type EngineeringStatus = 'valid' | 'invalid' | 'incomplete' | 'infeasible' | 'unsupported';

export interface EngineeringReason {
  code: string;
  message: string;
  status: Exclude<EngineeringStatus, 'valid'>;
}

export interface EngineeringAssessment {
  status: EngineeringStatus;
  reasons: EngineeringReason[];
  assumptions: string[];
}

export interface LineCalculations {
  assessment: EngineeringAssessment;
  availableTimeSecondsPerDay: number;
  availableTimeSecondsPerPeriod: number;
  taktTimeSeconds: number;
  targetCycleTimeSeconds: number;
  totalWorkContentSeconds: number;
  allocatedWorkContentSeconds: number;
  allocatedVaRatioPercent: number;
  bottleneckStationId: string | null;
  bottleneckCycleTime: number;
  theoreticalMinWorkstations: number; // Legacy alias of theoreticalMinOperators; not a physical station minimum
  theoreticalMinOperators: number;
  actualWorkstationsCount: number;
  actualOperatorsCount: number;
  lineBalancingEfficiencyPercent: number; // Sum(t_i) / (N * Bottleneck) * 100
  balancingLossPercent: number; // 100 - Efficiency
  smoothnessIndex: number; // sqrt(Sum((maxCT - CT_i)^2))
  hourlyProductionCapacity: number; // 3600 / Bottleneck
  dailyProductionCapacity: number; // (AvailableTime / Bottleneck)
  periodProductionCapacity: number;
  /** OEE applied to capacity: nominal assumes perfect running, this is what the line really makes. */
  oeePercent: number;
  effectiveHourlyCapacity: number;
  effectiveDailyCapacity: number;
  effectivePeriodCapacity: number;
  taktAttainmentAchieved: boolean; // Bottleneck <= TaktTime
  vaRatioPercent: number; // (Sum(VA) / Sum(Total)) * 100
  stationCalculations: StationCalculation[];
  unassignedTasks: Task[];
  precedenceErrors: {
    taskId: string;
    taskCode: string;
    predecessorId: string;
    predecessorCode: string;
    message: string;
  }[];
}

/** One shift as the plant runs it: a name, when it starts, and how long it lasts. */
export interface ShiftPlanEntry {
  id: string;
  name: string;
  /** Minutes after midnight the shift starts. */
  startMinute: number;
  /** Minutes the shift is scheduled for, before planned downtime. */
  lengthMinutes: number;
}

/**
 * The days the plant actually runs: weekday numbers (0 = Sunday) plus dated holidays. Absent means
 * the calendar is not recorded and the working-days figure in money settings stands.
 */
export interface FactoryCalendar {
  workingDays: number[];
  /** Holidays as YYYY-MM-DD. A holiday on a non-working weekday changes nothing. */
  holidays?: string[];
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  stations: Workstation[];
  tasks: Task[];
  operatingParams: OperatingParameters;
}

/** What one station does during a changeover: the pause it takes, and the prep done before the flag arrives. */
export interface ChangeoverSmedStation {
  stationId: string;
  internalSetupSec: number;
  externalSetupSec: number;
  fixtureNote?: string;
}

/**
 * The changeover this line was set up for: which model it runs now, which one it switches to,
 * how many people stand on each side, when the break falls, and which stations are quick-swap.
 * Saved with the project so it comes back when the line is reopened.
 */
export interface ChangeoverSettings {
  fromModelName: string;
  toModelName: string;
  fromOperators: number;
  toOperators: number;
  breakStartsAtMinute: number;
  /** Break length in minutes. Without it the break-aligned changeover cannot know if it fits. */
  breakDurationMinutes?: number;
  pitCrewLeadStations: number;
  smedStations: ChangeoverSmedStation[];
}

export interface FlowProject {
  id: string;
  name: string;
  partNumber: string;
  plantLocation: string;
  lastModified: string;
  operatingParams: OperatingParameters;
  stations: Workstation[];
  tasks: Task[];
  scenarios: Scenario[];
  /** The plant's shift plan. Absent means it is not recorded. */
  shiftPlan?: ShiftPlanEntry[];
  /** The days the plant runs. Absent means the calendar is not recorded. */
  calendar?: FactoryCalendar;
  /** Which shift today's plan is for. Absent means the plant has not chosen one. */
  activeShiftId?: string;
  /** Part numbers sharing this line, with their share of the volume. */
  models?: ProductModel[];
  activeScenarioId?: string;
  // Labour model. Optional so an older project still opens unchanged.
  skillLevels?: SkillLevel[];
  workers?: Worker[];
  /** Who is off the line for this shift, saved with the plan when PERSIST_ABSENCE is on. */
  absentWorkerIds?: string[];
  stationWorkers?: Record<string, string[]>;
  costing?: CostingSettings;
  /** Pieces the supervisor recorded off the line, per shift date, by hour index. */
  hourlyActuals?: Record<string, number[]>;
  /** One line per day the morning plan was recorded, keyed by the factory day. */
  lossLog?: Record<string, LossDay>;
  /** Optional physical line layout (single, two-sided, U-cell). */
  layout?: LineLayout;
  /** Optional explicit work blocks for partial locking, atomic groups, and sub-operation splits. */
  workBlocks?: WorkBlock[];
  /** Optional precedence/timing edges between work blocks. */
  blockEdges?: BlockEdge[];
  /** The changeover scenario saved with this line. Absent on projects saved before it existed. */
  changeover?: ChangeoverSettings;
  /** What this plant's own studies changed about the motion-time library. Absent means the reference. */
  motionLibrary?: import('../utils/motion-library.ts').MotionOverride[];
}

/** What one day cost: recorded when the morning plan is confirmed, kept for the monthly report. */
export interface LossDay {
  date: string;
  /** The shift this line is for. Absent on projects recorded before shifts existed, or with no plan. */
  shiftId?: string;
  absentNames: string[];
  plannedUnits: number | null;
  actualUnits: number | null;
  /** Pieces the supervisor counted off the line for this shift. Absent until somebody types it. */
  madeUnits?: number | null;
  /** Pieces the supervisor counted and rejected. Absent until somebody types it. */
  rejectedUnits?: number | null;
  /** Minutes the line stood still for reasons nobody planned. Absent until somebody types it. */
  downMinutes?: number | null;
  lostUnits: number | null;
  /** What the line would have made if the absentees' stages were simply left unmanned. */
  unmannedUnits: number | null;
  /** Pieces the rebalancing recovered: actual minus unmanned. */
  savedUnits: number | null;
  overtimeMinutes: number | null;
  worstStationCode: string | null;
  /** The rates at the time, so a later change does not rewrite history. */
  labourRatePerHour: number;
  pricePerUnit: number;
  materialPerUnit: number;
}

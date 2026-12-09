/** Shared deterministic engineering evaluator. A calculation never confers approval. */
import { stationPace } from './shifts.ts';
import type {
  OperatingParameters, Task, Workstation, LineCalculations, EngineeringReason,
} from '../types/flowlab.ts';
import { validateLineInput, validateLineModel } from './project-validation.ts';
import { tr } from '../i18n/index.tsx';

export const ENGINEERING_ASSUMPTIONS = [
  'A station\'s cycle time is the work people do divided by the people standing there, plus the machine time. Operators on one station work in parallel on separate units, so two people halve the manual work. Machine time is the machine\'s and is never divided by the crew.',
  'Every screen reads the same station time from this one model, so the board, the optimizer and the absence rebalance cannot disagree about the same line.',
  'One dedicated operator is conservatively assumed occupied for every task, including machine dwell. Labor-content bounds are not a staffing study or a physical workstation minimum.',
  'Capacity is shown twice: nominal, which assumes perfect running, and effective, which is nominal multiplied by the OEE input. The effective figure is what the shift should be planned against.',
  'Skills, fixtures and ergonomics are descriptive metadata, not verified resource or safety constraints. A valid result is not engineering approval.',
];

/** Net scheduled seconds over the full demand period. */
export function calculateAvailableTime(params: OperatingParameters): number {
  if (!params) return 0;
  const { hoursPerShift, plannedDowntimeMinutesPerShift, shiftsPerDay, demandPeriodDays, shiftLengthsMinutes } = params;
  if (![plannedDowntimeMinutesPerShift, demandPeriodDays].every(Number.isFinite)) return 0;
  // A recorded shift plan is the truth about the day: each shift loses its own planned downtime.
  // Without one, the typed hours and shift count stand, exactly as before.
  const lengths = (shiftLengthsMinutes ?? []).filter((length) => Number.isFinite(length) && length > 0);
  const minutesPerDay = lengths.length
    ? lengths.reduce((total, length) => total + Math.max(0, length - plannedDowntimeMinutesPerShift), 0)
    : (Number.isFinite(hoursPerShift) && Number.isFinite(shiftsPerDay)
      ? Math.max(0, hoursPerShift * 60 - plannedDowntimeMinutesPerShift) * shiftsPerDay
      : Number.NaN);
  const result = minutesPerDay * 60 * demandPeriodDays;
  return Number.isFinite(result) && result > 0 ? result : 0;
}

export function calculateTaktTime(params: OperatingParameters): number {
  const time = calculateAvailableTime(params);
  if (!params || !Number.isFinite(params.demandUnitsPerPeriod) || params.demandUnitsPerPeriod <= 0) return 0;
  const takt = time / params.demandUnitsPerPeriod;
  return Number.isFinite(takt) ? takt : 0;
}

export function calculateTargetCycleTime(params: OperatingParameters, taktTime: number): number {
  if (!Number.isFinite(params?.targetBufferPercent) || !Number.isFinite(taktTime)) return 0;
  if (params.targetBufferPercent < 0 || params.targetBufferPercent >= 100 || taktTime < 0) return 0;
  return taktTime * (1 - params.targetBufferPercent / 100);
}

/** Includes graph defects and assignment order, without recursive traversal. */
export function validatePrecedence(tasks: Task[], stations: Workstation[]): LineCalculations['precedenceErrors'] {
  const errors: LineCalculations['precedenceErrors'] = [];
  const issues = validateLineModel(stations, tasks);
  if (issues.length) return issues.map(issue => ({taskId:'',taskCode:'',predecessorId:'',predecessorCode:'',message:issue.message}));
  const taskMap = new Map(tasks.map(task => [task.id, task]));
  const stationIndex = new Map(stations.map((station, index) => [station.id, index]));
  for (const task of tasks) {
    if (!task.assignedStationId || !stationIndex.has(task.assignedStationId)) continue;
    for (const predecessorId of task.predecessors) {
      const predecessor = taskMap.get(predecessorId);
      if (!predecessor) continue; // Missing references already have graph diagnostics.
      const predecessorIndex = predecessor.assignedStationId ? stationIndex.get(predecessor.assignedStationId) : undefined;
      if (predecessorIndex === undefined || predecessorIndex > stationIndex.get(task.assignedStationId)!) {
        errors.push({
          taskId: task.id, taskCode: task.code, predecessorId, predecessorCode: predecessor.code,
          message: predecessorIndex === undefined
            ? tr('Task {task} requires unassigned prerequisite {before}. Assign the prerequisite first.', { task: task.code, before: predecessor.code })
            : tr('Sequence violation: {task} is before prerequisite {before}. Move the prerequisite to an earlier or equal station.', { task: task.code, before: predecessor.code }),
        });
      }
    }
  }
  return errors;
}

function emptyMetrics(reasons: EngineeringReason[]): LineCalculations {
  return {
    assessment: {status: 'invalid', reasons, assumptions: [...ENGINEERING_ASSUMPTIONS]},
    availableTimeSecondsPerDay: 0, availableTimeSecondsPerPeriod: 0,
    taktTimeSeconds: 0, targetCycleTimeSeconds: 0, totalWorkContentSeconds: 0,
    allocatedWorkContentSeconds: 0, allocatedVaRatioPercent: 0,
    bottleneckStationId: null, bottleneckCycleTime: 0, theoreticalMinWorkstations: 0,
    theoreticalMinOperators: 0, actualWorkstationsCount: 0, actualOperatorsCount: 0,
    lineBalancingEfficiencyPercent: 0, balancingLossPercent: 0, smoothnessIndex: 0,
    hourlyProductionCapacity: 0, dailyProductionCapacity: 0, periodProductionCapacity: 0,
    oeePercent: 0, effectiveHourlyCapacity: 0, effectiveDailyCapacity: 0, effectivePeriodCapacity: 0,
    taktAttainmentAchieved: false, vaRatioPercent: 0, stationCalculations: [],
    unassignedTasks: [], precedenceErrors: [],
  };
}

/** Assess data, completeness, supported model and feasibility before any success claim. */
export function calculateLineMetrics(
  stations: Workstation[], tasks: Task[], params: OperatingParameters,
  /** People-equivalent standing on each station (sum of 1/skill factor). Absent: the station's operator count. */
  stationPeople?: Record<string, number>,
): LineCalculations {
  const issues = validateLineInput(stations, tasks, params);
  if (issues.length) return emptyMetrics(issues.map(issue => ({...issue, status: 'invalid'})));

  const reasons: EngineeringReason[] = [];
  const availableTimeSecondsPerPeriod = calculateAvailableTime(params);
  const availableTimeSecondsPerDay = availableTimeSecondsPerPeriod / params.demandPeriodDays;
  const taktTimeSeconds = calculateTaktTime(params);
  const targetCycleTimeSeconds = calculateTargetCycleTime(params, taktTimeSeconds);
  const totalWorkContentSeconds = tasks.reduce((total, task) => total + task.duration, 0);
  const totalVA = tasks.reduce((total, task) => total + (task.category === 'VA' ? task.duration : 0), 0);
  const unassignedTasks = tasks.filter(task => task.assignedStationId === null);
  const allocatedWorkContentSeconds = tasks.reduce((total, task) => total + (task.assignedStationId ? task.duration : 0), 0);
  const allocatedVA = tasks.reduce((total, task) => total + (task.assignedStationId && task.category === 'VA' ? task.duration : 0), 0);
  const actualOperatorsCount = stations.reduce((total, station) => total + station.operatorCount, 0);
  const grouped = new Map(stations.map(station => [station.id, [] as Task[]]));
  for (const task of tasks) if (task.assignedStationId) grouped.get(task.assignedStationId)!.push(task);

  let bottleneckStationId: string | null = null;
  let bottleneckCycleTime = 0;
  const raw = stations.map(station => {
    const assigned = grouped.get(station.id)!;
    const totalWorkContent = assigned.reduce((total, task) => total + task.duration, 0);
    const machineWorkContent = assigned.reduce((total, task) => total + (task.kind === 'machine' ? task.duration : 0), 0);
    const manualWorkContent = totalWorkContent - machineWorkContent;
    // Operators stand on the station in parallel, so the station's cycle is its work content per operator.
    const recorded = stationPeople?.[station.id];
    const stationOperators = Number.isFinite(recorded) && (recorded as number) > 0
      ? (recorded as number)
      : Math.max(1, Math.floor(Number.isFinite(station.operatorCount) ? station.operatorCount : 1));
    // The station's recorded pace against standard scales its cycle; an unrecorded rate leaves the
    // nominal time alone rather than assuming a pace nobody entered.
    const pace = stationPace(station).factor;
    const stationCycleTime = (manualWorkContent / stationOperators + machineWorkContent) * pace;
    if (stationCycleTime > bottleneckCycleTime) {
      bottleneckCycleTime = stationCycleTime;
      bottleneckStationId = station.id;
    }
    return {
      station, tasks: assigned, totalWorkContent, stationOperators, stationCycleTime,
      manualWorkContent, machineWorkContent,
      vaTime: assigned.reduce((total, task) => total + (task.category === 'VA' ? task.duration : 0), 0),
      nvarTime: assigned.reduce((total, task) => total + (task.category === 'NVAR' ? task.duration : 0), 0),
      nvaTime: assigned.reduce((total, task) => total + (task.category === 'NVA' ? task.duration : 0), 0),
    };
  });
  const theoreticalMinOperators = taktTimeSeconds > 0 ? Math.ceil(totalWorkContentSeconds / taktTimeSeconds) : 0;
  const hourlyProductionCapacity = bottleneckCycleTime > 0 ? Math.floor(3600 / bottleneckCycleTime) : 0;
  const dailyProductionCapacity = bottleneckCycleTime > 0 ? Math.floor(availableTimeSecondsPerDay / bottleneckCycleTime) : 0;
  const periodProductionCapacity = bottleneckCycleTime > 0 ? Math.floor(availableTimeSecondsPerPeriod / bottleneckCycleTime) : 0;
  // hypot avoids unnecessary squared intermediate overflow for representable magnitudes.
  const oeePercent = Number.isFinite(params.oeeTargetPercent) ? Math.min(100, Math.max(0, params.oeeTargetPercent)) : 100;
  const effective = (nominal: number) => Math.floor(nominal * (oeePercent / 100));
  const effectiveHourlyCapacity = effective(hourlyProductionCapacity);
  const effectiveDailyCapacity = effective(dailyProductionCapacity);
  const effectivePeriodCapacity = effective(periodProductionCapacity);
  const smoothnessIndex = raw.reduce((total, station) => Math.hypot(total, bottleneckCycleTime - station.stationCycleTime), 0);
  if (![totalWorkContentSeconds, allocatedWorkContentSeconds, actualOperatorsCount,
    availableTimeSecondsPerPeriod, availableTimeSecondsPerDay, theoreticalMinOperators,
    hourlyProductionCapacity, dailyProductionCapacity, periodProductionCapacity, smoothnessIndex,
  ].every(Number.isFinite) || availableTimeSecondsPerPeriod <= 0 || taktTimeSeconds <= 0) {
    return emptyMetrics([{code:'NUMERIC_RANGE',status:'invalid',message:tr('The input magnitude exceeds the supported calculation range. Reduce the time or demand values.')}]);
  }

  const stationCalculations = raw.map(station => ({
    ...station,
    isBottleneck: station.station.id === bottleneckStationId && bottleneckCycleTime > 0,
    isOverTakt: station.stationCycleTime > taktTimeSeconds,
    isOverTarget: station.stationCycleTime > targetCycleTimeSeconds,
    idleTimeSeconds: Math.max(0, taktTimeSeconds - station.stationCycleTime),
    utilizationPercent: station.stationCycleTime / taktTimeSeconds * 100,
  }));
  if (stationCalculations.some(station => !Number.isFinite(station.utilizationPercent))) {
    return emptyMetrics([{code:'NUMERIC_RANGE',status:'invalid',message:tr('Station utilization exceeds the supported calculation range. Reduce the time or demand values.')}]);
  }
  const precedenceErrors = validatePrecedence(tasks, stations);
  if (!tasks.length || !stations.length) reasons.push({code:'EMPTY_LINE',status:'incomplete',message:tr('Add at least one task and workstation before evaluating a complete line.')});
  if (unassignedTasks.length) reasons.push({code:'UNASSIGNED_TASKS',status:'incomplete',message:tr('Assign {count} backlog task(s) before claiming complete-line capacity.', { count: unassignedTasks.length })});
  for (const station of stations) {
    if (station.maxWorkplaceCapacity !== undefined && station.operatorCount > station.maxWorkplaceCapacity) reasons.push({code:'WORKPLACE_CAPACITY',status:'infeasible',message:tr('{code} exceeds its workplace operator capacity of {capacity}.', { code: station.code, capacity: station.maxWorkplaceCapacity })});
  }
  for (const error of precedenceErrors) reasons.push({code:'PRECEDENCE_ORDER',status:'infeasible',message:error.message});
  // Tools and zones are placement facts, not labels. A step whose tool is not mounted on the
  // station it stands on, or a zone split across two stations, is an infeasible line and is
  // reported like any other infeasibility. A station with no recorded tools is unknown, not
  // incapable, so a line recorded before tools were filled in is never refused on a guess.
  const stationById = new Map(stations.map(station => [station.id, station]));
  const missingTool = tasks.find(task => {
    if (!task.assignedStationId) return false;
    const mounted = (stationById.get(task.assignedStationId)?.capabilities ?? [])
      .map(tool => tool.trim().toLocaleLowerCase()).filter(Boolean);
    const needs = (task.toolsAndFixtures ?? []).map(tool => tool.trim().toLocaleLowerCase()).filter(Boolean);
    // A station with no recorded capabilities is unknown, not incapable: nothing is refused on a guess.
    return mounted.length > 0 && needs.some(tool => !mounted.includes(tool));
  });
  if (missingTool) {
    const station = stationById.get(missingTool.assignedStationId as string);
    const mounted = (station?.capabilities ?? []).map(tool => tool.trim().toLocaleLowerCase()).filter(Boolean);
    const missing = (missingTool.toolsAndFixtures ?? []).filter(tool => !mounted.includes(tool.trim().toLocaleLowerCase()));
    reasons.push({code:'TOOL_MISMATCH',status:'infeasible',message:tr('{task} needs {tools}, which {station} does not have mounted. Mount the tool there or move the step to a station that has it.', { task: missingTool.code, tools: missing.join('، '), station: station?.code ?? '' })});
  }
  const zoneStations = new Map<string, Set<string>>();
  for (const task of tasks) {
    if (!task.zoneId || !task.assignedStationId) continue;
    const seen = zoneStations.get(task.zoneId) ?? new Set<string>();
    seen.add(task.assignedStationId);
    zoneStations.set(task.zoneId, seen);
  }
  const splitZone = [...zoneStations.entries()].find(([, stationIds]) => stationIds.size > 1);
  if (splitZone) reasons.push({code:'ZONE_SPLIT',status:'infeasible',message:tr('Zone {zone} stands on more than one station ({stations}). A zone is one work area on the product: its steps stay on one station.', { zone: splitZone[0], stations: [...splitZone[1]].map(id => stationById.get(id)?.code ?? id).join('، ') })});
  if (bottleneckCycleTime > taktTimeSeconds) reasons.push({code:'OVER_TAKT',status:'infeasible',message:tr('Bottleneck {cycle}s exceeds customer takt {takt}s. Reduce work or revise the operating plan.', { cycle: bottleneckCycleTime.toFixed(1), takt: taktTimeSeconds.toFixed(1) })});
  const status = (['invalid', 'incomplete', 'unsupported', 'infeasible'] as const).find(candidate => reasons.some(reason => reason.status === candidate)) ?? 'valid';
  // Divide before multiplying to keep representable percentage outputs finite.
  // The denominator is the crew actually standing on the stations (people-equivalents when levels
  // are recorded), the same people the station cycles were computed with. A short-staffed day
  // must not be measured against the crew the line was designed for.
  const staffedOperators = raw.reduce((total, entry) => total + entry.stationOperators, 0);
  const efficiency = bottleneckCycleTime > 0 && staffedOperators > 0
    ? Math.min(100, allocatedWorkContentSeconds / bottleneckCycleTime / staffedOperators * 100) : 0;
  return {
    assessment: {status, reasons, assumptions:[...ENGINEERING_ASSUMPTIONS]},
    availableTimeSecondsPerDay, availableTimeSecondsPerPeriod, taktTimeSeconds, targetCycleTimeSeconds,
    totalWorkContentSeconds, allocatedWorkContentSeconds,
    allocatedVaRatioPercent: allocatedWorkContentSeconds > 0 ? allocatedVA / allocatedWorkContentSeconds * 100 : 0,
    bottleneckStationId, bottleneckCycleTime, theoreticalMinOperators, theoreticalMinWorkstations:theoreticalMinOperators,
    actualWorkstationsCount:stations.length, actualOperatorsCount,
    lineBalancingEfficiencyPercent:efficiency, balancingLossPercent:Math.max(0,100-efficiency), smoothnessIndex,
    hourlyProductionCapacity, dailyProductionCapacity, periodProductionCapacity,
    oeePercent, effectiveHourlyCapacity, effectiveDailyCapacity, effectivePeriodCapacity,
    taktAttainmentAchieved: status === 'valid',
    vaRatioPercent:totalWorkContentSeconds > 0 ? totalVA / totalWorkContentSeconds * 100 : 0,
    stationCalculations, unassignedTasks, precedenceErrors,
  };
}

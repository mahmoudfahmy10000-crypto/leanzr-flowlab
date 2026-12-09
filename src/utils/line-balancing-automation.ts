/**
 * Line Balancing Automation Suite:
 * - Auto Feeder-Line Balancing (packs offline sub-assembly blocks into synchronized feeder benches)
 * - Auto U-Cell Cross-Over Pairing (pairs opposite legs of a U-cell under Takt with turn walk time)
 * - Auto 3-Stage Learning-Curve Ramp-Up Plan (Day 1 -> Week 2 -> Steady State)
 * - Auto Flex-Manning Table (multi-Takt / demand scenario matrix)
 * - Time-Study Outlier Cleaner (IQR / spike filtering -> Mean & P80 standard time)
 */
import type { FlowProject, Workstation } from '../types/flowlab.ts';
import {
  runBlockLayoutOptimization,
  stationPosition,
  type OfflineFeederBlock,
  type PreSolveReport,
} from './block-constraints.ts';

export interface FeederBench {
  benchIndex: number;
  label: string;
  blocks: OfflineFeederBlock[];
  totalSec: number;
  utilizationPercent: number;
  overTakt: boolean;
}

export interface UCellPair {
  entryStationCode: string;
  exitStationCode: string;
  entryPos: number;
  exitPos: number;
  combinedSec: number;
  turnWalkSec: number;
  utilizationPercent: number;
}

export interface RampUpStage {
  id: string;
  label: string;
  speedFactor: number; // e.g. 0.70, 0.85, 1.00
  effectiveBottleneckSec: number;
  hourlyOutput: number;
  meetsTakt: boolean;
  extraSupportOperators: number;
}

export interface FlexManningRow {
  label: string;
  targetTaktSec: number;
  activeStations: number;
  bottleneckSec: number;
  hourlyOutput: number;
  efficiencyPercent: number;
  offlineCount: number;
  feasible: boolean;
}

export interface CleanedTimeStudy {
  cleaned: number[];
  outliers: number[];
  meanSec: number;
  p80Sec: number;
}

/**
 * First-Fit Decreasing bin packing of offline sub-assembly blocks into synchronized feeder benches.
 */
export function balanceOfflineFeeders(
  offlineBlocks: OfflineFeederBlock[],
  taktSeconds: number,
): FeederBench[] {
  if (!offlineBlocks.length) return [];
  const sorted = [...offlineBlocks].sort((a, b) => b.durationSec - a.durationSec);
  const benches: { blocks: OfflineFeederBlock[]; totalSec: number }[] = [];

  for (const blk of sorted) {
    const target = benches.find((b) => b.totalSec + blk.durationSec <= taktSeconds + 1e-6);
    if (target) {
      target.blocks.push(blk);
      target.totalSec += blk.durationSec;
    } else {
      benches.push({ blocks: [blk], totalSec: blk.durationSec });
    }
  }

  return benches.map((b, idx) => ({
    benchIndex: idx + 1,
    label: `طرابيزة تغذية #${idx + 1}`,
    blocks: b.blocks,
    totalSec: Number(b.totalSec.toFixed(1)),
    utilizationPercent: taktSeconds > 0 ? Number(((b.totalSec / taktSeconds) * 100).toFixed(1)) : 0,
    overTakt: taktSeconds > 0 && b.totalSec > taktSeconds + 1e-6,
  }));
}

/**
 * For U-Cell layouts: pairs opposite legs (Entry #1 <-> Exit #N, #2 <-> #N-1, ...)
 * whenever their combined load + turn/step walk time fits inside Takt, reducing headcount & WIP.
 */
export function computeUCellCrossOver(
  stationFinishSec: Record<string, number>,
  stations: Workstation[],
  taktSeconds: number,
  turnWalkSec = 2.5,
): UCellPair[] {
  if (stations.length < 2 || taktSeconds <= 0) return [];
  const ordered = stations
    .map((st, idx) => ({ st, pos: stationPosition(st, idx), load: stationFinishSec[st.id] ?? 0 }))
    .sort((a, b) => a.pos - b.pos);

  const pairs: UCellPair[] = [];
  let left = 0;
  let right = ordered.length - 1;
  while (left < right) {
    const a = ordered[left];
    const b = ordered[right];
    if (a.load > 0 && b.load > 0 && !a.st.locked && !b.st.locked) {
      const combined = a.load + b.load + turnWalkSec;
      if (combined <= taktSeconds + 1e-6) {
        pairs.push({
          entryStationCode: a.st.code,
          exitStationCode: b.st.code,
          entryPos: a.pos,
          exitPos: b.pos,
          combinedSec: Number(combined.toFixed(1)),
          turnWalkSec,
          utilizationPercent: Number(((combined / taktSeconds) * 100).toFixed(1)),
        });
      }
    }
    left += 1;
    right -= 1;
  }
  return pairs;
}

/**
 * Generates a 3-stage Learning-Curve Ramp-Up Plan (Day 1 -> Week 2 -> Steady State)
 * by scaling task durations by 1 / speedFactor and computing support crew needed to protect Takt.
 */
export function generateRampUpPlan(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  taktSeconds: number,
  stages: { id: string; label: string; speedFactor: number }[] = [
    { id: 'day1', label: 'الأسبوع الأول / عامل جديد (70%)', speedFactor: 0.7 },
    { id: 'week2', label: 'الأسبوع الثاني / تدرّج (85%)', speedFactor: 0.85 },
    { id: 'steady', label: 'السرعة القياسية الكاملة (100%)', speedFactor: 1.0 },
  ],
): RampUpStage[] {
  return stages.map((stage) => {
    const scale = stage.speedFactor > 0 ? 1 / stage.speedFactor : 1;
    const scaledTasks = project.tasks.map((t) => ({
      ...t,
      duration: t.kind === 'machine' ? t.duration : Number((t.duration * scale).toFixed(2)),
      elements: t.elements?.map((el) => ({
        ...el,
        humanSec: Number((el.humanSec * scale).toFixed(2)),
      })),
    }));
    const res = runBlockLayoutOptimization({ ...project, tasks: scaledTasks }, taktSeconds);
    const bn = res.bottleneckSec;
    const extraOps = taktSeconds > 0
      ? Object.values(res.stationFinishSec).reduce((sum, sec) => sum + (sec > taktSeconds + 1e-6 ? Math.ceil(sec / taktSeconds) - 1 : 0), 0)
      : 0;
    return {
      id: stage.id,
      label: stage.label,
      speedFactor: stage.speedFactor,
      effectiveBottleneckSec: Number(bn.toFixed(1)),
      hourlyOutput: bn > 0 ? Number((3600 / bn).toFixed(1)) : 0,
      meetsTakt: res.ok,
      extraSupportOperators: extraOps,
    };
  });
}

/**
 * Generates an automatic Flex-Manning matrix across 5 demand/Takt tiers (from high demand to low demand).
 */
export function generateFlexManningTable(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  baseTaktSeconds: number,
): FlexManningRow[] {
  if (baseTaktSeconds <= 0) return [];
  const tiers = [
    { label: 'ذروة (+25% طلب)', factor: 0.8 },
    { label: 'مرتفع (+10% طلب)', factor: 0.9 },
    { label: 'التاكت الحالي (100%)', factor: 1.0 },
    { label: 'متوسط (-15% طلب)', factor: 1.15 },
    { label: 'منخفض (-30% طلب)', factor: 1.35 },
  ];

  return tiers.map((tier) => {
    const takt = Number((baseTaktSeconds * tier.factor).toFixed(1));
    const res = runBlockLayoutOptimization(project, takt, { autoOfflineOverTakt: true });
    const activeLoads = Object.values(res.stationFinishSec).filter((sec) => sec > 1e-6);
    const activeStations = activeLoads.length;
    const totalLoad = activeLoads.reduce((a, b) => a + b, 0);
    const eff = activeStations > 0 && res.bottleneckSec > 0
      ? Number(((totalLoad / (activeStations * res.bottleneckSec)) * 100).toFixed(1))
      : 0;
    return {
      label: tier.label,
      targetTaktSec: takt,
      activeStations,
      bottleneckSec: Number(res.bottleneckSec.toFixed(1)),
      hourlyOutput: res.bottleneckSec > 0 ? Number((3600 / res.bottleneckSec).toFixed(1)) : 0,
      efficiencyPercent: eff,
      offlineCount: res.offlineBlocks.length,
      feasible: res.ok,
    };
  });
}

/**
 * Strips statistical outliers from raw stopwatch readings using the Tukey IQR fence (1.5 * IQR),
 * returning cleaned readings, stripped outliers, mean, and conservative P80 standard time.
 */
export function cleanTimeStudyReadings(samplesSec: number[]): CleanedTimeStudy {
  const valid = samplesSec.filter((v) => typeof v === 'number' && Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  if (valid.length === 0) return { cleaned: [], outliers: [], meanSec: 0, p80Sec: 0 };
  if (valid.length < 4) {
    const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
    const p80 = valid[Math.min(valid.length - 1, Math.floor(valid.length * 0.8))];
    return { cleaned: valid, outliers: [], meanSec: Number(mean.toFixed(2)), p80Sec: Number(p80.toFixed(2)) };
  }

  const q1 = valid[Math.floor((valid.length - 1) * 0.25)];
  const q3 = valid[Math.floor((valid.length - 1) * 0.75)];
  const iqr = q3 - q1;
  const lowFence = q1 - 1.5 * iqr;
  const highFence = q3 + 1.5 * iqr;

  const cleaned: number[] = [];
  const outliers: number[] = [];
  for (const v of valid) {
    if (v < lowFence || v > highFence) outliers.push(v);
    else cleaned.push(v);
  }
  const finalSet = cleaned.length ? cleaned : valid;
  const mean = finalSet.reduce((a, b) => a + b, 0) / finalSet.length;
  const p80 = finalSet[Math.min(finalSet.length - 1, Math.floor((finalSet.length - 1) * 0.8))];
  return {
    cleaned: finalSet,
    outliers,
    meanSec: Number(mean.toFixed(2)),
    p80Sec: Number(p80.toFixed(2)),
  };
}

export interface MixedModelStationDrift {
  stationId: string;
  stationCode: string;
  worstModelName: string;
  worstModelSec: number;
  weightedAvgSec: number;
  threeConsecutiveDriftSec: number;
  atRisk: boolean;
}

export interface MixedModelHeijunkaReport {
  hasMultipleModels: boolean;
  heijunkaSequence: string[];
  stationDrifts: MixedModelStationDrift[];
}

export interface AutoClusterSuggestion {
  id: string;
  suggestedName: string;
  taskIds: string[];
  taskCodes: string[];
  sharedTool: string;
  side: 'L' | 'R' | 'E' | 'B';
  totalSec: number;
  estimatedSavedSec: number;
}

export interface VariabilityReport {
  theoreticalHourly: number;
  effectiveHourly: number;
  variabilityLossPercent: number;
  recommendedBuffers: { fromStationCode: string; toStationCode: string; reason: string }[];
}

export interface DeadlockFix {
  issueCode: string;
  action: string;
}

/**
 * Analyzes Mixed-Model conveyor drift (worst-case consecutive heavy units) and generates
 * a smoothed Heijunka launch sequence proportional to model mixPercent.
 */
export function analyzeMixedModelDrift(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'models'>,
  taktSeconds: number,
): MixedModelHeijunkaReport {
  const models = (project.models ?? []).filter((m) => m.mixPercent > 0);
  if (models.length < 2) {
    return { hasMultipleModels: false, heijunkaSequence: [], stationDrifts: [] };
  }

  const totalMix = models.reduce((sum, m) => sum + m.mixPercent, 0) || 100;
  // Build a 10-unit smoothed Heijunka pitch sequence using proportional rounding (Bresenham-style).
  const seqLen = 10;
  const targetCounts = models.map((m) => ({ model: m, share: m.mixPercent / totalMix, used: 0 }));
  const heijunkaSequence: string[] = [];
  for (let step = 1; step <= seqLen; step += 1) {
    targetCounts.sort((a, b) => (b.share * step - b.used) - (a.share * step - a.used));
    const pick = targetCounts[0];
    pick.used += 1;
    heijunkaSequence.push(pick.model.name);
  }

  const stationDrifts: MixedModelStationDrift[] = project.stations.map((st) => {
    const stTasks = project.tasks.filter((t) => t.assignedStationId === st.id);
    const ops = Math.max(1, st.operatorCount || 1);
    let worstModelName = models[0].name;
    let worstModelSec = 0;
    let weightedAvgSec = 0;

    for (const m of models) {
      const manual = stTasks.filter((t) => t.kind !== 'machine').reduce((sum, t) => sum + (t.modelTimes?.[m.id] ?? t.duration), 0);
      const machine = stTasks.filter((t) => t.kind === 'machine').reduce((sum, t) => sum + (t.modelTimes?.[m.id] ?? t.duration), 0);
      const cycle = manual / ops + machine;
      weightedAvgSec += cycle * (m.mixPercent / totalMix);
      if (cycle > worstModelSec) {
        worstModelSec = cycle;
        worstModelName = m.name;
      }
    }

    const perUnitOverrun = Math.max(0, worstModelSec - taktSeconds);
    const threeConsecutiveDriftSec = Number((perUnitOverrun * 3).toFixed(1));
    return {
      stationId: st.id,
      stationCode: st.code,
      worstModelName,
      worstModelSec: Number(worstModelSec.toFixed(1)),
      weightedAvgSec: Number(weightedAvgSec.toFixed(1)),
      threeConsecutiveDriftSec,
      atRisk: perUnitOverrun > 0.5,
    };
  });

  return { hasMultipleModels: true, heijunkaSequence, stationDrifts };
}

/**
 * Scans uncovered tasks sharing the same hand tool & compatible side to propose ready WorkBlocks.
 */
export function suggestAutoClusters(
  project: Pick<FlowProject, 'tasks' | 'workBlocks' | 'layout'>,
): AutoClusterSuggestion[] {
  const covered = new Set((project.workBlocks ?? []).flatMap((b) => b.parentTaskIds));
  const groups = new Map<string, typeof project.tasks>();
  const toolChangeSec = Math.max(2, project.layout?.toolChangeSec ?? 3);

  for (const task of project.tasks) {
    if (covered.has(task.id) || task.fixedStation) continue;
    const tool = task.toolsAndFixtures?.[0]?.trim();
    if (!tool) continue;
    const side = task.side ?? 'E';
    const key = `${tool.toLocaleLowerCase()}::${side}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(task);
  }

  const out: AutoClusterSuggestion[] = [];
  let idx = 1;
  for (const [key, list] of groups.entries()) {
    if (list.length < 2) continue;
    const [toolKey, side] = key.split('::');
    out.push({
      id: `cluster_${idx++}`,
      suggestedName: `بلوك ${toolKey} (${list.map((t) => t.code).join(' + ')})`,
      taskIds: list.map((t) => t.id),
      taskCodes: list.map((t) => t.code),
      sharedTool: toolKey,
      side: side as 'L' | 'R' | 'E' | 'B',
      totalSec: Number(list.reduce((sum, t) => sum + t.duration, 0).toFixed(1)),
      estimatedSavedSec: Number(((list.length - 1) * toolChangeSec).toFixed(1)),
    });
  }
  return out;
}

/**
 * Deterministic seeded 120-cycle variability simulation (default ±10% operator CV)
 * to compute real effective throughput (accounting for starvation/blocking) and pinpoint
 * adjacent station pairs that benefit from a 1-piece WIP buffer.
 */
export function simulateLineVariability(
  stationFinishSec: Record<string, number>,
  stations: Workstation[],
  taktSeconds: number,
  cvPercent = 10,
  cycles = 120,
): VariabilityReport {
  const active = stations
    .map((st, idx) => ({ st, pos: stationPosition(st, idx), mean: stationFinishSec[st.id] ?? 0 }))
    .filter((entry) => entry.mean > 0)
    .sort((a, b) => a.pos - b.pos);

  if (active.length === 0) {
    return { theoreticalHourly: 0, effectiveHourly: 0, variabilityLossPercent: 0, recommendedBuffers: [] };
  }

  const bottleneck = Math.max(...active.map((a) => a.mean));
  const theoreticalHourly = bottleneck > 0 ? Number((3600 / bottleneck).toFixed(1)) : 0;

  // Seeded PRNG (mulberry32) so results are reproducible in UI and unit tests.
  let seed = 0x51a7b3c9;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const gaussian = () => {
    const u1 = Math.max(1e-6, rand());
    const u2 = rand();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  };

  const cv = Math.max(0, cvPercent) / 100;
  const finishTimes = new Array<number>(active.length).fill(0);
  const starvationCounts = new Array<number>(active.length).fill(0);

  const warmup = Math.min(25, Math.max(5, active.length * 2));
  let warmupEnd = 0;
  for (let c = 0; c < warmup + cycles; c += 1) {
    for (let i = 0; i < active.length; i += 1) {
      const sample = Math.max(active[i].mean * 0.65, active[i].mean * (1 + gaussian() * cv));
      const prevFinish = i > 0 ? finishTimes[i - 1] : 0;
      if (c >= warmup && i > 0 && prevFinish > finishTimes[i] + 1e-6) {
        starvationCounts[i] += 1;
      }
      const start = Math.max(finishTimes[i], prevFinish);
      finishTimes[i] = start + sample;
    }
    if (c === warmup - 1) warmupEnd = finishTimes[active.length - 1];
  }

  const steadySimSec = Math.max(0, finishTimes[active.length - 1] - warmupEnd);
  const avgCycleEffective = steadySimSec / cycles;
  const effectiveHourly = avgCycleEffective > 0 ? Number((3600 / avgCycleEffective).toFixed(1)) : 0;
  const variabilityLossPercent = theoreticalHourly > 0
    ? Number((Math.max(0, (1 - effectiveHourly / theoreticalHourly) * 100)).toFixed(1))
    : 0;

  const recommendedBuffers: { fromStationCode: string; toStationCode: string; reason: string }[] = [];
  for (let i = 1; i < active.length; i += 1) {
    const starveRatio = starvationCounts[i] / cycles;
    const bothNearBottleneck = active[i - 1].mean >= bottleneck * 0.88 && active[i].mean >= bottleneck * 0.88;
    if (starveRatio >= 0.35 || bothNearBottleneck) {
      recommendedBuffers.push({
        fromStationCode: active[i - 1].st.code,
        toStationCode: active[i].st.code,
        reason: `تقارب حمل ${active[i - 1].st.code} (${active[i - 1].mean.toFixed(1)}ث) و${active[i].st.code} (${active[i].mean.toFixed(1)}ث) يسبب توقفاً في ${Math.round(starveRatio * 100)}% من الدورات — يُنصح بـ Buffer قطعة واحدة بينهما.`,
      });
    }
  }

  return {
    theoreticalHourly,
    effectiveHourly,
    variabilityLossPercent,
    recommendedBuffers,
  };
}

/**
 * Translates pre-solve infeasibility issues into concrete 1-step Arabic unlock actions.
 */
export function explainDeadlocks(
  preSolve: PreSolveReport,
  project: Pick<FlowProject, 'stations'>,
): DeadlockFix[] {
  if (preSolve.ok) return [];
  const stationById = new Map(project.stations.map((s) => [s.id, s]));
  return preSolve.issues.map((issue) => {
    const stCode = issue.stationId ? (stationById.get(issue.stationId)?.code ?? issue.stationId) : '';
    switch (issue.code) {
      case 'pinned_side_conflict':
        return { issueCode: issue.code, action: `غيّر جانب البلوك إلى (E) أو غيّر جانب المحطة ${stCode} ليتطابقا.` };
      case 'pinned_orientation_conflict':
        return { issueCode: issue.code, action: `عدّل وضعية المنتج في المحطة ${stCode} أو انقل تثبيت البلوك لمحطة بعد محطة القلب.` };
      case 'pinned_capability_missing':
        return { issueCode: issue.code, action: `أضف المرفق/العدة الناقصة إلى خانة المرافق في المحطة ${stCode}.` };
      case 'pinned_over_takt':
        return { issueCode: issue.code, action: `فك تثبيت أحد البلوكات في ${stCode} أو أضف عامل ثانٍ / محطة متوازية (Parallel x2).` };
      case 'block_cycle':
        return { issueCode: issue.code, action: `احذف رابط أسبقية واحد (قبل/بعد) بين البلوكات المذكورة لكسر الدورة المغلقة.` };
      case 'window_empty':
        return { issueCode: issue.code, action: `وسّع نطاق الموضع (minPos/maxPos) أو راجع علاقات (قبل/بعد) المتعارضة مع بلوك مثبت.` };
      case 'no_capable_station':
        return { issueCode: issue.code, action: `أضف المرفق المطلوب لإحدى المحطات المفتوحة أو افتح قفل محطة داخل النطاق المسموح.` };
      default:
        return { issueCode: issue.code, action: issue.message };
    }
  });
}

export interface KaizenRankedOption {
  rank: number;
  kind: 'offline_feeder' | 'soft_split' | 'floating_operator' | 'parallel_station';
  costTier: 'الأرخص' | 'متوسط' | 'أعلى تكلفة';
  title: string;
  resultingBottleneckSec: number;
  meetsTakt: boolean;
  detail: string;
}

export interface MinDisruptionResult {
  found: boolean;
  minMovesRequired: number;
  resultingBottleneckSec: number;
  movedBlocks: { blockId: string; label: string; fromStationCode: string; toStationCode: string }[];
  updatedTasks: FlowProject['tasks'];
}

/**
 * #2 Auto-Kaizen Bottleneck Solver:
 * When the line exceeds Takt, automatically simulates and ranks concrete Kaizen options
 * from cheapest to most expensive (Offline Feeder -> Soft Split -> Floating Operator -> Parallel x2).
 */
export function solveBottleneckKaizenOptions(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  taktSeconds: number,
): KaizenRankedOption[] {
  const base = runBlockLayoutOptimization(project, taktSeconds);
  if (base.ok || base.bottleneckSec <= taktSeconds + 1e-6) return [];

  const stationById = new Map(project.stations.map((st) => [st.id, st]));
  const bottleneckEntry = Object.entries(base.stationFinishSec).sort((a, b) => b[1] - a[1])[0];
  if (!bottleneckEntry) return [];
  const [bnStationId, bnSec] = bottleneckEntry;
  const bnCode = stationById.get(bnStationId)?.code ?? bnStationId;
  const bnBlocks = base.schedule.filter((row) => row.stationId === bnStationId);
  const options: KaizenRankedOption[] = [];

  // Option A: Offline Sub-Assembly / Feeder (cheapest if any movable offline block exists)
  const offlineSim = runBlockLayoutOptimization(project, taktSeconds, { autoOfflineOverTakt: true });
  if (offlineSim.offlineBlocks.length > 0 && offlineSim.bottleneckSec < bnSec - 0.1) {
    options.push({
      rank: 0,
      kind: 'offline_feeder',
      costTier: 'الأرخص',
      title: `فصل (${offlineSim.offlineBlocks.map((b) => b.label).join(' + ')}) إلى Offline Feeder`,
      resultingBottleneckSec: Number(offlineSim.bottleneckSec.toFixed(1)),
      meetsTakt: offlineSim.ok,
      detail: `ينزل عنق الزجاجة من ${bnSec.toFixed(1)}ث إلى ${offlineSim.bottleneckSec.toFixed(1)}ث بتحويل البلوك لطرابيزة تغذية جانبية.`,
    });
  }

  // Option B: Soft Block Split (if any soft_splittable block sits on bottleneck)
  const softCandidate = (project.workBlocks ?? []).find(
    (wb) => wb.mode === 'soft_splittable' && bnBlocks.some((b) => b.blockId === wb.id),
  );
  if (softCandidate) {
    const row = bnBlocks.find((b) => b.blockId === softCandidate.id)!;
    const penalty = softCandidate.splitPenaltySec ?? 2;
    const afterSplit = Math.max(bnSec - row.durationSec / 2 + penalty, row.durationSec / 2 + penalty);
    options.push({
      rank: 0,
      kind: 'soft_split',
      costTier: 'الأرخص',
      title: `تقسيم البلوك المرن (${row.label}) مع +${penalty}ث مناولة`,
      resultingBottleneckSec: Number(afterSplit.toFixed(1)),
      meetsTakt: afterSplit <= taktSeconds + 1e-6,
      detail: `ينزل حمل المحطة ${bnCode} إلى حوالي ${afterSplit.toFixed(1)}ث بدون إضافة محطة جديدة.`,
    });
  }

  // Option C: Floating Operator shared with adjacent station (adds +0.5 effective operator)
  const floatSec = bnSec / 1.5;
  options.push({
    rank: 0,
    kind: 'floating_operator',
    costTier: 'متوسط',
    title: `إسناد عامل عائم (Floating Operator) لدعم ${bnCode}`,
    resultingBottleneckSec: Number(floatSec.toFixed(1)),
    meetsTakt: floatSec <= taktSeconds + 1e-6,
    detail: `يخفف حمل ${bnCode} من ${bnSec.toFixed(1)}ث إلى ~${floatSec.toFixed(1)}ث بمشاركة عامل مع المحطة المجاورة.`,
  });

  // Option D: Parallel Station x2 (doubles capacity of bottleneck station)
  const parallelSec = bnSec / 2;
  options.push({
    rank: 0,
    kind: 'parallel_station',
    costTier: 'أعلى تكلفة',
    title: `تشغيل المحطة ${bnCode} بالتوازي (Parallel x2)`,
    resultingBottleneckSec: Number(parallelSec.toFixed(1)),
    meetsTakt: parallelSec <= taktSeconds + 1e-6,
    detail: `يقسم دورة ${bnCode} إلى ${parallelSec.toFixed(1)}ث (يتطلب مضاعفة العدة/المحطة).`,
  });

  return options.map((opt, idx) => ({ ...opt, rank: idx + 1 }));
}

/**
 * #3 Smart Min-Disruption Auto-Rebalance:
 * Searches incrementally for the smallest maxMoves (0, 1, 2, ..., N) that restores Takt,
 * listing the exact blocks that need to move so the shop floor suffers minimum retraining.
 */
export function findMinDisruptionPlan(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  taktSeconds: number,
): MinDisruptionResult {
  const stationById = new Map(project.stations.map((st) => [st.id, st]));
  const taskById = new Map(project.tasks.map((t) => [t.id, t]));
  const maxTry = Math.min(12, Math.max(1, project.tasks.length));

  let best = runBlockLayoutOptimization(project, taktSeconds, { strategy: 'min_moves', maxMoves: 0 });
  for (let budget = 0; budget <= maxTry; budget += 1) {
    const trial = runBlockLayoutOptimization(project, taktSeconds, { strategy: 'min_moves', maxMoves: budget });
    if (trial.ok) {
      best = trial;
      break;
    }
    if (trial.bottleneckSec < best.bottleneckSec - 1e-6) {
      best = trial;
    }
  }

  const movedBlocks: MinDisruptionResult['movedBlocks'] = [];
  for (const row of best.schedule) {
    const blk = best.preSolve.blocks.find((b) => b.id === row.blockId);
    if (!blk) continue;
    const origStationId = blk.parentTaskIds.map((tid) => taskById.get(tid)?.assignedStationId).find(Boolean);
    if (origStationId && origStationId !== row.stationId) {
      movedBlocks.push({
        blockId: row.blockId,
        label: row.label,
        fromStationCode: stationById.get(origStationId)?.code ?? origStationId,
        toStationCode: row.stationCode,
      });
    }
  }

  return {
    found: best.ok,
    minMovesRequired: movedBlocks.length,
    resultingBottleneckSec: Number(best.bottleneckSec.toFixed(1)),
    movedBlocks,
    updatedTasks: best.updatedTasks,
  };
}

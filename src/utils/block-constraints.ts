/**
 * Block-level, two-sided layout, capability, window, pre-solve validation, and
 * constraint-aware line balancing optimizer engine.
 *
 * Backward compatible: any Task that has no explicit WorkBlock is lifted into a 1-to-1
 * atomic WorkBlock automatically, so existing projects keep working unchanged.
 */
import type {
  BlockEdge,
  ErgonomicRating,
  FlowProject,
  LineSide,
  ProductOrientation,
  Task,
  WorkZone,
  WorkBlock,
  Workstation,
} from '../types/flowlab.ts';

export type PreSolveErrorCode =
  | 'block_cycle'
  | 'pinned_station_missing'
  | 'pinned_side_conflict'
  | 'pinned_orientation_conflict'
  | 'pinned_capability_missing'
  | 'pinned_over_takt'
  | 'pinned_incompatible'
  | 'window_empty'
  | 'no_capable_station'
  | 'machine_cap_exceeded';

export interface PreSolveIssue {
  code: PreSolveErrorCode;
  blockId?: string;
  stationId?: string;
  message: string;
}

export interface ResolvedBlock {
  id: string;
  label: string;
  parentTaskIds: string[];
  elementIds: string[];
  humanSec: number;
  machineAutoSec: number;
  totalSec: number;
  mode: WorkBlock['mode'];
  side: LineSide;
  fixedStationId: string | null;
  requiredCapabilities: string[];
  incompatibleWith: string[];
  minPos: number;
  maxPos: number;
  beforeBlockIds: string[];
  afterBlockIds: string[];
  splitPenaltySec: number;
  orientation: ProductOrientation;
  zone: WorkZone;
  canMoveOffline: boolean;
  toolId: string | null;
  ergonomics: ErgonomicRating;
  qaRole: 'none' | 'critical' | 'inspection' | 'cover';
  everyNUnits: number;
  rawPeriodicSec: number;
}

export interface PreSolveReport {
  ok: boolean;
  blocks: ResolvedBlock[];
  edges: BlockEdge[];
  windows: Record<string, { earliestPos: number; latestPos: number }>;
  remainingCapacity: Record<string, number>;
  issues: PreSolveIssue[];
}

export interface ScheduledBlock {
  blockId: string;
  label: string;
  stationId: string;
  stationCode: string;
  position: number;
  side: 'L' | 'R' | 'center';
  startSec: number;
  endSec: number;
  waitSec: number;
  zoneWaitSec: number;
  durationSec: number;
  pinned: boolean;
  zone: WorkZone;
  toolChangeSec: number;
  overlapSavedSec: number;
}

export interface BottleneckSuggestion {
  kind: 'floating_operator' | 'parallel_station' | 'split_soft_block' | 'add_capability' | 'offline_subassembly'
  | 'ergo_cap'
  | 'man_machine_overlap'
  | 'qa_placement'
  | 'periodic_spike'
  | 'conveyor_drift';
  stationId?: string;
  blockId?: string;
  message: string;
}

export interface ZoneCollisionEvent {
  position: number;
  zone: WorkZone;
  blockId: string;
  blockLabel: string;
  stationCode: string;
  delayedByBlockLabel: string;
  waitSec: number;
}

export interface OfflineFeederBlock {
  blockId: string;
  label: string;
  durationSec: number;
  fromStationCode?: string;
}

export type BalancingStrategy = 'auto' | 'largest_first' | 'rpw' | 'critical_path' | 'min_moves';

export interface BlockOptimizationResult {
  winningStrategy: Exclude<BalancingStrategy, 'auto'>;
  ok: boolean;
  preSolve: PreSolveReport;
  schedule: ScheduledBlock[];
  unplacedBlockIds: string[];
  stationFinishSec: Record<string, number>;
  totalWaitSec: number;
  totalToolChangeSec: number;
  totalOverlapSavedSec: number;
  bottleneckSec: number;
  movesCount: number;
  zoneCollisions: ZoneCollisionEvent[];
  offlineBlocks: OfflineFeederBlock[];
  suggestions: BottleneckSuggestion[];
  updatedTasks: Task[];
}

const norm = (value: string) => value.trim().toLocaleLowerCase();

export function stationPosition(station: Workstation, index: number): number {
  return typeof station.position === 'number' && Number.isFinite(station.position) ? station.position : index + 1;
}

export function stationSide(station: Workstation): 'L' | 'R' | 'center' {
  return station.side ?? 'center';
}

export function stationOrientation(station: Workstation): ProductOrientation {
  return station.orientation ?? 'any';
}

export function orientationMatches(blockOri: ProductOrientation, stOri: ProductOrientation): boolean {
  if (blockOri === 'any' || stOri === 'any') return true;
  return blockOri === stOri;
}

export function sideMatches(blockSide: LineSide, stSide: 'L' | 'R' | 'center'): boolean {
  if (blockSide === 'E') return true;
  if (stSide === 'center') return blockSide !== 'B';
  if (blockSide === 'L') return stSide === 'L';
  if (blockSide === 'R') return stSide === 'R';
  return true;
}

/**
 * Lifts project tasks + explicit WorkBlocks into one unified list of ResolvedBlocks.
 * Tasks not covered by any explicit WorkBlock become 1-to-1 blocks automatically.
 */
export function resolveWorkBlocks(project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges'>): {
  blocks: ResolvedBlock[];
  edges: BlockEdge[];
} {
  const stations = project.stations;
  const maxPos = Math.max(1, ...stations.map((st, idx) => stationPosition(st, idx)));
  const minPos = Math.min(1, ...stations.map((st, idx) => stationPosition(st, idx)));
  const taskMap = new Map<string, Task>(project.tasks.map((t) => [t.id, t]));

  const explicit = project.workBlocks ?? [];
  const coveredTasks = new Set<string>();
  const taskToDefaultBlock = new Map<string, string>();
  const blocks: ResolvedBlock[] = [];

  for (const wb of explicit) {
    for (const tid of wb.parentTaskIds) coveredTasks.add(tid);
    const parentTasks = wb.parentTaskIds.map((tid) => taskMap.get(tid)).filter((t): t is Task => Boolean(t));
    let humanSec = 0;
    let machineAutoSec = 0;
    if (wb.elementIds && wb.elementIds.length > 0) {
      const wanted = new Set(wb.elementIds);
      for (const task of parentTasks) {
        for (const el of task.elements ?? []) {
          if (wanted.has(el.id)) {
            humanSec += el.humanSec;
            machineAutoSec += el.machineAutoSec ?? 0;
          }
        }
      }
    }
    if (humanSec === 0 && machineAutoSec === 0) {
      for (const task of parentTasks) {
        if (task.kind === 'machine') machineAutoSec += task.duration;
        else humanSec += task.duration;
      }
    }
    const reqCaps = [
      ...(wb.requiredCapabilities ?? []),
      ...parentTasks.flatMap((t) => t.requiredCapabilities ?? []),
    ];
    const freq = typeof wb.everyNUnits === 'number' && wb.everyNUnits > 1 ? Math.floor(wb.everyNUnits) : 1;
    const rawPeriodicSec = humanSec + machineAutoSec;
    const effHumanSec = freq > 1 ? Number((humanSec / freq).toFixed(2)) : humanSec;
    const effMachSec = freq > 1 ? Number((machineAutoSec / freq).toFixed(2)) : machineAutoSec;
    blocks.push({
      id: wb.id,
      label: wb.name || parentTasks.map((t) => t.code).join(' + ') || wb.id,
      parentTaskIds: [...wb.parentTaskIds],
      elementIds: [...(wb.elementIds ?? [])],
      humanSec: effHumanSec,
      machineAutoSec: effMachSec,
      totalSec: Number((effHumanSec + effMachSec).toFixed(2)),
      mode: wb.mode,
      side: wb.side ?? 'E',
      fixedStationId: wb.mode === 'pinned' ? (wb.fixedStationId ?? null) : null,
      requiredCapabilities: [...new Set(reqCaps.map(norm).filter(Boolean))],
      incompatibleWith: [...new Set(wb.incompatibleWith ?? [])],
      minPos: wb.window?.minPos ?? minPos,
      maxPos: wb.window?.maxPos ?? maxPos,
      beforeBlockIds: [...(wb.window?.beforeBlockIds ?? [])],
      afterBlockIds: [...(wb.window?.afterBlockIds ?? [])],
      splitPenaltySec: wb.splitPenaltySec ?? 0,
      orientation: wb.orientation ?? 'any',
      zone: wb.zone ?? 'any',
      canMoveOffline: Boolean(wb.canMoveOffline),
      toolId: wb.toolId?.trim() ? norm(wb.toolId) : null,
      ergonomics: wb.ergonomics ?? (parentTasks.some((t) => t.ergonomics === 'high') ? 'high' : parentTasks.some((t) => t.ergonomics === 'moderate') ? 'moderate' : 'low'),
      qaRole: wb.qaRole ?? 'none',
      everyNUnits: freq,
      rawPeriodicSec,
    });
  }

  for (const task of project.tasks) {
    if (coveredTasks.has(task.id)) continue;
    const id = `blk:${task.id}`;
    taskToDefaultBlock.set(task.id, id);
    const pinned = Boolean(task.fixedStation || stations.find((s) => s.id === task.assignedStationId)?.fixed);
    blocks.push({
      id,
      label: task.code,
      parentTaskIds: [task.id],
      elementIds: (task.elements ?? []).map((e) => e.id),
      humanSec: task.kind === 'machine' ? 0 : task.duration,
      machineAutoSec: task.kind === 'machine' ? task.duration : 0,
      totalSec: task.duration,
      mode: pinned ? 'pinned' : 'atomic',
      side: task.side ?? 'E',
      fixedStationId: pinned ? task.assignedStationId : null,
      requiredCapabilities: [...new Set((task.requiredCapabilities ?? []).map(norm).filter(Boolean))],
      incompatibleWith: [...new Set((task.apartFrom ?? []).map((other) => taskToDefaultBlock.get(other) ?? `blk:${other}`))],
      minPos,
      maxPos,
      beforeBlockIds: [],
      afterBlockIds: [],
      splitPenaltySec: 0,
      orientation: 'any',
      zone: 'any',
      canMoveOffline: false,
      toolId: task.toolsAndFixtures?.[0]?.trim() ? norm(task.toolsAndFixtures[0]) : null,
      ergonomics: task.ergonomics ?? 'low',
      qaRole: 'none',
      everyNUnits: 1,
      rawPeriodicSec: task.duration,
    });
  }

  const blockIds = new Set(blocks.map((b) => b.id));
  const edges: BlockEdge[] = [...(project.blockEdges ?? [])];
  for (const task of project.tasks) {
    const toId = taskToDefaultBlock.get(task.id);
    if (!toId) continue;
    for (const predId of task.predecessors) {
      const fromId = taskToDefaultBlock.get(predId);
      if (fromId && blockIds.has(fromId) && blockIds.has(toId) && fromId !== toId) {
        edges.push({ fromBlockId: fromId, toBlockId: toId, kind: 'hard' });
      }
    }
  }
  for (const block of blocks) {
    for (const target of block.beforeBlockIds) {
      if (blockIds.has(target) && target !== block.id) {
        edges.push({ fromBlockId: block.id, toBlockId: target, kind: 'hard' });
      }
    }
    for (const pred of block.afterBlockIds) {
      if (blockIds.has(pred) && pred !== block.id) {
        edges.push({ fromBlockId: pred, toBlockId: block.id, kind: 'hard' });
      }
    }
  }

  // Auto Poka-Yoke / QA Placement: ensure inspection blocks sit strictly after critical blocks and before cover blocks.
  const criticalBlocks = blocks.filter((b) => b.qaRole === 'critical');
  const inspectionBlocks = blocks.filter((b) => b.qaRole === 'inspection');
  const coverBlocks = blocks.filter((b) => b.qaRole === 'cover');
  for (const insp of inspectionBlocks) {
    for (const crit of criticalBlocks) {
      if (crit.id !== insp.id) edges.push({ fromBlockId: crit.id, toBlockId: insp.id, kind: 'hard' });
    }
    for (const cov of coverBlocks) {
      if (cov.id !== insp.id) edges.push({ fromBlockId: insp.id, toBlockId: cov.id, kind: 'hard' });
    }
  }

  return { blocks, edges };
}

/**
 * Full Pre-Solve Validator: detects block-level cycles, pinned conflicts, side/capability
 * mismatches, pinned over-takt, and propagates earliest/latest station position windows.
 */
export function validateBeforeSolve(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  taktSeconds: number,
): PreSolveReport {
  const { blocks, edges } = resolveWorkBlocks(project);
  const issues: PreSolveIssue[] = [];
  const stationById = new Map<string, { station: Workstation; pos: number }>();
  project.stations.forEach((station, idx) => {
    stationById.set(station.id, { station, pos: stationPosition(station, idx) });
  });

  // 1. Cycle detection (Kahn's topological sort) on block graph.
  const inDegree = new Map<string, number>(blocks.map((b) => [b.id, 0]));
  const adj = new Map<string, string[]>(blocks.map((b) => [b.id, []]));
  const predMap = new Map<string, string[]>(blocks.map((b) => [b.id, []]));
  const seenEdge = new Set<string>();
  for (const edge of edges) {
    if (!inDegree.has(edge.fromBlockId) || !inDegree.has(edge.toBlockId)) continue;
    const key = `${edge.fromBlockId}->${edge.toBlockId}`;
    if (seenEdge.has(key)) continue;
    seenEdge.add(key);
    adj.get(edge.fromBlockId)!.push(edge.toBlockId);
    predMap.get(edge.toBlockId)!.push(edge.fromBlockId);
    inDegree.set(edge.toBlockId, (inDegree.get(edge.toBlockId) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree.entries()) if (deg === 0) queue.push(id);
  const topo: string[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    topo.push(cur);
    for (const next of adj.get(cur) ?? []) {
      const deg = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }
  if (topo.length < blocks.length) {
    const stuck = blocks.filter((b) => !topo.includes(b.id));
    issues.push({
      code: 'block_cycle',
      blockId: stuck[0]?.id,
      message: `دورة أسبقية (Cycle) بين البلوكات: ${stuck.map((b) => b.label).join('، ')}.`,
    });
  }

  // 2. Validate pinned blocks & compute remaining station capacity (partial locking).
  const remainingCapacity: Record<string, number> = {};
  const pinnedInStation = new Map<string, ResolvedBlock[]>();
  for (const station of project.stations) {
    remainingCapacity[station.id] = taktSeconds * Math.max(1, station.operatorCount || 1);
    pinnedInStation.set(station.id, []);
  }

  const windows: Record<string, { earliestPos: number; latestPos: number }> = {};
  for (const block of blocks) {
    windows[block.id] = { earliestPos: block.minPos, latestPos: block.maxPos };
    if (block.mode === 'pinned') {
      const entry = block.fixedStationId ? stationById.get(block.fixedStationId) : undefined;
      if (!entry) {
        issues.push({
          code: 'pinned_station_missing',
          blockId: block.id,
          message: `البلوك المثبّت (${block.label}) غير مربوط بمحطة صالحة.`,
        });
        continue;
      }
      windows[block.id] = { earliestPos: entry.pos, latestPos: entry.pos };
      if (!sideMatches(block.side, stationSide(entry.station))) {
        issues.push({
          code: 'pinned_side_conflict',
          blockId: block.id,
          stationId: entry.station.id,
          message: `البلوك (${block.label}) يتطلب الجانب ${block.side} لكنه مثبّت في ${entry.station.code} (${stationSide(entry.station)}).`,
        });
      }
      if (!orientationMatches(block.orientation, stationOrientation(entry.station))) {
        issues.push({
          code: 'pinned_orientation_conflict',
          blockId: block.id,
          stationId: entry.station.id,
          message: `البلوك (${block.label}) يتطلب وضعية المنتج (${block.orientation}) لكنه مثبّت في ${entry.station.code} (${stationOrientation(entry.station)}).`,
        });
      }
      const stCaps = new Set((entry.station.capabilities ?? []).map(norm));
      if (stCaps.size > 0 && block.requiredCapabilities.some((cap) => !stCaps.has(cap))) {
        issues.push({
          code: 'pinned_capability_missing',
          blockId: block.id,
          stationId: entry.station.id,
          message: `المحطة ${entry.station.code} تفتقد مرافق/تولز مطلوبة للبلوك المثبّت (${block.label}).`,
        });
      }
      pinnedInStation.get(entry.station.id)!.push(block);
      remainingCapacity[entry.station.id] -= block.totalSec;
    }
  }

  for (const [stationId, list] of pinnedInStation.entries()) {
    const st = stationById.get(stationId)?.station;
    if (!st) continue;
    if (taktSeconds > 0 && remainingCapacity[stationId] < -1e-6) {
      issues.push({
        code: 'pinned_over_takt',
        stationId,
        message: `مجموع البلوكات المثبّتة في ${st.code} يتجاوز زمن الـ Takt المتاح.`,
      });
    }
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (list[i].incompatibleWith.includes(list[j].id) || list[j].incompatibleWith.includes(list[i].id)) {
          issues.push({
            code: 'pinned_incompatible',
            blockId: list[i].id,
            stationId,
            message: `البلوكان (${list[i].label}) و(${list[j].label}) متعارضان ومثبّتان في نفس المحطة ${st.code}.`,
          });
        }
      }
    }
  }

  // 3. Propagate position windows forward and backward along precedence edges.
  if (topo.length === blocks.length) {
    for (const id of topo) {
      for (const pred of predMap.get(id) ?? []) {
        windows[id].earliestPos = Math.max(windows[id].earliestPos, windows[pred].earliestPos);
      }
    }
    for (let i = topo.length - 1; i >= 0; i -= 1) {
      const id = topo[i];
      for (const next of adj.get(id) ?? []) {
        windows[id].latestPos = Math.min(windows[id].latestPos, windows[next].latestPos);
      }
    }
  }

  // 4. Verify each block has a non-empty window and at least one eligible station inside it.
  for (const block of blocks) {
    const win = windows[block.id];
    if (win.earliestPos > win.latestPos) {
      issues.push({
        code: 'window_empty',
        blockId: block.id,
        message: `لا يوجد موضع صالح للبلوك (${block.label}) بسبب تعارض نطاق الحركة مع الأسبقية.`,
      });
      continue;
    }
    if (block.mode === 'pinned' || project.stations.length === 0) continue;
    const eligible = project.stations.filter((st, idx) => {
      if (st.fixed || st.locked) return false;
      const pos = stationPosition(st, idx);
      if (pos < win.earliestPos || pos > win.latestPos) return false;
      if (!sideMatches(block.side, stationSide(st))) return false;
      if (!orientationMatches(block.orientation, stationOrientation(st))) return false;
      const stCaps = new Set((st.capabilities ?? []).map(norm));
      if (stCaps.size > 0 && block.requiredCapabilities.some((cap) => !stCaps.has(cap))) return false;
      return true;
    });
    if (eligible.length === 0) {
      issues.push({
        code: 'no_capable_station',
        blockId: block.id,
        message: `لا توجد محطة متاحة للبلوك (${block.label}) داخل النطاق [${win.earliestPos}..${win.latestPos}] تطابق الجانب والمرافق المطلوبة.`,
      });
    }
  }

  return { ok: issues.length === 0, blocks, edges, windows, remainingCapacity, issues };
}

/**
 * Constraint-aware Block & Two-Sided Layout Optimizer:
 * - Respects partial station locking (pinned blocks reserve capacity; remaining time stays open)
 * - Enforces Side (L/R/E), Capabilities, Global Machine Caps, Incompatible blocks, Position Windows
 * - Computes exact Two-Sided mated-station startSec/endSec synchronization and hidden L/R wait time
 * - Supports maxMoves (minimum-disruption rebalancing)
 * - Emits actionable suggestions (floating operator, parallel station, soft block split)
 */
export interface BlockOptimizationOptions {
  maxMoves?: number;
  autoOfflineOverTakt?: boolean;
  strategy?: BalancingStrategy;
  enableManMachineOverlap?: boolean;
}

function runSingleStrategy(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  preSolve: PreSolveReport,
  targetCycleTime: number,
  strategy: Exclude<BalancingStrategy, 'auto'>,
  options: BlockOptimizationOptions,
): BlockOptimizationResult {
  const stationMeta = project.stations.map((station, idx) => ({
    station,
    pos: stationPosition(station, idx),
    side: stationSide(station),
    orientation: stationOrientation(station),
    caps: new Set((station.capabilities ?? []).map(norm)),
  }));
  const stationById = new Map(stationMeta.map((m) => [m.station.id, m]));
  const taskMap = new Map(project.tasks.map((t) => [t.id, t]));
  const blockById = new Map(preSolve.blocks.map((b) => [b.id, b]));

  const preds = new Map<string, string[]>(preSolve.blocks.map((b) => [b.id, []]));
  const succs = new Map<string, string[]>(preSolve.blocks.map((b) => [b.id, []]));
  const edgeMeta = new Map<string, BlockEdge>();
  const inDeg = new Map<string, number>(preSolve.blocks.map((b) => [b.id, 0]));
  for (const edge of preSolve.edges) {
    if (!blockById.has(edge.fromBlockId) || !blockById.has(edge.toBlockId)) continue;
    const key = `${edge.fromBlockId}->${edge.toBlockId}`;
    // Keep the most specific edge (immediate/time_lag overrides plain hard).
    const existing = edgeMeta.get(key);
    if (!existing || existing.kind === 'hard') edgeMeta.set(key, edge);
    if (!preds.get(edge.toBlockId)!.includes(edge.fromBlockId)) {
      preds.get(edge.toBlockId)!.push(edge.fromBlockId);
      succs.get(edge.fromBlockId)!.push(edge.toBlockId);
      inDeg.set(edge.toBlockId, (inDeg.get(edge.toBlockId) ?? 0) + 1);
    }
  }

  // Compute RPW (Ranked Positional Weight) and Critical Path downstream depth for strategies.
  const rpwScore = new Map<string, number>();
  const critScore = new Map<string, number>();
  const calcRpw = (id: string, seen = new Set<string>()): number => {
    if (rpwScore.has(id)) return rpwScore.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const blk = blockById.get(id)!;
    const downstream = new Set<string>();
    const stack = [...(succs.get(id) ?? [])];
    while (stack.length) {
      const cur = stack.pop()!;
      if (downstream.has(cur)) continue;
      downstream.add(cur);
      for (const nx of succs.get(cur) ?? []) stack.push(nx);
    }
    let sum = blk.totalSec;
    for (const d of downstream) sum += blockById.get(d)?.totalSec ?? 0;
    rpwScore.set(id, sum);
    return sum;
  };
  const calcCrit = (id: string, seen = new Set<string>()): number => {
    if (critScore.has(id)) return critScore.get(id)!;
    if (seen.has(id)) return 0;
    seen.add(id);
    const blk = blockById.get(id)!;
    const bestChild = (succs.get(id) ?? []).reduce((mx, nx) => Math.max(mx, calcCrit(nx, seen)), 0);
    const val = blk.totalSec + bestChild;
    critScore.set(id, val);
    return val;
  };
  for (const b of preSolve.blocks) {
    calcRpw(b.id);
    calcCrit(b.id);
  }

  const originalStationOf = (block: ResolvedBlock): string | null => {
    const first = block.parentTaskIds.map((tid) => taskMap.get(tid)?.assignedStationId).find(Boolean);
    return first ?? null;
  };

  const ready = preSolve.blocks.filter((b) => (inDeg.get(b.id) ?? 0) === 0);
  const ordered: ResolvedBlock[] = [];
  while (ready.length) {
    ready.sort((a, b) => {
      const pinDiff = (a.mode === 'pinned' ? -1 : 0) - (b.mode === 'pinned' ? -1 : 0);
      if (pinDiff !== 0) return pinDiff;
      if (strategy === 'rpw') return (rpwScore.get(b.id) ?? 0) - (rpwScore.get(a.id) ?? 0) || b.totalSec - a.totalSec;
      if (strategy === 'critical_path') return (critScore.get(b.id) ?? 0) - (critScore.get(a.id) ?? 0) || b.totalSec - a.totalSec;
      if (strategy === 'min_moves') {
        const aPos = stationById.get(originalStationOf(a) ?? '')?.pos ?? 9999;
        const bPos = stationById.get(originalStationOf(b) ?? '')?.pos ?? 9999;
        return aPos - bPos || b.totalSec - a.totalSec;
      }
      return b.totalSec - a.totalSec || a.id.localeCompare(b.id);
    });
    const cur = ready.shift()!;
    ordered.push(cur);
    for (const nextId of succs.get(cur.id) ?? []) {
      const nextDeg = (inDeg.get(nextId) ?? 1) - 1;
      inDeg.set(nextId, nextDeg);
      if (nextDeg === 0) ready.push(blockById.get(nextId)!);
    }
  }

  // Reserve pinned blocks' duration per station so free blocks never starve a pinned anchor.
  const pinnedReserved = new Map<string, number>();
  for (const block of preSolve.blocks) {
    if (block.mode === 'pinned' && block.fixedStationId) {
      pinnedReserved.set(block.fixedStationId, (pinnedReserved.get(block.fixedStationId) ?? 0) + block.totalSec);
    }
  }

  const stationEnd = new Map<string, number>(project.stations.map((s) => [s.id, 0]));
  const stationHumanEnd = new Map<string, number>(project.stations.map((s) => [s.id, 0]));
  const stationMachineUntil = new Map<string, number>(project.stations.map((s) => [s.id, 0]));
  const stationLastTool = new Map<string, string | null>(project.stations.map((s) => [s.id, null]));
  const stationHighErgoCount = new Map<string, number>(project.stations.map((s) => [s.id, 0]));
  const stationBlocks = new Map<string, ResolvedBlock[]>(project.stations.map((s) => [s.id, []]));
  const placed = new Map<string, ScheduledBlock>();
  const capStations = new Map<string, Set<string>>();
  const capCaps = project.layout?.capabilityCaps ?? {};
  const toolChangeSecCfg = Math.max(0, project.layout?.toolChangeSec ?? 0);
  const maxHighErgoCfg = project.layout?.maxHighErgoPerStation;
  const enableOverlap = options.enableManMachineOverlap !== false;

  const unplacedBlockIds: string[] = [];
  const zoneIntervals = new Map<string, Array<{ start: number; end: number; blockLabel: string; stationCode: string }>>();
  const zoneCollisions: ZoneCollisionEvent[] = [];
  const offlineBlocks: OfflineFeederBlock[] = [];
  const suggestions: BottleneckSuggestion[] = [];
  let movesCount = 0;

  for (const block of ordered) {
    const win = preSolve.windows[block.id];
    const predEntries = (preds.get(block.id) ?? [])
      .map((id) => ({ id, sched: placed.get(id), edge: edgeMeta.get(`${id}->${block.id}`) }))
      .filter((entry): entry is { id: string; sched: ScheduledBlock; edge: BlockEdge | undefined } => Boolean(entry.sched));
    const minPredPos = predEntries.length ? Math.max(...predEntries.map((p) => p.sched.position)) : win.earliestPos;
    const effectiveMinPos = Math.max(win.earliestPos, minPredPos);

    const baseCandidates = block.mode === 'pinned' && block.fixedStationId
      ? [stationById.get(block.fixedStationId)!].filter(Boolean)
      : stationMeta.filter((m) => {
          if (m.station.fixed || m.station.locked) return false;
          if (m.pos < effectiveMinPos || m.pos > win.latestPos) return false;
          if (!sideMatches(block.side, m.side)) return false;
          if (!orientationMatches(block.orientation, m.orientation)) return false;
          if (m.caps.size > 0 && block.requiredCapabilities.some((c) => !m.caps.has(c))) return false;
          const existing = stationBlocks.get(m.station.id) ?? [];
          if (existing.some((eb) => eb.incompatibleWith.includes(block.id) || block.incompatibleWith.includes(eb.id))) return false;
          for (const cap of block.requiredCapabilities) {
            const limit = capCaps[cap];
            if (typeof limit === 'number' && limit > 0) {
              const used = capStations.get(cap) ?? new Set();
              if (!used.has(m.station.id) && used.size >= limit) return false;
            }
          }
          // Immediate adjacency constraint: must follow immediately on same station or very next empty station.
          for (const pe of predEntries) {
            if (pe.edge?.kind === 'immediate') {
              const sameSt = pe.sched.stationId === m.station.id;
              const nextFresh = m.pos === pe.sched.position + 1 && (stationBlocks.get(m.station.id)?.length ?? 0) === 0;
              if (!sameSt && !nextFresh) return false;
            }
            if (pe.edge?.kind === 'time_lag' && typeof pe.edge.maxLagSec === 'number') {
              const posDiff = m.pos - pe.sched.position;
              const curAtM = stationEnd.get(m.station.id) ?? 0;
              const minElapsed = posDiff === 0
                ? Math.max(0, curAtM - pe.sched.endSec)
                : Math.max(0, posDiff * targetCycleTime - pe.sched.endSec + curAtM);
              if (minElapsed > pe.edge.maxLagSec + 1e-6) return false;
            }
          }
          return true;
        });

    // Apply Ergonomic High-Strain Cap (with soft fallback if every candidate is already at cap).
    let candidates = baseCandidates;
    let ergoFallbackUsed = false;
    if (typeof maxHighErgoCfg === 'number' && maxHighErgoCfg > 0 && block.ergonomics === 'high' && block.mode !== 'pinned') {
      const underCap = baseCandidates.filter((m) => (stationHighErgoCount.get(m.station.id) ?? 0) < maxHighErgoCfg);
      if (underCap.length > 0) candidates = underCap;
      else if (baseCandidates.length > 0) ergoFallbackUsed = true;
    }

    const orig = originalStationOf(block);
    const computeTiming = (m: (typeof stationMeta)[number]) => {
      const curEnd = stationEnd.get(m.station.id) ?? 0;
      const curHumanEnd = stationHumanEnd.get(m.station.id) ?? 0;
      const machUntil = stationMachineUntil.get(m.station.id) ?? 0;

      // Tool-change penalty if switching tools on the same station.
      const prevTool = stationLastTool.get(m.station.id) ?? null;
      const toolChangeSec = (toolChangeSecCfg > 0 && block.toolId && prevTool && prevTool !== block.toolId) ? toolChangeSecCfg : 0;

      // Precedence + Time Lag (minLagSec) synchronization at same or downstream position.
      let lagRequiredStart = 0;
      for (const pe of predEntries) {
        if (pe.sched.position === m.pos) {
          const lag = pe.edge?.kind === 'time_lag' ? Math.max(0, pe.edge.minLagSec ?? 0) : 0;
          lagRequiredStart = Math.max(lagRequiredStart, pe.sched.endSec + lag);
        } else if (pe.edge?.kind === 'time_lag' && typeof pe.edge.minLagSec === 'number' && pe.edge.minLagSec > 0) {
          const travelTime = (m.pos - pe.sched.position) * targetCycleTime;
          const remainingLag = Math.max(0, pe.edge.minLagSec - Math.max(0, travelTime - pe.sched.endSec));
          lagRequiredStart = Math.max(lagRequiredStart, remainingLag);
        }
      }

      // Auto Man-Machine Overlap: pure manual block can execute while machineAutoSec is running!
      const isPureManual = block.humanSec > 0 && block.machineAutoSec === 0;
      const canOverlap = enableOverlap && isPureManual && machUntil > curHumanEnd + 1e-6;
      const effectiveStationReady = canOverlap ? curHumanEnd : curEnd;
      const baseStart = Math.max(effectiveStationReady, lagRequiredStart);

      let startSec = baseStart;
      let delayedByBlockLabel: string | null = null;
      if (block.zone !== 'any') {
        const occupied = [...(zoneIntervals.get(`${m.pos}:${block.zone}`) ?? [])].sort((a, b) => a.start - b.start);
        for (const iv of occupied) {
          if (iv.start < startSec + block.totalSec + toolChangeSec - 1e-6 && iv.end > startSec + 1e-6) {
            startSec = iv.end;
            delayedByBlockLabel = iv.blockLabel;
          }
        }
      }

      const zoneWaitSec = Math.max(0, startSec - baseStart);
      const waitSec = Math.max(0, startSec - effectiveStationReady);
      const blockFinishSec = startSec + toolChangeSec + block.totalSec;
      const newStationEnd = Math.max(curEnd, blockFinishSec);
      const overlapSavedSec = canOverlap
        ? Math.max(0, (curEnd + toolChangeSec + block.totalSec) - newStationEnd)
        : 0;

      const reserve = block.mode === 'pinned' ? 0 : (pinnedReserved.get(m.station.id) ?? 0);
      const projectedTotal = newStationEnd + reserve;
      const fits = projectedTotal <= targetCycleTime * Math.max(1, m.station.operatorCount || 1) + 1e-6;
      const isMove = Boolean(orig && orig !== m.station.id);
      return {
        m,
        startSec,
        endSec: blockFinishSec,
        newStationEnd,
        waitSec,
        zoneWaitSec,
        toolChangeSec,
        overlapSavedSec,
        delayedByBlockLabel,
        projectedTotal,
        fits,
        isMove,
      };
    };

    const evaluated = candidates.map(computeTiming);
    const withinBudget = typeof options.maxMoves === 'number'
      ? evaluated.filter((e) => !e.isMove || movesCount < options.maxMoves!)
      : evaluated;
    const pool = withinBudget.length ? withinBudget : evaluated;

    pool.sort((a, b) => {
      if (a.fits !== b.fits) return a.fits ? -1 : 1;
      if (strategy === 'min_moves' && a.isMove !== b.isMove) return a.isMove ? 1 : -1;
      if (a.toolChangeSec !== b.toolChangeSec) return a.toolChangeSec - b.toolChangeSec;
      if (a.waitSec !== b.waitSec) return a.waitSec - b.waitSec;
      if (a.overlapSavedSec !== b.overlapSavedSec) return b.overlapSavedSec - a.overlapSavedSec;
      if (a.m.pos !== b.m.pos) return a.m.pos - b.m.pos;
      return a.projectedTotal - b.projectedTotal;
    });

    const chosen = pool[0];
    if (!chosen) {
      unplacedBlockIds.push(block.id);
      continue;
    }

    if (options.autoOfflineOverTakt && block.canMoveOffline && block.mode !== 'pinned' && (!chosen.fits || block.totalSec > targetCycleTime)) {
      offlineBlocks.push({
        blockId: block.id,
        label: block.label,
        durationSec: block.totalSec,
        fromStationCode: chosen.m.station.code,
      });
      suggestions.push({
        kind: 'offline_subassembly',
        blockId: block.id,
        stationId: chosen.m.station.id,
        message: `تم فصل البلوك (${block.label}) خارج السير كـ Sub-Assembly / Feeder (وفر ${block.totalSec.toFixed(1)}ث من المحطة ${chosen.m.station.code}).`,
      });
      continue;
    }

    if (chosen.isMove) movesCount += 1;
    if (block.mode === 'pinned') {
      pinnedReserved.set(chosen.m.station.id, Math.max(0, (pinnedReserved.get(chosen.m.station.id) ?? 0) - block.totalSec));
    }
    stationEnd.set(chosen.m.station.id, chosen.newStationEnd);
    const nextHumanEnd = chosen.startSec + chosen.toolChangeSec + block.humanSec;
    stationHumanEnd.set(chosen.m.station.id, Math.max(stationHumanEnd.get(chosen.m.station.id) ?? 0, nextHumanEnd));
    if (block.machineAutoSec > 0) {
      stationMachineUntil.set(chosen.m.station.id, Math.max(stationMachineUntil.get(chosen.m.station.id) ?? 0, chosen.endSec));
    }
    if (block.toolId) stationLastTool.set(chosen.m.station.id, block.toolId);
    if (block.ergonomics === 'high') {
      stationHighErgoCount.set(chosen.m.station.id, (stationHighErgoCount.get(chosen.m.station.id) ?? 0) + 1);
    }
    stationBlocks.get(chosen.m.station.id)!.push(block);
    for (const cap of block.requiredCapabilities) {
      if (!capStations.has(cap)) capStations.set(cap, new Set());
      capStations.get(cap)!.add(chosen.m.station.id);
    }
    if (block.zone !== 'any') {
      const zKey = `${chosen.m.pos}:${block.zone}`;
      if (!zoneIntervals.has(zKey)) zoneIntervals.set(zKey, []);
      zoneIntervals.get(zKey)!.push({
        start: chosen.startSec,
        end: chosen.endSec,
        blockLabel: block.label,
        stationCode: chosen.m.station.code,
      });
      if (chosen.zoneWaitSec > 0 && chosen.delayedByBlockLabel) {
        zoneCollisions.push({
          position: chosen.m.pos,
          zone: block.zone,
          blockId: block.id,
          blockLabel: block.label,
          stationCode: chosen.m.station.code,
          delayedByBlockLabel: chosen.delayedByBlockLabel,
          waitSec: chosen.zoneWaitSec,
        });
      }
    }

    const sched: ScheduledBlock = {
      blockId: block.id,
      label: block.label,
      stationId: chosen.m.station.id,
      stationCode: chosen.m.station.code,
      position: chosen.m.pos,
      side: chosen.m.side,
      startSec: chosen.startSec,
      endSec: chosen.endSec,
      waitSec: chosen.waitSec,
      zoneWaitSec: chosen.zoneWaitSec,
      toolChangeSec: chosen.toolChangeSec,
      overlapSavedSec: chosen.overlapSavedSec,
      durationSec: block.totalSec,
      pinned: block.mode === 'pinned',
      zone: block.zone,
    };
    placed.set(block.id, sched);

    if (ergoFallbackUsed) {
      suggestions.push({
        kind: 'ergo_cap',
        blockId: block.id,
        stationId: chosen.m.station.id,
        message: `تحذير إجهاد بدني: المحطة ${chosen.m.station.code} تجاوزت سقف البلوكات عالية الإجهاد (${maxHighErgoCfg}) لعدم توفر محطة بديلة.`,
      });
    }
    if (chosen.overlapSavedSec > 0) {
      suggestions.push({
        kind: 'man_machine_overlap',
        blockId: block.id,
        stationId: chosen.m.station.id,
        message: `تداخل عامل-ماكينة (Man-Machine Overlap): تم تنفيذ (${block.label}) أثناء التشغيل الآلي في ${chosen.m.station.code} مما وفّر ${chosen.overlapSavedSec.toFixed(1)}ث.`,
      });
    }

    if (block.canMoveOffline && block.mode !== 'pinned' && (!chosen.fits || block.totalSec > targetCycleTime)) {
      const afterPull = Math.max(0, chosen.newStationEnd - block.totalSec);
      suggestions.push({
        kind: 'offline_subassembly',
        blockId: block.id,
        stationId: chosen.m.station.id,
        message: `البلوك (${block.label}) قابل للفصل: لو طلّعته خارج السير كـ Sub-Assembly / Feeder هتوفر ${block.totalSec.toFixed(1)}ث وتنزل المحطة ${chosen.m.station.code} إلى ${afterPull.toFixed(1)}ث.`,
      });
    } else if (block.totalSec > targetCycleTime) {
      suggestions.push({
        kind: block.mode === 'soft_splittable' ? 'split_soft_block' : 'parallel_station',
        blockId: block.id,
        stationId: chosen.m.station.id,
        message: block.mode === 'soft_splittable'
          ? `البلوك (${block.label}) زمنه ${block.totalSec}ث أكبر من الـ Takt (${targetCycleTime}ث): يُنصح بتقسيمه مع إضافة ${block.splitPenaltySec}ث مناولة.`
          : `البلوك (${block.label}) زمنه ${block.totalSec}ث أكبر من الـ Takt (${targetCycleTime}ث): شغّل المحطة ${chosen.m.station.code} بالتوازي (Parallel x2) أو كخط فرعي.`,
      });
    } else if (!chosen.fits) {
      suggestions.push({
        kind: 'floating_operator',
        stationId: chosen.m.station.id,
        blockId: block.id,
        message: `المحطة ${chosen.m.station.code} وصلت إلى ${chosen.newStationEnd.toFixed(1)}ث (فوق الـ Takt): يُقترح إسناد عامل عائم (Floating Operator) مع المحطة المجاورة.`,
      });
    }
  }

  const schedule = [...placed.values()];
  const stationFinishSec: Record<string, number> = {};
  let bottleneckSec = 0;
  const pitchLimit = project.layout?.conveyorPitchSec;
  for (const [sid, end] of stationEnd.entries()) {
    const stObj = stationById.get(sid)?.station;
    const ops = Math.max(1, stObj?.operatorCount || 1);
    const machSec = (stationBlocks.get(sid) ?? []).reduce((sum, b) => sum + b.machineAutoSec, 0);
    const effCycle = ops > 1 ? Math.max(machSec, end / ops) : end;
    stationFinishSec[sid] = Number(effCycle.toFixed(2));
    if (effCycle > bottleneckSec) bottleneckSec = effCycle;
    const stCode = stObj?.code ?? sid;
    if (typeof pitchLimit === 'number' && pitchLimit > 0 && end > pitchLimit + 1e-6) {
      suggestions.push({
        kind: 'conveyor_drift',
        stationId: sid,
        message: `انزلاق سير (Conveyor Drift): المحطة ${stCode} تحتاج ${end.toFixed(1)}ث بينما نافذة طول المحطة على السير ${pitchLimit}ث فقط — العامل سيخرج خارج حدود المحطة.`,
      });
    }
    const periodicHere = (stationBlocks.get(sid) ?? []).filter((b) => b.everyNUnits > 1);
    if (periodicHere.length >= 2) {
      const peakSec = periodicHere.reduce((sum, b) => sum + b.rawPeriodicSec, 0);
      suggestions.push({
        kind: 'periodic_spike',
        stationId: sid,
        message: `تنبيه مهام دورية: المحطة ${stCode} تحتوي على ${periodicHere.length} مهام دورية (${periodicHere.map((b) => `${b.label} كل ${b.everyNUnits} قطعة`).join('، ')}) — تزامنهما يسبب ذروة ${peakSec.toFixed(0)}ث وقد يوقف السير.`,
      });
    }
  }
  const totalWaitSec = schedule.reduce((sum, item) => sum + item.waitSec, 0);
  const totalToolChangeSec = schedule.reduce((sum, item) => sum + item.toolChangeSec, 0);
  const totalOverlapSavedSec = schedule.reduce((sum, item) => sum + item.overlapSavedSec, 0);

  const taskStation = new Map<string, string>();
  for (const item of schedule) {
    const blk = blockById.get(item.blockId);
    if (!blk) continue;
    for (const tid of blk.parentTaskIds) {
      if (!taskStation.has(tid)) taskStation.set(tid, item.stationId);
    }
  }
  const offlineTaskIds = new Set<string>();
  for (const ob of offlineBlocks) {
    const blk = blockById.get(ob.blockId);
    if (!blk) continue;
    for (const tid of blk.parentTaskIds) {
      if (!taskStation.has(tid)) offlineTaskIds.add(tid);
    }
  }
  const updatedTasks = project.tasks.map((t) => ({
    ...t,
    assignedStationId: taskStation.get(t.id) ?? (offlineTaskIds.has(t.id) ? null : t.assignedStationId),
  }));

  return {
    winningStrategy: strategy,
    ok: unplacedBlockIds.length === 0 && bottleneckSec <= targetCycleTime + 1e-6,
    preSolve,
    schedule,
    unplacedBlockIds,
    stationFinishSec,
    totalWaitSec,
    totalToolChangeSec,
    totalOverlapSavedSec,
    bottleneckSec,
    movesCount,
    zoneCollisions,
    offlineBlocks,
    suggestions,
    updatedTasks,
  };
}

export function runBlockLayoutOptimization(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  targetCycleTime: number,
  options: BlockOptimizationOptions = {},
): BlockOptimizationResult {
  const preSolve = validateBeforeSolve(project, targetCycleTime);
  if (!preSolve.ok) {
    return {
      winningStrategy: 'largest_first',
      ok: false,
      preSolve,
      schedule: [],
      unplacedBlockIds: preSolve.blocks.map((b) => b.id),
      stationFinishSec: {},
      totalWaitSec: 0,
      totalToolChangeSec: 0,
      totalOverlapSavedSec: 0,
      bottleneckSec: 0,
      movesCount: 0,
      zoneCollisions: [],
      offlineBlocks: [],
      suggestions: [],
      updatedTasks: project.tasks.map((t) => ({ ...t })),
    };
  }

  const chosenStrategy = options.strategy ?? 'auto';
  if (chosenStrategy !== 'auto') {
    return runSingleStrategy(project, preSolve, targetCycleTime, chosenStrategy, options);
  }

  const strategies: Exclude<BalancingStrategy, 'auto'>[] = ['largest_first', 'rpw', 'critical_path', 'min_moves'];
  const candidates = strategies.map((st) => runSingleStrategy(project, preSolve, targetCycleTime, st, options));
  candidates.sort((a, b) => {
    if (a.ok !== b.ok) return a.ok ? -1 : 1;
    if (a.unplacedBlockIds.length !== b.unplacedBlockIds.length) return a.unplacedBlockIds.length - b.unplacedBlockIds.length;
    if (Math.abs(a.bottleneckSec - b.bottleneckSec) > 1e-6) return a.bottleneckSec - b.bottleneckSec;
    const aWaste = a.totalWaitSec + a.totalToolChangeSec;
    const bWaste = b.totalWaitSec + b.totalToolChangeSec;
    if (Math.abs(aWaste - bWaste) > 1e-6) return aWaste - bWaste;
    return a.movesCount - b.movesCount;
  });
  return candidates[0];
}

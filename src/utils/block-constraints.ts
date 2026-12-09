/**
 * Block-level, two-sided layout, capability, window, pre-solve validation, and
 * constraint-aware line balancing optimizer engine.
 *
 * Backward compatible: any Task that has no explicit WorkBlock is lifted into a 1-to-1
 * atomic WorkBlock automatically, so existing projects keep working unchanged.
 */
import type {
  BlockEdge,
  FlowProject,
  LineSide,
  Task,
  WorkBlock,
  Workstation,
} from '../types/flowlab.ts';

export type PreSolveErrorCode =
  | 'block_cycle'
  | 'pinned_station_missing'
  | 'pinned_side_conflict'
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
  durationSec: number;
  pinned: boolean;
}

export interface BottleneckSuggestion {
  kind: 'floating_operator' | 'parallel_station' | 'split_soft_block' | 'add_capability';
  stationId?: string;
  blockId?: string;
  message: string;
}

export interface BlockOptimizationResult {
  ok: boolean;
  preSolve: PreSolveReport;
  schedule: ScheduledBlock[];
  unplacedBlockIds: string[];
  stationFinishSec: Record<string, number>;
  totalWaitSec: number;
  bottleneckSec: number;
  movesCount: number;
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
    blocks.push({
      id: wb.id,
      label: wb.name || parentTasks.map((t) => t.code).join(' + ') || wb.id,
      parentTaskIds: [...wb.parentTaskIds],
      elementIds: [...(wb.elementIds ?? [])],
      humanSec,
      machineAutoSec,
      totalSec: humanSec + machineAutoSec,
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
export function runBlockLayoutOptimization(
  project: Pick<FlowProject, 'tasks' | 'stations' | 'workBlocks' | 'blockEdges' | 'layout'>,
  targetCycleTime: number,
  options: { maxMoves?: number } = {},
): BlockOptimizationResult {
  const preSolve = validateBeforeSolve(project, targetCycleTime);
  const stationMeta = project.stations.map((station, idx) => ({
    station,
    pos: stationPosition(station, idx),
    side: stationSide(station),
    caps: new Set((station.capabilities ?? []).map(norm)),
  }));
  const stationById = new Map(stationMeta.map((m) => [m.station.id, m]));
  const taskMap = new Map(project.tasks.map((t) => [t.id, t]));

  if (!preSolve.ok) {
    return {
      ok: false,
      preSolve,
      schedule: [],
      unplacedBlockIds: preSolve.blocks.map((b) => b.id),
      stationFinishSec: {},
      totalWaitSec: 0,
      bottleneckSec: 0,
      movesCount: 0,
      suggestions: [],
      updatedTasks: project.tasks.map((t) => ({ ...t })),
    };
  }

  // Topological order of blocks (largest totalSec first for ties).
  const blockById = new Map(preSolve.blocks.map((b) => [b.id, b]));
  const preds = new Map<string, string[]>(preSolve.blocks.map((b) => [b.id, []]));
  const succs = new Map<string, string[]>(preSolve.blocks.map((b) => [b.id, []]));
  const inDeg = new Map<string, number>(preSolve.blocks.map((b) => [b.id, 0]));
  for (const edge of preSolve.edges) {
    if (!blockById.has(edge.fromBlockId) || !blockById.has(edge.toBlockId)) continue;
    if (!preds.get(edge.toBlockId)!.includes(edge.fromBlockId)) {
      preds.get(edge.toBlockId)!.push(edge.fromBlockId);
      succs.get(edge.fromBlockId)!.push(edge.toBlockId);
      inDeg.set(edge.toBlockId, (inDeg.get(edge.toBlockId) ?? 0) + 1);
    }
  }

  const ready = preSolve.blocks.filter((b) => (inDeg.get(b.id) ?? 0) === 0);
  const ordered: ResolvedBlock[] = [];
  while (ready.length) {
    ready.sort((a, b) => (a.mode === 'pinned' ? -1 : 0) - (b.mode === 'pinned' ? -1 : 0) || b.totalSec - a.totalSec || a.id.localeCompare(b.id));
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
  const stationBlocks = new Map<string, ResolvedBlock[]>(project.stations.map((s) => [s.id, []]));
  const placed = new Map<string, ScheduledBlock>();
  const capStations = new Map<string, Set<string>>(); // capability -> stations using it
  const capCaps = project.layout?.capabilityCaps ?? {};
  const unplacedBlockIds: string[] = [];
  const suggestions: BottleneckSuggestion[] = [];
  let movesCount = 0;

  const originalStationOf = (block: ResolvedBlock): string | null => {
    const first = block.parentTaskIds.map((tid) => taskMap.get(tid)?.assignedStationId).find(Boolean);
    return first ?? null;
  };

  for (const block of ordered) {
    const win = preSolve.windows[block.id];
    const predBlocks = (preds.get(block.id) ?? []).map((id) => placed.get(id)).filter((s): s is ScheduledBlock => Boolean(s));
    const minPredPos = predBlocks.length ? Math.max(...predBlocks.map((p) => p.position)) : win.earliestPos;
    const effectiveMinPos = Math.max(win.earliestPos, minPredPos);

    const candidates = block.mode === 'pinned' && block.fixedStationId
      ? [stationById.get(block.fixedStationId)!].filter(Boolean)
      : stationMeta.filter((m) => {
          if (m.station.fixed || m.station.locked) return false;
          if (m.pos < effectiveMinPos || m.pos > win.latestPos) return false;
          if (!sideMatches(block.side, m.side)) return false;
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
          return true;
        });

    const orig = originalStationOf(block);
    const computeTiming = (m: (typeof stationMeta)[number]) => {
      const curEnd = stationEnd.get(m.station.id) ?? 0;
      // Two-sided mated synchronization: if a predecessor is at the SAME position (e.g. opposite side),
      // this block cannot start until that predecessor finishes!
      const samePosPredEnd = predBlocks
        .filter((p) => p.position === m.pos)
        .reduce((max, p) => Math.max(max, p.endSec), 0);
      const startSec = Math.max(curEnd, samePosPredEnd);
      const waitSec = Math.max(0, startSec - curEnd);
      const endSec = startSec + block.totalSec;
      const reserve = block.mode === 'pinned' ? 0 : (pinnedReserved.get(m.station.id) ?? 0);
      const projectedTotal = endSec + reserve;
      const fits = projectedTotal <= targetCycleTime * Math.max(1, m.station.operatorCount || 1) + 1e-6;
      const isMove = Boolean(orig && orig !== m.station.id);
      return { m, startSec, endSec, waitSec, projectedTotal, fits, isMove };
    };

    const evaluated = candidates.map(computeTiming);
    // Respect maxMoves budget if set by preferring original station when budget is reached.
    const withinBudget = typeof options.maxMoves === 'number'
      ? evaluated.filter((e) => !e.isMove || movesCount < options.maxMoves!)
      : evaluated;
    const pool = withinBudget.length ? withinBudget : evaluated;

    pool.sort((a, b) => {
      if (a.fits !== b.fits) return a.fits ? -1 : 1;
      if (a.waitSec !== b.waitSec) return a.waitSec - b.waitSec;
      if (a.m.pos !== b.m.pos) return a.m.pos - b.m.pos;
      return a.projectedTotal - b.projectedTotal;
    });

    const chosen = pool[0];
    if (!chosen) {
      unplacedBlockIds.push(block.id);
      continue;
    }

    if (chosen.isMove) movesCount += 1;
    if (block.mode === 'pinned') {
      pinnedReserved.set(chosen.m.station.id, Math.max(0, (pinnedReserved.get(chosen.m.station.id) ?? 0) - block.totalSec));
    }
    stationEnd.set(chosen.m.station.id, chosen.endSec);
    stationBlocks.get(chosen.m.station.id)!.push(block);
    for (const cap of block.requiredCapabilities) {
      if (!capStations.has(cap)) capStations.set(cap, new Set());
      capStations.get(cap)!.add(chosen.m.station.id);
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
      durationSec: block.totalSec,
      pinned: block.mode === 'pinned',
    };
    placed.set(block.id, sched);

    if (block.totalSec > targetCycleTime) {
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
        message: `المحطة ${chosen.m.station.code} وصلت إلى ${chosen.endSec.toFixed(1)}ث (فوق الـ Takt): يُقترح إسناد عامل عائم (Floating Operator) مع المحطة المجاورة.`,
      });
    }
  }

  const schedule = [...placed.values()];
  const stationFinishSec: Record<string, number> = {};
  let bottleneckSec = 0;
  for (const [sid, end] of stationEnd.entries()) {
    stationFinishSec[sid] = end;
    if (end > bottleneckSec) bottleneckSec = end;
  }
  const totalWaitSec = schedule.reduce((sum, s) => sum + s.waitSec, 0);

  // Map 1-to-1 tasks back to their scheduled station (multi-block split tasks keep their first block's station).
  const taskStation = new Map<string, string>();
  for (const s of schedule) {
    const blk = blockById.get(s.blockId);
    if (!blk) continue;
    for (const tid of blk.parentTaskIds) {
      if (!taskStation.has(tid)) taskStation.set(tid, s.stationId);
    }
  }
  const updatedTasks = project.tasks.map((t) => ({
    ...t,
    assignedStationId: taskStation.get(t.id) ?? t.assignedStationId,
  }));

  return {
    ok: unplacedBlockIds.length === 0 && bottleneckSec <= targetCycleTime + 1e-6,
    preSolve,
    schedule,
    unplacedBlockIds,
    stationFinishSec,
    totalWaitSec,
    bottleneckSec,
    movesCount,
    suggestions,
    updatedTasks,
  };
}

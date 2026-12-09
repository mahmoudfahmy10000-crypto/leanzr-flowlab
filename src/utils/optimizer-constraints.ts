/**
 * Constraints the optimizer must obey before it is allowed to move anything:
 * a task tied to its station never moves, tasks in one zone stay on one station,
 * tasks that must stay apart never share a station, a task only goes where the station
 * has the skill/capabilities and side it needs. Every refusal is reported, never silent.
 */
import type { Task, Workstation } from '../types/flowlab.ts';
import { tr } from '../i18n/index.tsx';

export interface ConstraintBlock {
  taskId: string;
  code: 'pinned_conflict' | 'no_station' | 'skill' | 'apart' | 'zone' | 'side' | 'capability' | 'tool';
  message: string;
}

/** A unit the packing algorithm places as one indivisible piece: a zone, or a single task. */
export interface Unit {
  id: string;
  duration: number;
  members: Task[];
  predecessors: string[];
  pinnedStationId: string | null;
}

export function stationIsFixed(station: Workstation | undefined): boolean {
  return Boolean(station?.fixed || station?.locked);
}

/** A task the optimizer may not move: flagged itself, or standing on a fixed station. */
export function taskIsPinned(task: Task, stations: Workstation[]): boolean {
  if (task.fixedStation) return true;
  const station = stations.find((candidate) => candidate.id === task.assignedStationId);
  return stationIsFixed(station);
}

export function buildUnits(tasks: Task[], stations: Workstation[]): { units: Unit[]; blocked: ConstraintBlock[] } {
  const blocked: ConstraintBlock[] = [];
  const groups = new Map<string, Task[]>();
  for (const task of tasks) {
    const key = task.zoneId ? `zone:${task.zoneId}` : `task:${task.id}`;
    const members = groups.get(key);
    if (members) members.push(task);
    else groups.set(key, [task]);
  }

  const units: Unit[] = [];
  for (const members of groups.values()) {
    const pinnedMembers = members.filter((task) => taskIsPinned(task, stations));
    let pinnedStationId: string | null = null;
    if (pinnedMembers.length) {
      const homes = [...new Set(pinnedMembers.map((task) => task.assignedStationId))];
      if (homes.length > 1) {
        blocked.push({
          taskId: pinnedMembers[0].id,
          code: 'pinned_conflict',
          message: tr('{tasks} are pinned to different stations ({stations}). A zone must stand on one station: move them together, or clear the pin.', { tasks: members.map((task) => task.code).join('، '), stations: homes.join('، ') }),
        });
        continue;
      }
      pinnedStationId = homes[0] ?? null;
      if (!pinnedStationId) {
        blocked.push({
          taskId: pinnedMembers[0].id,
          code: 'pinned_conflict',
          message: tr('{tasks} are pinned but stand on no station. Assign them to a station first.', { tasks: pinnedMembers.map((task) => task.code).join('، ') }),
        });
        continue;
      }
    }
    const ids = new Set(members.map((task) => task.id));
    units.push({
      id: members[0].zoneId ? `zone:${members[0].zoneId}` : members[0].id,
      duration: members.reduce((total, task) => total + task.duration, 0),
      members,
      predecessors: [...new Set(members.flatMap((task) => task.predecessors).filter((id) => !ids.has(id)))],
      pinnedStationId,
    });
  }
  return { units, blocked };
}

/** Why a unit may not stand on a station, or null when it may. */
export function stationRefusal(unit: Unit, station: Workstation, placed: Map<string, string>, allTasks: Task[]): ConstraintBlock | null {
  if (station.fixed || station.locked) {
    return {
      taskId: unit.members[0].id,
      code: 'no_station',
      message: tr('{station} is a fixed machine cell: it keeps its own work and takes nothing from the optimizer.', { station: station.code }),
    };
  }
  const stSide = station.side ?? 'center';
  for (const member of unit.members) {
    if ((member.side === 'L' && stSide === 'R') || (member.side === 'R' && stSide === 'L')) {
      return {
        taskId: member.id,
        code: 'side',
        message: tr('{task} requires side {side}, but {station} is on side {stationSide}.', { task: member.code, side: member.side, station: station.code, stationSide: stSide }),
      };
    }
  }
  const stationCaps = (station.capabilities ?? []).map((cap) => cap.trim().toLocaleLowerCase()).filter(Boolean);
  for (const member of unit.members) {
    const reqCaps = (member.requiredCapabilities ?? []).map((cap) => cap.trim().toLocaleLowerCase()).filter(Boolean);
    if (stationCaps.length && reqCaps.some((cap) => !stationCaps.includes(cap))) {
      return {
        taskId: member.id,
        code: 'capability',
        message: tr('{task} requires equipment or utilities ({needs}) not mounted on {station}.', { task: member.code, needs: (member.requiredCapabilities ?? []).join('، '), station: station.code }),
      };
    }
  }
  // The tools a step needs have to be mounted on the station that takes it: the same rule the
  // engine reports, so the optimizer cannot place work where the board would refuse it.
  for (const member of unit.members) {
    // The refusal names the tool as the line records it, not in the lower case it is compared in.
    const missing = (member.toolsAndFixtures ?? []).map((tool) => tool.trim()).filter(Boolean)
      .filter((tool) => stationCaps.length > 0 && !stationCaps.includes(tool.toLocaleLowerCase()));
    if (missing.length) {
      return {
        taskId: member.id,
        code: 'tool',
        message: tr('{task} needs {tools}, which {station} does not have mounted.', { task: member.code, tools: missing.join('، '), station: station.code }),
      };
    }
  }
  const stationSkills = (station.skills ?? []).map((skill) => skill.trim().toLocaleLowerCase()).filter(Boolean);
  for (const member of unit.members) {
    const required = (member.requiredSkills ?? []).map((skill) => skill.trim().toLocaleLowerCase()).filter(Boolean);
    // A station with no recorded skills is unknown, not incapable: it is not refused on skill.
    if (stationSkills.length && required.some((skill) => !stationSkills.includes(skill))) {
      return {
        taskId: member.id,
        code: 'skill',
        message: tr('{task} needs {skills} and {station} does not have it.', { task: member.code, skills: (member.requiredSkills ?? []).join('، '), station: station.code }),
      };
    }
  }
  for (const member of unit.members) {
    const conflicts = new Set(member.apartFrom ?? []);
    for (const other of allTasks) if ((other.apartFrom ?? []).includes(member.id)) conflicts.add(other.id);
    for (const otherId of conflicts) {
      if (unit.members.some((entry) => entry.id === otherId)) continue;
      if (placed.get(otherId) === station.id) {
        const other = allTasks.find((entry) => entry.id === otherId);
        return {
          taskId: member.id,
          code: 'apart',
          message: tr('{task} must not share a station with {other}.', { task: member.code, other: other?.code ?? otherId }),
        };
      }
    }
  }
  return null;
}

/** Zone members already standing somewhere other than this station. */
export function zoneRefusal(unit: Unit, station: Workstation, placed: Map<string, string>): ConstraintBlock | null {
  if (unit.members.length < 2) return null;
  const elsewhere = unit.members.find((member) => placed.has(member.id) && placed.get(member.id) !== station.id);
  if (!elsewhere) return null;
  return {
    taskId: elsewhere.id,
    code: 'zone',
    message: tr('{tasks} are one zone and must stay on the same station.', { tasks: unit.members.map((member) => member.code).join('، ') }),
  };
}

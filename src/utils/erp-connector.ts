/**
 * ERP Routing Bridge (Odoo mrp.routing.workcenter & SAP CA01 CSV) — closes the AVIX Connector gap.
 * Pure CSV serializers so balanced LEANZR FlowLab routings import cleanly into Odoo or SAP.
 */
import type { FlowProject } from '../types/flowlab.ts';

function csvEscape(value: string | number | undefined | null): string {
  const s = value === undefined || value === null ? '' : String(value);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Exports project tasks as an Odoo Manufacturing Routing CSV (mrp.routing.workcenter).
 * Duration is exported in minutes (Odoo's `time_cycle_manual` unit).
 */
export function exportOdooRoutingCsv(project: FlowProject): string {
  const stationById = new Map(project.stations.map((s) => [s.id, s]));
  const header = ['sequence', 'name', 'workcenter_id/name', 'time_mode', 'time_cycle_manual', 'note'];
  const rows = project.tasks.map((task, idx) => {
    const st = task.assignedStationId ? stationById.get(task.assignedStationId) : undefined;
    const workcenter = st ? `${st.code} - ${st.name}` : 'Unassigned';
    const minutes = Math.round((task.duration / 60) * 1000) / 1000;
    return [
      (idx + 1) * 10,
      `${task.code} ${task.name}`.trim(),
      workcenter,
      'manual',
      minutes,
      task.category ?? 'VA',
    ].map(csvEscape).join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

/**
 * Exports project tasks as an SAP Routing (CA01) flat CSV table.
 * Standard labor time is exported in seconds (VGW02) with unit 'S'.
 */
export function exportSapRoutingCsv(project: FlowProject): string {
  const stationById = new Map(project.stations.map((s) => [s.id, s]));
  const header = ['PLNNR', 'VORNR', 'ARBPL', 'LTXA1', 'BMSCH', 'VGW02', 'VGE02'];
  const groupCode = (project.partNumber || project.name || 'FLOWLAB').slice(0, 18);
  const rows = project.tasks.map((task, idx) => {
    const st = task.assignedStationId ? stationById.get(task.assignedStationId) : undefined;
    const opNum = String((idx + 1) * 10).padStart(4, '0');
    return [
      groupCode,
      opNum,
      st?.code ?? 'UNASSGN',
      task.name.slice(0, 40),
      1,
      Math.round(task.duration * 100) / 100,
      'S',
    ].map(csvEscape).join(',');
  });
  return [header.join(','), ...rows].join('\n');
}

import React, { useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { buttonClass, ghostButtonClass, inputClass } from './Shell.tsx';
import { summarizeFmea, type FmeaEntryInput } from '../utils/fmea.ts';
import { exportOdooRoutingCsv, exportSapRoutingCsv } from '../utils/erp-connector.ts';

const riskStyle = {
  critical: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  high: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  moderate: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
  low: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
};

function downloadCsv(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function FmeaPanel({ project }: { project: FlowProject }) {
  const [entries, setEntries] = useState<FmeaEntryInput[]>([]);
  const [taskId, setTaskId] = useState(project.tasks[0]?.id ?? '');
  const [failureMode, setFailureMode] = useState('');
  const [controlAction, setControlAction] = useState('');
  const [severity, setSeverity] = useState(7);
  const [occurrence, setOccurrence] = useState(4);
  const [detection, setDetection] = useState(4);

  const summary = useMemo(() => summarizeFmea(entries), [entries]);
  const stationById = useMemo(
    () => new Map(project.stations.map((s) => [s.id, s.code])),
    [project.stations],
  );

  const addEntry = () => {
    const task = project.tasks.find((t) => t.id === taskId) ?? project.tasks[0];
    if (!task || !failureMode.trim()) return;
    setEntries((prev) => [
      ...prev,
      {
        id: `fmea-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        stepCode: task.code,
        stepName: task.name,
        stationCode: task.assignedStationId ? stationById.get(task.assignedStationId) : undefined,
        failureMode: failureMode.trim(),
        controlAction: controlAction.trim() || undefined,
        severity,
        occurrence,
        detection,
      },
    ]);
    setFailureMode('');
    setControlAction('');
  };

  return (
    <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-cyan-300">
            تحليل أعطال العملية (Process FMEA) وتصدير ERP (Odoo / SAP)
          </h3>
          <p className="text-slate-400">
            اربط الخطوات بأنماط الأعطال المحتملة لحساب RPN وتحديد نقاط الجودة الحرجة، وصدّر خط الإنتاج مباشرة لـ Odoo أو SAP.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            className={ghostButtonClass}
            onClick={() => downloadCsv(`${project.name || 'line'}-odoo-routing.csv`, exportOdooRoutingCsv(project))}
          >
            تصدير Odoo CSV
          </button>
          <button
            type="button"
            className={ghostButtonClass}
            onClick={() => downloadCsv(`${project.name || 'line'}-sap-ca01.csv`, exportSapRoutingCsv(project))}
          >
            تصدير SAP CA01 CSV
          </button>
        </div>
      </div>

      {project.tasks.length > 0 && (
        <div className="grid gap-2 sm:grid-cols-6">
          <select className={`${inputClass} sm:col-span-2`} value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            {project.tasks.map((t) => (
              <option key={t.id} value={t.id}>{t.code} · {t.name}</option>
            ))}
          </select>
          <input
            className={`${inputClass} sm:col-span-2`}
            value={failureMode}
            onChange={(e) => setFailureMode(e.target.value)}
            placeholder="نمط العطل (مثال: ربط مسمار ناقص عزم)"
          />
          <input
            className={`${inputClass} sm:col-span-2`}
            value={controlAction}
            onChange={(e) => setControlAction(e.target.value)}
            placeholder="إجراء التحكم / الفحص الحرج"
          />
          <label className="space-y-0.5">
            <span className="text-[10px] text-slate-400">الخطورة S (1–10)</span>
            <input type="number" min="1" max="10" className={inputClass} value={severity} onChange={(e) => setSeverity(Number(e.target.value) || 1)} />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-slate-400">الاحتمال O (1–10)</span>
            <input type="number" min="1" max="10" className={inputClass} value={occurrence} onChange={(e) => setOccurrence(Number(e.target.value) || 1)} />
          </label>
          <label className="space-y-0.5">
            <span className="text-[10px] text-slate-400">الاكتشاف D (1–10)</span>
            <input type="number" min="1" max="10" className={inputClass} value={detection} onChange={(e) => setDetection(Number(e.target.value) || 1)} />
          </label>
          <div className="flex items-end sm:col-span-3">
            <button type="button" className={buttonClass} disabled={!failureMode.trim()} onClick={addEntry}>
              إضافة نقطة FMEA (RPN = {severity * occurrence * detection})
            </button>
          </div>
        </div>
      )}

      {summary.entries.length > 0 && (
        <>
          <div className="flex flex-wrap gap-3 text-slate-300">
            <span>إجمالي البنود: <strong>{summary.entries.length}</strong></span>
            <span className="text-rose-300">حرج: <strong>{summary.criticalCount}</strong></span>
            <span className="text-amber-300">مرتفع: <strong>{summary.highCount}</strong></span>
            <span>أعلى RPN: <strong className="font-mono">{summary.maxRpn}</strong></span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-start">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-1 text-start">العملية / المحطة</th>
                  <th className="py-1 text-start">نمط العطل</th>
                  <th className="py-1 text-start">S×O×D</th>
                  <th className="py-1 text-start">RPN</th>
                  <th className="py-1 text-start">إجراء التحكم</th>
                  <th className="py-1 text-end">حذف</th>
                </tr>
              </thead>
              <tbody>
                {summary.entries.map((row) => (
                  <tr key={row.id} className="border-b border-slate-800/60">
                    <td className="py-1.5 font-medium text-slate-200">
                      {row.stepCode} · {row.stepName}
                      {row.stationCode && <span className="ms-1 text-cyan-400">({row.stationCode})</span>}
                    </td>
                    <td className="py-1.5 text-slate-200">{row.failureMode}</td>
                    <td className="py-1.5 font-mono text-slate-400">{row.severity}×{row.occurrence}×{row.detection}</td>
                    <td className="py-1.5">
                      <span className={`rounded border px-1.5 py-0.5 font-mono font-bold ${riskStyle[row.riskLevel]}`}>
                        {row.rpn} {row.isCriticalGate ? '★ حرج' : ''}
                      </span>
                    </td>
                    <td className="py-1.5 text-slate-300">{row.controlAction ?? '—'}</td>
                    <td className="py-1.5 text-end">
                      <button
                        type="button"
                        className="text-rose-400 underline"
                        onClick={() => setEntries((prev) => prev.filter((e) => e.id !== row.id))}
                      >
                        حذف
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

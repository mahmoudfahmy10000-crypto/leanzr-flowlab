/** Import a line from Excel/CSV, with every row's problem shown instead of swallowed. */
import React, { useRef, useState } from 'react';
import type { FlowProject, Task } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, ghostButtonClass } from './Shell.tsx';
import { downloadFile, exportTasksToCSV, parseTasksCSV, parseTasksWorkbook, taskImportTemplate } from '../utils/export-import.ts';

export function ImportPanel({ project, readOnly, onApply }: {
  project: FlowProject;
  readOnly: boolean;
  onApply: (next: FlowProject, note: string) => Promise<boolean>;
}) {
  const { t } = useI18n();
  const fileInput = useRef<HTMLInputElement>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [parsed, setParsed] = useState<Task[] | null>(null);
  const [stationDepartments, setStationDepartments] = useState<Record<string, string>>({});
  const [fileName, setFileName] = useState<string | null>(null);

  const read = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setParsed(null);
    // An .xlsx is read as a workbook; anything else is read as CSV. Both land in the same
    // validator, so a row that is wrong is reported the same way whichever file it came from.
    const result = file.name.toLowerCase().endsWith('.xlsx')
      ? await parseTasksWorkbook(new Uint8Array(await file.arrayBuffer()), project.stations ?? [])
      : parseTasksCSV(await file.text(), project.stations ?? []);
    setErrors(result.errors);
    setStationDepartments(result.stationDepartments ?? {});
    if (!result.errors.length) setParsed(result.tasks);
  };

  const apply = async () => {
    if (!parsed?.length) return;
    // A department on the sheet belongs to the station it names: it is applied with the import,
    // and a station that already records one keeps it.
    const stations = project.stations.map((station) => {
      const recorded = stationDepartments[station.id];
      return recorded && !(station.department ?? '').trim() ? { ...station, department: recorded } : station;
    });
    const applied = await onApply({ ...project, stations, tasks: [...project.tasks, ...parsed] }, t('Imported {count} tasks', { count: parsed.length }));
    // A refused save keeps the preview on screen: the row that clashes must stay visible.
    if (!applied) {
      setErrors([t('The line refused this import. The reason is shown at the top of the screen; nothing was changed.')]);
      return;
    }
    setParsed(null);
    setErrors([]);
    setStationDepartments({});
    setFileName(null);
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Import tasks from Excel or CSV')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('Columns: Code, Name, Duration_s, Category, Station_Code, Predecessors, Ergonomics, Description, Required_Skills, Tools_And_Fixtures, Kind, Fixed, Zone, Apart_From, Models, Station_Department. Import the sheet as .xlsx or save it as CSV; either way every wrong row is named before anything is imported.')}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => downloadFile(taskImportTemplate(), 'leanzr-tasks-template.csv', 'text/csv;charset=utf-8')}>
            {t('Download the template')}
          </button>
          <button type="button" className={ghostButtonClass} disabled={readOnly} onClick={() => fileInput.current?.click()}>
            {t('Choose an Excel or CSV file')}
          </button>
          <button type="button" className={ghostButtonClass} onClick={() => downloadFile(exportTasksToCSV(project.tasks, project.stations, project.models ?? []), `${project.name || 'line'}-tasks.csv`, 'text/csv;charset=utf-8')}>
            {t('Export the current tasks')}
          </button>
          <input ref={fileInput} type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={read} />
        </div>
        {fileName && <p className="mt-2 text-xs text-slate-400">{fileName}</p>}
      </section>

      {errors.length > 0 && (
        <Banner tone="danger">
          <div className="font-semibold">{t('Nothing was imported. Fix these rows and try again.')}</div>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
            {errors.map((error, index) => <li key={index}>{error}</li>)}
          </ul>
        </Banner>
      )}

      {parsed && (
        <section className="rounded-xl border border-emerald-800 bg-emerald-950/30 p-4">
          <div className="text-sm font-semibold">{t('{count} tasks ready to import', { count: parsed.length })}</div>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-slate-300">
            {parsed.slice(0, 50).map((task) => (
              <li key={task.id}>
                {task.code} · {task.name} · {task.duration}s
                {task.kind === 'machine' ? ` · ${t('machine')}` : ''}
                {task.fixedStation ? ` · ${t('fixed')}` : ''}
                {task.zoneId ? ` · ${t('zone')} ${task.zoneId}` : ''}
              </li>
            ))}
          </ul>
          <button type="button" className={`${buttonClass} mt-3`} onClick={apply}>{t('Add these tasks to the line')}</button>
        </section>
      )}
    </div>
  );
}

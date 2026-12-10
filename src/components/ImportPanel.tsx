/** Import a line from Excel/CSV, with every row's problem shown instead of swallowed. */
import React, { useRef, useState } from 'react';
import type { FlowProject, Task } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, ghostButtonClass } from './Shell.tsx';
import { downloadFile, exportTasksToCSV, parseCSVRecords, parseTasksCSV, parseTasksWorkbook, sheetToCSV, taskImportTemplate } from '../utils/export-import.ts';
import { readXlsx } from '../utils/xlsx-read.ts';
import { applyShiftResults, parseShiftResults, shiftImportTemplate, type ShiftRow } from '../utils/shift-import.ts';
import { COUNTER_ROUTES, COUNTER_SOURCES } from '../utils/counter-source.ts';
import { recordedShifts } from '../utils/shifts.ts';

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
  const shiftInput = useRef<HTMLInputElement>(null);
  const [shiftErrors, setShiftErrors] = useState<string[]>([]);
  const [shiftRows, setShiftRows] = useState<ShiftRow[] | null>(null);
  const [shiftFileName, setShiftFileName] = useState<string | null>(null);
  const shifts = recordedShifts(project.shiftPlan);

  const read = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setFileName(file.name);
    setParsed(null);
    // An .xlsx is read as a workbook; anything else is read as CSV. Both land in the same
    // validator, so a row that is wrong is reported the same way whichever file it came from.
    const result = file.name.toLowerCase().endsWith('.xlsx')
      ? await parseTasksWorkbook(new Uint8Array(await file.arrayBuffer()), project.stations ?? [], project.models ?? [], t)
      : parseTasksCSV(await file.text(), project.stations ?? [], project.models ?? [], t);
    setErrors(result.errors);
    setStationDepartments(result.stationDepartments ?? {});
    if (!result.errors.length) setParsed(result.tasks);
  };

  // Shift results: the figures a supervisor would type, from the same sheet the plant already keeps.
  const readShifts = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setShiftFileName(file.name);
    setShiftRows(null);
    let text: string;
    if (file.name.toLowerCase().endsWith('.xlsx')) {
      try {
        const sheets = await readXlsx(new Uint8Array(await file.arrayBuffer()));
        const sheet = sheets.find((candidate) => candidate.rows.length > 1) ?? sheets[0];
        text = sheet ? sheetToCSV(sheet.rows) : '';
      } catch {
        setShiftErrors([t('That file is not a readable Excel workbook. Save the sheet as .xlsx or .csv and try again.')]);
        return;
      }
    } else {
      text = await file.text();
    }
    const result = parseShiftResults(text, shifts, t);
    setShiftErrors(result.errors);
    if (!result.errors.length) setShiftRows(result.rows);
  };

  const applyShifts = async () => {
    if (!shiftRows?.length) return;
    const { log, created, updated } = applyShiftResults(project, shiftRows);
    const applied = await onApply(
      { ...project, lossLog: log },
      t('Imported {count} shift results', { count: shiftRows.length }),
    );
    if (!applied) {
      setShiftErrors([t('The line refused this import. The reason is shown at the top of the screen; nothing was changed.')]);
      return;
    }
    void created; void updated;
    setShiftRows(null);
    setShiftErrors([]);
    setShiftFileName(null);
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

      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Import shift results from Excel or CSV')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('Columns: Date, Shift, Made, Rejected, Down_Minutes. Only what actually happened is read from the file: the planned pieces and the absentees stay the engine\'s, so an imported shift cannot rewrite its own plan. A wrong row is named with its line number and nothing is imported until the whole file is clean.')}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={buttonClass} onClick={() => downloadFile(shiftImportTemplate(), 'leanzr-shift-results-template.csv', 'text/csv;charset=utf-8')}>
            {t('Download the shift template')}
          </button>
          <button type="button" className={ghostButtonClass} disabled={readOnly} onClick={() => shiftInput.current?.click()}>
            {t('Choose an Excel or CSV file')}
          </button>
          <input ref={shiftInput} type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" className="hidden" onChange={readShifts} />
        </div>
        {shiftFileName && <p className="mt-2 text-xs text-slate-400">{shiftFileName}</p>}
      </section>

      {shiftErrors.length > 0 && (
        <Banner tone="danger">
          <div className="font-semibold">{t('No shift result was imported. Fix these rows and try again.')}</div>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
            {shiftErrors.map((error, index) => <li key={index}>{error}</li>)}
          </ul>
        </Banner>
      )}

      {shiftRows && (
        <section className="rounded-xl border border-emerald-800 bg-emerald-950/30 p-4">
          <div className="text-sm font-semibold">{t('{count} shift results ready to import', { count: shiftRows.length })}</div>
          <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-xs text-slate-300">
            {shiftRows.slice(0, 50).map((row) => (
              <li key={`${row.date}-${row.shiftId ?? ''}`}>
                {row.date}{row.shiftId ? ` · ${shifts.find((shift) => shift.id === row.shiftId)?.name ?? row.shiftId}` : ''} · {t('made')} {row.made} · {t('rejected')} {row.rejected} · {t('stopped')} {row.down}
              </li>
            ))}
          </ul>
          <button type="button" className={`${buttonClass} mt-3`} onClick={applyShifts}>{t('Record these shifts')}</button>
        </section>
      )}

      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Machine counters')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {COUNTER_SOURCES.length === 0
            ? t('No counter feed is connected. The app reads counters from a source the plant names, and none has been named yet, so nothing here guesses at a protocol. Tell us how the counters reach you and one route is added.')
            : t('{count} counter sources are connected.', { count: COUNTER_SOURCES.length })}
        </p>
        <ul className="mt-2 space-y-1 text-xs text-slate-400">
          {COUNTER_ROUTES.map((route) => (
            <li key={route.id}>· <span className="text-slate-300">{t(route.name)}</span> — {t(route.needs)}</li>
          ))}
        </ul>
      </section>
    </div>
  );
}

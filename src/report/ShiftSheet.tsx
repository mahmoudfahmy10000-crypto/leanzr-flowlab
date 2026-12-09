/** The sheet a supervisor hands out at shift start: who stands where today. */
import React from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';

export interface SheetRow {
  code: string;
  name: string;
  workers: { name: string; level: string; factor: number | null }[];
  stageTime: number | null;
  perHour: number | null;
}

export function ShiftSheet({ project, rows, takt, outputPerShift, note, shift, nominalOutput, availabilityPercent, availabilityExcluded }: {
  project: FlowProject;
  rows: SheetRow[];
  takt: number | null;
  outputPerShift: number | null;
  /** The same figure before availability was taken out, so the sheet shows what it cost. */
  nominalOutput?: number | null;
  /** The line's availability, when the plant recorded breakdown figures. */
  availabilityPercent?: number | null;
  /** Stations with no breakdown figures, whose time is therefore nominal. */
  availabilityExcluded?: string[];
  note?: string;
  /** The shift this sheet is for, from the plant's recorded plan. */
  shift?: { name: string; window: string; lengthMinutes: number };
}) {
  const { t, formatNumber } = useI18n();
  const absentNames = (project.absentWorkerIds ?? [])
    .map((id) => project.workers?.find((worker) => worker.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  const today = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });
  return (
    <div className="print-sheet rounded-xl border border-slate-700 bg-white p-6 text-slate-900" dir="rtl">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-slate-300 pb-3">
        <div className="min-w-0">
          <div className="text-xl font-bold break-words">{project.name}</div>
          <div className="text-sm text-slate-600">{project.partNumber || '—'} · {project.plantLocation || '—'}</div>
        </div>
      {absentNames.length > 0 && (
        <div className="mb-3 rounded border border-rose-300 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {t('Absent today')}: {absentNames.join('، ')}
        </div>
      )}
        <div className="shrink-0 text-end text-sm">
          <div>{t('Date')}: {today}</div>
          {shift && (
            <div>{t('Shift')}: {shift.name} · {shift.window} · {formatNumber(shift.lengthMinutes, 0)} {t('min')}</div>
          )}
          <div>{t('Customer takt')}: {takt === null ? '—' : `${formatNumber(takt, 1)}s`}</div>
          <div>
            {availabilityPercent === undefined || availabilityPercent === null
              ? t('Capacity after today\'s absences')
              : t('Capacity after today\'s absences and availability')}: {outputPerShift === null ? '—' : formatNumber(Math.floor(outputPerShift), 0)}
            {availabilityPercent !== undefined && availabilityPercent !== null && nominalOutput !== undefined && nominalOutput !== null && (
              <> ({t('nominal {nominal} at {percent}% availability', {
                nominal: formatNumber(Math.floor(nominalOutput), 0),
                percent: formatNumber(availabilityPercent, 1),
              })})</>
            )}
          </div>
        </div>
      </div>
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-300 px-2 py-1 text-start">{t('Station')}</th>
            <th className="border border-slate-300 px-2 py-1 text-start">{t('Workers')}</th>
            <th className="border border-slate-300 px-2 py-1 text-start">{t('Level')}</th>
            <th className="border border-slate-300 px-2 py-1 text-start">{t('Stage time')}</th>
            <th className="border border-slate-300 px-2 py-1 text-start">{t('Output per hour')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.code}>
              <td className="border border-slate-300 px-2 py-1 font-medium">{row.code} · {row.name}</td>
              <td className="border border-slate-300 px-2 py-1">
                {row.workers.length ? row.workers.map((worker) => worker.name).join('، ') : t('Nobody')}
              </td>
              <td className="border border-slate-300 px-2 py-1">
                {row.workers.length ? row.workers.map((worker) => worker.level).join('، ') : '—'}
              </td>
              <td className="border border-slate-300 px-2 py-1 tabular-nums">{row.stageTime === null ? '—' : `${formatNumber(row.stageTime, 1)}s`}</td>
              <td className="border border-slate-300 px-2 py-1 tabular-nums">{row.perHour === null ? '—' : formatNumber(row.perHour, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {availabilityExcluded && availabilityExcluded.length > 0 && (
        <div className="mt-2 text-xs">
          {t('Stations with no breakdown figures, counted as nominal: {stations}', { stations: availabilityExcluded.join(' · ') })}
        </div>
      )}
      {note && <div className="mt-3 rounded border border-amber-400 bg-amber-50 p-2 text-xs text-amber-900">{note}</div>}
      <div className="mt-4 flex justify-between border-t border-slate-300 pt-2 text-xs text-slate-600">
        <span>{t('Generated by LEANZR FlowLab')}</span>
        <span>{t('Supervisor signature')}: ____________________</span>
      </div>
    </div>
  );
}

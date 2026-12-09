/**
 * Materials and buffers: what this shift consumes of raw material, and how much work in progress
 * the line is allowed to hold between stations.
 *
 * The shift's pieces come from the same engine call the morning plan uses, so the material figure
 * and the plan's output cannot disagree. A step or a station with no figure recorded is shown as a
 * dash and named, so a total is never read as complete when it is not.
 */
import React, { useMemo } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, inputClass } from './Shell.tsx';
import { kanbanPlan, materialRequirement } from '../utils/materials.ts';
import { recordedShifts, shiftCapacity } from '../utils/shifts.ts';
import { stationPeopleFor } from '../utils/evaluate.ts';

export function MaterialsPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatNumber } = useI18n();
  const shifts = recordedShifts(project.shiftPlan);
  const activeShift = shifts.find((shift) => shift.id === project.activeShiftId) ?? shifts[0] ?? null;
  const capacity = activeShift
    ? shiftCapacity({
      stations: project.stations, tasks: project.tasks, params: project.operatingParams,
      shift: activeShift, people: stationPeopleFor(project),
    })
    : null;
  const units = capacity?.outputPerShift ?? null;
  const material = useMemo(() => materialRequirement(project, units), [project, units]);
  const kanban = useMemo(() => kanbanPlan(project), [project]);

  const patchStation = (stationId: string, change: { bufferLimit?: number; containerSize?: number }) => {
    onChange({
      ...project,
      stations: project.stations.map((station) => (station.id === stationId ? { ...station, ...change } : station)),
    });
  };
  const numberOrUndefined = (raw: string) => {
    const value = Number(raw);
    return raw.trim() === '' || !Number.isFinite(value) || value <= 0 ? undefined : value;
  };
  const pieces = (value: number | null) => (value === null ? '—' : formatNumber(value, 0));

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Raw material this shift needs')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {activeShift
            ? t('Measured on the shift {shift} and its planned {pieces} pieces, the same figure the morning plan prints.', {
              shift: activeShift.name, pieces: units === null ? '—' : formatNumber(units, 0),
            })
            : t('No shift is recorded, so the pieces of a shift are unknown. Record the shift plan first.')}
        </p>
        <div className="mt-2 text-sm">
          {t('Total of the recorded material lines')}: <span className="font-mono">{pieces(material.totalRequired)}</span>
        </div>
      </section>

      {material.missing.length > 0 && (
        <Banner tone="warn">
          {t('These steps have no material recorded, so they are not in the total: {steps}', { steps: material.missing.join(' · ') })}
        </Banner>
      )}

      <section className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/70 text-xs text-slate-400">
            <tr>
              <th className="px-3 py-2 text-start">{t('Station')}</th>
              <th className="px-3 py-2 text-start">{t('Step')}</th>
              <th className="px-3 py-2 text-start">{t('Per piece')}</th>
              <th className="px-3 py-2 text-start">{t('This shift')}</th>
            </tr>
          </thead>
          <tbody>
            {material.lines.map((line) => (
              <tr key={line.taskCode} className="border-t border-slate-800">
                <td className="px-3 py-2 font-mono text-xs text-slate-400">{line.stationCode}</td>
                <td className="px-3 py-2">{line.taskCode} · {line.taskName}</td>
                <td className="px-3 py-2 tabular-nums">{pieces(line.perPiece)}</td>
                <td className="px-3 py-2 tabular-nums">{pieces(line.required)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Buffers and kanban between stations')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('The limit is the pieces allowed to wait after a station. When every buffer is full the line holds {pieces} pieces of work in progress.', {
            pieces: pieces(kanban.totalBufferPieces),
          })}
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/70 text-xs text-slate-400">
              <tr>
                <th className="px-3 py-2 text-start">{t('Station')}</th>
                <th className="px-3 py-2 text-start">{t('Buffer limit')}</th>
                <th className="px-3 py-2 text-start">{t('Pieces per card')}</th>
                <th className="px-3 py-2 text-start">{t('Kanban cards')}</th>
              </tr>
            </thead>
            <tbody>
              {kanban.lines.map((line) => {
                const station = project.stations.find((entry) => entry.code === line.stationCode);
                return (
                  <tr key={line.stationCode} className="border-t border-slate-800">
                    <td className="px-3 py-2">
                      <span className="font-mono text-xs text-slate-400">{line.stationCode}</span> {line.stationName}
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className={`${inputClass} w-24`} type="number" min="1" step="1" disabled={readOnly}
                        value={line.bufferLimit ?? ''}
                        placeholder={t('Not recorded')}
                        onChange={(event) => patchStation(station?.id ?? '', { bufferLimit: numberOrUndefined(event.target.value) })}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className={`${inputClass} w-24`} type="number" min="1" step="1" disabled={readOnly}
                        value={line.containerSize ?? ''}
                        placeholder={t('Not recorded')}
                        onChange={(event) => patchStation(station?.id ?? '', { containerSize: numberOrUndefined(event.target.value) })}
                      />
                    </td>
                    <td className="px-3 py-2 tabular-nums">{line.cards === null ? '—' : formatNumber(line.cards, 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {kanban.flags.includes('container_not_recorded') && (
          <p className="mt-2 text-xs text-amber-300">
            {t('A buffer with no piece per card cannot be turned into cards. Enter how many pieces a container holds.')}
          </p>
        )}
      </section>
    </div>
  );
}

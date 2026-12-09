/**
 * Quality and breakdowns: where pieces are checked, and what a station standing still costs a day.
 *
 * MTBF and MTTR are the plant's own figures. The money is the recorded labour rate on the minutes
 * lost plus the pieces the line did not make at the recorded selling price, so a cost only appears
 * when the inputs behind it were recorded. A station with no figures shows dashes and is named.
 */
import React, { useMemo } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, inputClass } from './Shell.tsx';
import { inspectionPoints, reliabilityPlan } from '../utils/reliability.ts';

export function ReliabilityPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatNumber, formatMoney } = useI18n();
  const plan = useMemo(() => reliabilityPlan(project), [project]);
  const inspection = useMemo(() => inspectionPoints(project), [project]);
  const currency = project.costing?.currency ?? 'EGP';
  const number = (value: number | null, digits = 0) => (value === null ? '—' : formatNumber(value, digits));
  const money = (value: number | null) => (value === null ? '—' : formatMoney(value, 0, currency));

  const patchStation = (stationId: string, change: { mtbfHours?: number; mttrMinutes?: number }) => {
    onChange({
      ...project,
      stations: project.stations.map((station) => (station.id === stationId ? { ...station, ...change } : station)),
    });
  };
  const numberOrUndefined = (raw: string) => {
    const value = Number(raw);
    return raw.trim() === '' || !Number.isFinite(value) || value <= 0 ? undefined : value;
  };
  const toggleInspection = (taskId: string, checked: boolean) => {
    onChange({
      ...project,
      tasks: project.tasks.map((task) => (task.id === taskId ? { ...task, inspectionPoint: checked || undefined } : task)),
    });
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('What a breakdown costs a day')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('From the mean time between breakdowns and the mean time to repair: the minutes the station stands still in one working day, the labour waiting on it, and the pieces the line did not make at the recorded selling price.')}
        </p>
        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          <div>{t('Minutes lost to repairs a day')}: <span className="font-mono">{number(plan.totalDowntimeMinutes, 1)}</span></div>
          <div>{t('Cost of those minutes')}: <span className="font-mono">{money(plan.totalDowntimeCost)}</span></div>
        </div>
      </section>

      {plan.flags.includes('no_labour_rate') && (
        <Banner tone="warn">{t('No labour rate is recorded, so the money a breakdown costs cannot be stated. Enter it in the Money tab.')}</Banner>
      )}
      {plan.flags.includes('no_price') && (
        <Banner tone="warn">{t('No selling price is recorded, so the pieces a breakdown costs are not counted in the money.')}</Banner>
      )}
      {plan.missing.length > 0 && (
        <Banner tone="warn">
          {t('These stations have no breakdown figures recorded, so they are not in the total: {stations}', { stations: plan.missing.join(' · ') })}
        </Banner>
      )}

      <section className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/70 text-xs text-slate-400">
            <tr>
              <th className="px-3 py-2 text-start">{t('Station')}</th>
              <th className="px-3 py-2 text-start">{t('Hours between breakdowns')}</th>
              <th className="px-3 py-2 text-start">{t('Minutes to repair')}</th>
              <th className="px-3 py-2 text-start">{t('Availability')}</th>
              <th className="px-3 py-2 text-start">{t('Breakdowns a day')}</th>
              <th className="px-3 py-2 text-start">{t('Minutes lost a day')}</th>
              <th className="px-3 py-2 text-start">{t('Cost a day')}</th>
            </tr>
          </thead>
          <tbody>
            {plan.lines.map((line) => {
              const station = project.stations.find((entry) => entry.code === line.stationCode);
              return (
                <tr key={line.stationCode} className="border-t border-slate-800">
                  <td className="px-3 py-2"><span className="font-mono text-xs text-slate-400">{line.stationCode}</span> {line.stationName}</td>
                  <td className="px-3 py-2">
                    <input
                      className={`${inputClass} w-24`} type="number" min="1" step="1" disabled={readOnly}
                      value={line.mtbfHours ?? ''} placeholder={t('Not recorded')}
                      onChange={(event) => patchStation(station?.id ?? '', { mtbfHours: numberOrUndefined(event.target.value) })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      className={`${inputClass} w-24`} type="number" min="1" step="1" disabled={readOnly}
                      value={line.mttrMinutes ?? ''} placeholder={t('Not recorded')}
                      onChange={(event) => patchStation(station?.id ?? '', { mttrMinutes: numberOrUndefined(event.target.value) })}
                    />
                  </td>
                  <td className="px-3 py-2 tabular-nums">{line.availability === null ? '—' : `${formatNumber(line.availability * 100, 1)}%`}</td>
                  <td className="px-3 py-2 tabular-nums">{number(line.breakdownsPerDay, 2)}</td>
                  <td className="px-3 py-2 tabular-nums">{number(line.downtimeMinutesPerDay, 1)}</td>
                  <td className="px-3 py-2 tabular-nums">{money(line.downtimeCostPerDay)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Inspection points')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('Tick the steps where a piece is checked before it moves on. {count} of {total} stations have one.', {
            count: formatNumber(project.stations.length - inspection.stationsWithout.length, 0),
            total: formatNumber(project.stations.length, 0),
          })}
        </p>
        {inspection.stationsWithout.length > 0 && (
          <p className="mt-1 text-xs text-amber-300">
            {t('No inspection point on: {stations}', { stations: inspection.stationsWithout.join(' · ') })}
          </p>
        )}
        <ul className="mt-3 space-y-1">
          {project.tasks.filter((task) => task.assignedStationId).map((task) => (
            <li key={task.id} className="flex items-center gap-2 text-sm">
              <input
                id={`inspection-${task.id}`} type="checkbox" disabled={readOnly}
                checked={Boolean(task.inspectionPoint)}
                onChange={(event) => toggleInspection(task.id, event.target.checked)}
              />
              <label htmlFor={`inspection-${task.id}`}>
                <span className="font-mono text-xs text-slate-400">{task.code}</span> {task.name}
              </label>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

/**
 * Measured performance: the OEE the shift really delivered, from the count the supervisor typed,
 * the pieces rejected and the minutes the line stood still, next to the engine's target.
 *
 * Nothing here is theoretical. A shift with no count has no OEE and says which figure is missing,
 * so a measured number can never be confused with a planned one.
 */
import React, { useMemo } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner } from './Shell.tsx';
import { monthPerformance } from '../utils/oee.ts';
import { monthKeyOf, recordedDaysFor } from '../utils/loss-report.ts';
import { scheduledMinutesPerDay } from '../utils/shifts.ts';
import { evaluateProject } from '../utils/evaluate.ts';
import { formatLongDate } from '../utils/dates.ts';
import { signedText } from '../utils/format.ts';

export function PerformancePanel({ project }: { project: FlowProject }) {
  const { t, formatNumber, locale } = useI18n();
  const month = monthKeyOf(new Date());
  const days = useMemo(() => recordedDaysFor(project, month), [project, month]);
  const evaluation = useMemo(() => evaluateProject(project), [project]);
  const plannedMinutes = scheduledMinutesPerDay(project.operatingParams);
  const idealCycle = evaluation.metrics.bottleneckCycleTime > 0 ? evaluation.metrics.bottleneckCycleTime : null;
  const performance = useMemo(() => monthPerformance(days, plannedMinutes, idealCycle), [days, plannedMinutes, idealCycle]);
  const percent = (value: number | null) => (value === null ? '—' : `${formatNumber(value * 100, 1)}%`);
  const number = (value: number | null, digits = 0) => (value === null ? '—' : formatNumber(value, digits));
  const target = project.operatingParams.oeeTargetPercent;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Measured OEE for {month}', { month })}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('Availability is the planned minutes less the minutes the line stopped. Performance is the pieces counted against the pieces the run time allowed at the ideal cycle of {cycle} seconds. Quality is the pieces that passed against the pieces made.', {
            cycle: idealCycle === null ? '—' : formatNumber(idealCycle, 1),
          })}
        </p>
        <div className="mt-2 flex flex-wrap gap-4 text-sm">
          <div>{t('Average measured OEE')}: <span className="font-mono">{percent(performance.averageOee)}</span></div>
          <div>{t('The target recorded in the operating parameters')}: <span className="font-mono">{formatNumber(target, 0)}%</span></div>
          <div>{t('Deviation against the plan')}: <span className="font-mono">{signedText(performance.totalDeviation, formatNumber)}</span></div>
        </div>
      </section>

      {performance.missingShifts > 0 && (
        <Banner tone="warn">
          {t('{count} recorded shifts have no OEE because a figure was not typed: the pieces made, the pieces rejected, or the minutes the line stopped.', {
            count: formatNumber(performance.missingShifts, 0),
          })}
        </Banner>
      )}
      {days.length === 0 && (
        <Banner tone="warn">{t('No shift has been recorded this month yet. Record the count on the cost of loss screen and the measured figures appear here.')}</Banner>
      )}

      {days.length > 0 && (
        <section className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/70 text-xs text-slate-400">
              <tr>
                <th className="px-3 py-2 text-start">{t('Day')}</th>
                <th className="px-3 py-2 text-start">{t('Planned')}</th>
                <th className="px-3 py-2 text-start">{t('Made')}</th>
                <th className="px-3 py-2 text-start">{t('Rejected')}</th>
                <th className="px-3 py-2 text-start">{t('Stopped minutes')}</th>
                <th className="px-3 py-2 text-start">{t('Availability')}</th>
                <th className="px-3 py-2 text-start">{t('Performance')}</th>
                <th className="px-3 py-2 text-start">{t('Quality')}</th>
                <th className="px-3 py-2 text-start">{t('Measured OEE')}</th>
                <th className="px-3 py-2 text-start">{t('Against the plan')}</th>
              </tr>
            </thead>
            <tbody>
              {performance.shifts.map((shift) => (
                <tr key={shift.key} className="border-t border-slate-800">
                  <td className="px-3 py-2">
                    {formatLongDate(new Date(`${shift.date}T00:00:00Z`), locale)}
                    {shift.shiftId && (
                      <span className="ms-1 text-xs text-slate-400">
                        {(project.shiftPlan ?? []).find((entry) => entry.id === shift.shiftId)?.name ?? shift.shiftId}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{number(days.find((day) => `${day.date}${day.shiftId ? `#${day.shiftId}` : ''}` === shift.key)?.plannedUnits ?? null)}</td>
                  <td className="px-3 py-2 tabular-nums">{number(shift.measured.made)}</td>
                  <td className="px-3 py-2 tabular-nums">{number(shift.measured.rejected)}</td>
                  <td className="px-3 py-2 tabular-nums">{number(shift.measured.runMinutes === null || shift.measured.plannedMinutes === null ? null : shift.measured.plannedMinutes - shift.measured.runMinutes)}</td>
                  <td className="px-3 py-2 tabular-nums">{percent(shift.measured.availability)}</td>
                  <td className="px-3 py-2 tabular-nums">{percent(shift.measured.performance)}</td>
                  <td className="px-3 py-2 tabular-nums">{percent(shift.measured.quality)}</td>
                  <td className="px-3 py-2 tabular-nums">{percent(shift.measured.oee)}</td>
                  <td className={`px-3 py-2 tabular-nums ${shift.measured.deviation !== null && shift.measured.deviation < 0 ? 'text-rose-300' : ''}`}>
                    {signedText(shift.measured.deviation, formatNumber)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {performance.missingShifts > 0 && days.length > 0 && (
        <p className="text-xs text-slate-500">
          {t('A dash in a column means that figure was never typed for that shift. It is not a zero.')}
        </p>
      )}
    </div>
  );
}

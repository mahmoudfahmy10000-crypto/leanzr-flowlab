/**
 * Scheduling and delivery: if the line starts on a chosen day, when does each part number finish,
 * and is that before the day the customer asked for?
 *
 * The days come from the engine's bottleneck rate and the plant's own calendar, so this screen is
 * a promise the plant can keep rather than a rate extrapolated into infinity. Anything missing is
 * named on the screen instead of being filled in with a guess.
 */
import React, { useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, Field, ghostButtonClass, inputClass } from './Shell.tsx';
import { deliveryPlan } from '../utils/capacity-plan.ts';
import { formatLongDate } from '../utils/dates.ts';

export function CapacityPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatNumber, locale } = useI18n();
  const today = new Date().toISOString().slice(0, 10);
  const [startDate, setStartDate] = useState(today);
  const start = useMemo(() => new Date(`${startDate}T00:00:00Z`), [startDate]);
  const delivery = useMemo(() => deliveryPlan(project, start), [project, start]);
  const { plan } = delivery;
  const models = project.models ?? [];

  const day = (value: string | null) => (value ? formatLongDate(new Date(`${value}T00:00:00Z`), locale, true) : '—');
  // Hours and minutes in the reader's own digits: a Latin "26" beside an Arabic hour reads as a
  // different number on an Arabic screen.
  const zero = formatNumber(0, 0);
  const minutes = (value: number | null) => {
    if (value === null) return '—';
    const whole = Math.round(value);
    const rest = whole % 60;
    return `${formatNumber(Math.floor(whole / 60), 0)}:${rest < 10 ? `${zero}${formatNumber(rest, 0)}` : formatNumber(rest, 0)}`;
  };
  const setDue = (modelId: string, dueDate: string) => {
    onChange({ ...project, models: models.map((model) => (model.id === modelId ? { ...model, dueDate: dueDate || undefined } : model)) });
  };

  const missing = [
    delivery.flags.includes('no_rate') ? t('The line has no recorded cycle time, so no day can be promised.') : null,
    delivery.flags.includes('no_day_minutes') ? t('No shift length is recorded, so the day has no minutes to schedule into.') : null,
    delivery.flags.includes('calendar_not_recorded') ? t('The factory calendar is not recorded, so every day was counted as a working day. Record the working week in the operating parameters.') : null,
    delivery.flags.includes('stations_without_rate') ? t('These stations have no performance rate, so their times are nominal: {stations}', { stations: delivery.stationsWithoutRate.join(' · ') }) : null,
    delivery.flags.includes('balance_not_valid') ? t('This balance does not meet takt, so the dates below are the best this line can do, not what the order needs.') : null,
  ].filter((line): line is string => Boolean(line));

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('When does each part number finish?')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('The run is the demand of one period, split by each part number share. Days are the plant working days, at the engine bottleneck rate of {rate} pieces an hour and {minutes} minutes a day.', {
            rate: delivery.perHour === null ? '—' : formatNumber(delivery.perHour, 0),
            minutes: delivery.dayMinutes === null ? '—' : formatNumber(delivery.dayMinutes, 0),
          })}
        </p>
        {delivery.sequence.length > 1 && (
          <p className="mt-1 text-xs text-slate-400">
            {t('The run follows the optimiser\'s changeover sequence: {sequence}. That sequence pays {saved} minutes less in changeovers than the order the part numbers are listed in.', {
              sequence: delivery.sequence.join(' ← '),
              saved: delivery.changeoverSavedMinutes === null ? '—' : formatNumber(delivery.changeoverSavedMinutes, 0),
            })}
          </p>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label={t('The run starts on')} hint={t('Working days are counted from this day.')}>
            <input className={`${inputClass} w-44`} type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} />
          </Field>
          <div className="text-xs text-slate-400">
            <div>{t('Volume of the run')}: <span className="font-mono text-slate-200">{delivery.runUnits === null ? '—' : formatNumber(delivery.runUnits, 0)}</span></div>
            <div>{t('Working days the run needs')}: <span className="font-mono text-slate-200">{plan.daysNeeded === null ? '—' : formatNumber(plan.daysNeeded, 0)}</span></div>
            <div>{t('The whole run is delivered on')}: <span className="font-mono text-slate-200">{day(plan.lastFinishDate)}</span></div>
          </div>
        </div>
      </section>

      {missing.map((line) => <Banner key={line} tone="warn">{line}</Banner>)}
      {plan.lateModels.length > 0 && (
        <Banner tone="danger">
          {t('Late against the due date: {models}', { models: plan.lateModels.join(' · ') })}
        </Banner>
      )}

      <section className="overflow-x-auto rounded-xl border border-slate-800">
        <table className="w-full text-sm">
          <thead className="bg-slate-900/70 text-xs text-slate-400">
            <tr>
              <th className="px-3 py-2 text-start">{t('Part number')}</th>
              <th className="px-3 py-2 text-start">{t('Units')}</th>
              <th className="px-3 py-2 text-start">{t('Changeover')}</th>
              <th className="px-3 py-2 text-start">{t('Run time')}</th>
              <th className="px-3 py-2 text-start">{t('Starts')}</th>
              <th className="px-3 py-2 text-start">{t('Finishes')}</th>
              <th className="px-3 py-2 text-start">{t('Due date')}</th>
              <th className="px-3 py-2 text-start">{t('Against the due date')}</th>
            </tr>
          </thead>
          <tbody>
            {plan.steps.map((step, index) => {
              const model = models.find((entry) => entry.id === step.modelId);
              return (
                <tr key={step.modelId} className="border-t border-slate-800">
                  <td className="px-3 py-2">{step.name}</td>
                  <td className="px-3 py-2 tabular-nums">{step.units === null ? '—' : formatNumber(step.units, 0)}</td>
                  <td className="px-3 py-2 tabular-nums">{index === 0 ? t('none, it runs first') : minutes(step.changeoverMinutes)}</td>
                  <td className="px-3 py-2 tabular-nums">{minutes(step.runMinutes)}</td>
                  <td className="px-3 py-2">{day(step.startDate)}</td>
                  <td className="px-3 py-2">{day(step.finishDate)}</td>
                  <td className="px-3 py-2">
                    <input
                      className={`${inputClass} w-40`} type="date" disabled={readOnly}
                      value={model?.dueDate ?? ''}
                      onChange={(event) => setDue(step.modelId, event.target.value)}
                    />
                  </td>
                  <td className="px-3 py-2">
                    {step.late === null
                      ? <span className="text-slate-500">{t('no due date recorded')}</span>
                      : step.late
                        ? <span className="rounded-full bg-rose-950/60 px-2 py-0.5 text-xs text-rose-200">{t('late by {days} working days', { days: formatNumber(step.daysAgainstDue ?? 0, 0) })}</span>
                        : (step.daysAgainstDue ?? 0) === 0
                          ? <span className="text-emerald-300">{t('on the due date')}</span>
                          : <span className="text-emerald-300">{t('early by {days} working days', { days: formatNumber(Math.abs(step.daysAgainstDue ?? 0), 0) })}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {models.length === 0 && (
        <Banner tone="warn">{t('This line has no part numbers yet, so there is nothing to schedule. Add them in the Models tab.')}</Banner>
      )}

      {!readOnly && models.length > 0 && (
        <p className="text-xs text-slate-500">
          {t('The due date is saved with the part number as soon as you pick it.')}
        </p>
      )}
      <button type="button" className={ghostButtonClass} onClick={() => setStartDate(today)}>{t('Start today')}</button>
    </div>
  );
}

/**
 * The month in money: what the line lost to imbalance and absence, what the rebalancing saved,
 * and which stage cost the most.
 *
 * The owner does not renew a subscription for an efficiency percentage. He renews it for a number
 * with a currency on it, so this screen keeps one line per day the morning plan was confirmed and
 * adds them up. Where a selling price is missing, it says so instead of inventing pounds.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { currencyLabel, useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { dayKey, deviationOf, logKey, monthOf, monthlyLoss, snapshotDay } from '../utils/loss-report.ts';
import { navigate } from '../router.ts';
import { formatLongDate } from '../utils/dates.ts';
import { withDefaults } from '../utils/project-defaults.ts';
import { signedText } from '../utils/format.ts';

export function LossPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber, formatMoney, locale } = useI18n();
  const { state, load, save } = useProject(projectId);
  const [month, setMonth] = useState(() => monthOf(dayKey(new Date())));
  const [note, setNote] = useState<string | null>(null);
  const [made, setMade] = useState('');
  const [rejected, setRejected] = useState('');
  const [downMinutes, setDownMinutes] = useState('');
  const [priceDraft, setPriceDraft] = useState('');
  const project = state.project;
  const report = useMemo(() => (project ? monthlyLoss(project, month) : null), [project, month]);

  const today = dayKey(new Date());
  // A two-shift plant records the morning and the evening separately.
  const activeShift = (project?.shiftPlan ?? []).find((shift) => shift.id === project?.activeShiftId) ?? null;
  const todayKey = logKey(today, activeShift?.id);
  const todayEntry = project?.lossLog?.[todayKey] ?? null;
  const recorded = Boolean(todayEntry);
  useEffect(() => {
    const saved = todayEntry?.madeUnits;
    setMade(saved === null || saved === undefined ? '' : String(saved));
    const rejectedSaved = todayEntry?.rejectedUnits;
    setRejected(rejectedSaved === null || rejectedSaved === undefined ? '' : String(rejectedSaved));
    const downSaved = todayEntry?.downMinutes;
    setDownMinutes(downSaved === null || downSaved === undefined ? '' : String(downSaved));
  }, [todayEntry?.madeUnits, todayEntry?.rejectedUnits, todayEntry?.downMinutes, todayKey]);

  // What the supervisor really counted off the line for this shift, kept beside the plan.
  const saveMade = async () => {
    if (!project) return;
    const value = Number(made);
    if (!Number.isFinite(value) || value < 0) return;
    const base = todayEntry ?? snapshotDay(project, project.absentWorkerIds ?? [], new Date(), activeShift?.id ?? null);
    // The two figures measured OEE needs beside the count: what was rejected, and what stopped the line.
    const rejectedValue = Number(rejected);
    const downValue = Number(downMinutes);
    const outcome = await save(
      {
        ...project,
        lossLog: {
          ...(project.lossLog ?? {}),
          [todayKey]: {
            ...base,
            madeUnits: value,
            rejectedUnits: rejected.trim() !== '' && Number.isFinite(rejectedValue) && rejectedValue >= 0 ? rejectedValue : undefined,
            downMinutes: downMinutes.trim() !== '' && Number.isFinite(downValue) && downValue >= 0 ? downValue : undefined,
          },
        },
      },
      t('Pieces made for {date} recorded', { date: today }),
    );
    setNote(outcome.ok ? null : t('That day was not saved to the server. It stays on this screen only.'));
  };

  // The price the money is computed at, editable right here so it can be filled in later.
  const price = project?.costing?.pricePerUnit ?? 0;
  useEffect(() => { setPriceDraft(price > 0 ? String(price) : ''); }, [price]);
  const savePrice = async () => {
    if (!project) return;
    const value = Number(priceDraft);
    if (!Number.isFinite(value) || value < 0) return;
    const outcome = await save(
      { ...project, costing: { ...(project.costing ?? withDefaults(project).costing), pricePerUnit: value, priceIsDefault: false } },
      t('Selling price saved'),
    );
    setNote(outcome.ok ? null : t('That price was not saved to the server. It stays on this screen only.'));
  };

  const recordToday = async () => {
    if (!project) return;
    const snapshot = snapshotDay(project, project.absentWorkerIds ?? [], new Date(), activeShift?.id ?? null);
    const outcome = await save(
      { ...project, lossLog: { ...(project.lossLog ?? {}), [logKey(snapshot.date, activeShift?.id)]: snapshot } },
      t('Loss for {date} recorded', { date: snapshot.date }),
    );
    setNote(outcome.ok ? null : t('That day was not saved to the server. It stays on this screen only.'));
  };

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project || !report) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  const money = (value: number | null) => (value === null ? '—' : formatMoney(value, 0, report.currency));
  const shiftName = (shiftId?: string) => (shiftId
    ? (project.shiftPlan ?? []).find((shift) => shift.id === shiftId)?.name ?? '—'
    : '—');
  const todayDeviation = todayEntry ? deviationOf(todayEntry) : null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Cost of loss')}</div>
            <div className="text-xs text-slate-400">{project.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <input
              type="month"
              value={month}
              onChange={(event) => setMonth(event.target.value || month)}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-100"
            />
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 py-5">
        {note && <Banner tone="warn">{note}</Banner>}

        <section className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
          <h2 className="text-sm font-semibold">{t('Selling price per piece')}</h2>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">
              <span className="block text-[10px] text-slate-400">{t('Price per piece')}</span>
              <input
                type="number" min={0} step={0.5}
                className="w-28 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-sm font-mono text-white"
                value={priceDraft}
                placeholder={t('Not recorded')}
                onChange={(event) => setPriceDraft(event.target.value)}
              />
            </label>
            <button type="button" className={buttonClass} onClick={() => void savePrice()}>{t('Save the price')}</button>
          </div>
          <p className={`text-xs ${report.priceIsDefault ? 'text-amber-300' : 'text-slate-400'}`}>
            {report.priceIsDefault
              ? t('The money below uses a default assumption of {price} {currency} a piece, not a price you gave. Type your own above and the pounds become yours.', {
                price: formatNumber(price, 0), currency: currencyLabel(report.currency, locale),
              })
              : t('The money below uses {price} {currency} a piece, the price you recorded.', {
                price: formatNumber(price, 0), currency: currencyLabel(report.currency, locale),
              })}
          </p>
        </section>

        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
          <div className="text-sm text-slate-300">
            {recorded
              ? t('Today ({date}) is recorded. The month includes it.', { date: formatLongDate(new Date(), locale, true) })
              : t('Today ({date}) is not recorded yet. Recording takes the plan as it stands on the morning screen.', { date: formatLongDate(new Date(), locale, true) })}
          </div>
          <button type="button" className={buttonClass} onClick={() => void recordToday()}>
            {recorded ? t('Record today again') : t('Record today')}
          </button>
        </section>

        {activeShift && (
          <section className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
            <h2 className="text-sm font-semibold">{t('What did this shift really make?')}</h2>
            <p className="text-xs text-slate-400">
              {t('{shift}: planned {planned} pieces. Type what the line actually counted and the difference is kept with the day.', {
                shift: activeShift.name,
                planned: todayEntry?.plannedUnits === null || todayEntry?.plannedUnits === undefined
                  ? '—' : formatNumber(todayEntry.plannedUnits, 0),
              })}
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <label className="text-xs">
                <span className="block text-[10px] text-slate-400">{t('Pieces made')}</span>
                <input
                  type="number" min={0} step={1}
                  className="w-28 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-sm font-mono text-white"
                  value={made}
                  placeholder={t('Not recorded')}
                  onChange={(event) => setMade(event.target.value)}
                />
              </label>
              <label className="text-xs">
                <span className="block text-[10px] text-slate-400">{t('Pieces rejected')}</span>
                <input
                  type="number" min={0} step={1}
                  className="w-24 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-sm font-mono text-white"
                  value={rejected}
                  placeholder={t('Not recorded')}
                  onChange={(event) => setRejected(event.target.value)}
                />
              </label>
              <label className="text-xs">
                <span className="block text-[10px] text-slate-400">{t('Minutes the line stopped')}</span>
                <input
                  type="number" min={0} step={1}
                  className="w-24 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-sm font-mono text-white"
                  value={downMinutes}
                  placeholder={t('Not recorded')}
                  onChange={(event) => setDownMinutes(event.target.value)}
                />
              </label>
              <button type="button" className={buttonClass} onClick={() => void saveMade()}>{t('Save what was made')}</button>
              {todayEntry && (
                <span className="text-xs text-slate-300">
                  {t('Made {made}, difference {difference} against the plan.', {
                    made: todayEntry.madeUnits === null || todayEntry.madeUnits === undefined ? '—' : formatNumber(todayEntry.madeUnits, 0),
                    difference: signedText(todayDeviation, formatNumber),
                  })}
                </span>
              )}
            </div>
          </section>
        )}

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: t('Pieces lost'), value: formatNumber(report.lostUnits, 0) },
            { label: t('Pieces recovered by rebalancing'), value: formatNumber(report.savedUnits, 0) },
            { label: t('Lost money'), value: money(report.lostMoney) },
            { label: t('Money recovered'), value: money(report.savedMoney) },
          ].map((card) => (
            <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
              <div className="text-xs text-slate-400">{card.label}</div>
              <div className="text-2xl font-bold tabular-nums">{card.value}</div>
            </div>
          ))}
        </section>

        {report.lostMoney === null && report.recordedDays > 0 && (
          <Banner tone="warn">
            {t('No selling price is recorded for this line, so the month is counted in pieces and no pounds are claimed. Set the price per piece in the project money panel and the same days turn into money.')}
          </Banner>
        )}

        {report.worstStation && (
          <Banner tone={report.lostUnits > 0 ? 'warn' : 'ok'}>
            {t('{station} cost the most this month: {units} pieces. That is where a training or a second pair of hands pays back first.', {
              station: report.worstStation.code,
              units: formatNumber(report.worstStation.lostUnits, 0),
            })}
          </Banner>
        )}

        <section className="space-y-2">
          <h2 className="text-base font-semibold">{t('Days recorded this month')}</h2>
          {report.days.length === 0 ? (
            <p className="text-sm text-slate-400">{t('No day is recorded in this month yet.')}</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800">
              <table className="w-full text-sm">
                <thead className="bg-slate-900/70 text-xs text-slate-400">
                  <tr>
                    <th className="px-3 py-2 text-start">{t('Day')}</th>
                    <th className="px-3 py-2 text-start">{t('Shift')}</th>
                    <th className="px-3 py-2 text-start">{t('Absent')}</th>
                    <th className="px-3 py-2 text-start">{t('Should have made')}</th>
                    <th className="px-3 py-2 text-start">{t('Could make')}</th>
                    <th className="px-3 py-2 text-start">{t('Pieces lost')}</th>
                    <th className="px-3 py-2 text-start">{t('Pieces recovered')}</th>
                    <th className="px-3 py-2 text-start">{t('Made')}</th>
                    <th className="px-3 py-2 text-start">{t('Difference')}</th>
                    <th className="px-3 py-2 text-start">{t('Overtime minutes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.days.map((entry) => (
                    <tr key={entry.date} className="border-t border-slate-800">
                      <td className="whitespace-nowrap px-3 py-2">{formatLongDate(new Date(entry.date), locale, true)}</td>
                      <td className="px-3 py-2">{shiftName(entry.shiftId)}</td>
                      <td className="px-3 py-2">{entry.absentNames.length ? entry.absentNames.join('، ') : '—'}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.plannedUnits === null ? '—' : formatNumber(entry.plannedUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.actualUnits === null ? '—' : formatNumber(entry.actualUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.lostUnits === null ? '—' : formatNumber(entry.lostUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.savedUnits === null ? '—' : formatNumber(entry.savedUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.madeUnits === null || entry.madeUnits === undefined ? '—' : formatNumber(entry.madeUnits, 0)}</td>
                      <td className={`px-3 py-2 tabular-nums ${deviationOf(entry) !== null && (deviationOf(entry) as number) < 0 ? 'text-rose-300' : ''}`}>
                        {signedText(deviationOf(entry), formatNumber)}
                      </td>
                      <td className="px-3 py-2 tabular-nums">{entry.overtimeMinutes === null ? '—' : formatNumber(entry.overtimeMinutes, 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-xs text-slate-500">
            {t('Overtime money this month: {money}. Charged at the labour rate recorded on each day.', { money: money(report.overtimeMoney) })}
          </p>
        </section>
      </main>
    </div>
  );
}

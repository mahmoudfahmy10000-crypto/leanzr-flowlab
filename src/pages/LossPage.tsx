/**
 * The month in money: what the line lost to imbalance and absence, what the rebalancing saved,
 * and which stage cost the most.
 *
 * The owner does not renew a subscription for an efficiency percentage. He renews it for a number
 * with a currency on it, so this screen keeps one line per day the morning plan was confirmed and
 * adds them up. Where a selling price is missing, it says so instead of inventing pounds.
 */
import React, { useMemo, useState } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { dayKey, monthOf, monthlyLoss, snapshotDay } from '../utils/loss-report.ts';
import { navigate } from '../router.ts';

export function LossPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber, formatMoney } = useI18n();
  const { state, load, save } = useProject(projectId);
  const [month, setMonth] = useState(() => monthOf(dayKey(new Date())));
  const [note, setNote] = useState<string | null>(null);
  const project = state.project;
  const report = useMemo(() => (project ? monthlyLoss(project, month) : null), [project, month]);

  const today = dayKey(new Date());
  const recorded = Boolean(project?.lossLog?.[today]);

  const recordToday = async () => {
    if (!project) return;
    const snapshot = snapshotDay(project, project.absentWorkerIds ?? [], new Date());
    const outcome = await save(
      { ...project, lossLog: { ...(project.lossLog ?? {}), [snapshot.date]: snapshot } },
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

        <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
          <div className="text-sm text-slate-300">
            {recorded
              ? t('Today ({date}) is recorded. The month includes it.', { date: today })
              : t('Today ({date}) is not recorded yet. Recording takes the plan as it stands on the morning screen.', { date: today })}
          </div>
          <button type="button" className={buttonClass} onClick={() => void recordToday()}>
            {recorded ? t('Record today again') : t('Record today')}
          </button>
        </section>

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
                    <th className="px-3 py-2 text-start">{t('Absent')}</th>
                    <th className="px-3 py-2 text-start">{t('Should have made')}</th>
                    <th className="px-3 py-2 text-start">{t('Could make')}</th>
                    <th className="px-3 py-2 text-start">{t('Pieces lost')}</th>
                    <th className="px-3 py-2 text-start">{t('Pieces recovered')}</th>
                    <th className="px-3 py-2 text-start">{t('Overtime minutes')}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.days.map((entry) => (
                    <tr key={entry.date} className="border-t border-slate-800">
                      <td className="whitespace-nowrap px-3 py-2 tabular-nums">{entry.date}</td>
                      <td className="px-3 py-2">{entry.absentNames.length ? entry.absentNames.join('، ') : '—'}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.plannedUnits === null ? '—' : formatNumber(entry.plannedUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.actualUnits === null ? '—' : formatNumber(entry.actualUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.lostUnits === null ? '—' : formatNumber(entry.lostUnits, 0)}</td>
                      <td className="px-3 py-2 tabular-nums">{entry.savedUnits === null ? '—' : formatNumber(entry.savedUnits, 0)}</td>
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

/**
 * The headcount ladder: the same work at 6, 8, 10 and 12 operators, side by side.
 * Built for a factory whose order book swings: pick the demand range and see which headcount
 * covers the peak week and what a piece costs at each one.
 */
import React, { useMemo, useState } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { headcountLadder } from '../utils/headcount-ladder.ts';
import { navigate } from '../router.ts';

export function LadderPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber, formatMoney } = useI18n();
  const { state, load } = useProject(projectId);
  const project = state.project;
  const [low, setLow] = useState<string>('');
  const [high, setHigh] = useState<string>('');

  const demandLow = Number(low) > 0 ? Number(low) : Math.round((project?.operatingParams.demandUnitsPerPeriod ?? 0) * 0.6);
  const demandHigh = Number(high) > 0 ? Number(high) : Math.round(project?.operatingParams.demandUnitsPerPeriod ?? 0);

  const ladder = useMemo(
    () => (project && demandHigh > 0 ? headcountLadder(project, { demandLow, demandHigh }) : null),
    [project, demandLow, demandHigh],
  );

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  const money = (value: number | null) => (value === null ? '—' : formatMoney(value, 2, ladder?.currency ?? 'EGP'));

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Headcount ladder')}</div>
            <div className="text-xs text-slate-400">{project.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/skills`)}>{t('Skill matrix')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/changeover`)}>{t('Changeover and run order')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Open project')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-5">
        <section className="grid gap-3 sm:grid-cols-2">
          <label className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
            <span className="block text-xs text-slate-400">{t('Lowest demand in the range, pieces per shift')}</span>
            <input
              type="number"
              inputMode="numeric"
              value={low === '' ? String(demandLow) : low}
              onChange={(event) => setLow(event.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-2xl tabular-nums"
            />
          </label>
          <label className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
            <span className="block text-xs text-slate-400">{t('Highest demand in the range, pieces per shift')}</span>
            <input
              type="number"
              inputMode="numeric"
              value={high === '' ? String(demandHigh) : high}
              onChange={(event) => setHigh(event.target.value)}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-3 py-2 text-2xl tabular-nums"
            />
          </label>
        </section>

        {ladder && ladder.recommended !== null && (
          <Banner tone="ok">
            {t('{count} operators covers the peak week: {capacity} pieces a shift against {demand} needed.', {
              count: ladder.recommended,
              capacity: formatNumber(ladder.rows.find((row) => row.operators === ladder.recommended)?.capacityPerShift ?? 0, 0),
              demand: formatNumber(demandHigh, 0),
            })}
          </Banner>
        )}
        {ladder && ladder.recommended === null && (
          <Banner tone="warn">
            {t('No headcount in this ladder covers {demand} pieces a shift. The work itself is the limit, not the people.', { demand: formatNumber(demandHigh, 0) })}
          </Banner>
        )}

        {ladder && (
          <section className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/70 text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-start">{t('Operators')}</th>
                  <th className="px-3 py-2 text-start">{t('Stages')}</th>
                  <th className="px-3 py-2 text-start">{t('Cycle')}</th>
                  <th className="px-3 py-2 text-start">{t('Pieces a shift')}</th>
                  <th className="px-3 py-2 text-start">{t('Efficiency')}</th>
                  <th className="px-3 py-2 text-start">{t('Cost per piece')}</th>
                  <th className="px-3 py-2 text-start">{t('Covers the peak')}</th>
                </tr>
              </thead>
              <tbody>
                {ladder.rows.map((row) => (
                  <tr key={row.operators} className={`border-t border-slate-800 ${row.operators === ladder.recommended ? 'bg-emerald-950/30' : ''}`}>
                    <td className="px-3 py-2 tabular-nums">
                      {row.operators}
                      {row.lineOperators !== row.operators && (
                        <span className="ms-1 text-xs text-amber-300" title={t('The work needed a different number of people than the one this row was sized for')}>
                          ({row.lineOperators})
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{row.stations}</td>
                    <td className="px-3 py-2 tabular-nums">{row.cycleSeconds === null ? '—' : `${formatNumber(row.cycleSeconds, 1)}s`}</td>
                    <td className="px-3 py-2 tabular-nums">{row.capacityPerShift === null ? '—' : formatNumber(row.capacityPerShift, 0)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.efficiencyPercent === null ? '—' : `${formatNumber(row.efficiencyPercent, 1)}%`}</td>
                    <td className="px-3 py-2 tabular-nums">{money(row.costPerPiece)}</td>
                    <td className="px-3 py-2">{row.coversHigh ? t('Yes') : t('No')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        <p className="text-xs text-slate-500">
          {t('The work is {work} seconds of content and the shift has {available} seconds. A row in brackets means the work needed a different number of people than the one it was sized for, so read that row as the nearest the work allows.', {
            work: ladder ? formatNumber(ladder.totalWorkSeconds, 0) : '—',
            available: ladder ? formatNumber(ladder.availableSecondsPerShift, 0) : '—',
          })}
        </p>
        {ladder && ladder.rows.every((row) => row.costPerPiece === null) && (
          <Banner tone="warn">{t('The cost per piece is empty because no labour rate is set for this line. Set it in the project settings and the column fills itself.')}</Banner>
        )}
      </main>
    </div>
  );
}

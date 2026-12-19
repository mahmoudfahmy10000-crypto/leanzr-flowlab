/**
 * The headcount ladder: the same work at 6, 8, 10 and 12 operators, side by side.
 * Built for a factory whose order book swings: pick the demand range and see which headcount
 * covers the peak week and what a piece costs at each one.
 */
import React, { useMemo, useState } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { DEFAULT_HEADCOUNTS, headcountLadder } from '../utils/headcount-ladder.ts';
import { crewWhatIf } from '../utils/crew-what-if.ts';
import { navigate } from '../router.ts';

export function LadderPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber, formatMoney } = useI18n();
  const { state, load } = useProject(projectId);
  const project = state.project;
  const [low, setLow] = useState<string>('');
  const [high, setHigh] = useState<string>('');
  const crewCount = project?.workers?.length ?? 0;
  const [crewSize, setCrewSize] = useState<number | null>(null);

  const demandLow = Number(low) > 0 ? Number(low) : Math.round((project?.operatingParams.demandUnitsPerPeriod ?? 0) * 0.6);
  const demandHigh = Number(high) > 0 ? Number(high) : Math.round(project?.operatingParams.demandUnitsPerPeriod ?? 0);

  const chosenSize = crewSize ?? crewCount;
  const whatIf = useMemo(
    () => (project && crewCount > 0 && chosenSize > 0 ? crewWhatIf(project, { targetWorkers: chosenSize }) : null),
    [project, chosenSize, crewCount],
  );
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

        {crewCount > 0 && whatIf && (
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-base font-semibold">{t('Crew size and the work cards')}</div>
              <div className="text-xs text-slate-400">
                {t('The line has {count} recorded workers.', { count: formatNumber(crewCount, 0) })}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {[...new Set([crewCount, Math.max(1, crewCount - 1), ...DEFAULT_HEADCOUNTS.filter((size) => size <= crewCount)])]
                .sort((a, b) => b - a)
                .map((size) => (
                  <button
                    key={`size-${size}`}
                    type="button"
                    onClick={() => setCrewSize(size)}
                    className={`rounded-full border px-3 py-1.5 text-sm tabular-nums transition ${
                      chosenSize === size
                        ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-700 text-slate-300 hover:border-slate-500'
                    }`}
                  >
                    {formatNumber(size, 0)}
                    {size === crewCount - 1 ? ` (${t('One fewer')})` : ''}
                  </button>
                ))}
              <label className="ms-2 flex items-center gap-2 text-xs text-slate-400">
                {t('Or type a size')}
                <input
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={crewCount}
                  value={chosenSize}
                  onChange={(event) => {
                    const next = Number(event.target.value);
                    if (Number.isFinite(next) && next >= 1 && next <= crewCount) setCrewSize(next);
                  }}
                  className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm tabular-nums text-slate-100"
                />
              </label>
              {DEFAULT_HEADCOUNTS.filter((size) => size > crewCount).map((size) => (
                <span
                  key={`big-${size}`}
                  className="rounded-full border border-slate-800 px-3 py-1.5 text-sm text-slate-600 tabular-nums"
                  title={t('Bigger than the recorded crew: record more workers in the workers tab first.')}
                >
                  {formatNumber(size, 0)}
                </span>
              ))}
            </div>

            <div className="grid gap-2 sm:grid-cols-4">
              {[
                { label: t('Workers'), value: `${formatNumber(whatIf.toWorkers, 0)} / ${formatNumber(whatIf.fromWorkers, 0)}` },
                { label: t('Pieces a shift'), value: whatIf.before.capacityPerShift === null ? '—' : `${formatNumber(Math.floor(whatIf.before.capacityPerShift), 0)} → ${whatIf.after.capacityPerShift === null ? '—' : formatNumber(Math.floor(whatIf.after.capacityPerShift), 0)}` },
                { label: t('Difference from the plan'), value: whatIf.difference.units === null ? '—' : formatNumber(Math.round(whatIf.difference.units), 0) },
                { label: t('Minutes to recover the plan'), value: whatIf.difference.minutesToRecover === null ? '—' : formatNumber(Math.ceil(whatIf.difference.minutesToRecover), 0) },
              ].map((card) => (
                <div key={card.label} className="rounded-lg border border-slate-800 bg-slate-950 p-2 text-center">
                  <div className="text-[11px] text-slate-400">{card.label}</div>
                  <div className="text-lg font-bold tabular-nums">{card.value}</div>
                </div>
              ))}
            </div>

            {whatIf.lineDown && (
              <Banner tone="danger">
                {t('A station is left with nobody at this crew size, so the line stops and the shift loses its plan.')}
              </Banner>
            )}

            {whatIf.removed.length > 0 && (
              <div className="space-y-2">
                <div className="text-sm font-semibold text-amber-300">{t('Who comes off')}</div>
                <p className="text-sm text-slate-300">
                  {t('{name} comes off: it is the cheapest absence on this line. Every other choice is below, so the pick is not hidden.', {
                    name: whatIf.removed.map((person) => person.name).join('، '),
                  })}
                </p>
                <div className="overflow-x-auto rounded-lg border border-slate-800">
                  <table className="w-full text-[12px]">
                    <thead className="bg-slate-900/70 text-xs text-slate-400">
                      <tr>
                        <th className="px-2 py-1 text-start">{t('Worker')}</th>
                        <th className="px-2 py-1 text-start">{t('Pieces a shift if he is the one out')}</th>
                        <th className="px-2 py-1 text-start">{t('Units lost')}</th>
                        <th className="px-2 py-1 text-start">{t('Chosen')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {whatIf.alternatives.map((option) => (
                        <tr key={`alt-${option.id}`} className={`border-t border-slate-800 ${option.chosen ? 'bg-amber-950/30' : ''}`}>
                          <td className="px-2 py-1">{option.name}</td>
                          <td className="px-2 py-1 tabular-nums">{option.capacityAfter === null ? '—' : formatNumber(Math.floor(option.capacityAfter), 0)}</td>
                          <td className="px-2 py-1 tabular-nums">{option.unitsLost === null ? '—' : formatNumber(option.unitsLost, 0)}</td>
                          <td className="px-2 py-1">{option.chosen ? t('Yes') : ''}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-900/70 text-xs text-slate-400">
                  <tr>
                    <th className="px-2 py-1 text-start">{t('Card')}</th>
                    <th className="px-2 py-1 text-start">{t('Station')}</th>
                    <th className="px-2 py-1 text-start">{t('Holds it')}</th>
                    <th className="px-2 py-1 text-start">{t('Card time')}</th>
                    <th className="px-2 py-1 text-start">{t('Came from')}</th>
                  </tr>
                </thead>
                <tbody>
                  {whatIf.cards.map((card) => (
                    <tr key={`card-${card.taskId}`} className="border-t border-slate-800">
                      <td className="px-2 py-1">
                        <span className="font-mono text-slate-400">{card.code}</span> {card.name}
                      </td>
                      <td className="px-2 py-1 font-mono">{card.stationCode ?? '—'}</td>
                      <td className="px-2 py-1">
                        {card.holders.length === 0
                          ? <span className="text-rose-300">{t('Nobody')}</span>
                          : card.holders.map((holder) => `${holder.name}${holder.levelName ? ` (${holder.levelName})` : ''}`).join('، ')}
                      </td>
                      <td className="px-2 py-1 tabular-nums">{formatNumber(card.seconds, 1)}s</td>
                      <td className="px-2 py-1 font-mono text-amber-200">{card.moved ? card.fromStationCode ?? '—' : ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-800">
              <table className="w-full text-[12px]">
                <thead className="bg-slate-900/70 text-xs text-slate-400">
                  <tr>
                    <th className="px-2 py-1 text-start">{t('Station')}</th>
                    <th className="px-2 py-1 text-start">{t('Workers')}</th>
                    <th className="px-2 py-1 text-start">{t('Stage time')}</th>
                  </tr>
                </thead>
                <tbody>
                  {whatIf.after.stations.map((station) => (
                    <tr key={`st-${station.stationId}`} className="border-t border-slate-800">
                      <td className="px-2 py-1 font-mono">{station.code}</td>
                      <td className="px-2 py-1">
                        {station.workers.length ? station.workers.join('، ') : <span className="text-rose-300">{t('Nobody')}</span>}
                      </td>
                      <td className="px-2 py-1 tabular-nums">{station.seconds === null ? '—' : `${formatNumber(station.seconds, 1)}s`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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

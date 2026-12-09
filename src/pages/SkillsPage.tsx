/** The skill matrix: who can stand where, which stage has one pair of hands, and who to train next. */
import React, { useMemo } from 'react';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { skillMatrix } from '../utils/skill-matrix.ts';
import { navigate } from '../router.ts';

export function SkillsPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const { state, load } = useProject(projectId);
  const project = state.project;
  const matrix = useMemo(() => (project ? skillMatrix(project) : null), [project]);

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project || !matrix) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  const gapCount = matrix.singleCovered.length + matrix.uncovered.length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Skill matrix')}</div>
            <div className="text-xs text-slate-400">{project.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/board`)}>{t('Line board')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Open project')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-5 px-4 py-5">
        {matrix.rows.length === 0 || matrix.stations.length === 0 ? (
          <Banner tone="warn" title={t('Nothing to show yet.')}>
            <p className="text-sm">{t('Record the people on the line and their level at each stage, then this screen fills itself.')}</p>
            <button type="button" className={buttonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Add the team')}</button>
          </Banner>
        ) : (
          <>
            {gapCount > 0 ? (
              <Banner tone="danger" title={t('Stages that depend on one person, or on nobody: {count}', { count: gapCount })}>
                <p className="text-sm">{t('The stages marked below are the ones that stop the line when that one person is away.')}</p>
              </Banner>
            ) : (
              <Banner tone="ok">{t('Every stage has more than one person who can run it.')}</Banner>
            )}

            <section className="space-y-2">
              <h2 className="text-base font-semibold">{t('Who can stand where')}</h2>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-sm">
                  <thead className="bg-slate-900/70 text-xs text-slate-400">
                    <tr>
                      <th className="px-3 py-2 text-start">{t('Worker')}</th>
                      {matrix.stations.map((station) => (
                        <th
                          key={station.stationId}
                          className={`whitespace-nowrap px-3 py-2 text-center ${station.uncovered ? 'bg-rose-500/20 text-rose-200' : station.single ? 'bg-amber-500/20 text-amber-200' : ''}`}
                          title={station.uncovered ? t('Nobody recorded on this stage') : station.single ? t('One person only') : undefined}
                        >
                          {station.code}
                          {station.single && <span className="ms-1">⚠</span>}
                          {station.uncovered && <span className="ms-1">✕</span>}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {matrix.rows.map((row) => (
                      <tr key={row.workerId} className="border-t border-slate-800">
                        <td className="whitespace-nowrap px-3 py-2">{row.name}</td>
                        {matrix.stations.map((station) => {
                          const cell = row.cells[station.stationId];
                          return (
                            <td key={station.stationId} className="px-3 py-2 text-center">
                              {cell?.levelName
                                ? <span className="rounded bg-slate-800 px-2 py-0.5 text-xs">{cell.levelName}</span>
                                : <span className="text-slate-600">—</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-slate-500">
                {t('A dash means the level was never recorded, not that the person cannot do it.')}
              </p>
            </section>

            {matrix.suggestions.length > 0 && (
              <section className="space-y-2">
                <h2 className="text-base font-semibold">{t('Who to train next')}</h2>
                <p className="text-xs text-slate-400">
                  {t('Ranked by what the line loses today if the only person on that stage is away.')}
                </p>
                <ol className="space-y-2">
                  {matrix.suggestions.map((suggestion) => (
                    <li key={`${suggestion.workerId}-${suggestion.stationId}`} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
                      <div className="text-sm">
                        {suggestion.reason === 'uncovered'
                          ? t('Train {name} on {station}: nobody is recorded there at all.', { name: suggestion.workerName, station: suggestion.stationCode })
                          : t('Train {name} on {station}: {only} is the only person who can run it.', { name: suggestion.workerName, station: suggestion.stationCode, only: matrix.stations.find((station) => station.stationId === suggestion.stationId)?.workers[0]?.name ?? '—' })}
                      </div>
                      <div className="mt-1 text-xs text-slate-400">
                        {suggestion.lostUnits === null
                          ? t('If that one person is away today, the line stops.')
                          : suggestion.lostUnits === 0
                            ? t('If that one person is away today, the line covers it from another stage and loses nothing today.')
                            : t('If that one person is away today, the line loses {units} pieces.', { units: formatNumber(suggestion.lostUnits, 0) })}
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}

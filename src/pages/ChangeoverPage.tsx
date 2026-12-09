/** Changeover between models: what the switches cost, and the run order that pays for the fewest. */
import React, { useMemo, useState } from 'react';
import type { FlowProject, ProductModel } from '../types/flowlab.ts';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { absencePlan } from '../utils/evaluate.ts';
import { changeoverPlan } from '../utils/changeover.ts';
import { navigate } from '../router.ts';

export function ChangeoverPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const { state, load, save } = useProject(projectId);
  const [note, setNote] = useState<string | null>(null);
  const project: FlowProject | null = state.project;
  const plan = useMemo(() => (project ? absencePlan(project, project.absentWorkerIds ?? []) : null), [project]);
  const changeover = useMemo(() => (project
    ? changeoverPlan({
      models: project.models ?? [],
      perHour: plan?.plan.after.capacityPerHour ?? null,
      availableSecondsPerShift: plan?.availableSecondsPerShift ?? 0,
    })
    : null), [project, plan]);

  const setMinutes = async (modelId: string, value: string) => {
    if (!project) return;
    const minutes = value.trim() === '' ? undefined : Number(value);
    if (minutes !== undefined && (!Number.isFinite(minutes) || minutes < 0)) return;
    const models: ProductModel[] = (project.models ?? []).map((model) => (
      model.id === modelId ? { ...model, changeoverMinutes: minutes } : model
    ));
    const outcome = await save({ ...project, models }, t('Changeover time saved'));
    setNote(outcome.ok ? null : t('That change was not saved to the server. It stays on this screen only.'));
  };

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project || !changeover) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  const models = project.models ?? [];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Changeover and run order')}</div>
            <div className="text-xs text-slate-400">{project.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/ladder`)}>{t('Headcount ladder')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Open project')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-4 px-4 py-5">
        {note && <Banner tone="warn">{note}</Banner>}

        {models.length < 2 ? (
          <Banner tone="warn" title={t('This line runs one part number, so there is nothing to switch between.')}>
            <p className="text-sm">{t('Add the other part numbers on the line in the project, then come back here.')}</p>
            <button type="button" className={buttonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Open project')}</button>
          </Banner>
        ) : (
          <>
            <section className="space-y-2">
              <h2 className="text-base font-semibold">{t('Minutes to switch into each model')}</h2>
              <p className="text-xs text-slate-400">{t('The first model of a run is the one the line is already set up for, so it costs nothing to start.')}</p>
              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-sm">
                  <thead className="bg-slate-900/70 text-xs text-slate-400">
                    <tr>
                      <th className="px-3 py-2 text-start">{t('Model')}</th>
                      <th className="px-3 py-2 text-start">{t('Share of the volume')}</th>
                      <th className="px-3 py-2 text-start">{t('Changeover minutes')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {models.map((model) => (
                      <tr key={model.id} className="border-t border-slate-800">
                        <td className="px-3 py-2">{model.name}</td>
                        <td className="px-3 py-2 tabular-nums">{formatNumber(model.mixPercent, 0)}%</td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            inputMode="numeric"
                            defaultValue={model.changeoverMinutes ?? ''}
                            onBlur={(event) => void setMinutes(model.id, event.target.value)}
                            placeholder="—"
                            className="w-24 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-start tabular-nums"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-semibold">{t('The order to run them in')}</h2>
              <ol className="space-y-2">
                {changeover.order.map((step, index) => (
                  <li key={step.modelId} className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/40 px-3 py-2">
                    <span className="text-sm">
                      <span className="me-2 text-slate-500 tabular-nums">{index + 1}.</span>
                      {step.name}
                    </span>
                    <span className="text-xs text-slate-400 tabular-nums">
                      {index === 0 ? t('starts the run') : t('{minutes} minutes', { minutes: formatNumber(step.changeoverMinutes, 0) })}
                    </span>
                  </li>
                ))}
              </ol>
            </section>

            <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: t('Switching time per cycle'), value: `${formatNumber(changeover.totalMinutes, 0)} ${t('min')}` },
                { label: t('Share of the shift'), value: changeover.shareOfShiftPercent === null ? '—' : `${formatNumber(changeover.shareOfShiftPercent, 1)}%` },
                { label: t('Pieces lost to switching'), value: changeover.lostPieces === null ? '—' : formatNumber(changeover.lostPieces, 0) },
                { label: t('Minutes saved by this order'), value: formatNumber(changeover.savedMinutes, 0) },
              ].map((card) => (
                <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
                  <div className="text-xs text-slate-400">{card.label}</div>
                  <div className="text-2xl font-bold tabular-nums">{card.value}</div>
                </div>
              ))}
            </section>

            {changeover.savedMinutes > 0 && (
              <Banner tone="ok">
                {t('Run in this order and the line pays {saved} minutes less for switching than in the listed order.', { saved: formatNumber(changeover.savedMinutes, 0) })}
              </Banner>
            )}
          </>
        )}
      </main>
    </div>
  );
}

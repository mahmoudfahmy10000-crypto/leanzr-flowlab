/** Mixed-model lines: the part numbers on this line, their share, and the load each one puts on it. */
import React from 'react';
import type { FlowProject, ProductModel } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, ghostButtonClass, inputClass } from './Shell.tsx';
import { evaluateProject } from '../utils/evaluate.ts';

export function ModelsPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatNumber } = useI18n();
  const models = project.models ?? [];
  const evaluation = evaluateProject(project);
  const mix = evaluation.mix;
  const takt = evaluation.metrics.taktTimeSeconds > 0 ? evaluation.metrics.taktTimeSeconds : null;
  // Capacity is governed by the busiest station's weighted load, not by the average of the
  // models' own bottlenecks: two models can peak on different stations.
  const availableSeconds = evaluation.metrics.availableTimeSecondsPerDay;
  const peakCapacity = mix && mix.peakWeightedSeconds > 0 && availableSeconds > 0
    ? Math.floor(availableSeconds / mix.peakWeightedSeconds) : null;

  const set = (next: ProductModel[]) => onChange({ ...project, models: next });
  const patch = (id: string, change: Partial<ProductModel>) =>
    set(models.map((model) => (model.id === id ? { ...model, ...change } : model)));
  const add = () => set([...models, {
    id: `model-${globalThis.crypto?.randomUUID?.() ?? Date.now()}`, name: `موديل ${models.length + 1}`, mixPercent: 0,
  }]);

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
        <h2 className="text-sm font-semibold">{t('Part numbers on this line')}</h2>
        <p className="mt-1 text-xs text-slate-400">
          {t('Give each part number its share of the volume. A task with no time for a model uses its shared time.')}
        </p>
        <div className="mt-3 space-y-2">
          {models.map((model) => (
            <div key={model.id} className="flex flex-wrap items-end gap-2">
              <label className="flex-1 text-sm">
                <span className="block text-xs text-slate-400">{t('Part number')}</span>
                <input className={inputClass} disabled={readOnly} value={model.name}
                  onChange={(event) => patch(model.id, { name: event.target.value })} />
              </label>
              <label className="w-28 text-sm">
                <span className="block text-xs text-slate-400">{t('Share %')}</span>
                <input className={inputClass} type="number" min="0" max="100" step="1" disabled={readOnly}
                  value={model.mixPercent}
                  onChange={(event) => patch(model.id, { mixPercent: Number(event.target.value) || 0 })} />
              </label>
              <label className="w-40 text-sm">
                <span className="block text-xs text-slate-400">{t('Due date')}</span>
                <input className={inputClass} type="date" disabled={readOnly}
                  value={model.dueDate ?? ''}
                  onChange={(event) => patch(model.id, { dueDate: event.target.value || undefined })} />
              </label>
              {!readOnly && (
                <button type="button" className={`${ghostButtonClass} min-w-16 whitespace-nowrap`} aria-label={t('Remove')} onClick={() => set(models.filter((entry) => entry.id !== model.id))}>
                  {t('Remove')}
                </button>
              )}
            </div>
          ))}
        </div>
        {!readOnly && <button type="button" className={`${buttonClass} mt-3`} onClick={add}>{t('Add a part number')}</button>}
      </section>

      {mix && (
        <section className="space-y-3">
          {mix.flags.includes('mix_not_100') && (
            <Banner tone="warn">{t('The shares add up to {total}%, not 100%. The load below is normalised, but the mix should be corrected.', { total: formatNumber(models.reduce((total, model) => total + model.mixPercent, 0), 0) })}</Banner>
          )}
          {mix.flags.includes('unknown_mix') && (
            <Banner tone="warn">{t('A part number has no recorded share, so it cannot be weighted.')}</Banner>
          )}
          {mix.flags.includes('unknown_task_time') && (
            <Banner tone="warn">{t('A task has no recorded time for one of the models. Its shared time is used, and that is shown here rather than hidden.')}</Banner>
          )}
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              { label: t("Average of the models' own bottlenecks"), value: `${formatNumber(mix.weightedCycle, 1)}s` },
              { label: t('Peak station'), value: mix.peakStationCode ?? '—' },
              { label: t('Peak weighted load'), value: `${formatNumber(mix.peakWeightedSeconds, 1)}s` },
              { label: t('Units per shift at the peak load'), value: peakCapacity === null ? '—' : formatNumber(peakCapacity, 0) },
            ].map((card) => (
              <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
                <div className="text-xs text-slate-400">{card.label}</div>
                <div className="text-xl font-bold tabular-nums">{card.value}</div>
              </div>
            ))}
          </div>
          {takt !== null && mix.peakWeightedSeconds > takt && (
            <Banner tone="danger">
              {t('The peak station carries {peak}s of weighted work against a takt of {takt}s. This mix cannot be built at this takt on this line.', {
                peak: formatNumber(mix.peakWeightedSeconds, 1), takt: formatNumber(takt, 1),
              })}
            </Banner>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/70 text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-start">{t('Part number')}</th>
                  <th className="px-3 py-2 text-start">{t('Share %')}</th>
                  <th className="px-3 py-2 text-start">{t('Cycle at its bottleneck')}</th>
                </tr>
              </thead>
              <tbody>
                {mix.models.map((model) => (
                  <tr key={model.modelId} className="border-t border-slate-800">
                    <td className="px-3 py-2">{model.name}</td>
                    <td className="px-3 py-2 tabular-nums">{formatNumber(model.mixPercent, 0)}%</td>
                    <td className="px-3 py-2 tabular-nums">{formatNumber(model.cycle, 1)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            {t('What this does not do: it does not sequence the models through the line, does not model changeovers between them, and does not rebalance for each mix. It reports the weighted load each station carries and warns when the peak is over takt.')}
          </p>
        </section>
      )}
    </div>
  );
}

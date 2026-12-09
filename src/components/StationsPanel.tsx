/** Stations: the headcount, the fixed machine cells, and the skills present there. */
import React from 'react';
import type { FlowProject, Workstation } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, inputClass } from './Shell.tsx';
import { stationPace } from '../utils/shifts.ts';

export function StationsPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatNumber } = useI18n();
  const stations = project.stations ?? [];
  const update = (id: string, patch: Partial<Workstation>) => {
    onChange({
      ...project,
      stations: project.stations.map((station) => (station.id === id ? { ...station, ...patch } : station)),
    });
  };

  if (!stations.length) return <Banner tone="info">{t('No stations yet. Add the stages in order.')}</Banner>;

  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">
        {t('A fixed machine cell keeps its own work and takes nothing from the optimizer. Skills are what the station can do; leave them empty when they are not recorded.')}
      </p>
      {stations.map((station) => (
        <section key={station.id} className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold">{station.code} · {station.name}</div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={Boolean(station.fixed)}
                disabled={readOnly}
                onChange={(event) => update(station.id, { fixed: event.target.checked })}
              />
              {t('Fixed machine cell')}
            </label>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <label className="text-sm">
              <span className="block text-xs text-slate-400">{t('Headcount')}</span>
              <input
                type="number" min={1} step={1} className={inputClass} disabled={readOnly}
                value={station.operatorCount}
                onChange={(event) => update(station.id, { operatorCount: Math.max(1, Math.floor(Number(event.target.value) || 1)) })}
              />
            </label>
            <label className="text-sm">
              <span className="block text-xs text-slate-400">{t('Performance rate')}</span>
              <input
                type="number" min={1} step={1} className={inputClass} disabled={readOnly}
                placeholder={t('Not recorded')}
                value={Number.isFinite(station.performanceRate) ? (station.performanceRate as number) : ''}
                onChange={(event) => {
                  const rate = event.target.valueAsNumber;
                  update(station.id, Number.isFinite(rate) && rate > 0 ? { performanceRate: rate } : { performanceRate: undefined });
                }}
              />
              <span className="mt-0.5 block text-[10px] text-slate-500">
                {stationPace(station).recorded
                  ? t('Recorded pace: this station takes {factor} times the standard time a unit.', {
                    factor: formatNumber(stationPace(station).factor, 2),
                  })
                  : t('No rate recorded, so the station keeps its standard time.')}
              </span>
            </label>
            <label className="text-sm">
              <span className="block text-xs text-slate-400">{t('Skills')}</span>
              <input
                className={inputClass} disabled={readOnly}
                placeholder={t('welding, packing')}
                value={(station.skills ?? []).join(', ')}
                onChange={(event) => update(station.id, {
                  skills: event.target.value.split(',').map((entry) => entry.trim()).filter(Boolean),
                })}
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            {(['fixed', 'variable'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                disabled={readOnly}
                aria-pressed={(station.labourMode ?? 'fixed') === mode}
                onClick={() => update(station.id, { labourMode: mode })}
                className={`rounded-lg border px-3 py-1.5 ${
                  (station.labourMode ?? 'fixed') === mode
                    ? 'border-cyan-500 bg-cyan-500/10 text-cyan-200'
                    : 'border-slate-700 text-slate-300'
                }`}
              >
                {mode === 'fixed' ? t('Fixed crew') : t('Variable crew')}
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

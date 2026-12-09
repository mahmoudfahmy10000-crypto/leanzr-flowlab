/** Named workers, their level per stage, and who stands where. */
import React, { useState } from 'react';
import type { FlowProject, SkillLevel, Worker } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, Field, ghostButtonClass, inputClass } from './Shell.tsx';

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);

export function WorkersPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatNumber } = useI18n();
  const levels = project.skillLevels ?? [];
  const workers = project.workers ?? [];
  const stationWorkers = project.stationWorkers ?? {};
  const [newWorker, setNewWorker] = useState('');

  const updateLevels = (next: SkillLevel[]) => onChange({ ...project, skillLevels: next });
  const updateWorkers = (next: Worker[]) => onChange({ ...project, workers: next });

  const setLevel = (workerId: string, stationId: string, levelId: string) => {
    updateWorkers(workers.map((worker) => worker.id === workerId
      ? { ...worker, stationLevels: { ...worker.stationLevels, [stationId]: levelId || null } }
      : worker));
  };

  const setWorkerDepartment = (workerId: string, department: string) => {
    updateWorkers(workers.map((worker) => (worker.id === workerId
      ? { ...worker, department: department.trim() ? department : undefined }
      : worker)));
  };

  const addWorker = () => {
    const name = newWorker.trim();
    if (!name) return;
    updateWorkers([...workers, { id: uid(), name, stationLevels: {} }]);
    setNewWorker('');
  };

  const removeWorker = (workerId: string) => {
    updateWorkers(workers.filter((worker) => worker.id !== workerId));
    const next: Record<string, string[]> = {};
    for (const [stationId, ids] of Object.entries(stationWorkers)) next[stationId] = ids.filter((id) => id !== workerId);
    onChange({ ...project, workers: workers.filter((worker) => worker.id !== workerId), stationWorkers: next });
  };

  const setStation = (stationId: string, patch: { labourMode?: 'fixed' | 'variable'; operatorCount?: number; department?: string }) => {
    onChange({
      ...project,
      stations: project.stations.map((station) => (station.id === stationId ? { ...station, ...patch } : station)),
    });
  };

  const assign = (stationId: string, workerId: string) => {
    const current = stationWorkers[stationId] ?? [];
    if (current.includes(workerId)) return;
    const elsewhere = Object.entries(stationWorkers)
      .filter(([otherStation, ids]) => otherStation !== stationId && ids.includes(workerId));
    const next = { ...stationWorkers };
    for (const [otherStation] of elsewhere) next[otherStation] = next[otherStation].filter((id) => id !== workerId);
    next[stationId] = [...current, workerId];
    onChange({ ...project, stationWorkers: next });
  };

  const unassign = (stationId: string, workerId: string) => {
    onChange({
      ...project,
      stationWorkers: { ...stationWorkers, [stationId]: (stationWorkers[stationId] ?? []).filter((id) => id !== workerId) },
    });
  };

  return (
    <div className="space-y-6">
      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t('Skill levels')}</h2>
        <p className="text-xs text-slate-400">{t('The factor multiplies the stage time: 1.00 is the standard pace, 0.85 is faster, 1.30 is slower.')}</p>
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/70 text-xs text-slate-400">
              <tr>
                <th className="px-3 py-2 text-start">{t('Level')}</th>
                <th className="px-3 py-2 text-start">{t('Factor')}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {levels.map((level) => (
                <tr key={level.id} className="border-t border-slate-800">
                  <td className="px-3 py-2">
                    <input
                      className={inputClass}
                      value={level.name}
                      disabled={readOnly}
                      onChange={(event) => updateLevels(levels.map((entry) => (entry.id === level.id ? { ...entry, name: event.target.value } : entry)))}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      className={inputClass}
                      type="number"
                      step="0.01"
                      min="0.1"
                      value={level.factor}
                      disabled={readOnly}
                      onChange={(event) => {
                        const factor = Number(event.target.value);
                        if (!Number.isFinite(factor) || factor <= 0) return;
                        updateLevels(levels.map((entry) => (entry.id === level.id ? { ...entry, factor } : entry)));
                      }}
                    />
                  </td>
                  <td className="px-3 py-2 text-end">
                    {!readOnly && levels.length > 1 && (
                      <button type="button" className="text-xs text-rose-300 underline" onClick={() => updateLevels(levels.filter((entry) => entry.id !== level.id))}>
                        {t('Delete')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!readOnly && (
          <button
            type="button"
            className={ghostButtonClass}
            onClick={() => updateLevels([...levels, { id: uid(), name: t('New level'), factor: 1 }])}
          >
            {t('Add level')}
          </button>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t('Workers')}</h2>
        <p className="text-xs text-slate-400">
          {t('A blank level means it is not recorded. The engine treats it as unknown and never assumes a default.')}
        </p>
        {!readOnly && (
          <div className="flex gap-2">
            <input className={inputClass} placeholder={t('Worker name')} value={newWorker} onChange={(event) => setNewWorker(event.target.value)} />
            <button type="button" className={buttonClass} onClick={addWorker}>{t('Add')}</button>
          </div>
        )}
        {workers.length === 0 && <Banner tone="info">{t('No workers recorded yet. Add the people on the line, then record their level at each stage.')}</Banner>}
        {workers.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/70 text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-start">{t('Worker')}</th>
                  <th className="px-3 py-2 text-start">{t('Department')}</th>
                  {project.stations.map((station) => (
                    <th key={station.id} className="px-3 py-2 text-start">{station.code}</th>
                  ))}
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {workers.map((worker) => (
                  <tr key={worker.id} className="border-t border-slate-800">
                    <td className="px-3 py-2">
                      <input
                        className={inputClass}
                        value={worker.name}
                        disabled={readOnly}
                        onChange={(event) => updateWorkers(workers.map((entry) => (entry.id === worker.id ? { ...entry, name: event.target.value } : entry)))}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        className={inputClass}
                        value={worker.department ?? ''}
                        placeholder={t('Not recorded')}
                        disabled={readOnly}
                        onChange={(event) => setWorkerDepartment(worker.id, event.target.value)}
                      />
                    </td>
                    {project.stations.map((station) => (
                      <td key={station.id} className="px-3 py-2">
                        <select
                          className={inputClass}
                          disabled={readOnly}
                          value={worker.stationLevels?.[station.id] ?? ''}
                          onChange={(event) => setLevel(worker.id, station.id, event.target.value)}
                        >
                          <option value="">{t('Unknown')}</option>
                          {levels.map((level) => (
                            <option key={level.id} value={level.id}>
                              {level.name} ({formatNumber(level.factor, 2)})
                            </option>
                          ))}
                        </select>
                      </td>
                    ))}
                    <td className="px-3 py-2 text-end">
                      {!readOnly && (
                        <button type="button" className="text-xs text-rose-300 underline" onClick={() => removeWorker(worker.id)}>{t('Delete')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="text-base font-semibold">{t('Who stands where')}</h2>
        <p className="text-xs text-slate-400">
          {t('Fixed means the stage always runs with this many people. Variable lets the stage run with fewer and reports what it needs.')}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {project.stations.map((station) => {
            const assigned = stationWorkers[station.id] ?? [];
            const free = workers.filter((worker) => !assigned.includes(worker.id));
            return (
              <div key={station.id} className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/40 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{station.code} · {station.name}</span>
                  <select
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                    disabled={readOnly}
                    value={station.labourMode ?? 'fixed'}
                    onChange={(event) => setStation(station.id, { labourMode: event.target.value as 'fixed' | 'variable' })}
                  >
                    <option value="fixed">{t('Fixed')}</option>
                    <option value="variable">{t('Variable')}</option>
                  </select>
                </div>
                <Field label={t('Department')}>
                  <input
                    className={inputClass}
                    value={station.department ?? ''}
                    placeholder={t('Not recorded')}
                    disabled={readOnly}
                    onChange={(event) => setStation(station.id, { department: event.target.value.trim() ? event.target.value : undefined })}
                  />
                </Field>
                <Field label={(station.labourMode ?? 'fixed') === 'fixed' ? t('Headcount') : t('Maximum headcount')}>
                  <input
                    className={inputClass}
                    type="number"
                    min="1"
                    value={station.operatorCount}
                    disabled={readOnly}
                    onChange={(event) => {
                      const count = Number(event.target.value);
                      if (!Number.isFinite(count) || count < 1) return;
                      setStation(station.id, { operatorCount: Math.round(count) });
                    }}
                  />
                </Field>
                <div className="flex flex-wrap gap-1">
                  {assigned.length === 0 && <span className="text-xs text-amber-300">{t('Nobody assigned')}</span>}
                  {assigned.map((workerId) => {
                    const worker = workers.find((entry) => entry.id === workerId);
                    const levelId = worker?.stationLevels?.[station.id] ?? null;
                    const level = levels.find((entry) => entry.id === levelId);
                    return (
                      <span key={workerId} className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2 py-1 text-xs">
                        {worker?.name ?? workerId}
                        <span className={level ? 'text-slate-400' : 'text-amber-300'}>
                          {level ? `· ${level.name}` : `· ${t('Unknown')}`}
                        </span>
                        {!readOnly && (
                          <button type="button" aria-label={t('Remove')} className="text-rose-300" onClick={() => unassign(station.id, workerId)}>×</button>
                        )}
                      </span>
                    );
                  })}
                </div>
                {!readOnly && free.length > 0 && (
                  <select
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs"
                    value=""
                    onChange={(event) => { if (event.target.value) assign(station.id, event.target.value); }}
                  >
                    <option value="">{t('Add a worker to this stage')}</option>
                    {free.map((worker) => {
                      const levelId = worker.stationLevels?.[station.id] ?? null;
                      const level = levels.find((entry) => entry.id === levelId);
                      return (
                        <option key={worker.id} value={worker.id}>
                          {worker.name}{level ? ` · ${level.name}` : ` · ${t('Unknown')}`}
                        </option>
                      );
                    })}
                  </select>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

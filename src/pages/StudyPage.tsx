/** Time study on a phone: tap per cycle, keep the numbers even without a connection. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiRequestError, type StudyComputed, type StudyElementPayload, type StudyPayload } from '../api.ts';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { flushQueuedStudies, queueStudy, queuedStudies, type QueuedStudy } from '../offline/studyQueue.ts';
import { Banner, buttonClass, ghostButtonClass, inputClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { VideoStudyPanel } from '../components/VideoStudyPanel.tsx';
import { VideoComparePanel } from '../components/VideoComparePanel.tsx';
import { MostPanel } from '../components/MostPanel.tsx';
import { MotionPanel } from '../components/MotionPanel.tsx';
import { QuotationPanel } from '../components/QuotationPanel.tsx';
import { studyStandardTime } from '../../shared/study-math.mjs';
import { downscalePhoto } from '../utils/photo.ts';
import { navigate } from '../router.ts';
import { apiErrorMessage } from '../api-errors.ts';

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `el-${Date.now()}-${Math.random().toString(36).slice(2)}`);

interface Draft { elements: StudyElementPayload[]; name: string; savedAt: string; synced: boolean }

const draftKey = (studyId: string) => `leanzr_study_${studyId}`;

function readDraft(studyId: string): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(studyId));
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch { return null; }
}

function writeDraft(studyId: string, draft: Draft) {
  try { localStorage.setItem(draftKey(studyId), JSON.stringify(draft)); } catch { /* the screen still holds it */ }
}

export function StudyPage({ projectId, studyId, onBack }: { projectId: string; studyId?: string; onBack: () => void }) {
  const { t } = useI18n();
  const [studies, setStudies] = useState<StudyPayload[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState<QueuedStudy[]>([]);
  const [syncing, setSyncing] = useState(false);

  const reload = useCallback(() => {
    api.studies(projectId).then((result) => setStudies(result.studies))
      .catch(() => setError(t('Something went wrong. Nothing was saved.')));
    void queuedStudies().then((entries) => setQueued(entries.filter((entry) => entry.studyId.startsWith('stu_') || true)));
  }, [projectId, t]);

  useEffect(() => {
    if (studyId) return;
    reload();
    const onOnline = () => reload();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [projectId, studyId, reload]);

  const syncNow = async () => {
    setSyncing(true);
    await flushQueuedStudies(async (entry) => {
      try {
        await api.saveStudy(entry.studyId, { name: entry.name, elements: entry.elements, revision: entry.revision });
        return 'saved';
      } catch (problem) {
        if (problem instanceof ApiRequestError && problem.status === 409) return 'conflict';
        if (problem instanceof ApiRequestError && problem.status >= 400 && problem.status < 500) return 'conflict';
        return 'retry';
      }
    });
    setSyncing(false);
    reload();
  };

  if (studyId) return <StudyCapture projectId={projectId} studyId={studyId} onBack={onBack} />;

  return (
    <div className="min-h-screen bg-slate-950 p-4 text-slate-100">
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex items-center justify-between">
          <button type="button" className={ghostButtonClass} onClick={onBack}>{t('Back')}</button>
          <LanguageToggle />
        </div>
        <h1 className="text-xl font-semibold">{t('Time studies')}</h1>
        {error && <Banner tone="danger">{error}</Banner>}
        {queued.length > 0 && (
          <Banner tone="warn" title={`${t('Waiting to sync')} (${queued.length})`}>
            <div className="space-y-2">
              <ul className="text-xs">
                {queued.map((entry) => (
                  <li key={entry.studyId}>{entry.name} · {new Date(entry.queuedAt).toLocaleTimeString()}</li>
                ))}
              </ul>
              <button type="button" className={buttonClass} disabled={syncing} onClick={() => void syncNow()}>
                {syncing ? t('Working') : t('Sync now')}
              </button>
            </div>
          </Banner>
        )}
        {studies === null && <Spinner label={t('Loading')} />}
        <button
          type="button"
          className={buttonClass}
          onClick={async () => {
            const created = await api.createStudy(projectId, `${t('New study')} ${new Date().toLocaleDateString()}`);
            navigate(`/p/${projectId}/study/${created.study.id}`);
          }}
        >
          {t('New study')}
        </button>
        <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800">
          {(studies ?? []).map((study) => (
            <li key={study.id}>
              <button type="button" className="flex w-full items-center justify-between px-4 py-3 text-start hover:bg-slate-900" onClick={() => navigate(`/p/${projectId}/study/${study.id}`)}>
                <span className="flex items-center gap-2">
                  {study.name}
                  {queued.some((entry) => entry.studyId === study.id) && (
                    <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">{t('Queued on this phone')}</span>
                  )}
                </span>
                <span className="text-xs text-slate-500">{new Date(study.updatedAt).toLocaleDateString()}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function StudyCapture({ projectId, studyId, onBack }: { projectId: string; studyId: string; onBack: () => void }) {
  const { t, formatNumber } = useI18n();
  const { state, save } = useProject(projectId);
  const [elements, setElements] = useState<StudyElementPayload[] | null>(null);
  const [name, setName] = useState('');
  const [studyRevision, setStudyRevision] = useState(1);
  const [conflict, setConflict] = useState<{ revision: number; elements: StudyElementPayload[] } | null>(null);
  const [computed, setComputed] = useState<StudyComputed | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mode, setMode] = useState<'stopwatch' | 'video' | 'compare' | 'most' | 'motions' | 'quote'>('stopwatch');
  const [running, setRunning] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved' | 'offline' | 'pending'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [applied, setApplied] = useState<string | null>(null);
  const startedAt = useRef<number>(0);
  const lastLap = useRef<number>(0);
  const syncTimer = useRef<number | null>(null);

  useEffect(() => {
    const draft = readDraft(studyId);
    api.study(studyId)
      .then((result) => {
        setName(result.study.name);
        const serverElements = result.study.elements;
        if (draft && draft.elements.some((element, index) => element.cycles.length > (serverElements[index]?.cycles.length ?? 0))) {
          setElements(draft.elements);
          setSyncState('offline');
        } else {
          setElements(serverElements);
        }
        setComputed(result.computed);
      })
      .catch(() => {
        if (draft) {
          setElements(draft.elements);
          setName(draft.name);
          setSyncState('offline');
        } else {
          setError(t('Something went wrong. Nothing was saved.'));
        }
      });
  }, [studyId, t]);

  // Replay: whatever the queue holds for this study goes back to the server as soon as the
  // connection returns. A push that cannot go through stays in the queue and says why.
  const replay = useCallback(async () => {
    const outcome = await flushQueuedStudies(async (entry) => {
      try {
        const result = await api.saveStudy(entry.studyId, {
          name: entry.name, elements: entry.elements, revision: entry.revision ?? studyRevision,
        });
        setComputed(result.computed);
        setStudyRevision(result.study.revision ?? studyRevision + 1);
        writeDraft(studyId, { elements: entry.elements, name: entry.name, savedAt: new Date().toISOString(), synced: true });
        setSyncState('saved');
        return 'saved';
      } catch (problem) {
        if (problem instanceof ApiRequestError && problem.status === 409) {
          const body = problem.body as { current: { revision: number; elements: StudyElementPayload[] } };
          setConflict({ revision: body.current.revision, elements: body.current.elements ?? [] });
          setSyncState('offline');
          return 'conflict';
        }
        if (problem instanceof ApiRequestError && problem.status >= 400 && problem.status < 500) {
          setSyncState('offline');
          setError(apiErrorMessage(problem, t));
          return 'conflict';
        }
        setSyncState('pending');
        return 'retry';
      }
    });
    if (outcome.pending > 0 && outcome.conflictStudyId === null) setSyncState('pending');
  }, [studyId, studyRevision]);

  useEffect(() => {
    void replay();
    const onOnline = () => { void replay(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [replay]);

  const local = useMemo(() => (elements ? studyStandardTime(elements) : null), [elements]);

  const persist = useCallback((next: StudyElementPayload[], studyName: string) => {
    writeDraft(studyId, { elements: next, name: studyName, savedAt: new Date().toISOString(), synced: false });
    setSyncState('saving');
    if (syncTimer.current) window.clearTimeout(syncTimer.current);
    syncTimer.current = window.setTimeout(async () => {
      try {
        const result = await api.saveStudy(studyId, { name: studyName, elements: next, revision: studyRevision });
        setComputed(result.computed);
        setStudyRevision(result.study.revision ?? studyRevision + 1);
        setSyncState('saved');
        writeDraft(studyId, { elements: next, name: studyName, savedAt: new Date().toISOString(), synced: true });
      } catch (problem) {
        if (problem instanceof ApiRequestError && problem.status === 409) {
          const body = problem.body as { current: { revision: number; elements: StudyElementPayload[] } };
          setConflict({ revision: body.current.revision, elements: body.current.elements ?? [] });
          setSyncState('offline');
          return;
        }
        if (problem instanceof ApiRequestError && problem.status >= 400 && problem.status < 500) {
          setSyncState('offline');
          setError(apiErrorMessage(problem, t));
          return;
        }
        // No answer from the server: the study goes into the queue and is replayed on reconnect.
        await queueStudy({ studyId, name: studyName, elements: next, queuedAt: new Date().toISOString(), attempts: 1, revision: studyRevision });
        setSyncState('pending');
      }
    }, 900);
  }, [studyId, studyRevision]);

  const update = (next: StudyElementPayload[]) => {
    setElements(next);
    persist(next, name);
  };

  const patch = (id: string, changes: Partial<StudyElementPayload>) => {
    if (!elements) return;
    update(elements.map((element) => (element.id === id ? { ...element, ...changes } : element)));
  };

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setElapsed(performance.now() - startedAt.current), 100);
    return () => window.clearInterval(timer);
  }, [running]);

  const start = () => {
    startedAt.current = performance.now();
    lastLap.current = 0;
    setElapsed(0);
    setRunning(true);
  };

  const lap = () => {
    if (!elements || !activeId) return;
    const now = performance.now();
    const split = (now - startedAt.current - lastLap.current) / 1000;
    lastLap.current = now - startedAt.current;
    if (split <= 0) return;
    const rounded = Math.round(split * 100) / 100;
    update(elements.map((element) => (element.id === activeId ? { ...element, cycles: [...element.cycles, rounded] } : element)));
  };

  if (error) {
    return (
      <div className="mx-auto max-w-xl space-y-3 p-4">
        <Banner tone="danger">{error}</Banner>
        <button type="button" className={buttonClass} onClick={onBack}>{t('Back')}</button>
      </div>
    );
  }
  if (!elements) {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }

  const tasks = state.project?.tasks ?? [];
  const activeElement = elements.find((element) => element.id === activeId) ?? null;

  return (
    <div className="min-h-screen bg-slate-950 pb-28 text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-800 bg-slate-950/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-2">
          <button type="button" className={ghostButtonClass} onClick={onBack}>{t('Back')}</button>
          <div className="text-sm font-semibold">{name}</div>
          <span className={`text-xs ${syncState === 'offline' ? 'text-amber-300' : 'text-slate-400'}`}>
            {syncState === 'saving' ? t('Saving')
              : syncState === 'offline' ? t('Offline: saved on this phone, will sync when the connection returns.')
              : syncState === 'pending' ? t('Waiting for the network: the study is queued on this phone.')
              : t('Synced')}
          </span>
        </div>
        {conflict && (
          <Banner tone="warn" title={t('A newer version of this study is on the server.')}>
            <div className="flex flex-wrap gap-2 text-xs">
              <button
                type="button"
                className={ghostButtonClass}
                onClick={() => {
                  setElements(conflict.elements);
                  setStudyRevision(conflict.revision);
                  setConflict(null);
                  setSyncState('saved');
                }}
              >{t('Take the server version')}</button>
              <button
                type="button"
                className={ghostButtonClass}
                onClick={() => {
                  const revision = conflict.revision;
                  setConflict(null);
                  setStudyRevision(revision);
                  if (elements) persist(elements, name);
                }}
              >{t('Keep my version')}</button>
            </div>
          </Banner>
        )}
      </header>

      <main className="mx-auto max-w-xl space-y-4 px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={mode === 'stopwatch' ? buttonClass : ghostButtonClass} onClick={() => setMode('stopwatch')}>
              ساعة إيقاف
            </button>
            <button type="button" className={mode === 'video' ? buttonClass : ghostButtonClass} onClick={() => { setRunning(false); setMode('video'); }}>
              تحليل فيديو
            </button>
            <button type="button" className={mode === 'compare' ? buttonClass : ghostButtonClass} onClick={() => { setRunning(false); setMode('compare'); }}>
              مقارنة فيديوهين
            </button>
            <button type="button" className={mode === 'most' ? buttonClass : ghostButtonClass} onClick={() => { setRunning(false); setMode('most'); }}>
              حاسبة MOST
            </button>
            <button type="button" className={mode === 'motions' ? buttonClass : ghostButtonClass} onClick={() => { setRunning(false); setMode('motions'); }}>
              مكتبة الحركات
            </button>
            <button type="button" className={mode === 'quote' ? buttonClass : ghostButtonClass} onClick={() => { setRunning(false); setMode('quote'); }}>
              عرض سعر
            </button>
          </div>
          <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/sop/${studyId}`)}>
            {t('Open the work instruction')}
          </button>
        </div>

        {mode === 'video' ? (
          <VideoStudyPanel
            elements={elements}
            activeId={activeId}
            onSelectElement={setActiveId}
            onUpdateElements={(next, suggestedName) => {
              setElements(next);
              if (suggestedName) setName(suggestedName);
              persist(next, suggestedName ?? name);
            }}
            onPatchElement={patch}
          />
        ) : mode === 'compare' ? (
          <VideoComparePanel />
        ) : mode === 'most' ? (
          <MostPanel
            onAddElement={(item) => {
              const createdId = uid();
              update([
                ...elements,
                {
                  id: createdId,
                  name: item.name,
                  rating: 100,
                  allowance: item.allowance,
                  frequency: 1,
                  cycles: [item.standardSeconds],
                  classification: item.classification,
                  notes: item.notes,
                  taskId: null,
                },
              ]);
              setActiveId(createdId);
            }}
          />
        ) : mode === 'motions' ? (
          <MotionPanel
            overrides={state.project?.motionLibrary ?? []}
            onOverrides={(next) => {
              if (!state.project) return;
              void save({ ...state.project, motionLibrary: next }).then((outcome) => {
                setError(outcome.ok ? null : t('The library was not saved to the server. It stays on this screen only.'));
              });
            }}
            studyElements={elements}
            onAddElements={(items) => {
              // One update for the whole batch: two updates built from the same array would drop all
              // but the last element when the motions are added one by one.
              const created = items.map((item) => ({
                id: uid(),
                name: item.name,
                rating: 100,
                allowance: item.allowance,
                frequency: 1,
                cycles: [item.standardSeconds],
                classification: item.classification,
                notes: item.notes,
                taskId: null,
                motions: item.motions,
              }));
              update([...elements, ...created]);
              if (created.length) setActiveId(created[created.length - 1].id);
            }}
          />
        ) : mode === 'quote' ? (
          <QuotationPanel
            defaultProductName={state.project?.name ?? name}
            standardSecondsPerUnit={local?.standardTimePerUnit ?? null}
          />
        ) : (
          <p className="text-xs text-slate-400">{t('Tap once per cycle. The times are kept on this phone even without a connection.')}</p>
        )}

        {elements.map((element) => {
          const row = local?.elements.find((entry) => entry.id === element.id);
          const isActive = element.id === activeId;
          return (
            <section key={element.id} className={`space-y-3 rounded-xl border p-3 ${isActive ? 'border-cyan-500 bg-cyan-500/5' : 'border-slate-800 bg-slate-900/40'}`}>
              <div className="flex items-center gap-2">
                <input className={inputClass} value={element.name} onChange={(event) => patch(element.id, { name: event.target.value })} aria-label={t('Element')} />
                <button type="button" className={isActive ? buttonClass : ghostButtonClass} onClick={() => setActiveId(isActive ? null : element.id)}>
                  {isActive ? t('Selected') : t('Time this')}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Rating')} %</span>
                  <input className={inputClass} type="number" min="10" max="200" value={element.rating} onChange={(event) => patch(element.id, { rating: Number(event.target.value) || 100 })} />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Allowance')} %</span>
                  <input className={inputClass} type="number" min="0" max="100" value={element.allowance} onChange={(event) => patch(element.id, { allowance: Number(event.target.value) || 0 })} />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Frequency')}</span>
                  <input className={inputClass} type="number" min="0.1" step="0.1" value={element.frequency} onChange={(event) => patch(element.id, { frequency: Number(event.target.value) || 1 })} />
                </label>
              </div>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-400">{t('Task')}</span>
                <select className={inputClass} value={element.taskId ?? ''} onChange={(event) => patch(element.id, { taskId: event.target.value || null })}>
                  <option value="">{t('No task linked')}</option>
                  {tasks.map((task) => (<option key={task.id} value={task.id}>{task.code} · {task.name}</option>))}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Step type')}</span>
                  <select
                    className={inputClass}
                    value={element.classification ?? ''}
                    onChange={(event) => patch(element.id, {
                      classification: (event.target.value || undefined) as StudyElementPayload['classification'],
                    })}
                  >
                    <option value="">{t('From the task')}</option>
                    <option value="VA">{t('Adds value')}</option>
                    <option value="NVAR">{t('Necessary, no value')}</option>
                    <option value="NVA">{t('Waste')}</option>
                    <option value="walk">{t('Walking')}</option>
                    <option value="wait">{t('Waiting')}</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-400">{t('Photo')}</span>
                  <label className={`${ghostButtonClass} flex w-full cursor-pointer items-center justify-center`}>
                    {element.photo ? t('Replace the photo') : t('Take a photo')}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="sr-only"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (!file) return;
                        void downscalePhoto(file)
                          .then((photo) => patch(element.id, { photo }))
                          .catch(() => setError(t('That photo could not be read. Take it again.')));
                        event.target.value = '';
                      }}
                    />
                  </label>
                </label>
              </div>
              {element.photo && (
                <div className="flex items-center gap-2">
                  <img src={element.photo} alt="" className="h-16 w-16 rounded border border-slate-700 object-cover" />
                  <button type="button" className="text-xs text-rose-300 underline" onClick={() => patch(element.id, { photo: undefined })}>
                    {t('Remove the photo')}
                  </button>
                </div>
              )}
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
                <span>{t('Observations so far')}: {row?.n ?? 0}</span>
                <span>{t('Observed mean')}: {row?.observedMean === null || row?.observedMean === undefined ? '—' : `${formatNumber(row.observedMean, 2)}s`}</span>
                <span>{t('Standard time')}: {row?.standardTime === null || row?.standardTime === undefined ? '—' : `${formatNumber(row.standardTime, 2)}s`}</span>
                <span className={row && row.requiredSamples && row.n < row.requiredSamples ? 'text-amber-300' : ''}>
                  {t('More cycles needed')}: {row?.requiredSamples ?? '—'}
                </span>
              </div>
              {element.cycles.length > 0 && (
                <div className="flex flex-wrap gap-1 text-xs text-slate-400">
                  {element.cycles.map((cycle, index) => (<span key={index} className="rounded bg-slate-800 px-1.5 py-0.5 tabular-nums">{cycle.toFixed(2)}</span>))}
                  <button type="button" className="ms-2 text-rose-300 underline" onClick={() => patch(element.id, { cycles: [], videoMarks: [] })}>{t('Reset')}</button>
                </div>
              )}
            </section>
          );
        })}

        <button
          type="button"
          className={ghostButtonClass}
          onClick={() => update([...elements, { id: uid(), name: `${t('Element')} ${elements.length + 1}`, rating: 100, allowance: 0, frequency: 1, cycles: [], taskId: null }])}
        >
          {t('Add element')}
        </button>

        <Banner tone="info">
          {t('Standard time per unit')}: <strong>{local?.standardTimePerUnit === null || local?.standardTimePerUnit === undefined ? '—' : `${formatNumber(local.standardTimePerUnit, 2)}s`}</strong>
          {computed && <> · {t('Measured')}: {computed.measuredCount}/{computed.totalCount}</>}
        </Banner>

        <button
          type="button"
          className={buttonClass}
          disabled={!local?.standardTimePerUnit}
          onClick={async () => {
            const mappings = elements.filter((element) => element.taskId).map((element) => ({ elementId: element.id, taskId: element.taskId as string }));
            if (!mappings.length) { setError(t('Link an element to a task first.')); return; }
            try {
              const result = await api.applyStudy(studyId, mappings);
              setApplied(`${t('Applied')}: ${result.applied.length} · ${t('Revision')} ${result.project.revision}`);
            } catch (problem) {
              setError(apiErrorMessage(problem, t));
            }
          }}
        >
          {t('Apply standard times to the line')}
        </button>
        {applied && <Banner tone="ok">{applied}</Banner>}
        <p className="text-xs text-slate-500">{t('This writes the measured times into the project as a new revision.')}</p>
      </main>

      {mode === 'stopwatch' && activeElement && (
        <div className="fixed inset-x-0 bottom-0 border-t border-slate-700 bg-slate-900 p-3">
          <div className="mx-auto flex max-w-xl items-center gap-3">
            <div className="flex-1">
              <div className="text-xs text-slate-400">{activeElement.name}</div>
              <div className="text-2xl font-bold tabular-nums">{(elapsed / 1000).toFixed(2)}s</div>
            </div>
            {!running ? (
              <button type="button" className={buttonClass} onClick={start}>{t('Start timing')}</button>
            ) : (
              <>
                <button type="button" className={buttonClass} onClick={lap}>{t('Lap')}</button>
                <button type="button" className={ghostButtonClass} onClick={() => { setRunning(false); setElapsed(0); }}>{t('Stop')}</button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

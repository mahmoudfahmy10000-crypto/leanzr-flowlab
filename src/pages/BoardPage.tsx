/**
 * The line board: the screen that hangs on the factory wall.
 *
 * It answers three questions from across the shop floor: what should this hour have made, what
 * has it made, and which stage is holding the line back. Actuals are typed in by the supervisor
 * when an hour closes, because nothing on a manual line reports itself.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, LanguageToggle, Spinner, buttonClass, ghostButtonClass } from '../components/Shell.tsx';
import { absencePlan } from '../utils/evaluate.ts';
import { hourlyBoard } from '../utils/hourly-board.ts';
import { navigate } from '../router.ts';

const startKey = (projectId: string) => `leanzr_board_start_${projectId}`;
/** The factory's own day, not UTC: a shift that starts at 6 in the morning belongs to that date. */
const dateKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export function BoardPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const { state, save } = useProject(projectId);
  const [now, setNow] = useState(() => new Date());
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [startHour, setStartHour] = useState(() => {
    try {
      const raw = localStorage.getItem(startKey(projectId));
      const stored = raw === null ? Number.NaN : Number(raw);
      return Number.isInteger(stored) && stored >= 0 && stored <= 23 ? stored : 8;
    } catch { return 8; }
  });

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const project: FlowProject | null = state.project;
  const plan = useMemo(() => (project ? absencePlan(project, project.absentWorkerIds ?? []) : null), [project]);
  const today = dateKey(now);
  const actuals = useMemo(() => project?.hourlyActuals?.[today] ?? [], [project, today]);
  const board = useMemo(() => hourlyBoard({
    hoursPerShift: project?.operatingParams.hoursPerShift ?? 8,
    shiftStartHour: startHour,
    perHourTarget: plan?.plan.after.capacityPerHour ?? null,
    actuals,
  }), [project, plan, startHour, actuals]);

  const chooseStart = (value: number) => {
    setStartHour(value);
    try { localStorage.setItem(startKey(projectId), String(value)); } catch { /* the board still works this shift */ }
  };

  const commit = useCallback(async (index: number) => {
    if (!project) return;
    const value = draft.trim() === '' ? null : Number(draft);
    const next = [...actuals];
    while (next.length <= index) next.push(0);
    if (value === null || !Number.isFinite(value) || value < 0) {
      next[index] = 0;
    } else {
      next[index] = Math.round(value);
    }
    setEditing(null);
    setDraft('');
    const outcome = await save({
      ...project,
      hourlyActuals: { ...(project.hourlyActuals ?? {}), [today]: next },
    }, t('Hour {hour} recorded on the line board', { hour: board.slots[index]?.label ?? String(index + 1) }));
    setNote(outcome.ok ? null : t('That entry was not saved to the server. It stays on this screen only.'));
  }, [actuals, board.slots, draft, project, save, t, today]);

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project || !plan) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
      </div>
    );
  }

  const tone = board.state === 'behind' ? 'text-rose-400' : board.state === 'ahead' ? 'text-emerald-400' : 'text-slate-100';
  const expectedByNow = plan.plan.after.capacityPerHour === null
    ? null
    : (() => {
      const closed = now.getHours() - startHour;
      // Before the shift starts there is nothing it should have made yet; past its end the target is the whole shift.
      if (closed < 0) return null;
      return Math.floor(plan.plan.after.capacityPerHour * Math.min(closed, board.slots.length));
    })();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-xl font-bold">{project.name}</div>
            <div className="text-sm text-slate-400">
              {now.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' })}
              {' · '}
              <span className="tabular-nums">{now.toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' })}</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageToggle />
            <label className="flex items-center gap-1 text-xs text-slate-400">
              {t('Shift starts at')}
              <select
                value={startHour}
                onChange={(event) => chooseStart(Number(event.target.value))}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-sm text-slate-100"
              >
                {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, '0')}:00</option>)}
              </select>
            </label>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}`)}>{t('Morning plan')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/skills`)}>{t('Skill matrix')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-4 px-4 py-5">
        {note && <Banner tone="warn">{note}</Banner>}

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: t('Target per hour'), value: plan.plan.after.capacityPerHour === null ? '—' : formatNumber(Math.floor(plan.plan.after.capacityPerHour), 0) },
            { label: t('Should have made by now'), value: expectedByNow === null ? '—' : formatNumber(expectedByNow, 0) },
            { label: t('Made so far'), value: board.totalActual === null ? '—' : formatNumber(board.totalActual, 0) },
            { label: t('Bottleneck stage'), value: plan.plan.after.bottleneckCode ?? '—' },
          ].map((card) => (
            <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <div className="text-xs text-slate-400">{card.label}</div>
              <div className="text-4xl font-bold tabular-nums">{card.value}</div>
            </div>
          ))}
        </section>

        <section className={`rounded-xl border p-4 ${board.state === 'behind' ? 'border-rose-700 bg-rose-950/40' : board.state === 'ahead' ? 'border-emerald-700 bg-emerald-950/30' : 'border-slate-800 bg-slate-900/40'}`}>
          <div className={`text-3xl font-bold tabular-nums ${tone}`}>
            {board.totalActual === null
              ? t('Nothing recorded yet this shift.')
              : board.gap === null
                ? t('{units} pieces recorded so far. This line has no hourly target yet.', { units: formatNumber(board.totalActual, 0) })
                : board.gap < 0
                  ? t('{units} pieces behind the plan', { units: formatNumber(Math.abs(board.gap), 0) })
                  : board.gap > 0
                    ? t('{units} pieces ahead of the plan', { units: formatNumber(board.gap, 0) })
                    : t('Exactly on the plan.')}
          </div>
          <div className="mt-1 text-sm text-slate-400">
            {t('Line cycle {cycle}s at the bottleneck. Target {target} pieces an hour.', {
              cycle: plan.plan.after.lineCycle === null ? '—' : formatNumber(plan.plan.after.lineCycle, 1),
              target: plan.plan.after.capacityPerHour === null ? '—' : formatNumber(Math.floor(plan.plan.after.capacityPerHour), 0),
            })}
          </div>
        </section>

        <section>
          <h2 className="mb-2 text-base font-semibold">{t('Hour by hour')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {board.slots.map((slot) => {
              const colour = slot.state === 'behind' ? 'border-rose-700 bg-rose-950/40'
                : slot.state === 'ahead' ? 'border-emerald-700 bg-emerald-950/30'
                  : slot.state === 'on_track' ? 'border-slate-600 bg-slate-900/60'
                    : 'border-slate-800 bg-slate-900/30';
              return (
                <button
                  key={slot.index}
                  type="button"
                  onClick={() => { setEditing(slot.index); setDraft(slot.actual === null ? '' : String(slot.actual)); }}
                  className={`rounded-xl border p-3 text-start ${colour}`}
                >
                  <div className="text-xs text-slate-400 tabular-nums">{slot.label}</div>
                  <div className="text-3xl font-bold tabular-nums">{slot.actual === null ? '—' : formatNumber(slot.actual, 0)}</div>
                  <div className="text-xs text-slate-500">{board.totalTarget === null ? t('no target set') : t('target {value}', { value: formatNumber(slot.target, 0) })}</div>
                </button>
              );
            })}
          </div>
        </section>

        {editing !== null && (
          <section className="rounded-xl border border-slate-700 bg-slate-900/70 p-4">
            <div className="text-sm text-slate-300">
              {t('How many pieces came off the line in {hour}?', { hour: board.slots[editing]?.label ?? '' })}
            </div>
            <div className="mt-2 flex items-center gap-2">
              <input
                type="number"
                inputMode="numeric"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void commit(editing); }}
                className="w-32 rounded border border-slate-700 bg-slate-950 px-3 py-2 text-2xl tabular-nums text-slate-100"
              />
              <button type="button" className={buttonClass} onClick={() => void commit(editing)}>{t('Save')}</button>
              <button type="button" className={ghostButtonClass} onClick={() => { setEditing(null); setDraft(''); }}>{t('Cancel')}</button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

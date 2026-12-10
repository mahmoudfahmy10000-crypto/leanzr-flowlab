/** The front door: who is missing today, what to change, what it costs. */
import React, { useEffect, useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useProject } from '../hooks/useProject.ts';
import { useI18n } from '../i18n/index.tsx';
import { formatLongDate, formatShortTime } from '../utils/dates.ts';
import { Banner, buttonClass, ghostButtonClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { absencePlan, evaluateProject } from '../utils/evaluate.ts';
import { absenceSentence } from '../components/AbsencePanel.tsx';
import { minuteLabel, recordedShifts, shiftCapacity, shiftWindow } from '../utils/shifts.ts';
import { lineAvailability } from '../utils/reliability.ts';
import { promisedShift } from '../utils/promised-shift.ts';
import { stationPeopleFor } from '../utils/evaluate.ts';
import { deviationOf } from '../utils/loss-report.ts';
import { signedText } from '../utils/format.ts';
import { ShiftSheet, type SheetRow } from '../report/ShiftSheet.tsx';
import { SharePlanCard } from '../components/SharePlanCard.tsx';
import { shiftShareLines } from '../utils/shift-share.ts';
import { navigate } from '../router.ts';
import { rememberProject } from '../utils/last-project.ts';

export function MorningPage({ projectId, onSignOut }: { projectId: string; onSignOut: () => void }) {
  const { t, formatNumber, locale } = useI18n();
  useEffect(() => { rememberProject(projectId); }, [projectId]);
  const { state, load, save } = useProject(projectId);
  const [absentDraft, setAbsentDraft] = useState<string[] | null>(null);
  const [absenceNote, setAbsenceNote] = useState<string | null>(null);
  const [showSheet, setShowSheet] = useState(false);
  const [showShare, setShowShare] = useState(false);

  const project: FlowProject | null = state.project;
  const absent: string[] = absentDraft ?? project?.absentWorkerIds ?? [];
  const toggleAbsent = (workerId: string) => {
    const next = absent.includes(workerId) ? absent.filter((id) => id !== workerId) : [...absent, workerId];
    setAbsentDraft(next);
    if (!project) return;
    void save({ ...project, absentWorkerIds: next }).then((outcome) => {
      setAbsenceNote(outcome.ok ? null : t('The absentee list was not saved to the server. It stays on this screen only.'));
    });
  };
  const result = useMemo(() => (project ? absencePlan(project, absent) : null), [project, absent]);
  const mix = useMemo(() => (project ? evaluateProject(project).mix : null), [project]);

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (!project || !result) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{t('The server could not be reached. Your work stays on this screen; do not close the tab.')}</Banner>
        <button type="button" className={buttonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  const workers = project.workers ?? [];
  // Which shift this plan is for, from the plant's recorded shift plan. Nothing is claimed when
  // the plant has not recorded one.
  const shifts = recordedShifts(project.shiftPlan);
  const activeShift = shifts.find((shift) => shift.id === project.activeShiftId) ?? shifts[0] ?? null;
  const capacity = activeShift
    ? shiftCapacity({
      stations: project.stations, tasks: project.tasks, params: project.operatingParams,
      shift: activeShift, people: stationPeopleFor(project),
    })
    : null;
  // The last shift somebody recorded, so the morning opens with yesterday's number rather than a blank.
  const lastRecorded = Object.values(project.lossLog ?? {})
    .sort((a, b) => b.date.localeCompare(a.date))
    .find((entry) => entry.date !== new Date().toISOString().slice(0, 10) || Boolean(entry.shiftId)) ?? null;
  const chooseShift = (shiftId: string) => {
    void save({ ...project, activeShiftId: shiftId }).then((outcome) => {
      setAbsenceNote(outcome.ok ? null : t('The shift was not saved to the server. It stays on this screen only.'));
    });
  };
  const { plan, planUnitsPerShift, nowUnitsPerShift, lostUnits, recoveryMinutes, metrics } = result;
  // The promise the plant can keep is the nominal plan less the time its stations stand still. The
  // factor covers only the stations that recorded breakdown figures, and the card says which ones did not.
  const availability = lineAvailability(project);
  const afterAvailability = (value: number | null) => (value === null || availability.factor === null
    ? null : Math.floor(value * availability.factor));
  // The cards have to add up on screen, so the loss and the recovery time are measured against the
  // promise after availability rather than against the nominal plan.
  const promised = promisedShift({
    planUnitsPerShift, nowUnitsPerShift, lostUnits, recoveryMinutes,
    lineCycleSeconds: plan.after.lineCycle, factor: availability.factor,
  });
  const unknownStations = plan.after.unknownStations;
  const uncovered = plan.changes.flatMap((change) => change.uncovered.map((entry) => ({ ...entry, stationCode: change.stationCode })));

  const shareLines = shiftShareLines({
    absentNames: workers.filter((worker) => absent.includes(worker.id)).map((worker) => worker.name),
    moves: plan.changes.flatMap((change) => change.filled.map((person) => {
      const from = plan.before.stations.find((station) => station.workers.some((worker) => worker.id === person.workerId));
      return { workerName: person.name, fromCode: from?.code ?? '—', toCode: change.stationCode };
    })),
    beforePerHour: plan.before.capacityPerHour,
    afterPerHour: plan.after.capacityPerHour,
    lostUnits,
    overtimeMinutes: recoveryMinutes,
    bottleneckCode: plan.after.bottleneckCode,
  });
  const headline = `${project.name} — ${formatLongDate(new Date(), locale)}`;

  const rows: SheetRow[] = plan.after.stations.map((station) => ({
    code: station.code,
    name: station.name,
    workers: station.workers.map((person) => ({
      name: person.name,
      level: person.levelName ?? t('Unknown'),
      factor: person.factor,
    })),
    stageTime: station.effectiveCycle,
    perHour: station.throughputPerHour,
  }));

  const tone = plan.status === 'ok' || plan.status === 'nobody_absent' ? 'ok'
    : plan.status === 'over_takt' || plan.status === 'needs_decision' ? 'warn' : 'danger';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{project.name}</div>
            <div className="text-xs text-slate-400">
              {formatLongDate(new Date(), locale)}
              {state.offline && <> · {t('Showing the last plan saved on this device')} ({state.cachedAt ? formatShortTime(new Date(state.cachedAt), locale) : '—'})</>}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/blocks`)}>بلوكات الخط</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/board`)}>{t('Line board')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/skills`)}>{t('Skill matrix')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/ladder`)}>{t('Headcount ladder')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/loss`)}>{t('Cost of loss')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate('/projects')}>{t('All lines')}</button>
            <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Open project')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl space-y-5 px-4 py-5">
        {workers.length === 0 && (
          <Banner tone="warn" title={t('No workers recorded yet. Add the people on the line, then record their level at each stage.')}>
            <button type="button" className={buttonClass} onClick={() => navigate(`/p/${projectId}/studio`)}>{t('Add the team')}</button>
          </Banner>
        )}

        {shifts.length > 0 && (
          <section className="space-y-2">
            <h1 className="text-base font-semibold">{t('Which shift is this plan for?')}</h1>
            <div className="flex flex-wrap gap-2">
              {shifts.map((shift) => {
                const window = shiftWindow(shift);
                const chosen = activeShift?.id === shift.id;
                return (
                  <button
                    key={shift.id}
                    type="button"
                    aria-pressed={chosen}
                    onClick={() => chooseShift(shift.id)}
                    className={`min-h-11 rounded-full border px-4 py-2 text-sm transition ${
                      chosen ? 'border-cyan-400 bg-cyan-500/15 text-cyan-100' : 'border-slate-700 text-slate-200 active:border-slate-500'
                    }`}
                  >
                    {shift.name} · {minuteLabel(window.startMinute, formatNumber)}–{minuteLabel(window.endMinute, formatNumber)}
                  </button>
                );
              })}
            </div>
            {capacity && (
              <p className="text-xs text-slate-400">
                {t('This shift: {minutes} minutes of work after downtime, takt {takt}s, and {output} pieces if the line runs as planned.', {
                  minutes: formatNumber(Math.round(capacity.availableSeconds / 60), 0),
                  takt: formatNumber(capacity.taktSeconds, 1),
                  output: capacity.outputPerShift === null ? '—' : formatNumber(capacity.outputPerShift, 0),
                })}
              </p>
            )}
            {capacity === null && (
              <p className="text-xs text-amber-300">{t('This shift has no recorded length, so its planned output is not shown.')}</p>
            )}
          </section>
        )}

        {lastRecorded && (
          <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
            <h2 className="text-sm font-semibold">{t('Last recorded shift')}</h2>
            <p className="mt-0.5 text-xs text-slate-300">
              {t('{date} · {shift} · planned {planned} · made {made} · difference {difference}', {
                date: formatLongDate(new Date(lastRecorded.date), locale, true),
                shift: lastRecorded.shiftId
                  ? (project.shiftPlan ?? []).find((shift) => shift.id === lastRecorded.shiftId)?.name ?? '—'
                  : '—',
                planned: lastRecorded.plannedUnits === null ? '—' : formatNumber(lastRecorded.plannedUnits, 0),
                made: lastRecorded.madeUnits === null || lastRecorded.madeUnits === undefined
                  ? '—' : formatNumber(lastRecorded.madeUnits, 0),
                difference: signedText(deviationOf(lastRecorded), formatNumber),
              })}
            </p>
          </section>
        )}

        <section className="space-y-2">
          <h1 className="text-base font-semibold">{t('Who is not on the line today?')}</h1>
          <p className="text-xs text-slate-400">{t('Everyone is present by default. Tap only the absentees.')}</p>
          <p className="text-xs text-slate-500">
            {t('The absentee list is saved with the shift and printed on the shift sheet.')}
          </p>
          {absenceNote && <Banner tone="warn">{absenceNote}</Banner>}
          <div className="flex flex-wrap gap-2">
            {workers.map((worker) => {
              const isAbsent = absent.includes(worker.id);
              return (
                <button
                  key={worker.id}
                  type="button"
                  aria-pressed={isAbsent}
                  onClick={() => toggleAbsent(worker.id)}
                  className={`min-h-11 rounded-full border px-4 py-2 text-base transition ${
                    isAbsent ? 'border-rose-500 bg-rose-500/20 text-rose-100' : 'border-slate-700 text-slate-200 active:border-slate-500'
                  }`}
                >
                  {worker.name}
                </button>
              );
            })}
          </div>
        </section>

        <Banner tone={tone as 'ok' | 'warn' | 'danger'}>
          <p className="text-lg leading-relaxed">{absenceSentence(plan, t, formatNumber, availability.factor)}</p>
        </Banner>

        {mix && (
          <Banner tone={metrics.taktTimeSeconds > 0 && mix.peakWeightedSeconds > metrics.taktTimeSeconds ? 'danger' : 'ok'}>
            <p className="text-sm leading-relaxed">
              {t('Across the part numbers: weighted average {weighted}s, peak station {peak} at {peakLoad}s.', {
                weighted: formatNumber(mix.weightedCycle, 1),
                peak: mix.peakStationCode ?? '—',
                peakLoad: formatNumber(mix.peakWeightedSeconds, 1),
              })}
              {metrics.taktTimeSeconds > 0 && mix.peakWeightedSeconds > metrics.taktTimeSeconds
                ? ` ${t('That peak is over the takt of {takt}s.', { takt: formatNumber(metrics.taktTimeSeconds, 1) })}`
                : ''}
            </p>
          </Banner>
        )}

        <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            {
              label: t('Planned output per shift'),
              value: promised.plan === null ? '—' : formatNumber(promised.plan, 0),
              note: availability.factor === null
                ? undefined
                : t('after availability {percent}% (nominal {nominal}, {moved} units)', {
                  percent: formatNumber(availability.factor * 100, 1),
                  nominal: planUnitsPerShift === null ? '—' : formatNumber(Math.floor(planUnitsPerShift), 0),
                  // How far the promise moved, so the shift leader sees the deduction and not just the result.
                  moved: planUnitsPerShift === null || promised.plan === null
                    ? '—' : signedText(promised.plan - Math.floor(planUnitsPerShift), formatNumber),
                }),
            },
            { label: t('Output now per shift'), value: promised.now === null ? '—' : formatNumber(promised.now, 0) },
            { label: t('Units lost'), value: promised.lost === null ? '—' : formatNumber(promised.lost, 0) },
            { label: t('Minutes to recover the plan'), value: promised.recoveryMinutes === null ? '—' : formatNumber(promised.recoveryMinutes, 0) },
          ].map((card) => (
            <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
              <div className="text-xs text-slate-400">{card.label}</div>
              <div className="text-2xl font-bold tabular-nums">{card.value}</div>
              {'note' in card && card.note && <div className="mt-1 text-[10px] text-slate-500">{card.note}</div>}
            </div>
          ))}
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">{t('Send the plan to the group')}</h2>
            <button type="button" className={ghostButtonClass} onClick={() => setShowShare((open) => !open)}>
              {showShare ? t('Close') : t('Share the plan')}
            </button>
          </div>
          {showShare && <SharePlanCard headline={headline} lines={shareLines} fileBase={project.partNumber || project.name} />}
        </section>

        {(uncovered.length > 0 || plan.decisions.length > 0 || unknownStations.length > 0) && (
          <section className="space-y-2">
            <h2 className="text-base font-semibold">{t('Skills gaps')}</h2>
            {uncovered.map((entry) => (
              <Banner key={entry.id} tone="danger">
                {t('No replacement for {name}.', { name: entry.name })}{' '}
                {entry.minLevel?.levelName
                  ? t('The slowest level that still meets takt here is {level}.', { level: entry.minLevel.levelName })
                  : t('No recorded level is fast enough for this stage at the current takt.')}
              </Banner>
            ))}
            {plan.decisions.map((decision) => (
              <Banner key={decision.stationId} tone="warn">
                {t('{station}: {name} is free but has no recorded level here. Record the level in the workers tab; the engine will not guess it.', {
                  station: decision.stationCode,
                  name: decision.candidates.map((candidate) => candidate.name).join('، '),
                })}
              </Banner>
            ))}
            {unknownStations.map((station) => (
              <Banner key={station.stationId} tone="warn">
                {t('{station}: the level of {name} is not recorded, so this stage has no time.', {
                  station: station.code,
                  name: station.workers.map((worker) => worker.name).join('، '),
                })}
              </Banner>
            ))}
          </section>
        )}

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold">{t('Who stands where')}</h2>
            <button type="button" className={ghostButtonClass} onClick={() => setShowSheet((open) => !open)}>
              {showSheet ? t('Close') : t('Shift sheet')}
            </button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full text-sm">
              <thead className="bg-slate-900/70 text-xs text-slate-400">
                <tr>
                  <th className="px-3 py-2 text-start">{t('Station')}</th>
                  <th className="px-3 py-2 text-start">{t('Workers')}</th>
                  <th className="px-3 py-2 text-start">{t('Stage time')}</th>
                  <th className="px-3 py-2 text-start">{t('Output per hour')}</th>
                </tr>
              </thead>
              <tbody>
                {plan.after.stations.map((station) => (
                  <tr key={station.stationId} className="border-t border-slate-800">
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums">{station.code}</td>
                    <td className="px-3 py-2">
                      {station.workers.length === 0
                        ? <span className="text-rose-300">{t('Nobody')}</span>
                        : station.workers.map((person) => (
                          <span key={person.id} className={person.factor === null ? 'text-amber-300' : ''}>
                            {person.name}{person.levelName ? ` (${person.levelName})` : ` (${t('Unknown')})`}{' '}
                          </span>
                        ))}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{station.effectiveCycle === null ? '—' : `${formatNumber(station.effectiveCycle, 1)}s`}</td>
                    <td className="px-3 py-2 tabular-nums">{station.throughputPerHour === null ? '—' : formatNumber(station.throughputPerHour, 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            {t('Customer takt')}: {metrics.taktTimeSeconds > 0 ? `${formatNumber(metrics.taktTimeSeconds, 1)}s` : '—'}
            {' · '}
            {t('The station order is respected: no element is placed before one of its prerequisites.')}
          </p>
        </section>

        {showSheet && (
          <section className="space-y-2">
            <div className="flex gap-2">
              <button type="button" className={buttonClass} onClick={() => window.print()}>{t('Print')}</button>
              <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${projectId}/report`)}>{t('Shift report')}</button>
            </div>
            <ShiftSheet
              project={project}
              shift={activeShift ? {
                name: activeShift.name,
                window: `${minuteLabel(shiftWindow(activeShift).startMinute, formatNumber)}–${minuteLabel(shiftWindow(activeShift).endMinute, formatNumber)}`,
                lengthMinutes: activeShift.lengthMinutes,
              } : undefined}
              rows={rows}
              takt={metrics.taktTimeSeconds > 0 ? metrics.taktTimeSeconds : null}
              outputPerShift={promised.now ?? nowUnitsPerShift}
              nominalOutput={nowUnitsPerShift}
              availabilityPercent={availability.factor === null ? null : availability.factor * 100}
              availabilityExcluded={availability.excluded}
              note={state.offline ? t('Showing the last plan saved on this device') : undefined}
            />
          </section>
        )}
      </main>
    </div>
  );
}

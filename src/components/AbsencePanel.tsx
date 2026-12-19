/** Absence: tap who is missing, read what changes, apply it. */
import React, { useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { useI18n } from '../i18n/index.tsx';
import { lineAvailability } from '../utils/reliability.ts';
import { Banner, buttonClass, ghostButtonClass } from './Shell.tsx';
import { absencePlan } from '../utils/evaluate.ts';

import type { AbsencePlan } from '../utils/evaluate.ts';

type Plan = AbsencePlan;

/** One plain sentence naming the single most useful change. */
type Formatter = (value: number | null | undefined, digits?: number) => string;
const plain: Formatter = (value) => (value === null || value === undefined ? '—' : String(value));

export function absenceSentence(
  plan: Plan,
  t: (key: string, params?: Record<string, string | number>) => string,
  /** The reader's number format, so an Arabic sentence carries Arabic-Indic digits. */
  format: Formatter = plain,
  /**
   * The line's availability, when the plant recorded breakdown figures. Every capacity figure in the
   * sentence is then the promise after availability, the same number the plan cards show: two figures
   * on one screen that disagree is the defect this parameter exists to prevent.
   */
  availability: number | null = null,
  /** True when a station is left with nobody: the line does not run, so no output figure is quoted. */
  lineDown: boolean = false,
): string {
  const promised = (value: number): number => (availability === null ? value : value * availability);
  const formatCount = (value: number): string => format(Math.floor(promised(value)), 0);
  const moves = plan.changes.flatMap((change) => change.filled
    .filter((fill) => fill.fromCode)
    .map((fill) => ({ ...fill, stationCode: change.stationCode })));
  const splits = plan.changes.flatMap((change) => change.splits);
  const downStations = plan.changes.filter((change) => change.down);
  const coveredAsIs = plan.changes.filter((change) => change.coveredByExisting && !change.down);
  const units = plan.after.capacityPerShift === null ? null : formatCount(plan.after.capacityPerShift);
  const planned = plan.before.capacityPerShift === null ? null : formatCount(plan.before.capacityPerShift);
  const lostOutput = units !== null && planned !== null && units !== planned;

  if (plan.status === 'nobody_absent') {
    return t('Everyone is on the line. It runs as planned: {units} units this shift.', { units: planned ?? '—' });
  }
  if (lineDown || downStations.length) {
    const station = downStations[0]?.stationCode ?? plan.after.stoppedStations?.[0]?.code ?? '—';
    const lost = plan.before.capacityPerShift === null ? '—' : formatCount(plan.before.capacityPerShift);
    return t('{station} is down: nobody can cover it, so the line does not run and {lost} units are lost today.', {
      station, lost,
    });
  }
  if (moves.length) {
    const move = moves[0];
    const station = plan.after.stations.find((entry) => entry.code === move.stationCode) ?? null;
    const cycle = station?.effectiveCycle === null || station?.effectiveCycle === undefined
      ? null : formatCount(station.effectiveCycle);
    const head = t('Move {name} from {from} to {station} ({level}).', {
      name: move.name, from: move.fromCode ?? '—', station: move.stationCode, level: move.levelName ?? '—',
    });
    const rest = cycle === null || units === null || planned === null
      ? ''
      : t('{station} now runs at {cycle}s and the line makes {units} units instead of {planned}.', {
        station: move.stationCode, cycle, units, planned,
      });
    return [head, rest].filter(Boolean).join(' ');
  }
  if (splits.length) {
    const targets = [...new Set(splits.map((split) => split.toCode))].join('، ');
    const head = t('Nobody can be moved, so the steps of {station} go to {stations}.', {
      station: splits[0].fromCode, stations: targets,
    });
    const rest = units === null || planned === null
      ? ''
      : t('The line makes {units} units instead of {planned}.', { units, planned });
    return [head, rest].filter(Boolean).join(' ');
  }
  // A station that lost somebody but still runs: say which station sets the pace now, its cycle,
  // the takt, and the output against the plan — the line's own arithmetic, not a claim about the station.
  const shortChanges = plan.changes.filter((change) => change.lost.length > 0 && change.uncovered.length > 0);
  if (shortChanges.length && lostOutput) {
    const first = shortChanges[0];
    const peopleLeft = plan.after.stations.find((station) => station.code === first.stationCode)?.workers.length ?? 0;
    const prefix = peopleLeft === 0
      ? t('{station} has nobody.', { station: first.stationCode })
      : t('{station} is one short.', { station: first.stationCode });
    const need = first.uncovered[0]?.minLevel?.levelName
      ? t('You need a {level} there.', { level: first.uncovered[0].minLevel.levelName })
      : null;
    const bottleneck = plan.after.stations.find((station) => station.stationId === plan.after.bottleneckStationId) ?? null;
    const bottleneckCode = bottleneck?.code ?? first.stationCode;
    const cycle = bottleneck?.effectiveCycle ?? null;
    const takt = plan.after.taktTimeSeconds;
    const taktSeconds = typeof takt === 'number' && Number.isFinite(takt) && takt > 0 ? takt : null;
    if (cycle === null || taktSeconds === null || units === null || planned === null) {
      return [prefix, need, t('The output cannot be computed until the missing data is recorded.')].filter(Boolean).join(' ');
    }
    const cycleText = formatCount(cycle);
    const taktText = formatCount(taktSeconds);
    const body = plan.after.meetsTakt
      ? t('{bottleneck} is now the bottleneck at {cycle}s, inside the takt of {takt}s, so the line makes {units} units instead of {planned} today.', { bottleneck: bottleneckCode, cycle: cycleText, takt: taktText, units, planned })
      : t('{bottleneck} is now the bottleneck at {cycle}s against a takt of {takt}s, so the line makes {units} units instead of {planned} today.', { bottleneck: bottleneckCode, cycle: cycleText, takt: taktText, units, planned });
    return [prefix, need, body].filter(Boolean).join(' ');
  }
  if (coveredAsIs.length) {
    const first = coveredAsIs[0];
    const rest = units === null ? '' : t('The line makes {units} units today.', { units });
    return [t('{station} is covered by the people already standing there.', { station: first.stationCode }), rest]
      .filter(Boolean).join(' ');
  }
  if (plan.decisions.length) {
    const decision = plan.decisions[0];
    return t('{station} is short and the only free person is {name}, whose level there is not recorded. Record it, or the line stays short.', {
      station: decision.stationCode,
      name: decision.candidates[0]?.name ?? '—',
    });
  }
  return t('Everyone is on the line. It runs as planned.');
}

export function AbsencePanel({ project, readOnly, onApply }: {
  project: FlowProject;
  readOnly: boolean;
  onApply: (next: FlowProject, note: string) => void;
}) {
  const { t, formatNumber } = useI18n();
  const workers = project.workers ?? [];
  const [absent, setAbsent] = useState<string[]>([]);
  const result = useMemo(() => absencePlan(project, absent), [project, absent]);
  const { plan, lineDown, planUnitsPerShift, nowUnitsPerShift, lostUnits, recoveryMinutes } = result;

  if (!workers.length) {
    return <Banner tone="info">{t('Record the people on the line first, in the workers tab. Without names there is nothing to rebalance.')}</Banner>;
  }

  const tone = plan.status === 'ok' || plan.status === 'nobody_absent' ? 'ok'
    : plan.status === 'over_takt' || plan.status === 'needs_decision' ? 'warn' : 'danger';

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('Who is not on the line today?')}</h2>
        <p className="text-xs text-slate-400">{t('Everyone is present by default. Tap only the absentees.')}</p>
        <div className="flex flex-wrap gap-2">
          {workers.map((worker) => {
            const isAbsent = absent.includes(worker.id);
            return (
              <button
                key={worker.id}
                type="button"
                disabled={readOnly}
                aria-pressed={isAbsent}
                onClick={() => setAbsent(isAbsent ? absent.filter((id) => id !== worker.id) : [...absent, worker.id])}
                className={`rounded-full border px-3 py-1.5 text-sm transition ${
                  isAbsent ? 'border-rose-500 bg-rose-500/15 text-rose-200' : 'border-slate-700 text-slate-300 hover:border-slate-500'
                }`}
              >
                {worker.name}
              </button>
            );
          })}
        </div>
      </section>

      <Banner tone={tone as 'ok' | 'warn' | 'danger'}>
        <p className="text-base leading-relaxed">{absenceSentence(plan, t, formatNumber, lineAvailability(project).factor, lineDown)}</p>
      </Banner>

      <section className="grid gap-3 sm:grid-cols-4">
        {[
          { label: t('Planned output per shift'), value: planUnitsPerShift === null ? '—' : Math.floor(planUnitsPerShift) },
          { label: t('Output now per shift'), value: lineDown ? 0 : (nowUnitsPerShift === null ? '—' : Math.floor(nowUnitsPerShift)) },
          { label: t('Units lost'), value: lostUnits === null ? '—' : Math.floor(lostUnits) },
          { label: t('Minutes to recover the plan'), value: recoveryMinutes === null ? '—' : Math.ceil(recoveryMinutes) },
        ].map((card) => (
          <div key={card.label} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3">
            <div className="text-xs text-slate-400">{card.label}</div>
            <div className="text-2xl font-bold tabular-nums">{card.value}</div>
          </div>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('Cover plan')}</h2>
        {plan.changes.length === 0 && <p className="text-sm text-slate-400">{t('Nothing moved')}</p>}
        <div className="space-y-2">
          {plan.changes.map((change) => {
            const moves = change.filled.filter((fill) => fill.fromCode);
            return (
              <div key={`plan-${change.stationId}`} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">{change.stationCode} · {change.stationName}</span>
                  <span className={change.down ? 'text-rose-300' : (change.coveredByExisting || change.filled.length || change.splits.length ? 'text-emerald-300' : 'text-amber-300')}>
                    {change.down ? t('Down') : (change.coveredByExisting ? t('Covered by the people already there') : (change.filled.length || change.splits.length ? t('Covered') : t('Left short')))}
                  </span>
                </div>
                {change.lost.length > 0 && (
                  <div className="text-xs text-slate-400">
                    {t('Out')}: {change.lost.map((entry) => `${entry.name}${entry.levelName ? ` (${entry.levelName})` : ''}`).join('، ')}
                  </div>
                )}
                {moves.map((move) => (
                  <div key={`move-${move.workerId}`} className="text-xs text-emerald-200">
                    {t('Move {name} from {from} to {station} ({level}).', {
                      name: move.name, from: move.fromCode ?? '—', station: change.stationCode, level: move.levelName ?? '—',
                    })}
                  </div>
                ))}
                {change.splits.map((split) => (
                  <div key={`split-${split.taskCode}`} className="text-xs text-sky-200">
                    {t('Step {task} moves from {from} to {to}.', { task: split.taskCode, from: split.fromCode, to: split.toCode })}
                  </div>
                ))}
                {change.uncovered.map((entry) => (
                  <div key={`down-${entry.id}`} className="text-xs text-rose-300">
                    {t('No replacement for {name}.', { name: entry.name })}{' '}
                    {entry.minLevel?.levelName
                      ? t('The slowest level that still meets takt here is {level}.', { level: entry.minLevel.levelName })
                      : t('No recorded level is fast enough for this stage at the current takt.')}
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('What changed')}</h2>
        {plan.changes.length === 0 && <p className="text-sm text-slate-400">{t('Nothing moved')}</p>}
        <div className="space-y-2">
          {plan.changes.map((change) => (
            <div key={change.stationId} className="rounded-xl border border-slate-800 bg-slate-900/40 p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold">{change.stationCode} · {change.stationName}</span>
                <span className={change.shortStaffed ? 'text-amber-300' : 'text-emerald-300'}>
                  {change.shortStaffed ? t('Left short') : t('Covered')}
                </span>
              </div>
              {change.lost.length > 0 && (
                <div className="text-xs text-slate-400">
                  {t('Out')}: {change.lost.map((entry) => `${entry.name}${entry.levelName ? ` (${entry.levelName})` : ''}`).join('، ')}
                </div>
              )}
              {change.filled.length > 0 && (
                <div className="text-xs text-slate-300">
                  {t('Covered by')}: {change.filled.map((entry) => `${entry.name} (${entry.levelName}${entry.sameLevel ? '' : `, ${t('different level')}`})`).join('، ')}
                </div>
              )}
              {change.uncovered.map((entry) => (
                <div key={entry.id} className="text-xs text-rose-300">
                  {t('No replacement for {name}.', { name: entry.name })}{' '}
                  {entry.minLevel?.levelName
                    ? t('The slowest level that still meets takt here is {level}.', { level: entry.minLevel.levelName })
                    : t('No recorded level is fast enough for this stage at the current takt.')}
                </div>
              ))}
            </div>
          ))}
        </div>
        {plan.decisions.map((decision) => (
          <Banner key={decision.stationId} tone="warn">
            {t('{station}: {name} is free but has no recorded level here. Record the level in the workers tab; the engine will not guess it.', {
              station: decision.stationCode,
              name: decision.candidates.map((candidate) => candidate.name).join('، '),
            })}
          </Banner>
        ))}
      </section>

      <section className="space-y-2">
        <h2 className="text-base font-semibold">{t('Who stands where')}</h2>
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
                  <td className="px-3 py-2 tabular-nums">
                    {station.effectiveCycle === null ? '—' : `${formatNumber(station.effectiveCycle, 1)}s`}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {station.throughputPerHour === null ? '—' : formatNumber(station.throughputPerHour, 0)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">
          {t('The station order is respected: no element is placed before one of its prerequisites.')}{' '}
          {plan.after.complete ? t('Every stage has a recorded level.') : t('Stages marked unknown cannot be costed or timed until a level is recorded.')}
        </p>
      </section>

      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={buttonClass}
            disabled={plan.status === 'nobody_absent'}
            onClick={() => onApply({ ...project, stationWorkers: plan.stationWorkers }, t('Absence plan applied'))}
          >
            {t('Apply this arrangement')}
          </button>
          <button type="button" className={ghostButtonClass} onClick={() => setAbsent([])}>{t('Reset')}</button>
        </div>
      )}
    </div>
  );
}

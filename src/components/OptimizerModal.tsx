/**
 * LEANZR FlowLab - Deterministic Line Balancing Optimizer Studio
 */

import React, { useState } from 'react';
import {
  Task,
  Workstation,
  LineCalculations,
  OperatingParameters,
  ProductModel,
  CostingSettings,
} from '../types/flowlab.ts';
import {
  runRPWOptimization,
  runLPTOptimization,
  runSmoothnessLeveling,
  runAbsenceRobustBalancing,
  compareProposals,
  ROBUST_SLACK_FACTOR,
  type AbsenceRobustResult,
  type RobustCandidate,
  OptimizationResult,
} from '../utils/line-balancing-optimizer.ts';
import { calculateLineMetrics } from '../utils/engineering-math.ts';
import { candidateEconomics, type CandidateEconomics } from '../utils/candidate-economics.ts';
import { Modal } from './Modal.tsx';
import { Banner, ghostButtonClass } from './Shell.tsx';
import { CheckCircle2, ShieldCheck, TrendingUp } from 'lucide-react';
import { useI18n } from '../i18n/index.tsx';
import type { CrewRoster } from '../utils/absence-backfill.ts';

interface OptimizerModalProps {
  isOpen: boolean;
  onClose: () => void;
  tasks: Task[];
  stations: Workstation[];
  params: OperatingParameters;
  currentMetrics: LineCalculations;
  onApplyOptimization: (stations: Workstation[], tasks: Task[]) => boolean | void;
  onSaveAsScenario: (name: string, stations: Workstation[], tasks: Task[]) => boolean | void;
  saveError?: string | null;
  /** Which heuristic the dialog opens on. Leveling is only chosen by the user, or by a test. */
  initialAlgorithm?: 'rpw' | 'lpt' | 'leveling';
  /** The model mix the proposal is balanced on. Empty means a single-model line. */
  models?: ProductModel[];
  /** The people-equivalent standing on each station, the same map the engine uses. */
  stationPeople?: Record<string, number>;
  /** Who stands where and what level they hold: with a crew recorded, an absence is covered. */
  roster?: CrewRoster | null;
  /** The money settings, so a candidate can show what it costs a month beside what it makes a shift. */
  costing?: CostingSettings;
}

export const OptimizerModal: React.FC<OptimizerModalProps> = ({
  isOpen,
  onClose,
  tasks,
  stations,
  params,
  currentMetrics,
  onApplyOptimization,
  onSaveAsScenario,
  saveError,
  initialAlgorithm = 'rpw',
  models = [],
  stationPeople = {},
  roster = null,
  costing,
}) => {
  const { t, formatNumber, formatMoney, locale } = useI18n();
  const mixContext = React.useMemo(() => ({ models, stationPeople, roster }), [models, stationPeople, roster]);
  const [submissionFailed, setSubmissionFailed] = useState(false);
  const [algorithm, setAlgorithm] = useState<'rpw' | 'lpt' | 'leveling' | 'robust'>(initialAlgorithm);
  const [robustPick, setRobustPick] = useState<RobustCandidate['label'] | null>(null);
  const [targetMode, setTargetMode] = useState<'takt' | 'target' | 'custom'>('takt');
  const [customCT, setCustomCT] = useState(
    String(Math.round(currentMetrics.taktTimeSeconds > 0 ? currentMetrics.taktTimeSeconds : 100))
  );

  const getTargetTime = () => {
    if (targetMode === 'takt') return currentMetrics.taktTimeSeconds;
    if (targetMode === 'target') return currentMetrics.targetCycleTimeSeconds;
    return Number(customCT);
  };

  // Run selected optimization deterministically
  const targetTime = getTargetTime();
  // The absence-robust mode runs every candidate distribution and keeps the one that loses the
  // least output when people are out. The other three modes stay a single heuristic, unchanged.
  const robustResult: AbsenceRobustResult | null = React.useMemo(() => {
    if (!isOpen || algorithm !== 'robust') return null;
    return runAbsenceRobustBalancing(tasks, targetTime, stations, mixContext);
  }, [isOpen, algorithm, targetTime, tasks, stations, mixContext]);
  const selectedRobust: RobustCandidate | null = React.useMemo(() => {
    if (!robustResult) return null;
    return robustResult.candidates.find((candidate) => candidate.label === robustPick)
      ?? robustResult.candidates.find((candidate) => candidate.label === robustResult.chosenLabel)
      ?? robustResult.candidates[0]
      ?? null;
  }, [robustResult, robustPick]);
  // What each candidate makes in a shift and costs in a month, from the engine's own capacity and
  // money layers. A candidate the engine refuses carries a dash instead of an invented figure.
  const robustEconomics = React.useMemo(() => {
    const map: Partial<Record<RobustCandidate['label'], CandidateEconomics>> = {};
    if (!robustResult) return map;
    for (const candidate of robustResult.candidates) {
      map[candidate.label] = candidateEconomics({
        stations: candidate.result.stations,
        tasks: candidate.result.tasks,
        operatingParams: params,
        costing,
        people: stationPeople,
      });
    }
    return map;
  }, [robustResult, params, costing, stationPeople]);

  const robustLabelText = (label: RobustCandidate['label']): string => {
    if (label === 'rpw') return t('Ranked Positional Weight');
    if (label === 'lpt') return t('Longest Processing Time');
    if (label === 'rpw_leveling') return t('RPW then leveling');
    if (label === 'lpt_leveling') return t('LPT then leveling');
    return t('RPW packed at {percent}% of the target', { percent: formatNumber(ROBUST_SLACK_FACTOR * 100, 0) });
  };
  const optimizationResult: OptimizationResult | null = React.useMemo(() => {
    if (!isOpen) return null;
    if (algorithm === 'robust') return selectedRobust?.result ?? null;
    if (algorithm === 'rpw') {
      return runRPWOptimization(tasks, targetTime, stations, mixContext);
    }
    if (algorithm === 'lpt') {
      return runLPTOptimization(tasks, targetTime, stations, mixContext);
    }
    return runSmoothnessLeveling(stations, tasks, targetTime, mixContext);
  }, [isOpen, algorithm, targetTime, tasks, stations, mixContext, selectedRobust]);

  // Compute full metrics for the optimized result
  const optimizedMetrics = React.useMemo(() => {
    if (!optimizationResult) return null;
    return calculateLineMetrics(
      optimizationResult.stations,
      optimizationResult.tasks,
      params
    );
  }, [optimizationResult, params]);

  // The classic packing runs beside whichever heuristic is chosen, so a proposal that is worse
  // than it can be named as worse instead of being offered as the improvement.
  const rpwBaseline = React.useMemo(() => {
    // The robust pick is allowed to be a worse balance today on purpose; its panel states that
    // trade-off in numbers, so the "a better balance exists" banner would only repeat it.
    if (!isOpen || algorithm === 'rpw' || algorithm === 'robust') return null;
    return runRPWOptimization(tasks, targetTime, stations, mixContext);
  }, [isOpen, algorithm, targetTime, tasks, stations, mixContext]);

  React.useEffect(() => {
    setSubmissionFailed(false);
  }, [isOpen, optimizationResult]);

  if (!isOpen || !optimizationResult || !optimizedMetrics) return null;

  const canApply = optimizationResult.assessment.status === 'valid' && optimizedMetrics.assessment.status === 'valid';
  const reasons = [...optimizationResult.assessment.reasons, ...optimizedMetrics.assessment.reasons]
    .filter((reason, index, all) => all.findIndex((other) => other.code === reason.code && other.message === reason.message) === index);

  const effDelta = optimizedMetrics.lineBalancingEfficiencyPercent - currentMetrics.lineBalancingEfficiencyPercent;
  const ctDelta = optimizedMetrics.bottleneckCycleTime - currentMetrics.bottleneckCycleTime;
  const comparison = rpwBaseline ? compareProposals(optimizationResult, rpwBaseline, targetTime) : null;
  const baselineIsBetter = comparison?.better === 'baseline' && rpwBaseline !== null;
  const selectedLevels = selectedRobust?.report.levels ?? [];
  const deepestLevel = selectedLevels[selectedLevels.length - 1] ?? null;
  const deepestWorst = deepestLevel?.worst ?? null;
  const robustNotes = selectedRobust && robustResult
    ? [...new Set([...robustResult.flags, ...selectedRobust.report.flags])]
    : [];
  const listSeparator = locale === 'ar' ? '، ' : ', ';

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('Deterministic Line Balancing Optimizer')} className="max-w-3xl">
        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-6">
          <div role="status" className={`p-3 rounded-xl border text-xs ${canApply ? 'border-cyan-700 bg-cyan-950/30 text-cyan-200' : 'border-amber-700 bg-amber-950/30 text-amber-200'}`}>
            <p className="font-semibold">{t('Proposal status:')} {t(optimizationResult.assessment.status)}; {t('project evaluation:')} {t(optimizedMetrics.assessment.status)}</p>
            {reasons.length > 0 && (
              <ul className="mt-2 list-disc pl-4 space-y-1">
                {reasons.slice(0, 5).map((reason, index) => <li key={`${reason.code}-${index}`}>{reason.message}</li>)}
                {reasons.length > 5 && (
                  <li className="list-none text-slate-400">{t('and {count} more like it', { count: reasons.length - 5 })}</li>
                )}
              </ul>
            )}
            <p className="mt-2">{t('Sequential station loads are used without dividing by operator count. These heuristics do not prove a global optimum or model machine/operator schedules.')}</p>
            {!canApply && <p className="mt-2">{t('Resolve the listed issues before saving or applying this proposal.')}</p>}
          </div>
          {baselineIsBetter && rpwBaseline && (
            <Banner
              tone="warn"
              title={t('A better balance exists on this line')}
              action={<button type="button" onClick={() => setAlgorithm('rpw')} className={ghostButtonClass}>{t('Show the RPW proposal')}</button>}
            >
              {t('This proposal is a worse balance than RPW at the same target. Bottleneck {cycle}s against {baselineCycle}s; efficiency {efficiency}% against {baselineEfficiency}%; stations {stations} against {baselineStations}. Leveling keeps the stations it is given, so it can land above a fresh packing of the same line.', {
                stations: optimizationResult.stationsCount,
                cycle: formatNumber(optimizationResult.maxCycleTime, 1),
                efficiency: formatNumber(optimizationResult.efficiencyPercent, 1),
                baselineStations: rpwBaseline.stationsCount,
                baselineCycle: formatNumber(rpwBaseline.maxCycleTime, 1),
                baselineEfficiency: formatNumber(rpwBaseline.efficiencyPercent, 1),
              })}
            </Banner>
          )}
          {submissionFailed && (
            <p role="alert" className="rounded-xl border border-rose-700 bg-rose-950/30 p-3 text-xs text-rose-200">
              {t('The proposal could not be saved. Review the project validation or storage error and try again.')}
            </p>
          )}
          {/* Algorithm Selector */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2 block">
              1. {t('Select Balancing Algorithm')}
            </label>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setAlgorithm('rpw')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  algorithm === 'rpw'
                    ? 'border-cyan-400 bg-cyan-950/30 text-white'
                    : 'border-slate-800 bg-slate-800/40 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-semibold text-xs mb-1 flex items-center justify-between">
                  <span>{t('Ranked Positional Weight')}</span>
                  {algorithm === 'rpw' && <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400" />}
                </div>
                <p className="text-[11px] text-slate-400">{t('Helgeson-Birnie classic: sums downstream chain weights to minimize stations under Takt.')}</p>
              </button>

              <button
                type="button"
                onClick={() => setAlgorithm('lpt')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  algorithm === 'lpt'
                    ? 'border-cyan-400 bg-cyan-950/30 text-white'
                    : 'border-slate-800 bg-slate-800/40 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-semibold text-xs mb-1 flex items-center justify-between">
                  <span>{t('Longest Processing Time')}</span>
                  {algorithm === 'lpt' && <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400" />}
                </div>
                <p className="text-[11px] text-slate-400">{t('Prioritizes largest task operations first to prevent late bottlenecks.')}</p>
              </button>

              <button
                type="button"
                onClick={() => setAlgorithm('leveling')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  algorithm === 'leveling'
                    ? 'border-cyan-400 bg-cyan-950/30 text-white'
                    : 'border-slate-800 bg-slate-800/40 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-semibold text-xs mb-1 flex items-center justify-between">
                  <span>{t('Workload Leveling')}</span>
                  {algorithm === 'leveling' && <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400" />}
                </div>
                <p className="text-[11px] text-slate-400">{t('Keeps existing stations and levels variances to minimize Smoothness Index.')}</p>
              </button>

              <button
                type="button"
                onClick={() => setAlgorithm('robust')}
                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                  algorithm === 'robust'
                    ? 'border-cyan-400 bg-cyan-950/30 text-white'
                    : 'border-slate-800 bg-slate-800/40 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="font-semibold text-xs mb-1 flex items-center justify-between">
                  <span>{t('Absence-robust')}</span>
                  {algorithm === 'robust' && <CheckCircle2 className="w-3.5 h-3.5 text-cyan-400" />}
                </div>
                <p className="text-[11px] text-slate-400">{t('Compares every distribution and keeps the one that loses the least output when one or two people are out, even when it needs more stations.')}</p>
              </button>
            </div>
          </div>

          {/* Target Cycle Time Budget */}
          <div>
            <label className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2 block">
              2. {t('Target Cycle Time Limit')}
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setTargetMode('takt')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  targetMode === 'takt'
                    ? 'bg-slate-800 text-cyan-300 border-cyan-400'
                    : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-slate-200'
                }`}
              >
                {t('Customer Takt ({seconds}s)', { seconds: formatNumber(currentMetrics.taktTimeSeconds, 1) })}
              </button>
              <button
                type="button"
                onClick={() => setTargetMode('target')}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                  targetMode === 'target'
                    ? 'bg-slate-800 text-amber-300 border-amber-400'
                    : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-slate-200'
                }`}
              >
                {t('Target CT with Buffer ({seconds}s)', { seconds: formatNumber(currentMetrics.targetCycleTimeSeconds, 1) })}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTargetMode('custom')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    targetMode === 'custom'
                      ? 'bg-slate-800 text-white border-cyan-400'
                      : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-slate-200'
                  }`}
                >{t('Custom Limit:')}</button>
                {targetMode === 'custom' && (
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      value={customCT}
                      onChange={(e) => setCustomCT(e.target.value)}
                      aria-label={t('Custom target cycle time (seconds)')}
                      min="0"
                      step="any"
                      className="w-20 px-2 py-1 bg-slate-800 border border-slate-700 rounded-md text-xs font-mono text-white focus:border-cyan-400 focus:outline-none"
                    />
                    <span className="text-xs text-slate-400">{t('s')}</span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Comparison Preview Table */}
          <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
            <h4 className="text-xs font-semibold text-slate-300 mb-3 flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />{t('Optimization Impact Comparison')}</h4>
            <div className="grid grid-cols-4 gap-4 text-xs font-mono">
              <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px] mb-1">{t('Workstations')}</span>
                <div className="text-sm font-bold text-white flex items-center justify-between">
                  <span>{currentMetrics.actualWorkstationsCount} → {optimizedMetrics.actualWorkstationsCount}</span>
                  <span className={optimizedMetrics.actualWorkstationsCount <= currentMetrics.actualWorkstationsCount ? 'text-emerald-400' : 'text-amber-400'}>
                    {(() => {
                    const stationDelta = optimizedMetrics.actualWorkstationsCount - currentMetrics.actualWorkstationsCount;
                    return stationDelta > 0 ? `+${formatNumber(stationDelta, 0)}` : formatNumber(stationDelta, 0);
                  })()}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px] mb-1">{t('Bottleneck CT')}</span>
                <div className="text-sm font-bold text-white flex items-center justify-between">
                  <span>{formatNumber(currentMetrics.bottleneckCycleTime, 1)}s → {formatNumber(optimizedMetrics.bottleneckCycleTime, 1)}s</span>
                  <span className={ctDelta <= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {ctDelta <= 0 ? `${formatNumber(ctDelta, 1)}s` : `+${formatNumber(ctDelta, 1)}s`}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px] mb-1">{t('Line Efficiency')}</span>
                <div className="text-sm font-bold text-white flex items-center justify-between">
                  <span>{formatNumber(currentMetrics.lineBalancingEfficiencyPercent, 1)}% → {formatNumber(optimizedMetrics.lineBalancingEfficiencyPercent, 1)}%</span>
                  <span className={effDelta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    {effDelta >= 0 ? `+${formatNumber(effDelta, 1)}%` : `${formatNumber(effDelta, 1)}%`}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-slate-900 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px] mb-1">{t('Smoothness Index')}</span>
                <div className="text-sm font-bold text-white flex items-center justify-between">
                  <span>{formatNumber(currentMetrics.smoothnessIndex, 1)}s → {formatNumber(optimizedMetrics.smoothnessIndex, 1)}s</span>
                  <span className={optimizedMetrics.smoothnessIndex <= currentMetrics.smoothnessIndex ? 'text-emerald-400' : 'text-amber-400'}>
                    {formatNumber(optimizedMetrics.smoothnessIndex - currentMetrics.smoothnessIndex, 1)}s
                  </span>
                </div>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 mt-3">
              {optimizationResult.summary}
            </p>

            {optimizationResult.mix && (
              <div className="mt-4 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
                <p className="text-xs font-semibold text-slate-200">{t('Balanced on the average unit across the model mix')}</p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {t('Each station load is the time every model spends there, weighted by that model\'s share of the volume. The weighted row is what limits output; the rows above it are what each model alone would see.')}
                </p>
                <table className="mt-2 w-full text-[11px] [&_td]:px-2 [&_th]:px-2">
                  <thead>
                    <tr className="text-slate-400 [&_th]:whitespace-nowrap">
                      <th className="text-start font-medium">{t('Model')}</th>
                      <th className="text-start font-medium">{t('Volume share')}</th>
                      <th className="text-start font-medium">{t('Cycle')}</th>
                      <th className="text-start font-medium">{t('Bottleneck')}</th>
                      <th className="text-start font-medium">{t('Meets target')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {optimizationResult.mix.models.map((model) => (
                      <tr key={model.modelId} className="whitespace-nowrap text-slate-300">
                        <td className="py-0.5">{model.name}</td>
                        <td className="py-0.5 font-mono">{formatNumber(model.share * 100, 1)}%</td>
                        <td className="py-0.5 font-mono">{formatNumber(model.cycle, 1)}s</td>
                        <td className="py-0.5 font-mono">{model.bottleneckCode ?? '—'}</td>
                        <td className={`py-0.5 ${model.meetsTarget ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {model.meetsTarget ? t('Yes') : t('No')}
                        </td>
                      </tr>
                    ))}
                    <tr className="whitespace-nowrap border-t border-slate-800 font-semibold text-white">
                      <td className="pt-1">{t('Weighted average')}</td>
                      <td className="pt-1 font-mono">{formatNumber(100, 0)}%</td>
                      <td className="pt-1 font-mono">{formatNumber(optimizationResult.mix.peakSeconds, 1)}s</td>
                      <td className="pt-1 font-mono">{optimizationResult.mix.peakStationCode ?? '—'}</td>
                      <td className={`pt-1 ${optimizationResult.mix.meetsTarget ? 'text-emerald-400' : 'text-amber-400'}`}>
                        {optimizationResult.mix.meetsTarget ? t('Yes') : t('No')}
                      </td>
                    </tr>
                  </tbody>
                </table>
                {optimizationResult.mix.flags.length > 0 && (
                  <ul className="mt-2 list-disc pl-4 text-[11px] text-amber-300">
                    {optimizationResult.mix.flags.map((flag) => (
                      <li key={flag}>
                        {flag === 'mix_not_100' ? t('The recorded shares do not add up to 100%; each share is divided by their total.')
                          : flag === 'unknown_mix' ? t('A model has no recorded share; it is left out of the average rather than counted as zero.')
                          : flag === 'unknown_task_time' ? t('A task has no recorded time for a model; that time is left out of the average and the mix is marked incomplete.')
                          : flag === 'no_mix' ? t('No model has a positive share, so there is no average to balance on.')
                          : flag}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          {robustResult && selectedRobust && (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-4">
              <h4 className="text-xs font-semibold text-slate-300 mb-1 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />{t('Balancing that survives a person being out')}
              </h4>
              <p className="text-[11px] text-slate-400">
                {t('Each row is the same line under a different distribution, scored with the engine\'s own station times. Output is the average unit at the bottleneck; a station left with nobody stops the line. Select a row to make it the proposal.')}
              </p>
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-[11px] [&_td]:px-2 [&_th]:px-2">
                  <thead>
                    <tr className="text-slate-400 [&_th]:whitespace-nowrap">
                      <th className="text-start font-medium">{t('Proposal')}</th>
                      <th className="text-start font-medium">{t('Stations')}</th>
                      <th className="text-start font-medium">{t('People')}</th>
                      <th className="text-start font-medium">{t('Efficiency')}</th>
                      <th className="text-start font-medium">{t('Output now')}</th>
                      <th className="text-start font-medium">{t('1 out')}</th>
                      <th className="text-start font-medium">{t('2 out')}</th>
                      <th className="text-start font-medium">{t('Stops')}</th>
                      <th className="text-start font-medium">{t('Output a shift')}</th>
                      <th className="text-start font-medium">{t('Cost a month')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {robustResult.candidates.map((candidate) => {
                      const deepest = candidate.report.levels[candidate.report.levels.length - 1] ?? null;
                      const one = candidate.report.levels[0] ?? null;
                      const active = candidate.label === selectedRobust.label;
                      return (
                        <tr
                          key={candidate.label}
                          onClick={() => setRobustPick(candidate.label)}
                          className={`cursor-pointer whitespace-nowrap border-t border-slate-800/60 ${active ? 'text-white' : 'text-slate-300 hover:text-slate-100'}`}
                        >
                          <td className={`py-1 ${active ? 'font-semibold' : ''}`}>
                            {robustLabelText(candidate.label)}
                            {candidate.label === robustResult.chosenLabel && (
                              <span className="ms-1 text-[10px] text-emerald-400">{'· '}{t('least fragile')}</span>
                            )}
                            {!candidate.eligible && <span className="ms-1 text-[10px] text-rose-400">{'· '}{t('not usable')}</span>}
                            {candidate.eligible && !candidate.meetsTarget && <span className="ms-1 text-[10px] text-amber-400">{'· '}{t('over target')}</span>}
                          </td>
                          <td className="py-1 font-mono">{formatNumber(candidate.result.stationsCount, 0)}</td>
                          <td className="py-1 font-mono">{formatNumber(candidate.report.operators, 0)}</td>
                          <td className="py-1 font-mono">{formatNumber(candidate.result.efficiencyPercent, 1)}%</td>
                          <td className="py-1 font-mono">{formatNumber(candidate.report.fullCrewOutputPerHour, 1)}</td>
                          <td className="py-1 font-mono">{formatNumber(one?.meanOutputPerHour ?? null, 1)}</td>
                          <td className="py-1 font-mono">{formatNumber(deepest?.meanOutputPerHour ?? null, 1)}</td>
                          <td className="py-1 font-mono">{formatNumber(deepest?.stoppedScenarioCount ?? null, 0)}</td>
                          <td className="py-1 font-mono">{formatNumber(robustEconomics[candidate.label]?.outputPerShift ?? null, 0)}</td>
                          <td className="py-1 font-mono">
                            {formatMoney(robustEconomics[candidate.label]?.labourCostPerMonth ?? null, 0, robustEconomics[candidate.label]?.currency)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                {t('Output is units an hour at the bottleneck. The 1 out and 2 out columns are the average over every way that many people can be missing; Stops counts the cases where a station is left with nobody.')}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                {t('Output a shift is the OEE-adjusted day split by the shift count; cost a month is labour at the recorded rate for the recorded working days. A dash means the rate or the headcount is not recorded.')}
              </p>
              {deepestLevel && deepestWorst && (
                deepestWorst.stoppedStations.length > 0 ? (
                  <p className="mt-1 text-[11px] text-amber-300">
                    {t('Worst case with {count} out: {stations} left with nobody, so the line stops at zero output.', {
                      count: formatNumber(deepestLevel.absences, 0),
                      stations: deepestWorst.stoppedStations.join(listSeparator),
                    })}
                  </p>
                ) : (
                  <p className="mt-1 text-[11px] text-slate-300">
                    {t('Worst case with {count} out: {stations} short a person; bottleneck {peak}s, {output} units an hour, {percent}% of the full crew.', {
                      count: formatNumber(deepestLevel.absences, 0),
                      stations: deepestWorst.losses.map((loss) => loss.code).join(listSeparator),
                      peak: formatNumber(deepestWorst.peakSeconds, 1),
                      output: formatNumber(deepestWorst.outputPerHour, 1),
                      percent: formatNumber(deepestWorst.outputPercentOfFullCrew, 1),
                    })}
                  </p>
                )
              )}
              {deepestWorst && ((deepestWorst.backfills ?? []).length > 0 || (deepestWorst.splits ?? []).length > 0 || (deepestWorst.uncovered ?? []).length > 0) && (
                <div className="mt-1 space-y-0.5 text-[11px] text-slate-300">
                  {(deepestWorst.backfills ?? []).map((entry) => (
                    <p key={`backfill-${entry.code}-${entry.workerId}`}>
                      {entry.fromCode
                        ? t('{station} was covered by {worker} from {donor}; the station that gave them up loses {cost}s a unit.', {
                          station: entry.code, worker: entry.workerName, donor: entry.fromCode,
                          cost: formatNumber(entry.donorCostSeconds, 1),
                        })
                        : t('{station} was covered by {worker}, who was free on the line.', {
                          station: entry.code, worker: entry.workerName,
                        })}
                    </p>
                  ))}
                  {(deepestWorst.splits ?? []).length > 0 && (
                    <p>
                      {t('{station} was covered by moving {tasks} to {stations}.', {
                        station: (deepestWorst.splits ?? [])[0].fromCode,
                        tasks: (deepestWorst.splits ?? []).map((entry) => entry.taskCode).join(listSeparator),
                        stations: [...new Set((deepestWorst.splits ?? []).map((entry) => entry.toCode))].join(listSeparator),
                      })}
                    </p>
                  )}
                  {(deepestWorst.uncovered ?? []).map((entry) => (
                    <p key={`uncovered-${entry.code}`} className="text-rose-300">
                      {t('{station} could not be covered: nobody on the line is qualified, and {tasks} could not move to a neighbouring station.', {
                        station: entry.code, tasks: entry.tasks.join(listSeparator),
                      })}
                    </p>
                  ))}
                  {(deepestWorst.stationLoads ?? []).length > 0 && (
                    <p className="text-slate-400">
                      {t('Load after the plan:')} {(deepestWorst.stationLoads ?? []).map((entry) => `${entry.code} ${formatNumber(entry.seconds, 1)}s`).join(' · ')}
                    </p>
                  )}
                </div>
              )}
              {robustResult.tradeoff && robustResult.fewest && robustResult.tradeoff.extraStations > 0 && (
                <p className="mt-1 text-[11px] text-cyan-200">
                  {t(robustResult.tradeoff.efficiencyDeltaPercent < 0
                    ? 'The least fragile answer needs {extra} more station(s) and {efficiency}% less efficiency today than {baseline}; with two people out it still makes {robust} units an hour against {tight}.'
                    : 'The least fragile answer needs {extra} more station(s) and {efficiency}% more efficiency today than {baseline}; with two people out it still makes {robust} units an hour against {tight}.', {
                    extra: formatNumber(robustResult.tradeoff.extraStations, 0),
                    efficiency: formatNumber(Math.abs(robustResult.tradeoff.efficiencyDeltaPercent), 1),
                    baseline: robustLabelText(robustResult.fewest.label),
                    robust: formatNumber(selectedRobust.report.score, 1),
                    tight: formatNumber(robustResult.fewest.score, 1),
                  })}
                </p>
              )}
              {robustNotes.length > 0 && (
                <ul className="mt-2 list-disc pl-4 text-[11px] text-amber-300">
                  {robustNotes.map((flag) => (
                    <li key={flag}>
                      {flag === 'single_operator_stations' ? t('Every station stands one person, so any absence empties a station. Add a second person where it matters before expecting the line to absorb an absence.')
                        : flag === 'scenarios_reduced' ? t('Too many ways to be short-staffed to score them all: the cases scored are one person missing from each station.')
                        : flag === 'no_candidate_meets_target' ? t('No distribution here meets the target; the comparison is over the distributions the line can still run.')
                        : flag === 'no_eligible_candidate' ? t('No distribution on this line is usable as it stands, so the plain packing is shown and nothing is claimed about robustness.')
                        : flag === 'fell_back_to_packing' ? t('The absence comparison found nothing to choose between, so the plain packing stands.')
                        : flag === 'fractional_people' ? t('A station is staffed in part-people from skill levels; a missing person is counted as one whole person.')
                        : flag === 'no_full_crew_output' ? t('The full crew has no bottleneck to measure, so there is no output to compare an absence against.')
                        : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between">
          <button
            type="button"
            onClick={() => {
              if (!canApply) return;
              const name = `${algorithm === 'robust' ? t('Absence-robust') : algorithm.toUpperCase()} ${t('Proposal')} (${optimizedMetrics.actualWorkstationsCount} ST)`;
              const saved = onSaveAsScenario(name, optimizationResult.stations, optimizationResult.tasks);
              setSubmissionFailed(saved === false);
              if (saved !== false) onClose();
            }}
            disabled={!canApply}
            className="disabled:opacity-40 disabled:cursor-not-allowed px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium rounded-lg border border-slate-700 transition-colors cursor-pointer"
          >{t('Save as What-If Scenario')}</button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
            >{t('Cancel')}</button>
            <button
              type="button"
              onClick={() => {
                if (!canApply) return;
                const applied = onApplyOptimization(optimizationResult.stations, optimizationResult.tasks);
                setSubmissionFailed(applied === false);
                if (applied !== false) onClose();
              }}
              disabled={!canApply}
              className="disabled:opacity-40 disabled:cursor-not-allowed px-5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" />{t('Apply Optimization to Line')}</button>
          </div>
        </div>
    </Modal>
  );
};

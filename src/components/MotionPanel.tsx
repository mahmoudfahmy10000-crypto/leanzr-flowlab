/**
 * The motion-time screen: build a standard time out of basic motions, see it next to what the
 * plant's own studies measured, and let a measurement correct the library.
 *
 * The reference numbers are labelled on screen, because they are a starting point and not a
 * licensed table. Every element a study has measured says so.
 */
import React, { useMemo, useState } from 'react';
import { buttonClass, ghostButtonClass, inputClass } from './Shell.tsx';
import { useI18n } from '../i18n/index.tsx';
import type { StudyElementPayload } from '../api.ts';
import {
  PRECISION_SECONDS, SEEDED_MOTIONS, calibrateComposition, calibrateSteps, calibrationModeOf, composeOperation,
  median, motionSeconds, resolveLibrary,
  type MotionOverride, type MotionStep, type Precision, type Control,
} from '../utils/motion-library.ts';
import { TMU_TO_SECONDS } from '../utils/most-calculator.ts';

/** One element the study will carry, whether it is a whole operation or a single motion. */
export interface StudyItem {
  name: string;
  standardSeconds: number;
  allowance: number;
  classification: 'VA' | 'NVAR' | 'NVA' | 'walk';
  notes: string;
  motions: MotionStep[];
}

const START: MotionStep[] = [
  { elementId: 'reach', count: 1, distanceCm: 30 },
  { elementId: 'grasp', count: 1 },
  { elementId: 'move', count: 1, distanceCm: 30 },
  { elementId: 'release', count: 1 },
];

export function MotionPanel({
  overrides,
  onOverrides,
  onAddElements,
  studyElements,
}: {
  overrides: MotionOverride[];
  onOverrides: (next: MotionOverride[]) => void;
  onAddElements: (items: StudyItem[]) => void;
  studyElements: StudyElementPayload[];
}) {
  const { t, formatNumber } = useI18n();
  const [steps, setSteps] = useState<MotionStep[]>(START);
  const [allowance, setAllowance] = useState(12);
  const [name, setName] = useState('');
  const library = useMemo(() => resolveLibrary(overrides), [overrides]);
  const composition = useMemo(
    () => composeOperation({ steps, library, allowancePercent: allowance }),
    [steps, library, allowance],
  );

  const patch = (index: number, change: Partial<MotionStep>) =>
    setSteps((current) => current.map((step, position) => (position === index ? { ...step, ...change } : step)));

  const measuredOf = (element: StudyElementPayload) => {
    const normal = median(element.cycles);
    return normal === null ? null : normal * ((element.rating || 100) / 100);
  };

  const measuredRows = studyElements
    .filter((element) => (element.motions?.length ?? 0) > 0)
    .map((element) => {
      const motions = element.motions ?? [];
      const predicted = composeOperation({ steps: motions, library }).normalSeconds;
      const measured = measuredOf(element);
      return { element, motions, predicted, measured, mode: calibrationModeOf(motions) };
    });

  const applyMeasurement = (element: StudyElementPayload) => {
    const motions = element.motions ?? [];
    const byId = new Map(overrides.map((entry) => [entry.elementId, entry]));
    if (calibrationModeOf(motions) === 'per-motion') {
      // Each motion carries its own measured time, so each one is corrected on its own.
      const result = calibrateSteps({
        steps: motions, library, elementCycles: element.cycles, rating: element.rating,
      });
      for (const entry of result.overrides) byId.set(entry.elementId, entry);
      onOverrides([...byId.values()]);
      return;
    }
    const result = calibrateComposition({ steps: motions, library, measuredCycles: element.cycles, rating: element.rating });
    if (!result) return;
    for (const entry of result.overrides) byId.set(entry.elementId, entry);
    onOverrides([...byId.values()]);
  };

  const resetElement = (elementId: string) => onOverrides(overrides.filter((entry) => entry.elementId !== elementId));

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs">
      <div>
        <div className="text-sm font-semibold text-cyan-300">{t('Motion-time library')}</div>
        <p className="text-slate-400">
          {t('Build a standard time from basic motions instead of a stopwatch. The reference numbers are a starting point with a stated source, not a licensed MTM or MOST table. Your own studies replace them element by element.')}
        </p>
      </div>

      <label className="flex flex-wrap items-center gap-2">
        <span className="text-slate-300">{t('Operation name')}</span>
        <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} placeholder={t('Assembly operation')} />
        <span className="text-slate-300">{t('Allowance percent')}</span>
        <input
          className={`${inputClass} w-16`} type="number" min="0" max="60" value={allowance}
          onChange={(event) => setAllowance(Math.max(0, Number(event.target.value) || 0))}
        />
      </label>

      <div className="space-y-1.5">
        {steps.map((step, index) => {
          const element = library.find((entry) => entry.id === step.elementId);
          return (
            <div key={`${step.elementId}-${index}`} className="grid grid-cols-2 items-end gap-1.5 rounded-lg border border-slate-800 bg-slate-950/40 p-2 sm:grid-cols-7">
              <label className="space-y-0.5 sm:col-span-2">
                <span className="text-slate-400">{t('Motion')}</span>
                <select className={inputClass} value={step.elementId} onChange={(event) => patch(index, { elementId: event.target.value })}>
                  {SEEDED_MOTIONS.map((motion) => (
                    <option key={motion.id} value={motion.id}>{motion.labelAr}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-0.5">
                <span className="text-slate-400">{t('Times')}</span>
                <input
                  className={inputClass} type="number" min="1" step="1" value={step.count}
                  onChange={(event) => patch(index, { count: Math.max(1, Number(event.target.value) || 1) })}
                />
              </label>
              {element && element.secondsPerCm > 0 ? (
                <label className="space-y-0.5">
                  <span className="text-slate-400">{t('Distance')} cm</span>
                  <input
                    className={inputClass} type="number" min="0" step="5" value={step.distanceCm ?? 0}
                    onChange={(event) => patch(index, { distanceCm: Math.max(0, Number(event.target.value) || 0) })}
                  />
                </label>
              ) : <span />}
              {element && element.secondsPerKg > 0 ? (
                <label className="space-y-0.5">
                  <span className="text-slate-400">{t('Weight')} kg</span>
                  <input
                    className={inputClass} type="number" min="0" step="0.5" value={step.weightKg ?? 0}
                    onChange={(event) => patch(index, { weightKg: Math.max(0, Number(event.target.value) || 0) })}
                  />
                </label>
              ) : <span />}
              {element && element.modifiers.precision ? (
                <label className="space-y-0.5">
                  <span className="text-slate-400">{t('Precision')}</span>
                  <select className={inputClass} value={step.precision ?? 'loose'} onChange={(event) => patch(index, { precision: event.target.value as Precision })}>
                    <option value="loose">{t('loose')}</option>
                    <option value="tight">{t('tight')}</option>
                    <option value="exact">{t('exact')}</option>
                  </select>
                </label>
              ) : <span />}
              {element && element.modifiers.control ? (
                <label className="space-y-0.5">
                  <span className="text-slate-400">{t('Control')}</span>
                  <select className={inputClass} value={step.control ?? 'free'} onChange={(event) => patch(index, { control: event.target.value as Control })}>
                    <option value="free">{t('free')}</option>
                    <option value="guided">{t('guided')}</option>
                  </select>
                </label>
              ) : <span />}
              <button type="button" className={ghostButtonClass} onClick={() => setSteps((current) => current.filter((_, position) => position !== index))}>
                {t('Remove this motion')}
              </button>
            </div>
          );
        })}
        <button
          type="button" className={ghostButtonClass}
          onClick={() => setSteps((current) => [...current, { elementId: 'position', count: 1, precision: 'tight' }])}
        >{t('Add a motion')}</button>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-right text-[11px]">
          <thead className="text-slate-400">
            <tr>
              <th className="py-1">{t('Motion')}</th>
              <th>{t('Times')}</th>
              <th>{t('Per motion')}</th>
              <th>{t('Total')}</th>
              <th>{t('Where it comes from')}</th>
            </tr>
          </thead>
          <tbody>
            {composition.steps.map((step, index) => (
              <tr key={`${step.elementId}-${index}`} className="border-t border-slate-800">
                <td className="py-1">{step.labelAr}</td>
                <td>{formatNumber(step.count, 0)}</td>
                <td>{formatNumber(step.seconds, 2)} {t('s')}</td>
                <td>{formatNumber(step.totalSeconds, 2)} {t('s')}</td>
                <td className={step.calibrated ? 'text-emerald-400' : 'text-amber-400'}>
                  {step.calibrated ? t('calibrated from your study') : t('reference value')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid gap-2 sm:grid-cols-4">
        {[
          { label: t('Normal time'), value: `${formatNumber(composition.normalSeconds, 2)} ${t('s')}` },
          { label: t('Standard time'), value: `${formatNumber(composition.standardSeconds, 2)} ${t('s')}` },
          { label: t('In TMU'), value: formatNumber(composition.tmu, 0) },
          { label: t('Motions from your studies'), value: `${formatNumber(composition.calibrated.length, 0)} / ${formatNumber(composition.steps.length, 0)}` },
        ].map((card) => (
          <div key={card.label} className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="text-[10px] text-slate-400">{card.label}</div>
            <div className="text-base font-bold tabular-nums text-cyan-200">{card.value}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button" className={buttonClass}
          onClick={() => onAddElements([{
            name: name.trim() || t('Operation from motions'),
            standardSeconds: composition.standardSeconds,
            allowance,
            classification: 'VA',
            notes: composition.steps.map((step) => `${step.labelAr} ×${step.count}`).join(' ← '),
            motions: steps,
          }])}
        >{t('Add the operation to the study')}</button>
        <button
          type="button" className={ghostButtonClass}
          onClick={() => onAddElements(steps.map((step) => {
            const element = library.find((entry) => entry.id === step.elementId);
            const one = composeOperation({ steps: [step], library, allowancePercent: allowance });
            return {
              name: `${element?.labelAr ?? step.elementId}${step.count > 1 ? ` ×${step.count}` : ''}`,
              standardSeconds: one.standardSeconds,
              allowance,
              classification: 'VA' as const,
              notes: t('One motion, timed on its own'),
              motions: [step],
            };
          }))}
        >{t('Add each motion on its own')}</button>
        <span className="text-slate-400">
          {t('One element per motion lets the study time each motion separately, and each motion is then corrected on its own.')}
        </span>
      </div>

      <div className="space-y-1.5">
        <div className="font-semibold text-slate-300">{t('Measured against the reference')}</div>
        {measuredRows.length === 0 ? (
          <p className="text-slate-400">{t('No element in this study was built from motions yet. Add one above and time it, and it will show here.')}</p>
        ) : measuredRows.map(({ element, motions, predicted, measured, mode }) => (
          <div key={element.id} className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-semibold text-slate-200">{element.name}</div>
                <div className="text-[11px] text-slate-400">
                  {t('Reference')} {formatNumber(predicted, 2)} {t('s')} · {t('Measured')}{' '}
                  {measured === null ? '—' : `${formatNumber(measured, 2)} ${t('s')}`} · {t('Cycles')} {formatNumber(element.cycles.length, 0)}
                </div>
              </div>
              <button
                type="button" className={ghostButtonClass} disabled={measured === null}
                onClick={() => applyMeasurement(element)}
              >{t('Use this measurement')}</button>
            </div>
            <div className={mode === 'per-motion' ? 'text-[11px] text-emerald-400' : 'text-[11px] text-amber-400'}>
              {mode === 'per-motion'
                ? t('Calibrating each motion on its own, from its own measured time')
                : t('Calibrating the whole operation by one ratio, because the motions were not timed separately')}
            </div>
            {mode === 'per-motion' && motions.length > 1 && (
              <div className="text-[10px] text-slate-400">
                {motions.map((step, index) => {
                  const motion = library.find((entry) => entry.id === step.elementId);
                  const own = median(step.cycles ?? []);
                  return (
                    <div key={`${step.elementId}-${index}`}>
                      {motion?.labelAr ?? step.elementId}: {t('Reference')} {formatNumber(motion ? motionSeconds(motion, step).seconds : 0, 2)} {t('s')}
                      {' · '}{t('Measured')} {own === null ? '—' : `${formatNumber(own, 2)} ${t('s')}`}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ))}
        <p className="text-[10px] text-slate-500">
          {t('A study that timed the whole operation corrects every motion in it by the same ratio, because it did not time the motions separately.')}
        </p>
      </div>

      <div className="space-y-1.5">
        <div className="font-semibold text-slate-300">{t('The library')}</div>
        <div className="overflow-x-auto">
          <table className="w-full text-right text-[11px]">
            <thead className="text-slate-400">
              <tr>
                <th className="py-1">{t('Motion')}</th>
                <th>{t('Base')} (s)</th>
                <th>{t('Per cm')} (s)</th>
                <th>{t('Per kg')} (s)</th>
                <th>{t('Where it comes from')}</th>
                <th>{t('Correction')}</th>
              </tr>
            </thead>
            <tbody>
              {library.map((motion) => (
                <tr key={motion.id} className="border-t border-slate-800">
                  <td className="py-1">{motion.labelAr}</td>
                  <td>{formatNumber(motion.baseSeconds, 3)}</td>
                  <td>{motion.secondsPerCm > 0 ? formatNumber(motion.secondsPerCm, 4) : '—'}</td>
                  <td>{motion.secondsPerKg > 0 ? formatNumber(motion.secondsPerKg, 3) : '—'}</td>
                  <td className="text-slate-400">
                    {motion.dod ? (
                      <span title={`${motion.dod.descriptionAr} · ${motion.dod.unitAr}`}>
                        {t('DoD 5010.15.1-M element')}: {motion.dod.code} · {formatNumber(motion.dod.tmu, 0)} TMU = {formatNumber(motion.dod.tmu * TMU_TO_SECONDS, 2)} {t('s')}
                      </span>
                    ) : motion.source === 'assumption' ? t('starting assumption') : t('assumption from a physical relationship')}
                  </td>
                  <td className={motion.calibrated ? 'text-emerald-400' : 'text-slate-500'}>
                    {motion.calibrated
                      ? `×${formatNumber(motion.factor, 2)} (${formatNumber(motion.samples, 0)} ${t('cycles')})`
                      : t('reference')}
                    {motion.calibrated && (
                      <button type="button" className="ms-2 underline" onClick={() => resetElement(motion.id)}>{t('reset')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-[10px] text-slate-500">
          {t('Precision adds')} {formatNumber(PRECISION_SECONDS.tight, 2)} / {formatNumber(PRECISION_SECONDS.exact, 2)} {t('s, and guiding adds')} 0.15 {t('s')}.
        </p>
        <p className="text-[10px] text-slate-500">
          {t('DoD 5010.15.1-M, Standardization of Work Measurement, Basic Volume (1977), is a US Government work in the public domain, so its element times are quoted here as published. Where no free published element covers a motion, the number is a physical-relationship assumption and says so.')}
        </p>
      </div>
    </section>
  );
}

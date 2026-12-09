/**
 * LEANZR FlowLab - Operating Parameters & Takt Time Calculator Modal
 */

import React, { useEffect, useId, useState } from 'react';
import { FactoryCalendar, OperatingParameters, ShiftPlanEntry } from '../types/flowlab.ts';
import { calculateAvailableTime, calculateTaktTime, calculateTargetCycleTime } from '../utils/engineering-math.ts';
import { Check, Calculator } from 'lucide-react';
import { Modal } from './Modal.tsx';
import { validateOperatingParameters } from '../utils/project-validation.ts';
import { useI18n } from '../i18n/index.tsx';
import { recordedShifts, weekdayName } from '../utils/shifts.ts';

const uid = () => (globalThis.crypto?.randomUUID?.() ?? `shift-${Date.now()}-${Math.random().toString(36).slice(2)}`);

interface OperatingParamsModalProps {
  isOpen: boolean;
  onClose: () => void;
  params: OperatingParameters;
  onSaveParams: (params: OperatingParameters) => boolean | void;
  saveError?: string | null;
  /** The plant's recorded shift plan. Absent means it is not recorded. */
  shiftPlan?: ShiftPlanEntry[];
  /** The days the plant runs. Absent means it is not recorded. */
  calendar?: FactoryCalendar;
  /** Saves the shift plan and calendar beside the parameters. */
  onSaveShifts?: (plan: ShiftPlanEntry[], calendar: FactoryCalendar | undefined) => boolean | void;
}

export const OperatingParamsModal: React.FC<OperatingParamsModalProps> = ({
  isOpen,
  onClose,
  params,
  onSaveParams,
  saveError,
  shiftPlan = [],
  calendar,
  onSaveShifts,
}) => {
  const { t, formatNumber, locale } = useI18n();
  const [formData, setFormData] = useState<OperatingParameters>({ ...params });
  const [shifts, setShifts] = useState<ShiftPlanEntry[]>(shiftPlan);
  const [workingDays, setWorkingDays] = useState<number[]>(calendar?.workingDays ?? []);
  const [holidays, setHolidays] = useState<string>((calendar?.holidays ?? []).join(', '));
  const [errors, setErrors] = useState<string[]>([]);
  const [submissionFailed, setSubmissionFailed] = useState(false);
  const fieldId = useId();

  useEffect(() => {
    if (!isOpen) return;
    setFormData({ ...params });
    setShifts(shiftPlan);
    setWorkingDays(calendar?.workingDays ?? []);
    setHolidays((calendar?.holidays ?? []).join(', '));
    setErrors([]);
    setSubmissionFailed(false);
  }, [params, shiftPlan, calendar, isOpen]);

  if (!isOpen) return null;

  // Live preview calculations
  const draftIssues = validateOperatingParameters(formData);
  const availableTime = draftIssues.length ? null : calculateAvailableTime(formData);
  const taktTime = draftIssues.length ? null : calculateTaktTime(formData);
  const targetCT = taktTime === null ? null : calculateTargetCycleTime(formData, taktTime);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrors([]);
    setSubmissionFailed(false);
    if (draftIssues.length) {
      setErrors(draftIssues.map((issue) => issue.message));
      return;
    }
    // A recorded shift plan becomes the day's available time, so the shift count follows it and
    // the typed hours stop being the source of truth. With no plan recorded nothing changes.
    const recorded = recordedShifts(shifts);
    const lengths = recorded.length ? recorded.map((shift) => shift.lengthMinutes) : undefined;
    const nextParams: OperatingParameters = {
      ...formData,
      shiftLengthsMinutes: lengths,
      shiftsPerDay: lengths ? lengths.length : formData.shiftsPerDay,
    };
    if (onSaveParams(nextParams) === false) {
      setSubmissionFailed(true);
      return;
    }
    if (onSaveShifts) {
      const cleanDays = [...new Set(workingDays)].sort((a, b) => a - b);
      const cleanHolidays = holidays.split(',').map((entry) => entry.trim()).filter((entry) => /^\d{4}-\d{2}-\d{2}$/.test(entry));
      const nextCalendar: FactoryCalendar | undefined = cleanDays.length
        ? { workingDays: cleanDays, holidays: cleanHolidays }
        : undefined;
      if (onSaveShifts(recorded, nextCalendar) === false) {
        setSubmissionFailed(true);
        return;
      }
    }
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t('Line Operating Parameters & Takt Time Settings')} className="max-w-lg">
        {/* Form Body */}
        <form onSubmit={handleSubmit} onChangeCapture={() => { setSubmissionFailed(false); setErrors([]); }} className="p-5 space-y-4 overflow-y-auto">
          {submissionFailed && (
            <div role="alert" className="rounded-lg border border-rose-700 bg-rose-950/50 p-3 text-xs text-rose-200">
              <p className="font-semibold">{t('Parameters were not saved.')}</p>
              <p>{saveError || 'The active project is unchanged. Your draft remains here; correct the problem and try saving again.'}</p>
            </div>
          )}
          {errors.length > 0 && (
            <div role="alert" className="rounded-lg border border-rose-700 bg-rose-950/50 p-3 text-xs text-rose-200">
              <p className="font-semibold">{t('Parameters were not saved. Correct these issues:')}</p>
              <ul className="mt-1 list-disc pl-4">{errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${fieldId}-demand`} className="text-xs font-medium text-slate-300 block mb-1">{t('Customer Demand (Units)')}</label>
              <input
                id={`${fieldId}-demand`}
                type="number"
                min="0"
                step="any"
                value={Number.isNaN(formData.demandUnitsPerPeriod) ? '' : formData.demandUnitsPerPeriod}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    demandUnitsPerPeriod: e.target.valueAsNumber,
                  })
                }
                required
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
            </div>

            <div>
              <label htmlFor={`${fieldId}-period`} className="text-xs font-medium text-slate-300 block mb-1">{t('Demand Period (Days)')}</label>
              <input
                id={`${fieldId}-period`}
                type="number"
                min="0"
                step="any"
                value={Number.isNaN(formData.demandPeriodDays) ? '' : formData.demandPeriodDays}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    demandPeriodDays: e.target.valueAsNumber,
                  })
                }
                required
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${fieldId}-shifts`} className="text-xs font-medium text-slate-300 block mb-1">{t('Shifts per Day')}</label>
              <select
                id={`${fieldId}-shifts`}
                value={formData.shiftsPerDay}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    shiftsPerDay: Number(e.target.value),
                  })
                }
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-cyan-400"
              >
                <option value={1}>1 Shift (Single)</option>
                <option value={2}>2 Shifts (Double)</option>
                <option value={3}>3 Shifts (Continuous 24h)</option>
                {![1, 2, 3].includes(formData.shiftsPerDay) && <option value={formData.shiftsPerDay}>{formData.shiftsPerDay} Shifts (Current schedule)</option>}
              </select>
            </div>

            <div>
              <label htmlFor={`${fieldId}-hours`} className="text-xs font-medium text-slate-300 block mb-1">{t('Gross Hours per Shift')}</label>
              <input
                id={`${fieldId}-hours`}
                type="number"
                step="any"
                min="0"
                max="24"
                value={Number.isNaN(formData.hoursPerShift) ? '' : formData.hoursPerShift}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    hoursPerShift: e.target.valueAsNumber,
                  })
                }
                required
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor={`${fieldId}-downtime`} className="text-xs font-medium text-slate-300 block mb-1">{t('Planned Downtime / Shift (min)')}</label>
              <input
                id={`${fieldId}-downtime`}
                type="number"
                min="0"
                step="any"
                value={Number.isNaN(formData.plannedDowntimeMinutesPerShift) ? '' : formData.plannedDowntimeMinutesPerShift}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    plannedDowntimeMinutesPerShift: e.target.valueAsNumber,
                  })
                }
                placeholder={t('Lunch, breaks, 5S')}
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
              <span className="text-[10px] text-slate-500 mt-0.5 block">{t('e.g. 2x 15m breaks + 10m 5S = 40 min')}</span>
            </div>

            <div>
              <label htmlFor={`${fieldId}-buffer`} className="text-xs font-medium text-slate-300 block mb-1">{t('Target Safety Buffer (%)')}</label>
              <input
                id={`${fieldId}-buffer`}
                type="number"
                min="0"
                max="100"
                step="any"
                value={Number.isNaN(formData.targetBufferPercent) ? '' : formData.targetBufferPercent}
                onChange={(e) =>
                  setFormData({
                    ...formData,
                    targetBufferPercent: e.target.valueAsNumber,
                  })
                }
                className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs font-mono text-white focus:outline-none focus:border-cyan-400"
              />
              <span className="text-[10px] text-slate-500 mt-0.5 block">{t('Reduces Target CT below Takt (e.g. 10%)')}</span>
            </div>
          </div>

          {/* Shifts and the working week */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-200">{t('Shifts')}</span>
              <button
                type="button"
                className="text-xs text-cyan-300 underline"
                onClick={() => setShifts([...shifts, { id: uid(), name: t('Shift'), startMinute: 8 * 60, lengthMinutes: 480 }])}
              >{t('Add shift')}</button>
            </div>
            <p className="mt-0.5 text-[10px] text-slate-500">
              {t('A recorded shift plan sets the day\'s available time, shift by shift, each one losing its own planned downtime. With no plan the hours and shift count above stand.')}
            </p>
            {shifts.length === 0 && <p className="mt-1 text-[11px] text-amber-300">{t('No shift plan recorded yet.')}</p>}
            {shifts.map((shift, index) => (
              <div key={shift.id} className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-xs">
                  <span className="block text-[10px] text-slate-400">{t('Shift name')}</span>
                  <input
                    className="w-28 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-white"
                    value={shift.name}
                    onChange={(event) => setShifts(shifts.map((entry, at) => (at === index ? { ...entry, name: event.target.value } : entry)))}
                  />
                </label>
                <label className="text-xs">
                  <span className="block text-[10px] text-slate-400">{t('Starts at (minute)')}</span>
                  <input
                    type="number" min={0} max={1439} step={1}
                    className="w-24 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-mono text-white"
                    value={shift.startMinute}
                    onChange={(event) => setShifts(shifts.map((entry, at) => (at === index ? { ...entry, startMinute: event.target.valueAsNumber } : entry)))}
                  />
                </label>
                <label className="text-xs">
                  <span className="block text-[10px] text-slate-400">{t('Length (min)')}</span>
                  <input
                    type="number" min={1} step={1}
                    className="w-24 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-mono text-white"
                    value={shift.lengthMinutes}
                    onChange={(event) => setShifts(shifts.map((entry, at) => (at === index ? { ...entry, lengthMinutes: event.target.valueAsNumber } : entry)))}
                  />
                </label>
                <button type="button" className="pb-1 text-xs text-rose-300 underline" onClick={() => setShifts(shifts.filter((_, at) => at !== index))}>
                  {t('Delete')}
                </button>
              </div>
            ))}
            {shifts.length > 0 && (
              <p className="mt-2 text-[10px] text-slate-400">
                {t('{count} shifts, {minutes} minutes scheduled a day before downtime.', {
                  count: formatNumber(recordedShifts(shifts).length, 0),
                  minutes: formatNumber(recordedShifts(shifts).reduce((total, shift) => total + shift.lengthMinutes, 0), 0),
                })}
              </p>
            )}
            <div className="mt-3 border-t border-slate-800 pt-2">
              <span className="text-xs font-semibold text-slate-200">{t('Working days')}</span>
              <p className="mt-0.5 text-[10px] text-slate-500">
                {t('The weekdays the plant runs. A recorded calendar replaces the working-days figure in money settings for the month.')}
              </p>
              <div className="mt-1 flex flex-wrap gap-2">
                {[0, 1, 2, 3, 4, 5, 6].map((day) => (
                  <label key={day} className="flex items-center gap-1 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={workingDays.includes(day)}
                      onChange={(event) => setWorkingDays(event.target.checked
                        ? [...workingDays, day]
                        : workingDays.filter((entry) => entry !== day))}
                    />
                    {weekdayName(day, locale)}
                  </label>
                ))}
              </div>
              <label className="mt-2 block text-xs">
                <span className="block text-[10px] text-slate-400">{t('Holidays (YYYY-MM-DD, comma separated)')}</span>
                <input
                  className="mt-0.5 w-full rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-mono text-white"
                  value={holidays}
                  placeholder="2026-01-07, 2026-04-25"
                  onChange={(event) => setHolidays(event.target.value)}
                />
              </label>
            </div>
          </div>

          {/* Live Dynamic Calculation Box */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3.5 mt-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300 mb-2">
              <Calculator className="w-3.5 h-3.5 text-cyan-400" />{t('Live Industrial Engineering Calculation')}</div>
            <div className="grid grid-cols-3 gap-2 text-xs font-mono">
              <div className="p-2 bg-slate-900 rounded border border-slate-800/80">
                <span className="text-[10px] text-slate-400 block">{t('Available Time / Period')}</span>
                <span className="text-white font-bold">{availableTime === null ? '—' : `${availableTime.toLocaleString()}s`}</span>
                <span className="text-[10px] text-slate-500 block">{availableTime === null ? t('Enter valid parameters') : `${(availableTime / 3600).toFixed(1)} ${t('hrs')}`}</span>
              </div>
              <div className="p-2 bg-slate-900 rounded border border-slate-800/80">
                <span className="text-[10px] text-cyan-400 block font-semibold">{t('Customer Takt')}</span>
                <span className="text-cyan-300 text-sm font-bold">{taktTime === null ? '—' : `${taktTime.toFixed(1)}s`}</span>
                <span className="text-[10px] text-slate-500 block">{taktTime === null ? 'Enter valid parameters' : `${(taktTime / 60).toFixed(2)} ${t('min')}`}</span>
              </div>
              <div className="p-2 bg-slate-900 rounded border border-slate-800/80">
                <span className="text-[10px] text-amber-400 block font-semibold">{t('Target Cycle Time')}</span>
                <span className="text-amber-300 text-sm font-bold">{targetCT === null ? '—' : `${targetCT.toFixed(1)}s`}</span>
                <span className="text-[10px] text-slate-500 block">-{formData.targetBufferPercent}% buffer</span>
              </div>
            </div>
          </div>
          <p className="text-[10px] text-slate-400">{t('Capacity uses net scheduled time before OEE losses. OEE is planning metadata; no good-output or resource-scheduling guarantee is implied.')}</p>

          {/* Actions */}
          <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs text-slate-400 hover:text-white"
            >{t('Cancel')}</button>
            <button
              type="submit"
              className="px-4 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />{t('Update Parameters')}</button>
          </div>
        </form>
    </Modal>
  );
};

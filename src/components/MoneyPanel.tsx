/** Money: what the line costs per unit now, and what a proposed balance would cost. */
import React, { useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import { CURRENCIES, currencyLabel, useI18n } from '../i18n/index.tsx';
import { Banner, Field, inputClass } from './Shell.tsx';
import { evaluateProject } from '../utils/evaluate.ts';

export function MoneyPanel({ project, readOnly, onChange }: {
  project: FlowProject;
  readOnly: boolean;
  onChange: (next: FlowProject) => void;
}) {
  const { t, formatMoney, formatNumber, locale } = useI18n();
  const money = (value: number | null, digits = 2) => formatMoney(value, digits, costing.currency);
  const costing = project.costing!;
  const [scenarioId, setScenarioId] = useState<string>(project.scenarios[0]?.id ?? '');
  const current = useMemo(() => evaluateProject(project), [project]);

  const proposed = useMemo(() => {
    const scenario = project.scenarios.find((entry) => entry.id === scenarioId);
    if (!scenario) return null;
    return evaluateProject({
      ...project, stations: scenario.stations, tasks: scenario.tasks, operatingParams: scenario.operatingParams,
    });
  }, [project, scenarioId]);

  const setCosting = (patch: Partial<typeof costing>) => onChange({ ...project, costing: { ...costing, ...patch } });

  const rows: { label: string; current: number | null; proposed: number | null; money: boolean }[] = [
    { label: t('Operators'), current: current.metrics.actualOperatorsCount, proposed: proposed?.metrics.actualOperatorsCount ?? null, money: false },
    { label: t('Labour cost per unit'), current: current.cost.labourCostPerUnit, proposed: proposed?.cost.labourCostPerUnit ?? null, money: true },
    { label: t('Cost per unit'), current: current.cost.totalCostPerUnit, proposed: proposed?.cost.totalCostPerUnit ?? null, money: true },
    { label: t('Labour cost per period'), current: current.cost.labourCostPerPeriod, proposed: proposed?.cost.labourCostPerPeriod ?? null, money: true },
    { label: t('Monthly labour cost'), current: current.cost.monthlyLabourCost, proposed: proposed?.cost.monthlyLabourCost ?? null, money: true },
    { label: t('Cost of one line minute'), current: current.cost.costPerLineMinute, proposed: proposed?.cost.costPerLineMinute ?? null, money: true },
  ];

  return (
    <div className="space-y-5">
      <section className="grid gap-3 sm:grid-cols-3">
        <Field label={t('Currency')}>
          <select className={inputClass} disabled={readOnly} value={costing.currency}
            onChange={(event) => setCosting({ currency: event.target.value })}>
            {CURRENCIES.map((code) => (
              <option key={code} value={code}>{currencyLabel(code, locale)} ({code})</option>
            ))}
          </select>
        </Field>
        <Field label={t('Labour rate')} hint={`${currencyLabel(costing.currency, locale)} ${t('per operator hour')}`}>
          <input className={inputClass} type="number" min="0" step="0.5" disabled={readOnly}
            value={costing.labourRatePerHour}
            onChange={(event) => setCosting({ labourRatePerHour: Number(event.target.value) || 0 })} />
        </Field>
        <Field label={t('Overhead')} hint={t('percent of labour')}>
          <input className={inputClass} type="number" min="0" step="1" disabled={readOnly}
            value={costing.overheadPercent}
            onChange={(event) => setCosting({ overheadPercent: Number(event.target.value) || 0 })} />
        </Field>
        <Field
          label={t('Selling price per piece')}
          hint={costing.priceIsDefault
            ? t('{price} {currency} is a default assumption, not a price you gave. Type your own and the assumption label goes away.', {
              price: formatNumber(costing.pricePerUnit ?? 0, 0),
              currency: currencyLabel(costing.currency, locale),
            })
            : `${currencyLabel(costing.currency, locale)} ${t('what one piece sells for')}`}
        >
          <input className={inputClass} type="number" min="0" step="0.5" disabled={readOnly}
            value={costing.pricePerUnit ?? 0}
            onChange={(event) => setCosting({ pricePerUnit: Number(event.target.value) || 0, priceIsDefault: false })} />
          {costing.priceIsDefault && (
            <span className="mt-1 block rounded-lg border border-amber-600/50 bg-amber-950/40 px-2 py-1 text-xs text-amber-200" role="status">
              {t('Assumed price, not a recorded one')}
            </span>
          )}
        </Field>
        <Field label={t('Material')} hint={`${currencyLabel(costing.currency, locale)} ${t('per unit')}`}>
          <input className={inputClass} type="number" min="0" step="0.5" disabled={readOnly}
            value={costing.materialPerUnit}
            onChange={(event) => setCosting({ materialPerUnit: Number(event.target.value) || 0 })} />
        </Field>
        <Field label={t('Paid hours per shift')}>
          <input className={inputClass} type="number" min="0" step="0.5" disabled={readOnly}
            value={costing.paidHoursPerShift}
            onChange={(event) => setCosting({ paidHoursPerShift: Number(event.target.value) || 0 })} />
        </Field>
        <Field label={t('Shifts per day')}>
          <input className={inputClass} type="number" min="1" step="1" disabled={readOnly}
            value={costing.shiftsPerDay}
            onChange={(event) => setCosting({ shiftsPerDay: Number(event.target.value) || 1 })} />
        </Field>
        <Field label={t('Working days per month')}>
          <input className={inputClass} type="number" min="1" step="1" disabled={readOnly}
            value={costing.workingDaysPerMonth}
            onChange={(event) => setCosting({ workingDaysPerMonth: Number(event.target.value) || 26 })} />
        </Field>
      </section>

      {current.cost.flags.includes('missing_labour_rate') && <Banner tone="warn">{t('Enter the labour rate to see money figures.')}</Banner>}
      {!current.cost.valid && <Banner tone="warn">{t('This balance is not valid, so its costs are shown as diagnostic only.')}</Banner>}
      {current.cost.flags.includes('capacity_shortfall') && (
        <Banner tone="warn">
          {t('The line cannot build the full demand in the period.')}{' '}
          {t('Short of demand')}: {formatNumber(current.cost.capacityShortfallUnits ?? 0, 0)}
        </Banner>
      )}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t('Current balance')} · {t('Proposed balance')}</h2>
          <select className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs" value={scenarioId} onChange={(event) => setScenarioId(event.target.value)}>
            <option value="">{t('No proposed balance yet. Build one from the optimizer or the absence panel.')}</option>
            {project.scenarios.map((scenario) => (
              <option key={scenario.id} value={scenario.id}>{scenario.name}</option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900/70 text-xs text-slate-400">
              <tr>
                <th className="px-3 py-2 text-start" />
                <th className="px-3 py-2 text-start">{t('Current balance')}</th>
                <th className="px-3 py-2 text-start">{t('Proposed balance')}</th>
                <th className="px-3 py-2 text-start">{t('Saving per month')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const delta = row.current !== null && row.proposed !== null ? row.current - row.proposed : null;
                return (
                  <tr key={row.label} className="border-t border-slate-800">
                    <td className="px-3 py-2 text-slate-300">{row.label}</td>
                    <td className="px-3 py-2 tabular-nums">{row.money ? money(row.current) : formatNumber(row.current, 0)}</td>
                    <td className="px-3 py-2 tabular-nums">{row.money ? money(row.proposed) : formatNumber(row.proposed, 0)}</td>
                    <td className="px-3 py-2 tabular-nums">{delta === null ? '—' : row.money ? money(delta) : formatNumber(delta, 0)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500">{t('Figures use the units this line can actually build, not the demand.')}</p>
      </section>
    </div>
  );
}

/**
 * The selling price is the one money input the plant has not recorded yet. It ships seeded with a
 * default assumption, and the screen has to say so in the plant's own words until the plant edits
 * it. The moment they type their own number, the assumption label has to disappear: a default that
 * keeps claiming to be an assumption after it was replaced would be a lie on the money screen.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CostingSettings, FlowProject, LossDay, OperatingParameters, Task, Workstation } from '../types/flowlab.ts';
import { I18nProvider } from '../i18n/index.tsx';
import { MoneyPanel } from './MoneyPanel.tsx';
import { emptyProject } from '../utils/project-defaults.ts';
import { monthlyLoss } from '../utils/loss-report.ts';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 480, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 85, targetBufferPercent: 0,
};
const stations: Workstation[] = [{ id: 's1', code: 'ST-01', name: 'تجميع', operatorCount: 2 }];
const tasks: Task[] = [{
  id: 'a', code: 'OP-010', name: 'تجميع', duration: 20, category: 'VA',
  predecessors: [], assignedStationId: 's1', ergonomics: 'low',
}];

const project = (costing: Partial<CostingSettings>): FlowProject => {
  const base = emptyProject('Assumption fixture');
  return {
    ...base,
    operatingParams: params, stations, tasks,
    costing: { ...(base.costing as CostingSettings), ...costing } as CostingSettings,
  };
};

const renderMoney = (fixture: FlowProject, locale: 'ar' | 'en') => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: locale,
    children: React.createElement(MoneyPanel, { project: fixture, readOnly: false, onChange: () => {} }),
  }),
);

test('the seeded price is labelled as an assumption in Arabic, with the number it assumes', () => {
  const html = renderMoney(project({ pricePerUnit: 50, priceIsDefault: true }), 'ar');
  assert.match(html, /افتراض مبدئي/, 'the assumption is named');
  assert.match(html, /٥٠/, 'the assumed figure is shown in Arabic digits');
  assert.match(html, /سعر مفترض، مش سعر متسجل/, 'and the field itself is marked as assumed');
});

test('a price the plant typed carries no assumption label', () => {
  const html = renderMoney(project({ pricePerUnit: 62, priceIsDefault: false }), 'ar');
  assert.doesNotMatch(html, /افتراض مبدئي/);
  assert.doesNotMatch(html, /سعر مفترض/);
  assert.match(html, /value="62"/, 'the field carries the price the plant typed');
  assert.match(html, /سعر بيع القطعة الواحدة/, 'the plain hint returns');
});

test('the loss report keeps the assumption flag until the price is edited', () => {
  const day: LossDay = {
    date: '2026-12-09', shiftId: 'morning', absentNames: [], plannedUnits: 200, actualUnits: 200,
    madeUnits: 190, lostUnits: 10, unmannedUnits: 200, savedUnits: 0, overtimeMinutes: 0,
    worstStationCode: null, labourRatePerHour: 60, pricePerUnit: 0, materialPerUnit: 12,
  };
  const seeded = monthlyLoss({ ...project({ pricePerUnit: 50, priceIsDefault: true }), lossLog: { '2026-12-09#morning': day } }, '2026-12');
  assert.equal(seeded.priceIsDefault, true, 'an untouched default is still an assumption');
  const owned = monthlyLoss({ ...project({ pricePerUnit: 62, priceIsDefault: false }), lossLog: { '2026-12-09#morning': day } }, '2026-12');
  assert.equal(owned.priceIsDefault, false);
  assert.equal(owned.pricePerUnit, 62);
});

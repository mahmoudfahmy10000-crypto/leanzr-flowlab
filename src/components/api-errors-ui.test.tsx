/**
 * The studio, rendered: a failed save shows a sentence a person can act on, never a server code,
 * and the "saving is paused" line is reserved for a connection we know is down.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider, useI18n } from '../i18n/index.tsx';
import { apiErrorMessage } from '../api-errors.ts';
import { ApiRequestError } from '../api-error.ts';
import { StudioWorkspace } from '../studio/StudioWorkspace.tsx';
import { withDefaults } from '../utils/project-defaults.ts';
import type { FlowProject, OperatingParameters, Workstation } from '../types/flowlab.ts';

const params: OperatingParameters = {
  demandUnitsPerPeriod: 300, demandPeriodDays: 1, shiftsPerDay: 1, hoursPerShift: 8,
  plannedDowntimeMinutesPerShift: 0, oeeTargetPercent: 100, targetBufferPercent: 0,
};
const stations: Workstation[] = [{ id: 'st-1', code: 'ST-01', name: 'قص', operatorCount: 1 }];
const project = (): FlowProject => withDefaults({
  id: 'p1', name: 'خط', partNumber: 'P-1', plantLocation: 'المصنع', lastModified: '2026-12-09T00:00:00.000Z',
  operatingParams: params,
  stations,
  tasks: [{ id: 't-1', code: 'OP-010', name: 'قص', duration: 100, category: 'VA', predecessors: [], assignedStationId: 'st-1', ergonomics: 'moderate' }],
  models: [], scenarios: [],
});

function Studio({ problem, offline }: { problem: unknown; offline: boolean }) {
  const { t } = useI18n();
  return (
    <StudioWorkspace
      project={project()}
      revision={1}
      access="write"
      saving={false}
      saveError={apiErrorMessage(problem, t)}
      offline={offline}
      onCommit={async () => true}
      onOpenReport={() => {}}
      onOpenStudy={() => {}}
      onShowHistory={() => {}}
      onBack={() => {}}
      onSignOut={() => {}}
    />
  );
}

const render = (element: React.ReactElement, locale: 'ar' | 'en' = 'en') => renderToStaticMarkup(
  React.createElement(I18nProvider, { initialLocale: locale, children: element }),
);

test('a save that never reached the server reads as a lost connection, not a code', () => {
  const html = render(React.createElement(Studio, { problem: new ApiRequestError(0, 'network_unreachable', 'offline', null), offline: true }));
  assert.match(html, /could not be reached/);
  assert.ok(!html.includes('network_unreachable'));
});

test('the plan limit shows its sentence and its number in both languages', () => {
  const problem = new ApiRequestError(402, 'plan_line_limit', 'plan limit', { plan: 'trial', limit: 3 });
  const english = render(React.createElement(Studio, { problem, offline: false }));
  assert.match(english, /3 active lines/);
  assert.ok(!english.includes('plan_line_limit'));
  const arabic = render(React.createElement(Studio, { problem, offline: false }), 'ar');
  assert.match(arabic, /٣ خطوط شغالة/);
  assert.ok(!arabic.includes('plan_line_limit'));
});

test('a session that ended says so instead of showing the code', () => {
  const html = render(React.createElement(Studio, { problem: new ApiRequestError(401, 'not_authenticated', 'auth', null), offline: false }));
  assert.match(html, /session ended/i);
  assert.ok(!html.includes('not_authenticated'));
});

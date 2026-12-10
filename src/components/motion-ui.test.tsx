/**
 * The motion screen has to say, in Arabic, that its numbers are a reference rather than a licensed
 * table, show the composed time, and show a measured element next to it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { I18nProvider } from '../i18n/index.tsx';
import { MotionPanel } from './MotionPanel.tsx';
import { composeOperation, resolveLibrary } from '../utils/motion-library.ts';

const render = (props: Record<string, unknown> = {}) => renderToStaticMarkup(
  React.createElement(I18nProvider, {
    initialLocale: 'ar',
    children: React.createElement(MotionPanel, {
      overrides: [], onOverrides: () => {}, onAddElements: () => {}, studyElements: [], ...props,
    } as never),
  }),
);

test('the screen says the reference is a starting point and not a licensed table', () => {
  const html = render();
  assert.match(html, /مكتبة الحركات الأساسية/);
  assert.match(html, /مش جداول MTM أو MOST المرخّصة/);
  assert.match(html, /مصدر الرقم/);
  assert.match(html, /DoD 5010\.15\.1-M/, 'the walk element names the manual its number comes from');
  assert.match(html, /UBBMW001/, 'and the element code, so the number can be checked in the manual');
  assert.match(html, /افتراض بداية/);
});

test('the composed operation shows its normal time, its standard time and the same time in TMU', () => {
  const library = resolveLibrary();
  const composition = composeOperation({
    library, allowancePercent: 12,
    steps: [{ elementId: 'reach', count: 1, distanceCm: 30 }, { elementId: 'grasp', count: 1 }],
  });
  const html = render();
  assert.match(html, /الزمن العادي/);
  assert.match(html, /الزمن القياسي/);
  assert.match(html, /بوحدة TMU/);
  // The default composition on the screen is the four-motion pick and place; its numbers must appear.
  const shown = composeOperation({
    library, allowancePercent: 12,
    steps: [
      { elementId: 'reach', count: 1, distanceCm: 30 }, { elementId: 'grasp', count: 1 },
      { elementId: 'move', count: 1, distanceCm: 30 }, { elementId: 'release', count: 1 },
    ],
  });
  assert.ok(shown.normalSeconds > composition.normalSeconds);
  // The screen formats numbers for Arabic, so the TMU figure appears in Arabic-Indic digits.
  const arabicDigits = String(Math.round(shown.tmu)).replace(/[0-9]/g, (digit) => '٠١٢٣٤٥٦٧٨٩'[Number(digit)]);
  assert.ok(html.includes(arabicDigits), `the TMU figure ${shown.tmu} is on the screen`);
});

test('a measured element is shown next to the reference, and can be adopted', () => {
  const html = render({
    studyElements: [{
      id: 'e1', name: 'تجميع الغطا', rating: 100, allowance: 12, frequency: 1,
      cycles: [1.1, 1.2, 1.15], motions: [{ elementId: 'grasp', count: 1 }],
    }],
  });
  assert.match(html, /المقاس مقابل المرجع/);
  assert.match(html, /تجميع الغطا/);
  assert.match(html, /اعتمد القياس ده/);
});

test('the screen says which of the two calibrations it is doing', () => {
  const whole = render({
    studyElements: [{
      id: 'e1', name: 'تجميع الغطا', rating: 100, allowance: 12, frequency: 1,
      cycles: [1.65, 1.7], motions: [{ elementId: 'reach', count: 1, distanceCm: 30 }, { elementId: 'grasp', count: 1 }],
    }],
  });
  assert.match(whole, /بيتصحح العملية كلها بنسبة واحدة/);

  const perMotion = render({
    studyElements: [{
      id: 'e2', name: 'تمد وتقبض', rating: 100, allowance: 12, frequency: 1,
      cycles: [0.6, 0.62],
      motions: [
        { elementId: 'reach', count: 1, distanceCm: 30, cycles: [0.6, 0.61] },
        { elementId: 'grasp', count: 1, cycles: [0.2, 0.21] },
      ],
    }],
  });
  assert.match(perMotion, /بيتصحح كل حركة لوحدها من قياسها هي/);
  assert.match(perMotion, /تمد إيدك للقطعة: المرجع/, 'each motion shows its own reference and measured time');
});

test('a calibrated element says it came from his own study', () => {
  const html = render({
    overrides: [{
      elementId: 'grasp', factor: 1.2, samples: 4, measuredSeconds: 0.24,
      referenceSeconds: 0.2, updatedAt: '2026-12-10T08:00:00.000Z',
    }],
  });
  assert.match(html, /متظبطة من دراستك/);
  assert.match(html, /رجّع/);
});

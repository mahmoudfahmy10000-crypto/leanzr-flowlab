import React, { useMemo, useState } from 'react';
import { buttonClass, ghostButtonClass, inputClass } from './Shell.tsx';
import {
  MOST_PRESETS,
  calculateGeneralMove,
  calculatePreset,
  type MostPreset,
} from '../utils/most-calculator.ts';

const ACTION_OPTIONS = [0, 1, 3, 6, 10, 16];
const BODY_OPTIONS = [0, 3, 6, 10, 16];
const GAIN_OPTIONS = [0, 1, 3];
const PLACE_OPTIONS = [0, 1, 3, 6];

export function MostPanel({
  onAddElement,
}: {
  onAddElement: (payload: {
    name: string;
    standardSeconds: number;
    allowance: number;
    classification: 'VA' | 'NVAR' | 'NVA' | 'walk';
    notes: string;
  }) => void;
}) {
  const [name, setName] = useState('حركة قياسية MOST');
  const [allowance, setAllowance] = useState(12);
  const [a1, setA1] = useState(1);
  const [b1, setB1] = useState(0);
  const [g, setG] = useState(1);
  const [a2, setA2] = useState(1);
  const [b2, setB2] = useState(0);
  const [p, setP] = useState(3);
  const [a3, setA3] = useState(0);

  const calc = useMemo(
    () => calculateGeneralMove({ a1, b1, g, a2, b2, p, a3 }, allowance),
    [a1, b1, g, a2, b2, p, a3, allowance],
  );

  const addPreset = (preset: MostPreset) => {
    const res = calculatePreset(preset, allowance);
    onAddElement({
      name: preset.labelAr,
      standardSeconds: res.normalSeconds,
      allowance,
      classification: preset.classification,
      notes: `BasicMOST: ${res.notation} (${res.tmu} TMU)`,
    });
  };

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-cyan-300">حاسبة الأزمنة القياسية المسبقة (BasicMOST / MTM)</div>
          <p className="text-slate-400">لحساب الزمن القياسي والتسعير قبل بناء الخط دون الحاجة لتصوير فيديو.</p>
        </div>
        <label className="flex items-center gap-1.5 text-slate-300">
          <span>السماحية %</span>
          <input
            type="number"
            min="0"
            max="50"
            value={allowance}
            onChange={(e) => setAllowance(Math.max(0, Number(e.target.value) || 0))}
            className="w-16 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
          />
        </label>
      </div>

      <div className="space-y-1.5">
        <div className="font-semibold text-slate-300">حركات جاهزة للإضافة بضغطة زر:</div>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {MOST_PRESETS.map((preset) => {
            const res = calculatePreset(preset, allowance);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => addPreset(preset)}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-2 text-start hover:border-cyan-500/60"
              >
                <span>
                  <span className="block font-medium text-slate-100">{preset.labelAr}</span>
                  <span className="font-mono text-[10px] text-slate-400">{preset.notation}</span>
                </span>
                <span className="ms-2 shrink-0 rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-cyan-300">
                  {res.standardSeconds}s
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2 border-t border-slate-800 pt-3">
        <div className="font-semibold text-slate-300">بناء حركة عامة مخصصة (General Move: A B G A B P A)</div>
        <input
          className={inputClass}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="اسم الخطوة"
        />
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-7">
          {[
            { label: 'A1 مسافة', val: a1, set: setA1, opts: ACTION_OPTIONS },
            { label: 'B1 جسم', val: b1, set: setB1, opts: BODY_OPTIONS },
            { label: 'G التقاط', val: g, set: setG, opts: GAIN_OPTIONS },
            { label: 'A2 نقل', val: a2, set: setA2, opts: ACTION_OPTIONS },
            { label: 'B2 جسم', val: b2, set: setB2, opts: BODY_OPTIONS },
            { label: 'P تثبيت', val: p, set: setP, opts: PLACE_OPTIONS },
            { label: 'A3 رجوع', val: a3, set: setA3, opts: ACTION_OPTIONS },
          ].map((item) => (
            <label key={item.label} className="space-y-1">
              <span className="block text-[10px] text-slate-400">{item.label}</span>
              <select
                className={inputClass}
                value={item.val}
                onChange={(e) => item.set(Number(e.target.value))}
              >
                {item.opts.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-950 p-2.5">
          <div className="space-x-3 space-x-reverse font-mono">
            <span className="text-slate-300">{calc.notation}</span>
            <span className="text-amber-300">{calc.tmu} TMU</span>
            <span className="text-slate-400">عادي: {calc.normalSeconds}s</span>
            <span className="font-bold text-emerald-400">قياسي: {calc.standardSeconds}s</span>
          </div>
          <button
            type="button"
            className={buttonClass}
            onClick={() => onAddElement({
              name: name.trim() || calc.notation,
              standardSeconds: calc.normalSeconds,
              allowance,
              classification: 'VA',
              notes: `BasicMOST: ${calc.notation} (${calc.tmu} TMU)`,
            })}
          >
            إضافة للدراسة
          </button>
        </div>
      </div>
    </section>
  );
}

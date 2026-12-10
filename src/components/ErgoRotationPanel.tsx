import React, { useMemo, useState } from 'react';
import type { FlowProject } from '../types/flowlab.ts';
import {
  buildErgoRotationPlan,
  scoreStationErgo,
  type StationErgoInput,
} from '../utils/ergo-balance.ts';

const ratingBadge = {
  low: 'bg-emerald-500/20 text-emerald-300',
  moderate: 'bg-amber-500/20 text-amber-300',
  high: 'bg-rose-500/20 text-rose-300',
};

export function ErgoRotationPanel({ project }: { project: FlowProject }) {
  const [inputs, setInputs] = useState<Record<string, Omit<StationErgoInput, 'stationId' | 'stationCode' | 'stationName'>>>({});

  const scored = useMemo(() => {
    return project.stations.map((st) => {
      const saved = inputs[st.id] ?? { trunk: 1, arms: 1, load: 0, repetition: 0 };
      return scoreStationErgo({
        stationId: st.id,
        stationCode: st.code,
        stationName: st.name,
        ...saved,
      });
    });
  }, [inputs, project.stations]);

  const rotation = useMemo(() => buildErgoRotationPlan(scored), [scored]);

  const setField = (
    stationId: string,
    field: 'trunk' | 'arms' | 'load' | 'repetition',
    value: number,
  ) => {
    setInputs((prev) => ({
      ...prev,
      [stationId]: {
        trunk: prev[stationId]?.trunk ?? 1,
        arms: prev[stationId]?.arms ?? 1,
        load: prev[stationId]?.load ?? 0,
        repetition: prev[stationId]?.repetition ?? 0,
        [field]: value,
      },
    }));
  };

  if (project.stations.length === 0) return null;

  return (
    <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-xs">
      <div>
        <h3 className="text-sm font-semibold text-cyan-300">
          تقييم الإرجونوميكس (REBA السريع) وجدول تدوير العمال كل ساعتين (Ergo Balance)
        </h3>
        <p className="text-slate-400">
          قيّم إجهاد كل محطة ليقترح النظام تلقائياً جدول تدوير يحمي العمال من الإجهاد المتتالي.
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-start">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="py-1.5 text-start">المحطة</th>
              <th className="py-1.5 text-start">الجذع (1–4)</th>
              <th className="py-1.5 text-start">الذراعين (1–3)</th>
              <th className="py-1.5 text-start">الحمل (0–3)</th>
              <th className="py-1.5 text-start">التكرار (0–2)</th>
              <th className="py-1.5 text-start">الدرجة</th>
              <th className="py-1.5 text-start">التوصية</th>
            </tr>
          </thead>
          <tbody>
            {scored.map((st) => {
              const cur = inputs[st.stationId] ?? { trunk: 1, arms: 1, load: 0, repetition: 0 };
              return (
                <tr key={st.stationId} className="border-b border-slate-800/60">
                  <td className="py-1.5 font-medium text-slate-200">{st.stationCode} · {st.stationName}</td>
                  <td className="py-1.5">
                    <select className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-100" value={cur.trunk} onChange={(e) => setField(st.stationId, 'trunk', Number(e.target.value))}>
                      <option value={1}>1 مستقيم</option>
                      <option value={2}>2 انحناء خفيف</option>
                      <option value={3}>3 انحناء شديد</option>
                      <option value={4}>4 انحناء + التواء</option>
                    </select>
                  </td>
                  <td className="py-1.5">
                    <select className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-100" value={cur.arms} onChange={(e) => setField(st.stationId, 'arms', Number(e.target.value))}>
                      <option value={1}>1 طبيعي</option>
                      <option value={2}>2 مرفوع</option>
                      <option value={3}>3 فوق الكتف</option>
                    </select>
                  </td>
                  <td className="py-1.5">
                    <select className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-100" value={cur.load} onChange={(e) => setField(st.stationId, 'load', Number(e.target.value))}>
                      <option value={0}>0 أقل من 5 كجم</option>
                      <option value={1}>1 (5–10 كجم)</option>
                      <option value={2}>2 أكثر من 10 كجم</option>
                      <option value={3}>3 صدمة/دفع شديد</option>
                    </select>
                  </td>
                  <td className="py-1.5">
                    <select className="rounded bg-slate-900 px-1.5 py-0.5 text-slate-100" value={cur.repetition} onChange={(e) => setField(st.stationId, 'repetition', Number(e.target.value))}>
                      <option value={0}>0 عادي</option>
                      <option value={1}>1 سريع</option>
                      <option value={2}>2 ثابت + سريع</option>
                    </select>
                  </td>
                  <td className="py-1.5">
                    <span className={`rounded px-2 py-0.5 font-mono font-bold ${ratingBadge[st.rating]}`}>
                      {st.score}/15
                    </span>
                  </td>
                  <td className="py-1.5 text-slate-300">{st.actionLevelAr}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className={`rounded-lg border p-2.5 ${rotation.balanced ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200' : 'border-amber-500/30 bg-amber-500/10 text-amber-200'}`}>
        {rotation.summaryAr}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-start">
          <thead>
            <tr className="border-b border-slate-800 text-slate-400">
              <th className="py-1 text-start">فترة الوردية</th>
              {rotation.slots[0]?.assignments.map((a) => (
                <th key={a.operatorLabel} className="py-1 text-start">{a.operatorLabel}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rotation.slots.map((slot) => (
              <tr key={slot.slotIndex} className="border-b border-slate-800/60">
                <td className="py-1.5 text-slate-300">{slot.windowLabel}</td>
                {slot.assignments.map((a) => (
                  <td key={a.operatorLabel} className="py-1.5">
                    <span className={`rounded px-1.5 py-0.5 font-mono ${ratingBadge[a.rating]}`}>
                      {a.stationCode}
                    </span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

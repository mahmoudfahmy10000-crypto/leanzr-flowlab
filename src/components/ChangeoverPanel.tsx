/**
 * Zero-Teardown Changeover Panel (التحول السلس بين الموديلات بأقل خسارة):
 * Interactive simulator for switching between models (e.g. Top Load 40 ops -> Front Load 50 or 20 ops)
 * without tearing down the assembly line.
 */
import React, { useMemo } from 'react';
import type { ChangeoverSettings, ChangeoverSmedStation, FlowProject } from '../types/flowlab.ts';
import { buildChangeoverPlan } from '../utils/changeover-engine.ts';
import { defaultChangeover, pruneChangeover } from '../utils/changeover-settings.ts';
import { Banner, Field, inputClass } from './Shell.tsx';
import { useI18n } from '../i18n/index.tsx';

export function ChangeoverPanel({
  project,
  taktSeconds,
  lineCycleSeconds,
  readOnly = false,
  onChange,
}: {
  project: FlowProject;
  taktSeconds: number;
  /** The line's own bottleneck cycle, so a stop is charged at the rate the line really runs. */
  lineCycleSeconds?: number;
  readOnly?: boolean;
  onChange: (next: FlowProject, note?: string) => void;
}) {
  const { formatNumber } = useI18n();
  // The settings live on the project, so they come back when the line is reopened. A project
  // saved before this field existed falls back to what its own stations imply, and nothing is
  // written until the engineer touches something.
  const settings = project.changeover ?? defaultChangeover(project);
  const { fromModelName, toModelName, fromOperators, toOperators, breakStartsAtMinute, pitCrewLeadStations } = settings;
  const breakDurationMinutes = settings.breakDurationMinutes ?? 15;

  const patch = (next: Partial<ChangeoverSettings>) => {
    if (readOnly) return;
    onChange({ ...project, changeover: pruneChangeover({ ...settings, ...next }, project) }, 'Changeover settings');
  };

  const smedMap = useMemo(
    () => Object.fromEntries(settings.smedStations.map((entry) => [entry.stationId, entry])) as Record<string, ChangeoverSmedStation>,
    [settings.smedStations],
  );

  const toggleSmed = (stationId: string) => {
    const exists = settings.smedStations.some((entry) => entry.stationId === stationId);
    patch({
      smedStations: exists
        ? settings.smedStations.filter((entry) => entry.stationId !== stationId)
        : [...settings.smedStations, { stationId, internalSetupSec: 120, externalSetupSec: 240, fixtureNote: 'تبديل عدة/خامات' }],
    });
  };

  const patchSmed = (stationId: string, next: Partial<ChangeoverSmedStation>) => {
    const exists = settings.smedStations.some((entry) => entry.stationId === stationId);
    patch({
      smedStations: exists
        ? settings.smedStations.map((entry) => (entry.stationId === stationId ? { ...entry, ...next } : entry))
        : [...settings.smedStations, { stationId, internalSetupSec: 120, externalSetupSec: 240, ...next }],
    });
  };

  const plan = useMemo(
    () => buildChangeoverPlan({
      fromModelName,
      toModelName,
      stations: project.stations,
      taktSeconds,
      lineCycleSeconds,
      fromOperators,
      toOperators,
      smedStations: settings.smedStations,
      breakStartsAtMinute,
      breakDurationMinutes,
      unitValue: project.costing?.pricePerUnit,
      pitCrewLeadStations,
    }),
    [fromModelName, toModelName, project.stations, taktSeconds, lineCycleSeconds, fromOperators, toOperators, settings.smedStations, breakStartsAtMinute, breakDurationMinutes, project.costing?.pricePerUnit, pitCrewLeadStations],
  );

  const currency = project.costing?.currency ?? 'EGP';

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-4">
        <div>
          <h2 className="text-base font-semibold">محرك التحول السلس بين الموديلات (Zero-Teardown Changeover)</h2>
          <p className="text-xs text-slate-400">
            اقلب من موديل لموديل (مثلاً من 40 عامل إلى 20 أو 50 عامل) بدون ما تهد الخط، مع مقارنة فورية بين التفريغ الكامل والموجة المتدحرجة وضبط التوقيت على البريك.
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
          <Field label="الموديل الحالي (من)">
            <input className={inputClass} value={fromModelName} disabled={readOnly} onChange={(e) => patch({ fromModelName: e.target.value })} />
          </Field>
          <Field label="الموديل الجديد (إلى)">
            <input className={inputClass} value={toModelName} disabled={readOnly} onChange={(e) => patch({ toModelName: e.target.value })} />
          </Field>
          <Field label="عدد العمال الحالي">
            <input type="number" min={1} className={inputClass} value={fromOperators} disabled={readOnly} onChange={(e) => patch({ fromOperators: Math.max(1, Number(e.target.value) || 1) })} />
          </Field>
          <Field label="عدد العمال المطلوب">
            <input type="number" min={1} className={inputClass} value={toOperators} disabled={readOnly} onChange={(e) => patch({ toOperators: Math.max(1, Number(e.target.value) || 1) })} />
          </Field>
          <Field label="موعد البريك (دقيقة من الوردية)">
            <input type="number" min={10} className={inputClass} value={breakStartsAtMinute} disabled={readOnly} onChange={(e) => patch({ breakStartsAtMinute: Math.max(10, Number(e.target.value) || 180) })} />
          </Field>
          <Field label="مدة البريك (دقيقة)">
            <input type="number" min={1} className={inputClass} value={breakDurationMinutes} disabled={readOnly} onChange={(e) => patch({ breakDurationMinutes: Math.max(1, Number(e.target.value) || 15) })} />
          </Field>
          <Field label="تقدّم فريق التحضير (محطات)">
            <input type="number" min={1} max={10} className={inputClass} value={pitCrewLeadStations} disabled={readOnly} onChange={(e) => patch({ pitCrewLeadStations: Math.max(1, Number(e.target.value) || 3) })} />
          </Field>
        </div>

        <div className="grid gap-3 md:grid-cols-3 text-xs">
          {plan.scenarios.map((sc) => (
            <div
              key={sc.id}
              className={`rounded-xl border p-3 space-y-2 ${
                sc.recommended ? 'border-emerald-500/60 bg-emerald-950/25' : 'border-slate-800 bg-slate-950/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-100">{sc.title}</span>
                {sc.recommended && <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] text-emerald-300">الأفضل ✓</span>}
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="rounded bg-slate-900/80 p-2">
                  <div className="text-[11px] text-slate-400">قطع ضايعة</div>
                  <div className="text-base font-bold tabular-nums text-amber-300">{formatNumber(sc.lostUnits, 0)}</div>
                </div>
                <div className="rounded bg-slate-900/80 p-2">
                  <div className="text-[11px] text-slate-400">دقائق توقف</div>
                  <div className="text-base font-bold tabular-nums text-cyan-300">{formatNumber(sc.lostMinutes, 1)} د</div>
                </div>
              </div>
              {sc.savedUnitsVsDrain > 0 && (
                <div className="text-emerald-300 font-medium">يوفّر {formatNumber(sc.savedUnitsVsDrain, 0)} قطعة مقارنة بالتفريغ الكامل</div>
              )}
              {sc.lostMoney !== null && (
                <div className="text-slate-400">تكلفة الفاقد التقديرية: {formatNumber(sc.lostMoney, 0)} {currency}</div>
              )}
              <p className="text-[11px] text-slate-400">{sc.summary}</p>
            </div>
          ))}
        </div>

        <p className="text-[11px] text-slate-400">
          {plan.lossBasis === 'line_cycle'
            ? `القطع الضايعة محسوبة على زمن دورة الخط الفعلي (${formatNumber(plan.lossBaseSeconds, 1)} ثانية) لأنه أبطأ من التاكت (${formatNumber(taktSeconds, 1)} ثانية)، مش على التاكت.`
            : `القطع الضايعة محسوبة على التاكت (${formatNumber(plan.lossBaseSeconds, 1)} ثانية)، والخط مش أبطأ منه.`}
        </p>

        {plan.recommendedLastUnitMinute !== null && (
          <Banner tone="ok">
            التوقيت الذهبي للموجة: أدخل آخر قطعة من <strong>{fromModelName}</strong> عند الدقيقة <strong>{plan.recommendedLastUnitMinute}</strong> من بداية الوردية لتصل الموجة إلى أثقل محطة تبديل (<strong>{plan.heaviestSmedStationCode ?? 'المنتصف'}</strong>) لحظة البريك مباشرة.
          </Banner>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">تحديد محطات التبديل السريع (SMED) وتقسيم مناطق الخط</h3>
            <p className="text-xs text-slate-400">
              القلب المشترك: <strong className="text-slate-200">{plan.commonCoreCount}</strong> · مناطق التمدد/الانكماش: <strong className="text-cyan-300">{plan.flexAccordionCount}</strong> · محطات SMED: <strong className="text-amber-300">{plan.smedSwapCount}</strong>
            </p>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          {project.stations.map((st) => {
            const smed = smedMap[st.id];
            return (
              <div key={st.id} className={`rounded-lg border p-2.5 space-y-2 ${smed ? 'border-amber-500/50 bg-amber-950/20' : 'border-slate-800 bg-slate-950/50'}`}>
                <label className="flex items-center justify-between gap-2 cursor-pointer">
                  <span className="font-semibold text-slate-200">{st.code} · {st.name}</span>
                  <input type="checkbox" checked={Boolean(smed)} disabled={readOnly} onChange={() => toggleSmed(st.id)} />
                </label>
                {smed && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">تبديل داخلي (ث)</span>
                      <input
                        type="number"
                        min={0}
                        className={inputClass}
                        value={smed.internalSetupSec}
                        disabled={readOnly}
                        onChange={(e) => patchSmed(st.id, { internalSetupSec: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-slate-400">تحضير خارجي (ث)</span>
                      <input
                        type="number"
                        min={0}
                        className={inputClass}
                        value={smed.externalSetupSec}
                        disabled={readOnly}
                        onChange={(e) => patchSmed(st.id, { externalSetupSec: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4 space-y-3 text-xs">
        <h3 className="text-sm font-semibold">خطة التنفيذ الدقيقة للموجة وحركة العمالة (Rolling Wave Checklist)</h3>
        <ul className="space-y-1 rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-slate-200">
          {plan.smedChecklist.map((line, idx) => (
            <li key={idx}>• {line}</li>
          ))}
        </ul>

        <div className="overflow-x-auto rounded-lg border border-slate-800">
          <table className="w-full text-start">
            <thead className="bg-slate-900 text-slate-400">
              <tr>
                <th className="p-2">المحطة</th>
                <th className="p-2">المنطقة</th>
                <th className="p-2">وصول فريق التحضير</th>
                <th className="p-2">وصول العربة الفاصلة</th>
                <th className="p-2">إجراء العامل والمحطة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {plan.waveTimeline.map((row) => (
                <tr key={row.stationCode}>
                  <td className="p-2 font-medium">{row.stationCode}</td>
                  <td className="p-2">
                    {row.zone === 'smed_swap' ? '🔧 تبديل SMED' : row.zone === 'flex_accordion' ? '↔ تمدد/انكماش' : '✓ قلب مشترك'}
                  </td>
                  <td className="p-2 tabular-nums text-cyan-300">دقيقة {row.pitCrewPrepAtMin}</td>
                  <td className="p-2 tabular-nums text-amber-300">دقيقة {row.flagArrivesAtMin}</td>
                  <td className="p-2 text-slate-300">{row.crewAction}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

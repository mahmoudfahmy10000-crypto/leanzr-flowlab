import React, { useMemo, useState } from 'react';
import { buttonClass, ghostButtonClass } from './Shell.tsx';

export interface KioskStep {
  elementId: string;
  name: string;
  notes?: string | null;
  photo?: string | null;
  taskCode?: string | null;
  classification?: 'VA' | 'NVAR' | 'NVA' | 'walk' | 'wait' | null;
  standardTime: number | null;
  cumulativeTime: number | null;
}

export interface KioskStation {
  code: string;
  name: string;
  totalTime: number | null;
  vaSteps: number;
  steps: KioskStep[];
}

const badgeMap: Record<NonNullable<KioskStep['classification']>, { label: string; cls: string }> = {
  VA: { label: 'قيمة مضافة VA', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40' },
  NVAR: { label: 'ضروري NVAR', cls: 'bg-sky-500/20 text-sky-300 border-sky-500/40' },
  NVA: { label: 'هدر NVA', cls: 'bg-rose-500/20 text-rose-300 border-rose-500/40' },
  walk: { label: 'مشي Walk', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/40' },
  wait: { label: 'انتظار Wait', cls: 'bg-amber-600/20 text-amber-200 border-amber-600/40' },
};

export function ShopFloorKiosk({
  projectName,
  studyTitle,
  taktSeconds,
  stations,
  initialStationCode,
  onExit,
}: {
  projectName: string;
  studyTitle: string;
  taktSeconds: number | null;
  stations: KioskStation[];
  initialStationCode?: string | null;
  onExit: () => void;
}) {
  const defaultCode = useMemo(() => {
    if (initialStationCode && stations.some((s) => s.code === initialStationCode)) {
      return initialStationCode;
    }
    return stations[0]?.code ?? '';
  }, [initialStationCode, stations]);

  const [stationCode, setStationCode] = useState(defaultCode);
  const [stepIdx, setStepIdx] = useState(0);

  const station = stations.find((s) => s.code === stationCode) ?? stations[0];
  const steps = station?.steps ?? [];
  const safeIdx = Math.min(stepIdx, Math.max(0, steps.length - 1));
  const step = steps[safeIdx];

  const loadPct = taktSeconds && station?.totalTime
    ? Math.min(130, Math.round((station.totalTime / taktSeconds) * 100))
    : null;

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900 px-4 py-3">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-xs text-cyan-400">وضع شاشة الصالة (Shop Floor Kiosk)</div>
            <h1 className="text-xl font-bold">{projectName} · {studyTitle}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm font-semibold text-white"
              value={station?.code ?? ''}
              onChange={(e) => {
                setStationCode(e.target.value);
                setStepIdx(0);
              }}
            >
              {stations.map((s) => (
                <option key={s.code} value={s.code}>{s.code} · {s.name}</option>
              ))}
            </select>
            <button type="button" className={ghostButtonClass} onClick={onExit}>
              العودة لورقة الطباعة
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-between gap-4 p-4">
        {station && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-2.5 text-sm">
            <div>
              المحطة: <strong className="text-white">{station.code} · {station.name}</strong>
            </div>
            <div className="flex items-center gap-4 tabular-nums">
              <span>زمن المحطة: <strong>{station.totalTime === null ? '—' : `${station.totalTime.toFixed(1)}s`}</strong></span>
              <span>التاكت: <strong>{taktSeconds === null ? '—' : `${taktSeconds.toFixed(1)}s`}</strong></span>
              {loadPct !== null && (
                <span className={loadPct > 100 ? 'font-bold text-rose-400' : 'font-bold text-emerald-400'}>
                  التحميل: {loadPct}%
                </span>
              )}
            </div>
          </div>
        )}

        {!step ? (
          <div className="flex flex-1 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900/40 p-10 text-lg text-slate-400">
            لا توجد خطوات مسجلة لهذه المحطة بعد.
          </div>
        ) : (
          <div className="grid flex-1 gap-6 rounded-2xl border border-slate-800 bg-slate-900/60 p-6 md:grid-cols-2">
            <div className="flex items-center justify-center overflow-hidden rounded-xl border border-slate-800 bg-black">
              {step.photo ? (
                <img src={step.photo} alt={step.name} className="max-h-[420px] w-full object-contain" />
              ) : (
                <div className="p-8 text-center text-sm text-slate-500">
                  لا توجد صورة لهذه الخطوة — التقط لقطة من الفيديو أو الكاميرا في شاشة دراسة الوقت.
                </div>
              )}
            </div>

            <div className="flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="rounded-full bg-cyan-500/20 px-3 py-1 text-sm font-bold text-cyan-300">
                    خطوة {safeIdx + 1} من {steps.length}
                  </span>
                  {step.classification && (
                    <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${badgeMap[step.classification].cls}`}>
                      {badgeMap[step.classification].label}
                    </span>
                  )}
                </div>

                <h2 className="text-3xl font-bold leading-snug text-white">{step.name}</h2>

                {step.notes && (
                  <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-base text-amber-100">
                    {step.notes}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-3 pt-2 text-center">
                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="text-xs text-slate-400">الزمن القياسي للخطوة</div>
                    <div className="text-2xl font-bold tabular-nums text-cyan-300">
                      {step.standardTime === null ? '—' : `${step.standardTime.toFixed(1)}s`}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="text-xs text-slate-400">الزمن التراكمي</div>
                    <div className="text-2xl font-bold tabular-nums text-slate-200">
                      {step.cumulativeTime === null ? '—' : `${step.cumulativeTime.toFixed(1)}s`}
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-2">
                {steps.map((s, idx) => (
                  <button
                    key={s.elementId}
                    type="button"
                    onClick={() => setStepIdx(idx)}
                    className={`h-3 flex-1 rounded-full transition ${
                      idx === safeIdx ? 'bg-cyan-400' : idx < safeIdx ? 'bg-emerald-600' : 'bg-slate-700'
                    }`}
                    aria-label={`Step ${idx + 1}`}
                  />
                ))}
              </div>
            </div>
          </div>
        )}

        <footer className="flex items-center justify-between gap-4">
          <button
            type="button"
            className={`${ghostButtonClass} flex-1 py-4 text-lg font-bold`}
            disabled={safeIdx <= 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
          >
            الخطوة السابقة
          </button>
          <button
            type="button"
            className={`${buttonClass} flex-1 py-4 text-lg font-bold`}
            disabled={safeIdx >= steps.length - 1}
            onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
          >
            الخطوة التالية
          </button>
        </footer>
      </main>
    </div>
  );
}

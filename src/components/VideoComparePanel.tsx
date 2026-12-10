import React, { useEffect, useRef, useState } from 'react';
import { buttonClass, ghostButtonClass } from './Shell.tsx';
import { formatVideoClock } from '../utils/video-study.ts';

const SPEEDS = [0.5, 1, 1.5, 2] as const;

export function VideoComparePanel() {
  const refA = useRef<HTMLVideoElement | null>(null);
  const refB = useRef<HTMLVideoElement | null>(null);
  const [urlA, setUrlA] = useState<string | null>(null);
  const [urlB, setUrlB] = useState<string | null>(null);
  const [durA, setDurA] = useState(0);
  const [durB, setDurB] = useState(0);
  const [curA, setCurA] = useState(0);
  const [curB, setCurB] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [dailyUnits, setDailyUnits] = useState<number>(500);
  const [minuteCost, setMinuteCost] = useState<number>(3.5);

  useEffect(() => () => {
    if (urlA) URL.revokeObjectURL(urlA);
    if (urlB) URL.revokeObjectURL(urlB);
  }, [urlA, urlB]);

  const loadFile = (which: 'A' | 'B') => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const nextUrl = URL.createObjectURL(file);
    if (which === 'A') {
      if (urlA) URL.revokeObjectURL(urlA);
      setUrlA(nextUrl);
      setCurA(0);
    } else {
      if (urlB) URL.revokeObjectURL(urlB);
      setUrlB(nextUrl);
      setCurB(0);
    }
    setPlaying(false);
  };

  const toggleSyncPlay = () => {
    const a = refA.current;
    const b = refB.current;
    if (!a && !b) return;
    if (playing) {
      a?.pause();
      b?.pause();
      setPlaying(false);
    } else {
      if (a) { a.playbackRate = speed; void a.play(); }
      if (b) { b.playbackRate = speed; void b.play(); }
      setPlaying(true);
    }
  };

  const restartBoth = () => {
    if (refA.current) { refA.current.currentTime = 0; setCurA(0); }
    if (refB.current) { refB.current.currentTime = 0; setCurB(0); }
  };

  const setRate = (r: number) => {
    setSpeed(r);
    if (refA.current) refA.current.playbackRate = r;
    if (refB.current) refB.current.playbackRate = r;
  };

  const deltaSec = durA > 0 && durB > 0 ? Math.round((durA - durB) * 100) / 100 : null;
  const pctSaved = deltaSec !== null && durA > 0 ? Math.round((deltaSec / durA) * 1000) / 10 : null;
  const monthlySaving = deltaSec !== null && deltaSec > 0
    ? Math.round((deltaSec / 60) * dailyUnits * 26 * minuteCost)
    : 0;

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-cyan-300">
          مقارنة فيديوهين جنباً إلى جنب (قبل / بعد التحسين أو عامل مقابل عامل)
        </div>
        <div className="flex items-center gap-1">
          {SPEEDS.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRate(r)}
              className={`rounded px-2 py-1 text-xs ${speed === r ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'}`}
            >
              {r}x
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-rose-300">قبل التحسين / العامل (أ)</span>
            <label className={`${ghostButtonClass} cursor-pointer text-xs`}>
              {urlA ? 'تغيير أ' : 'اختيار فيديو أ'}
              <input type="file" accept="video/*" className="hidden" onChange={loadFile('A')} />
            </label>
          </div>
          {urlA ? (
            <video
              ref={refA}
              src={urlA}
              playsInline
              className="max-h-56 w-full rounded bg-black object-contain"
              onLoadedMetadata={(e) => setDurA(e.currentTarget.duration || 0)}
              onTimeUpdate={(e) => setCurA(e.currentTarget.currentTime)}
              onEnded={() => setPlaying(false)}
            />
          ) : (
            <div className="flex h-40 items-center justify-center rounded bg-slate-900 text-xs text-slate-500">
              اختر فيديو (أ) للمقارنة
            </div>
          )}
          <div className="font-mono text-xs text-slate-400">
            {formatVideoClock(curA)} / {formatVideoClock(durA)}
          </div>
        </div>

        <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/60 p-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-emerald-300">بعد التحسين / العامل (ب)</span>
            <label className={`${ghostButtonClass} cursor-pointer text-xs`}>
              {urlB ? 'تغيير ب' : 'اختيار فيديو ب'}
              <input type="file" accept="video/*" className="hidden" onChange={loadFile('B')} />
            </label>
          </div>
          {urlB ? (
            <video
              ref={refB}
              src={urlB}
              playsInline
              className="max-h-56 w-full rounded bg-black object-contain"
              onLoadedMetadata={(e) => setDurB(e.currentTarget.duration || 0)}
              onTimeUpdate={(e) => setCurB(e.currentTarget.currentTime)}
              onEnded={() => setPlaying(false)}
            />
          ) : (
            <div className="flex h-40 items-center justify-center rounded bg-slate-900 text-xs text-slate-500">
              اختر فيديو (ب) للمقارنة
            </div>
          )}
          <div className="font-mono text-xs text-slate-400">
            {formatVideoClock(curB)} / {formatVideoClock(durB)}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} disabled={!urlA && !urlB} onClick={toggleSyncPlay}>
          {playing ? 'إيقاف متزامن' : 'تشغيل متزامن معاً'}
        </button>
        <button type="button" className={ghostButtonClass} disabled={!urlA && !urlB} onClick={restartBoth}>
          إعادة من البداية
        </button>
      </div>

      {deltaSec !== null && (
        <div className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs sm:grid-cols-3">
          <div>
            <div className="text-slate-400">فرق الزمن للدورة</div>
            <div className={`text-lg font-bold tabular-nums ${deltaSec >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              {deltaSec >= 0 ? `وفر ${deltaSec}s` : `زيادة ${Math.abs(deltaSec)}s`}
            </div>
          </div>
          <div>
            <div className="text-slate-400">نسبة التحسن</div>
            <div className="text-lg font-bold tabular-nums text-cyan-300">
              {pctSaved !== null ? `${pctSaved}%` : '—'}
            </div>
          </div>
          <div>
            <div className="text-slate-400">الوفر الشهري التقديري (26 يوم)</div>
            <div className="text-lg font-bold tabular-nums text-amber-300">
              {monthlySaving.toLocaleString('ar-EG')}
            </div>
            <div className="mt-1 flex items-center gap-1 text-[10px] text-slate-500">
              <span>إنتاج يومي:</span>
              <input
                type="number"
                className="w-14 rounded border border-slate-700 bg-slate-900 px-1 text-slate-200"
                value={dailyUnits}
                onChange={(e) => setDailyUnits(Math.max(1, Number(e.target.value) || 0))}
              />
              <span>تكلفة/دقيقة:</span>
              <input
                type="number"
                step="0.5"
                className="w-12 rounded border border-slate-700 bg-slate-900 px-1 text-slate-200"
                value={minuteCost}
                onChange={(e) => setMinuteCost(Math.max(0, Number(e.target.value) || 0))}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

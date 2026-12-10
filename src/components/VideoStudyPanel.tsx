import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudyElementPayload } from '../api.ts';
import { Banner, buttonClass, ghostButtonClass } from './Shell.tsx';
import {
  STUDY_PAYLOAD_WARN_BYTES,
  adaptiveFrameQuality,
  appendVideoCut,
  captureVideoFrame,
  estimateElementsBytes,
  formatVideoClock,
  nextElementId,
} from '../utils/video-study.ts';
import { PHOTO_MAX_PX } from '../utils/photo.ts';
import { api, ApiRequestError } from '../api.ts';
import {
  buildElementsFromAiDraft,
  sampleVideoKeyframes,
  type AiDraftElement,
  type SampledFrame,
} from '../utils/ai-video-draft.ts';

const SPEEDS = [0.25, 0.5, 1, 1.5, 2] as const;

const classColor: Record<NonNullable<StudyElementPayload['classification']>, string> = {
  VA: 'bg-emerald-500',
  NVAR: 'bg-sky-500',
  NVA: 'bg-rose-500',
  walk: 'bg-amber-400',
  wait: 'bg-amber-600',
};

export function VideoStudyPanel({
  elements,
  activeId,
  onSelectElement,
  onUpdateElements,
  onPatchElement,
}: {
  elements: StudyElementPayload[];
  activeId: string | null;
  onSelectElement: (id: string) => void;
  onUpdateElements: (next: StudyElementPayload[]) => void;
  onPatchElement: (id: string, changes: Partial<StudyElementPayload>) => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [videoName, setVideoName] = useState<string>('');
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<number>(1);
  const [currentSec, setCurrentSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [markStartSec, setMarkStartSec] = useState<number>(0);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [autoSnapshot, setAutoSnapshot] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiDraft, setAiDraft] = useState<{ elements: AiDraftElement[]; frames: SampledFrame[] } | null>(null);

  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !playing) return;

    type RvfcVideo = HTMLVideoElement & {
      requestVideoFrameCallback?: (cb: () => void) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    };
    const v = video as RvfcVideo;
    let handle = 0;

    if (typeof v.requestVideoFrameCallback === 'function') {
      const tick = () => {
        setCurrentSec(video.currentTime);
        handle = v.requestVideoFrameCallback!(tick);
      };
      handle = v.requestVideoFrameCallback(tick);
      return () => v.cancelVideoFrameCallback?.(handle);
    }

    const tick = () => {
      setCurrentSec(video.currentTime);
      handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing]);

  const activeElement = useMemo(
    () => elements.find((el) => el.id === activeId) ?? null,
    [elements, activeId],
  );

  const payloadWarn = useMemo(
    () => estimateElementsBytes(elements) > STUDY_PAYLOAD_WARN_BYTES,
    [elements],
  );

  const timelineMarks = useMemo(() => {
    if (!durationSec) return [];
    return elements.flatMap((el) =>
      (el.videoMarks ?? []).map((mark, i) => ({
        key: `${el.id}-${i}`,
        elementId: el.id,
        name: el.name,
        classification: el.classification ?? 'VA',
        startSec: mark.startSec,
        endSec: mark.endSec,
        leftPct: Math.min(100, (mark.startSec / durationSec) * 100),
        widthPct: Math.max(0.8, ((mark.endSec - mark.startSec) / durationSec) * 100),
      })),
    );
  }, [elements, durationSec]);

  const handleFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    setVideoUrl(URL.createObjectURL(file));
    setVideoName(file.name);
    setCurrentSec(0);
    setMarkStartSec(0);
    setPlaying(false);
    setNotice(null);
  };

  const togglePlay = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      void video.play();
    } else {
      video.pause();
    }
  }, []);

  const seekTo = useCallback((sec: number) => {
    const video = videoRef.current;
    if (!video) return;
    const clamped = Math.max(0, Math.min(video.duration || 0, sec));
    video.currentTime = clamped;
    setCurrentSec(clamped);
  }, []);

  const nudge = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    seekTo(video.currentTime + delta);
  }, [seekTo]);

  const changeSpeed = (rate: number) => {
    setSpeed(rate);
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  const handleCapturePhoto = useCallback(() => {
    const video = videoRef.current;
    if (!video || !activeId) return;
    const quality = adaptiveFrameQuality(elements);
    const frame = captureVideoFrame(video, PHOTO_MAX_PX, quality);
    if (!frame) {
      setNotice('انتظر تحميل إطار الفيديو أولاً قبل التقاط الصورة.');
      return;
    }
    onPatchElement(activeId, { photo: frame });
    setNotice('تم حفظ لقطة الإطار للخطوة وستظهر تلقائياً في ورقة الـ SOP.');
  }, [activeId, elements, onPatchElement]);

  const handleAiDraft = async () => {
    const video = videoRef.current;
    if (!video) return;
    setAiLoading(true);
    setNotice('جاري استخراج الإطارات وتحليل خطوات العملية بالذكاء الاصطناعي...');
    try {
      const sampled = await sampleVideoKeyframes(video, 8);
      const result = await api.aiVideoDraft({
        durationSec: sampled.durationSec,
        language: 'ar',
        frames: sampled.frames,
      });
      if (!result.elements.length) {
        setNotice('لم يتمكن النموذج من استخراج عناصر واضحة؛ جرّب فيديو أقصر أو أكثر وضوحاً.');
        setAiDraft(null);
      } else {
        setAiDraft({ elements: result.elements, frames: sampled.frames });
        setNotice(`تم اقتراح ${result.elements.length} خطوات — راجعها واضغط اعتماد لإضافتها للدراسة.`);
      }
    } catch (problem) {
      if (problem instanceof ApiRequestError && problem.code === 'ai_not_configured') {
        setNotice('ميزة AI Draft تحتاج ضبط GEMINI_API_KEY في ملف .env على الخادم (غير مفعلة في وضع Demo المحلي).');
      } else {
        setNotice('تعذر إتمام التحليل بالذكاء الاصطناعي؛ تحقق من الاتصال بالخادم.');
      }
    } finally {
      setAiLoading(false);
    }
  };

  const applyAiDraft = () => {
    if (!aiDraft) return;
    const created = buildElementsFromAiDraft(
      aiDraft.elements,
      aiDraft.frames,
      () => (globalThis.crypto?.randomUUID?.() ?? `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`),
    );
    onUpdateElements([...elements, ...created]);
    if (created[0]) onSelectElement(created[0].id);
    setAiDraft(null);
    setNotice(`تمت إضافة ${created.length} خطوات مع صور الـ SOP إلى الدراسة بنجاح.`);
  };

  const handleCommitCut = useCallback(() => {
    const video = videoRef.current;
    if (!video || !activeId) return;
    const endSec = video.currentTime;
    const result = appendVideoCut(elements, activeId, markStartSec, endSec);
    if (!result) {
      setNotice('اجعل نقطة النهاية بعد نقطة البداية بـ 0.05 ثانية على الأقل.');
      return;
    }

    let nextElements = result.elements;
    if (autoSnapshot) {
      const frame = captureVideoFrame(video, PHOTO_MAX_PX, adaptiveFrameQuality(nextElements));
      if (frame) {
        nextElements = nextElements.map((el) =>
          el.id === activeId && !el.photo ? { ...el, photo: frame } : el,
        );
      }
    }

    onUpdateElements(nextElements);
    setMarkStartSec(endSec);
    setNotice(`تم تسجيل ${result.cut.durationSec}s للخطوة.`);

    if (autoAdvance) {
      const next = nextElementId(nextElements, activeId);
      if (next) onSelectElement(next);
    }
  }, [activeId, autoAdvance, autoSnapshot, elements, markStartSec, onSelectElement, onUpdateElements]);

  useEffect(() => {
    if (!videoUrl) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
      else if (e.key.toLowerCase() === 'm') { e.preventDefault(); handleCommitCut(); }
      else if (e.key.toLowerCase() === 'i') { e.preventDefault(); setMarkStartSec(videoRef.current?.currentTime ?? 0); }
      else if (e.key.toLowerCase() === 'p') { e.preventDefault(); handleCapturePhoto(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); nudge(0.1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); nudge(-0.1); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleCapturePhoto, handleCommitCut, nudge, togglePlay, videoUrl]);

  return (
    <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-slate-300">
          {videoName ? `الفيديو: ${videoName}` : 'اختر فيديو من جهازك (يبقى محلياً ولا يُرفع للخادم)'}
        </div>
        <label className={`${ghostButtonClass} cursor-pointer text-xs`}>
          {videoUrl ? 'تغيير الفيديو' : 'اختيار فيديو'}
          <input type="file" accept="video/*" className="hidden" onChange={handleFile} />
        </label>
      </div>

      {payloadWarn && (
        <Banner tone="warn">
          حجم الدراسة يقترب من حد الحفظ (6 MB)؛ تم خفض جودة اللقطات الجديدة تلقائياً للحفاظ على المزامنة.
        </Banner>
      )}

      {videoUrl && (
        <>
          <video
            ref={videoRef}
            src={videoUrl}
            playsInline
            preload="metadata"
            className="max-h-72 w-full rounded-lg bg-black object-contain"
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              setDurationSec(v.duration || 0);
              v.playbackRate = speed;
            }}
            onPlay={() => setPlaying(true)}
            onPause={() => {
              setPlaying(false);
              if (videoRef.current) setCurrentSec(videoRef.current.currentTime);
            }}
            onTimeUpdate={(e) => {
              if (!playing) setCurrentSec(e.currentTarget.currentTime);
            }}
          />

          <div className="space-y-1">
            <div className="flex items-center justify-between font-mono text-xs text-slate-300">
              <span>الحالي: {formatVideoClock(currentSec)}</span>
              <span className="text-sky-300">بداية القطع: {formatVideoClock(markStartSec)}</span>
              <span>الإجمالي: {formatVideoClock(durationSec)}</span>
            </div>
            <div className="relative h-4 w-full overflow-hidden rounded bg-slate-800">
              {timelineMarks.map((seg) => (
                <button
                  key={seg.key}
                  type="button"
                  title={`${seg.name} (${formatVideoClock(seg.startSec)} – ${formatVideoClock(seg.endSec)})`}
                  onClick={() => {
                    onSelectElement(seg.elementId);
                    seekTo(seg.startSec);
                  }}
                  style={{ left: `${seg.leftPct}%`, width: `${seg.widthPct}%` }}
                  className={`absolute top-0 bottom-0 opacity-85 hover:opacity-100 ${classColor[seg.classification]}`}
                />
              ))}
              {durationSec > 0 && (
                <div
                  style={{ left: `${(currentSec / durationSec) * 100}%` }}
                  className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-white"
                />
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" className={buttonClass} onClick={togglePlay}>
              {playing ? 'إيقاف (Space)' : 'تشغيل (Space)'}
            </button>
            <button type="button" className={ghostButtonClass} onClick={() => nudge(-0.5)}>-0.5s</button>
            <button type="button" className={ghostButtonClass} onClick={() => nudge(-0.04)}>-1f</button>
            <button type="button" className={ghostButtonClass} onClick={() => nudge(0.04)}>+1f</button>
            <button type="button" className={ghostButtonClass} onClick={() => nudge(0.5)}>+0.5s</button>

            <div className="ms-auto flex items-center gap-1">
              {SPEEDS.map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => changeSpeed(rate)}
                  className={`rounded px-2 py-1 text-xs ${
                    speed === rate ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {rate}x
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2">
            <button
              type="button"
              className={ghostButtonClass}
              onClick={() => setMarkStartSec(videoRef.current?.currentTime ?? 0)}
            >
              تحديد البداية هنا (I)
            </button>
            <button
              type="button"
              className={buttonClass}
              disabled={!activeElement}
              onClick={handleCommitCut}
            >
              {activeElement ? `قص وتسجيل: ${activeElement.name} (M)` : 'اختر عنصراً أولاً'}
            </button>
            <button
              type="button"
              className={ghostButtonClass}
              disabled={!activeElement}
              onClick={handleCapturePhoto}
            >
              لقطة SOP (P)
            </button>
            <button
              type="button"
              className={ghostButtonClass}
              disabled={aiLoading}
              onClick={() => void handleAiDraft()}
            >
              {aiLoading ? 'جاري التحليل...' : 'اقتراح التقطيع بالـ AI'}
            </button>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-400">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} />
              الانتقال تلقائياً للعنصر التالي بعد القص
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={autoSnapshot} onChange={(e) => setAutoSnapshot(e.target.checked)} />
              التقاط صورة SOP تلقائياً إذا لم توجد صورة للعنصر
            </label>
          </div>
        </>
      )}

      {aiDraft && (
        <div className="space-y-2 rounded-lg border border-cyan-500/40 bg-slate-950 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-cyan-300">مسودة التقطيع المقترحة بالذكاء الاصطناعي ({aiDraft.elements.length} خطوات)</strong>
            <div className="flex gap-2">
              <button type="button" className={buttonClass} onClick={applyAiDraft}>
                اعتماد وإضافة للدراسة
              </button>
              <button type="button" className={ghostButtonClass} onClick={() => setAiDraft(null)}>
                إلغاء
              </button>
            </div>
          </div>
          <ul className="divide-y divide-slate-800">
            {aiDraft.elements.map((item, idx) => (
              <li key={idx} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                <span className="text-slate-100">{idx + 1}. {item.name}</span>
                <span className="font-mono text-slate-400">
                  {formatVideoClock(item.startSec)} – {formatVideoClock(item.endSec)} ({item.durationSec}s · {item.classification})
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {notice && <p className="text-xs text-sky-300">{notice}</p>}
    </section>
  );
}

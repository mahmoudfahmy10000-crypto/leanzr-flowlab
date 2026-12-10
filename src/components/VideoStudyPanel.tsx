import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { StudyElementPayload } from '../api.ts';
import { Banner, buttonClass, ghostButtonClass, inputClass } from './Shell.tsx';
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
import { segmentCycles, segmentOperation, type MotionSignal, type OperationSegmentation, type Segmentation } from '../utils/cycle-detection.ts';
import {
  assignTemplateNames,
  mergeSegments,
  splitSegment,
  type ComparisonRow,
  type MeasuredSegment,
} from '../utils/element-templates.ts';
import {
  drawPose, loadPoseLandmarker, reachStats, trackPose, trackQuality, wristMotionSignal,
  type PoseTrack, type ReachStats, type TrackQuality,
} from '../utils/pose-tracker.ts';
import type { PoseLandmarker } from '@mediapipe/tasks-vision';
import { extractMotionSignal } from '../utils/video-signal.ts';
import { useI18n } from '../i18n/index.tsx';
import { api, ApiRequestError, type ElementTemplateRow } from '../api.ts';
import {
  buildElementsFromAiDraft,
  composeStudyTitle,
  sampleFramesOnePerSecond,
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
  onUpdateElements: (next: StudyElementPayload[], suggestedStudyName?: string) => void;
  onPatchElement: (id: string, changes: Partial<StudyElementPayload>) => void;
}) {
  const { t, formatNumber } = useI18n();
  // Name-once templates: the engineer names the elements of an operation once, and every later video
  // of the same operation gets those names in order with the measured time beside the template time.
  const [templateOperation, setTemplateOperation] = useState('');
  const [elementNames, setElementNames] = useState<string[]>([]);
  const [templates, setTemplates] = useState<ElementTemplateRow[]>([]);
  const [chosenTemplate, setChosenTemplate] = useState('');
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);
  const [assigned, setAssigned] = useState<{ rows: ComparisonRow[]; operationName: string } | null>(null);
  // The segments as they stand, so a take with one element too many or too few can be merged or split
  // before any name is assigned to it.
  const [segments, setSegments] = useState<MeasuredSegment[]>([]);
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
  const [aiDraft, setAiDraft] = useState<{
    elements: AiDraftElement[];
    frames: SampledFrame[];
    operationName: string;
    summary: string;
    frameCount: number;
    requestKb: number;
  } | null>(null);
  const [cycleSignal, setCycleSignal] = useState<MotionSignal | null>(null);
  const [cycleSource, setCycleSource] = useState<'pose' | 'frames' | null>(null);
  const [poseTrack, setPoseTrack] = useState<PoseTrack | null>(null);
  const [poseQuality, setPoseQuality] = useState<TrackQuality | null>(null);
  const [poseLoading, setPoseLoading] = useState(false);
  const [poseError, setPoseError] = useState<string | null>(null);
  const [poseNotice, setPoseNotice] = useState<string | null>(null);
  const [poseScanning, setPoseScanning] = useState(false);
  const [operation, setOperation] = useState<OperationSegmentation | null>(null);
  const [poseLoadMs, setPoseLoadMs] = useState<number | null>(null);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [reachByCycle, setReachByCycle] = useState<ReachStats[]>([]);
  const landmarkerRef = useRef<PoseLandmarker | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const [segmentation, setSegmentation] = useState<Segmentation | null>(null);
  const [cycleScanning, setCycleScanning] = useState(false);
  const [cycleProgress, setCycleProgress] = useState(0);
  const [cycleNotice, setCycleNotice] = useState<string | null>(null);
  const [periodInput, setPeriodInput] = useState('');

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
  // A study that already has elements but nothing selected would make every video action say
  // "pick an element first" on a screen where there is only one to pick. The first element is the
  // target until the engineer picks another.
  const targetElement = activeElement ?? elements[0] ?? null;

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
    if (!video || !targetElement) return;
    const quality = adaptiveFrameQuality(elements);
    const frame = captureVideoFrame(video, PHOTO_MAX_PX, quality);
    if (!frame) {
      setNotice('انتظر تحميل إطار الفيديو أولاً قبل التقاط الصورة.');
      return;
    }
    onPatchElement(targetElement.id, { photo: frame });
    setNotice('تم حفظ لقطة الإطار للخطوة وستظهر تلقائياً في ورقة الـ SOP.');
  }, [targetElement, elements, onPatchElement]);

  // Deterministic cycle segmentation. No model, no key, no quota: the video is decoded on this
  // device and the rhythm comes out of the motion between frames.
  /** The default timing path: frame difference. Fast, no model, and the one measured to be accurate. */
  const handleScanCycles = async () => {
    const video = videoRef.current;
    if (!video) return;
    setCycleScanning(true);
    setCycleProgress(0);
    setCycleNotice('جاري قراءة الفيديو وحساب الحركة بين الإطارات...');
    try {
      const extracted = await extractMotionSignal(video, { onProgress: (fraction) => setCycleProgress(fraction) });
      setCycleSignal(extracted);
      setCycleSource('frames');
      const found = segmentCycles(extracted);
      if (!found || !found.stats || !found.confident) {
        // Not a rhythm: no cycle times are shown at all, because a weak repeat would hand him a
        // standard time built on nothing. The clip is cut into elements at its pauses instead.
        setSegmentation(null);
        setOperation(segmentOperation(extracted));
        setCycleNotice(found && found.stats
          ? `الإيقاع مش ثابت: الارتباط ${formatNumber(found.correlation, 2)} على ${formatNumber(found.stats.count, 0)} دورات، والانحراف ${formatNumber(found.stats.spreadSec, 2)} ثانية. الفيديو أشبه بعملية واحدة، فاتقسمت لعناصر عند الوقفات.`
          : 'مفيش إيقاع متكرر واضح: الفيديو باين إنه عملية واحدة، فاتقسمت لعناصر عند الوقفات. راجعها تحت.');
        return;
      }
      setOperation(null);
      setSegmentation(found);
      setPeriodInput(String(found.periodSec));
      setCycleNotice('الإيقاع ثابت. راجع الدورة والحدود، وبعدها أضف الدورات للعنصر.');
    } catch (problem) {
      setCycleNotice(problem instanceof Error && problem.message === 'video_not_ready'
        ? 'انتظر تحميل الفيديو أولاً.'
        : 'تعذر قراءة الفيديو؛ جرّب ملفاً أصغر أو صيغة mp4.');
    } finally {
      setCycleScanning(false);
      setCycleProgress(0);
    }
  };

  /**
   * The optional pose pass. It has to prove itself on this video before anything is timed from it:
   * the wrist path must hold together for at least a second, otherwise the frame-difference result
   * stands and the screen says why.
   */
  const handlePoseTrack = async () => {
    const video = videoRef.current;
    if (!video) return;
    setPoseScanning(true);
    setCycleProgress(0);
    setPoseError(null);
    setPoseNotice('جاري تحميل موديل اليد وتتبع الرسغ...');
    try {
      if (!landmarkerRef.current) {
        setPoseLoading(true);
        const loaded = await loadPoseLandmarker();
        landmarkerRef.current = loaded.landmarker;
        setPoseLoadMs(loaded.loadMs);
        setPoseLoading(false);
      }
      const track = await trackPose(video, landmarkerRef.current, { onProgress: (fraction) => setCycleProgress(fraction) });
      setPoseTrack(track);
      const quality = trackQuality(track);
      setPoseQuality(quality);
      if (!quality.usable) {
        setPoseNotice(
          `التتبع ضعيف في الفيديو ده: أطول مقطع ثابت للرسغ ${formatNumber(quality.longestRunSec, 2)} ثانية والحد ثانية واحدة، والإطار اللي فيه جسم ${formatNumber(quality.detectedFrames, 0)} من ${formatNumber(quality.totalFrames, 0)}. مش هنحسب أي وقت من المسار ده؛ النتيجة اللي على الشاشة من فرق الإطارات.`,
        );
        return;
      }
      const signal = wristMotionSignal(track);
      if (!signal) {
        setPoseNotice('مفيش رسغ متتبع؛ النتيجة من فرق الإطارات.');
        return;
      }
      setCycleSignal(signal);
      setCycleSource('pose');
      const found = segmentCycles(signal);
      setSegmentation(found);
      setOperation(found?.stats ? null : segmentOperation(signal));
      if (found?.stats) setPeriodInput(String(found.periodSec));
      setReachByCycle(found?.stats
        ? found.cycles.map((_, index) => reachStats(track, found.boundaries[index].atSec, found.boundaries[index + 1].atSec))
          .filter((value): value is ReachStats => Boolean(value))
        : []);
      setPoseNotice(`التتبع ثابت ${formatNumber(quality.stableShare * 100, 0)}% من الإطارات، وأطول مقطع ثابت ${formatNumber(quality.longestRunSec, 2)} ثانية. النتيجة دلوقتي من مسار الرسغ.`);
    } catch (problem) {
      setPoseLoading(false);
      setPoseError(problem instanceof Error ? problem.message : 'pose_failed');
      setPoseNotice('المتصفح ده مش قادر يشغّل موديل اليد؛ النتيجة من فرق الإطارات.');
    } finally {
      setPoseScanning(false);
      setCycleProgress(0);
    }
  };

  const recomputeWithPeriod = () => {
    if (!cycleSignal) return;
    const period = Number(periodInput);
    if (!Number.isFinite(period) || period <= 0) {
      setCycleNotice('اكتب دورة أكبر من صفر بالثواني.');
      return;
    }
    const found = segmentCycles(cycleSignal, { periodSec: period });
    setSegmentation(found);
    setCycleNotice(found?.stats
      ? 'اتحسبت الدورات بالدورة اللي كتبتها. شوف الإيقاع تحت قبل ما تضيفه.'
      : 'بالدورة دي مفيش حدود اتقسمت؛ جرّب رقم قريب من الدورة المكتشفة.');
  };

  const applyCyclesToElement = () => {
    if (!segmentation || !segmentation.cycles.length || !targetElement) return;
    const existing = targetElement.cycles.length;
    const marks = segmentation.cycles.map((_, index) => ({
      startSec: segmentation.boundaries[index].atSec,
      endSec: segmentation.boundaries[index + 1].atSec,
      cycleIndex: existing + index,
    }));
    onPatchElement(targetElement.id, {
      cycles: [...targetElement.cycles, ...segmentation.cycles],
      videoMarks: [...(targetElement.videoMarks ?? []), ...marks],
    });
    setCycleNotice(`اتضافت ${formatNumber(segmentation.cycles.length, 0)} دورة للعنصر «${targetElement.name}» بنفس طريقة الدراسة اليدوية.`);
  };

  useEffect(() => {
    let live = true;
    api
      .elementTemplates()
      .then((result) => {
        if (live) setTemplates(result.templates);
      })
      .catch(() => {
        /* no saved templates is not an error the engineer needs to see */
      });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    // A new segmentation starts the naming over: names belong to the segments in front of you.
    setElementNames(operation ? operation.elements.map(() => '') : []);
    setSegments(
      operation
        ? operation.elements.map((element) => ({
            startSec: element.startSec,
            endSec: element.endSec,
            durationSec: element.durationSec,
          }))
        : [],
    );
    setAssigned(null);
    setAssignError(null);
  }, [operation]);

  const mergeAt = (index: number) => {
    try {
      const next = mergeSegments(segments, index);
      setSegments(next);
      setElementNames((prev) => prev.slice(0, next.length));
      setAssigned(null);
      setAssignError(null);
    } catch {
      setTemplateNotice('مش قادر أدمج العنصر ده مع اللي بعده.');
    }
  };

  /** The split field shows Arabic digits, so read them back before the arithmetic. */
  const arabicNumber = (raw: string) => {
    const latin = raw
      .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
      .replace(/[٫,]/g, '.');
    return Number(latin);
  };

  const splitAt = (index: number, atSec: number) => {
    try {
      const next = splitSegment(segments, index, atSec);
      setSegments(next);
      setElementNames((prev) => [...prev.slice(0, next.length - 1), '']);
      setAssigned(null);
      setAssignError(null);
    } catch {
      setTemplateNotice('نقطة القسمة لازم تكون جوّه العنصر وبعيدة عن طرفيه بـ ٠٫٠٥ ثانية على الأقل.');
    }
  };

  const saveElementTemplate = async () => {
    if (!operation) return;
    const operationName = templateOperation.trim();
    if (!operationName) {
      setTemplateNotice('اكتب اسم العملية الأول.');
      return;
    }
    const missing = segments.findIndex((_, index) => !(elementNames[index] ?? '').trim());
    if (missing >= 0) {
      setTemplateNotice(`سمّي العنصر ${formatNumber(missing + 1, 0)} الأول.`);
      return;
    }
    const entries = segments.map((segment, index) => ({
      name: (elementNames[index] ?? '').trim(),
      typicalSeconds: Math.round(segment.durationSec * 100) / 100,
    }));
    try {
      const saved = await api.saveElementTemplate({ operationName, entries });
      setTemplates((prev) => [
        { id: saved.template.id, operation_name: operationName, entries, saved_at: new Date().toISOString() },
        ...prev,
      ]);
      setChosenTemplate(saved.template.id);
      setTemplateNotice(`اتحفظ القالب «${operationName}»: ${formatNumber(entries.length, 0)} عناصر.`);
    } catch {
      setTemplateNotice('مش قادر أحفظ القالب دلوقتي؛ جرّب تاني.');
    }
  };

  const applyChosenTemplate = () => {
    const chosen = templates.find((item) => item.id === chosenTemplate);
    if (!chosen || !operation) return;
    const result = assignTemplateNames(
      {
        id: chosen.id,
        operationName: chosen.operation_name,
        entries: chosen.entries,
        motion: { elementCount: chosen.entries.length, mean: [], peak: [] },
        savedAt: chosen.saved_at,
      },
      segments,
    );
    if (!result.ok) {
      setAssigned(null);
      setAssignError(
        `عدد العناصر مختلف: القالب فيه ${formatNumber(result.templateCount, 0)} عناصر والفيديو طلع ${formatNumber(result.measuredCount, 0)}. ادمج أو قسّم العناصر الأول؛ مفيش أي اسم هيتحط غلط.`,
      );
      return;
    }
    setAssignError(null);
    setAssigned({ rows: result.rows, operationName: chosen.operation_name });
  };

  const addAssignedToStudy = () => {
    if (!assigned) return;
    const created = buildElementsFromAiDraft(
      assigned.rows.map((row) => ({
        name: row.name,
        startSec: row.startSec,
        endSec: row.endSec,
        durationSec: row.measuredSeconds,
        classification: 'VA' as const,
      })),
      [],
      () => globalThis.crypto?.randomUUID?.() ?? `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    );
    const title = composeStudyTitle(
      assigned.operationName,
      assigned.rows.map((row) => ({ name: row.name, durationSec: row.measuredSeconds })),
    );
    onUpdateElements([...elements, ...created], title);
    if (created[0]) onSelectElement(created[0].id);
    setNotice(`اتضافت ${formatNumber(created.length, 0)} عناصر بالأسماء والأوقات المقاسة.`);
    setAssigned(null);
  };

  const handleAiDraft = async () => {
    const video = videoRef.current;
    if (!video) return;
    setAiLoading(true);
    setNotice('جاري استخراج الإطارات وتحليل خطوات العملية بالذكاء الاصطناعي...');
    let sentCost = '';
    try {
      const sampled = await sampleFramesOnePerSecond(video, 60);
      const ar = (n: number) => n.toLocaleString('ar-EG');
      sentCost = ` (${ar(sampled.frames.length)} إطار، ${ar(Math.round(sampled.requestBytes / 1024))} كيلوبايت جاهزة للإرسال)`;
      const result = await api.aiVideoDraft({
        durationSec: sampled.durationSec,
        language: 'ar',
        frames: sampled.frames,
      });
      if (!result.elements.length) {
        setNotice('لم يتمكن النموذج من استخراج عناصر واضحة؛ جرّب فيديو أقصر أو أكثر وضوحاً.');
        setAiDraft(null);
      } else {
        setAiDraft({
          elements: result.elements,
          frames: sampled.frames,
          operationName: result.operationName ?? '',
          summary: result.summary ?? '',
          frameCount: sampled.frames.length,
          requestKb: Math.round(sampled.requestBytes / 1024),
        });
        setNotice(`تم اقتراح ${result.elements.length} خطوات — راجعها واضغط اعتماد لإضافتها للدراسة.`);
      }
    } catch (problem) {
      const code = problem instanceof ApiRequestError ? problem.code : '';
      if (code === 'ai_not_configured') {
        setNotice(`التقطيع بالذكاء الاصطناعي محتاج مفتاح Gemini مضبوط على الخادم في المتغير GEMINI_API_KEY، وهو مش مضبوط دلوقتي${sentCost}. استخدم تقطيع الفيديو بالحسابات (تتبع اليد أو فرق الإطارات) بدل منه.`);
      } else if (code === 'ai_key_rejected') {
        setNotice('الخادم بعت المفتاح لـ Gemini والخدمة رفضته؛ المفتاح المضبوط على الخادم غلط أو مش مفعّل.');
      } else if (code === 'ai_rate_limited') {
        setNotice('خدمة Gemini رفضت الطلب لتجاوز حد الاستخدام؛ استنى دقيقة وجرّب تاني.');
      } else if (code === 'ai_provider_unreachable') {
        setNotice('الخادم مش قادر يوصل لخدمة Gemini؛ جرّب تاني بعد شوية.');
      } else if (code === 'ai_request_rejected' || code === 'ai_provider_failed') {
        setNotice('خدمة Gemini ردت بخطأ على الطلب؛ جرّب فيديو أقصر أو أوضح.');
      } else if (code === 'ai_draft_frames_count_invalid' || code === 'ai_draft_frame_data_invalid') {
        setNotice('الإطارات اللي اتسحبت من الفيديو مش صالحة؛ جرّب فيديو تاني.');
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
    const titled = composeStudyTitle(
      aiDraft.operationName,
      created.map((item) => ({ name: item.name, durationSec: item.cycles?.[0] ?? 0 })),
    );
    onUpdateElements([...elements, ...created], titled);
    if (created[0]) onSelectElement(created[0].id);
    setAiDraft(null);
    setNotice(`تمت إضافة ${created.length} خطوات مع صور الـ SOP إلى الدراسة بنجاح.`);
  };

  const handleCommitCut = useCallback(() => {
    const video = videoRef.current;
    if (!video || !targetElement) return;
    const endSec = video.currentTime;
    const result = appendVideoCut(elements, targetElement.id, markStartSec, endSec);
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
      const next = nextElementId(nextElements, targetElement.id);
      if (next) onSelectElement(next);
    }
  }, [targetElement, autoAdvance, autoSnapshot, elements, markStartSec, onSelectElement, onUpdateElements]);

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

  // The skeleton is drawn from the tracked samples, so what the engineer sees is the same data the
  // numbers came from. It follows the playhead as the clip plays.
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const video = videoRef.current;
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = video?.clientWidth || 0;
    const height = video?.clientHeight || 0;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (!showSkeleton || !poseTrack || !poseQuality?.usable) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    let nearestIndex = 0;
    for (let index = 0; index < poseTrack.samples.length; index++) {
      if (Math.abs(poseTrack.samples[index].atSec - currentSec) < Math.abs(poseTrack.samples[nearestIndex].atSec - currentSec)) nearestIndex = index;
    }
    // A frame the model was guessing at gets no skeleton drawn on it.
    const stable = poseQuality.stableMask[nearestIndex] ?? false;
    drawPose(context, stable ? poseTrack.samples[nearestIndex].landmarks : null, canvas.width, canvas.height);
  }, [showSkeleton, poseTrack, currentSec]);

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
          <div className="relative">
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
          <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
          </div>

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
              disabled={!targetElement}
              onClick={handleCommitCut}
            >
              {targetElement ? `قص وتسجيل: ${targetElement.name} (M)` : 'اختر عنصراً أولاً'}
            </button>
            <button
              type="button"
              className={ghostButtonClass}
              disabled={!targetElement}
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

      {videoUrl && (
        <div className="space-y-2 rounded-lg border border-emerald-700/50 bg-slate-950/60 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-emerald-300">تقطيع الدورات من الفيديو (تتبع اليد على جهازك)</strong>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className={buttonClass} disabled={cycleScanning} onClick={() => void handleScanCycles()}>
                {cycleScanning ? `جاري القراءة ${formatNumber(Math.round(cycleProgress * 100), 0)}%` : 'احسب الدورات'}
              </button>
              <label className="flex items-center gap-1">
                <span className="text-slate-400">الدورة (ث)</span>
                <input
                  className={`${inputClass} w-20`} type="number" min="0.2" step="0.05" value={periodInput}
                  onChange={(event) => setPeriodInput(event.target.value)}
                />
              </label>
              <button type="button" className={ghostButtonClass} disabled={!cycleSignal || cycleScanning} onClick={recomputeWithPeriod}>
                احسب بالدورة دي
              </button>
              <button type="button" className={ghostButtonClass} disabled={poseScanning || cycleScanning} onClick={() => void handlePoseTrack()}>
                {poseScanning ? `تتبع اليد ${formatNumber(Math.round(cycleProgress * 100), 0)}%` : 'تتبع اليد (اختياري)'}
              </button>
            </div>
          </div>
          <p className="text-[10px] text-slate-400">
            الفيديو بيتقري على جهازك ومش بيتبعت لأي خدمة. الحدود بتتحط عند أقل لحظة حركة في الدورة، يعني لحظة رجوع الإيد لبداية الشغل.
          </p>
          <p className="rounded border border-amber-600/40 bg-amber-950/30 p-1.5 text-[10px] text-amber-200">
            ثبّت الموبايل على حامل وخلي العامل كله جوّه الكادر: الكاميرا اللي بتتحرك أو الجسم المقطوع بيخرّبوا التوقيت.
          </p>
          <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-400">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox" checked={showSkeleton} disabled={!poseQuality?.usable}
                onChange={(event) => setShowSkeleton(event.target.checked)}
              />
              إظهار هيكل العامل ونقاط الرسغ
            </label>
            {poseQuality && (
              <span className={poseQuality.usable ? 'text-emerald-300' : 'text-amber-300'}>
                {poseQuality.usable ? 'التتبع مقبول' : 'التتبع ضعيف في الفيديو ده'} · جسم في {formatNumber(poseQuality.detectedFrames, 0)} من {formatNumber(poseQuality.totalFrames, 0)} إطار
                {' · '}مسار ثابت {formatNumber(poseQuality.stableShare * 100, 0)}% · أطول مقطع ثابت {formatNumber(poseQuality.longestRunSec, 2)} {t('s')}
              </span>
            )}
          </div>
          {poseNotice && <p className="text-[10px] text-sky-300">{poseNotice}</p>}
          <p className="text-[10px] text-slate-500">
            تتبع اليد بيشتغل بموديل صغير جوّه المتصفح (MediaPipe PoseLandmarker lite، ٥٫٥ ميجا) ووقت التشغيل بتاعه (١٤ ميجا) بيتحملوا من سيرفرنا أول مرة بس. بعد كده بيشتغل على الجهاز بدون إنترنت ومفيش أي مفتاح ولا حساب ولا تكلفة لكل استخدام.
            {poseLoadMs !== null ? ` أول تحميل وتشغيل خد ${formatNumber(Math.round(poseLoadMs / 100) / 10, 1)} ثانية على الجهاز ده.` : ''}
            {poseError ? ` المتصفح ده مش قادر يشغّل موديل اليد (${poseError})، فهنقسم بالحركة بين الإطارات.` : ''}
          </p>
          {segmentation && segmentation.stats && (
            <>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                <div><div className="text-slate-400">الدورة المكتشفة</div><div className="font-mono text-slate-100">{formatNumber(segmentation.periodSec, 2)} {t('s')}</div></div>
                <div><div className="text-slate-400">قوة التكرار</div><div className={`font-mono ${segmentation.confident ? 'text-emerald-300' : 'text-amber-400'}`}>{formatNumber(segmentation.correlation, 2)}</div></div>
                <div><div className="text-slate-400">عدد الدورات</div><div className="font-mono text-slate-100">{formatNumber(segmentation.stats.count, 0)}</div></div>
                <div><div className="text-slate-400">المتوسط</div><div className="font-mono text-slate-100">{formatNumber(segmentation.stats.averageSec, 2)} {t('s')}</div></div>
                <div><div className="text-slate-400">أقل دورة</div><div className="font-mono text-slate-100">{formatNumber(segmentation.stats.minSec, 2)} {t('s')}</div></div>
                <div><div className="text-slate-400">أكبر دورة</div><div className="font-mono text-slate-100">{formatNumber(segmentation.stats.maxSec, 2)} {t('s')}</div></div>
                <div><div className="text-slate-400">الانحراف</div><div className="font-mono text-slate-100">{formatNumber(segmentation.stats.spreadSec, 2)} {t('s')}</div></div>
                <div><div className="text-slate-400">المدى</div><div className="font-mono text-slate-100">{formatNumber(segmentation.stats.rangeSec, 2)} {t('s')}</div></div>
                <div className="col-span-2"><div className="text-slate-400">المصدر</div><div className="text-slate-100">{cycleSource === 'pose' ? 'مسار الرسغ (تتبع اليد)' : 'فرق الإطارات (مفيش عامل متتبع)'}</div></div>
                {reachByCycle.length > 0 && (
                  <>
                    <div><div className="text-slate-400">أطول وصول (بكسل)</div><div className="font-mono text-slate-100">{formatNumber(Math.max(...reachByCycle.map((r) => r.reachPx)), 0)}</div></div>
                    <div><div className="text-slate-400">وقت الحركة للدورة</div><div className="font-mono text-slate-100">{formatNumber(Math.round(reachByCycle.reduce((sum, r) => sum + r.movingShare, 0) / reachByCycle.length * 100), 0)}%</div></div>
                  </>
                )}
              </div>
              <div>
                <div className="text-slate-400">إيقاع الدورات (ث)</div>
                <div className="mt-1 flex h-14 items-end gap-0.5" dir="ltr">
                  {segmentation.cycles.map((value, index) => {
                    const low = segmentation.stats!.minSec;
                    const high = segmentation.stats!.maxSec;
                    const ratio = high > low ? (value - low) / (high - low) : 0.5;
                    return (
                      <div
                        key={index}
                        title={`${index + 1}: ${value}s`}
                        style={{ height: `${20 + ratio * 80}%` }}
                        className={`min-w-[3px] flex-1 rounded-sm ${value > segmentation.stats!.averageSec ? 'bg-amber-400/80' : 'bg-emerald-500/80'}`}
                      />
                    );
                  })}
                </div>
                <div className="mt-1 font-mono text-[10px] leading-4 text-slate-400" dir="ltr">
                  {segmentation.cycles.slice(0, 60).map((value) => value.toFixed(2)).join(' · ')}
                  {segmentation.cycles.length > 60 ? ' …' : ''}
                </div>
              </div>
              <button
                type="button" className={buttonClass} disabled={!targetElement}
                onClick={applyCyclesToElement}
              >
                {targetElement ? `أضف ${formatNumber(segmentation.cycles.length, 0)} دورة للعنصر: ${targetElement.name}` : 'اختر عنصراً أولاً'}
              </button>
            </>
          )}
          {operation && operation.elements.length > 0 && (
            <div className="space-y-2 rounded-lg border border-emerald-500/40 bg-slate-950 p-3 text-xs">
              <div className="text-emerald-300">تسمية عناصر العملية (مرة واحدة لكل عملية)</div>
              <div className="text-slate-400">
                {formatNumber(segments.length, 0)} عناصر من الوقفات، مش دورات متكررة.
              </div>
              <label className="flex flex-wrap items-center gap-2">
                <span className="text-slate-300">اسم العملية</span>
                <input
                  className="min-w-[12rem] flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                  value={templateOperation}
                  onChange={(event) => setTemplateOperation(event.target.value)}
                  placeholder="مثال: تجهيز ماكينة غسيل"
                  aria-label="اسم العملية"
                />
              </label>
              <div className="space-y-1">
                {segments.map((segment, index) => (
                  <div key={index} className="space-y-1 rounded border border-slate-800 px-1.5 py-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-slate-300">
                        عنصر {formatNumber(index + 1, 0)}
                        <span className="font-mono text-slate-100"> · {formatNumber(segment.startSec, 2)} – {formatNumber(segment.endSec, 2)} {t('s')} · {formatNumber(segment.durationSec, 2)} {t('s')}</span>
                      </span>
                      <input
                        className="min-w-[10rem] flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                        value={elementNames[index] ?? ''}
                        onChange={(event) => {
                          const next = [...elementNames];
                          next[index] = event.target.value;
                          setElementNames(next);
                        }}
                        aria-label={`اسم العنصر ${index + 1}`}
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[10px]">
                      {index + 1 < segments.length && (
                        <button
                          type="button"
                          className={ghostButtonClass}
                          onClick={() => mergeAt(index)}
                          aria-label={`ادمج العنصر ${index + 1} مع اللي بعده`}
                        >
                          ادمج مع اللي بعده
                        </button>
                      )}
                      <label className="flex items-center gap-1">
                        <span className="text-slate-400">اقسّم عند</span>
                        <input
                          className="w-16 rounded border border-slate-700 bg-slate-900 px-1 py-0.5 font-mono text-slate-100"
                          defaultValue={formatNumber((segment.startSec + segment.endSec) / 2, 1)}
                          aria-label={`نقطة القسمة للعنصر ${index + 1}`}
                          onBlur={(event) => {
                            const value = arabicNumber(event.target.value);
                            if (Number.isFinite(value)) splitAt(index, value);
                          }}
                        />
                        <span className="text-slate-400">ث</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
              <button type="button" className={buttonClass} onClick={() => void saveElementTemplate()}>
                احفظ القالب
              </button>
              {templateNotice && <p className="text-sky-300">{templateNotice}</p>}
              <div className="space-y-1 border-t border-slate-800 pt-2">
                <div className="text-slate-400">قالب محفوظ لنفس العملية</div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="min-w-[12rem] flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                    value={chosenTemplate}
                    onChange={(event) => setChosenTemplate(event.target.value)}
                    aria-label="قالب محفوظ"
                  >
                    <option value="">اختر قالب</option>
                    {templates.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.operation_name} · {formatNumber(item.entries.length, 0)} عناصر
                      </option>
                    ))}
                  </select>
                  <button type="button" className={buttonClass} disabled={!chosenTemplate} onClick={applyChosenTemplate}>
                    طبّق القالب
                  </button>
                </div>
                {assignError && <p className="text-amber-300">{assignError}</p>}
                {assigned && (
                  <div className="space-y-1">
                    <div className="text-slate-300">مقارنة: {assigned.operationName}</div>
                    <table className="w-full text-[11px]">
                      <thead>
                        <tr className="text-slate-400">
                          <th className="text-start font-normal">العنصر</th>
                          <th className="text-start font-normal">القالب (ث)</th>
                          <th className="text-start font-normal">المقاس (ث)</th>
                          <th className="text-start font-normal">الفرق (ث)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {assigned.rows.map((row) => (
                          <tr key={`${row.name}-${row.startSec}`} className="border-t border-slate-800">
                            <td className="py-0.5 text-slate-100">{row.name}</td>
                            <td className="font-mono text-slate-300">{formatNumber(row.templateSeconds, 2)}</td>
                            <td className="font-mono text-slate-100">{formatNumber(row.measuredSeconds, 2)}</td>
                            <td className={`font-mono ${row.diffSeconds > 0 ? 'text-amber-300' : row.diffSeconds < 0 ? 'text-sky-300' : 'text-slate-400'}`}>
                              {row.diffSeconds > 0 ? '+' : ''}
                              {formatNumber(row.diffSeconds, 2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <button type="button" className={buttonClass} onClick={addAssignedToStudy}>
                      أضف العناصر للدراسة بالأسماء
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
          {cycleNotice && <p className="text-sky-300">{cycleNotice}</p>}
        </div>
      )}

      {aiDraft && (
        <div className="space-y-2 rounded-lg border border-cyan-500/40 bg-slate-950 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-cyan-300">مسودة التقطيع المقترحة بالذكاء الاصطناعي ({aiDraft.elements.length} خطوات)</strong>
            <p className="w-full text-slate-100">
              اسم العملية: {aiDraft.operationName || 'اسم العملية غير واضح'}
            </p>
            {aiDraft.summary && <p className="w-full text-slate-300">{aiDraft.summary}</p>}
            <p className="w-full font-mono text-[10px] text-slate-400">
              الإطارات المرسلة: {aiDraft.frameCount.toLocaleString('ar-EG')} · حجم الطلب: {aiDraft.requestKb.toLocaleString('ar-EG')} كيلوبايت
            </p>
            <span className="w-full text-[10px] text-slate-400">
              المسودة بتقطّع دورة واحدة كاملة. لو الفيديو فيه أكتر من دورة، اعتمد المسودة وبعدها سجّل الدورات الزيادة بأداة القص اليدوي (تحديد البداية ثم قص وتسجيل).
            </span>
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
                  {formatVideoClock(item.startSec)} – {formatVideoClock(item.endSec)} ({Math.round(item.durationSec * 100) / 100}s · {item.classification})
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

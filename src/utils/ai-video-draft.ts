/**
 * Browser-side keyframe sampler for AI Video Draft Study.
 * Samples 6–10 lightweight JPEG frames locally so raw video never leaves the engineer's device.
 */
import type { StudyElementPayload } from '../api.ts';
import { captureVideoFrame } from './video-study.ts';

export interface SampledFrame {
  timestampSec: number;
  dataUrl: string;
}

export interface AiDraftElement {
  name: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  classification: 'VA' | 'NVAR' | 'NVA' | 'walk' | 'wait';
  notes?: string;
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('video_seek_failed'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = timeSec;
  });
}

/**
 * Evenly samples up to `maxFrames` JPEG keyframes (640px, quality 0.55) from a loaded video.
 * Restores the video's original playback position after sampling.
 */
export async function sampleVideoKeyframes(
  video: HTMLVideoElement,
  maxFrames = 8,
): Promise<{ durationSec: number; frames: SampledFrame[] }> {
  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('video_not_ready');
  }

  const prevTime = video.currentTime;
  const wasPlaying = !video.paused;
  if (wasPlaying) video.pause();

  const count = Math.max(2, Math.min(12, Math.round(maxFrames)));
  const frames: SampledFrame[] = [];

  try {
    for (let i = 0; i < count; i++) {
      const ratio = count === 1 ? 0 : i / (count - 1);
      const t = Math.min(Math.max(0, durationSec * ratio), Math.max(0, durationSec - 0.05));
      await seekVideo(video, t);
      const dataUrl = captureVideoFrame(video, 640, 0.55);
      if (dataUrl) {
        frames.push({ timestampSec: Math.round(t * 100) / 100, dataUrl });
      }
    }
  } finally {
    try {
      await seekVideo(video, prevTime);
    } catch {
      /* ignore restore seek error */
    }
  }

  if (frames.length < 2) throw new Error('insufficient_frames');
  return { durationSec: Math.round(durationSec * 100) / 100, frames };
}

/**
 * Converts AI-suggested elements into StudyElementPayload entries and attaches
 * the closest sampled keyframe as the SOP photo automatically.
 */
export function buildElementsFromAiDraft(
  suggestions: AiDraftElement[],
  frames: SampledFrame[],
  idFactory: () => string,
): StudyElementPayload[] {
  const nearestPhoto = (midSec: number): string | undefined => {
    if (!frames.length) return undefined;
    let best = frames[0];
    let bestDist = Math.abs(best.timestampSec - midSec);
    for (const f of frames) {
      const dist = Math.abs(f.timestampSec - midSec);
      if (dist < bestDist) {
        best = f;
        bestDist = dist;
      }
    }
    return best.dataUrl;
  };

  // Two places, the same as the server keeps: a 5.1 - 3.4 span must not reach the study as
  // 1.6999999999999997.
  const round2 = (value: number) => Math.round(value * 100) / 100;

  return suggestions.map((s) => ({
    id: idFactory(),
    name: s.name,
    rating: 100,
    allowance: 12,
    frequency: 1,
    cycles: [round2(s.durationSec)],
    classification: s.classification,
    notes: s.notes ? `AI Draft: ${s.notes}` : 'AI Draft',
    photo: nearestPhoto((s.startSec + s.endSec) / 2),
    videoMarks: [{ startSec: round2(s.startSec), endSec: round2(s.endSec), cycleIndex: 0 }],
    taskId: null,
  }));
}

/**
 * One frame per second, at most `maxFrames`, each downscaled to 640 px wide and JPEG 0.6 with its
 * own timestamp drawn in the corner. A 12 s clip becomes 12 small images in a single request
 * instead of a multi-megabyte video upload, and every image says which second it is so the model
 * can attribute a time to what it sees.
 */
export function drawTimestampedFrame(video: HTMLVideoElement, timestampSec: number, width = 640, quality = 0.6): string | null {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return null;
  const w = Math.min(width, vw);
  const h = Math.round((vh / vw) * w);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, w, h);
  const label = `t=${timestampSec.toFixed(1)}s`;
  const fontSize = Math.max(14, Math.round(w * 0.035));
  ctx.font = `bold ${fontSize}px sans-serif`;
  const padding = Math.round(fontSize * 0.3);
  const textWidth = ctx.measureText(label).width;
  ctx.fillStyle = 'rgba(0,0,0,0.65)';
  ctx.fillRect(0, h - fontSize - padding * 2, textWidth + padding * 2, fontSize + padding * 2);
  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'bottom';
  ctx.fillText(label, padding, h - padding);
  try {
    return canvas.toDataURL('image/jpeg', quality);
  } catch {
    return null;
  }
}

export async function sampleFramesOnePerSecond(
  video: HTMLVideoElement,
  maxFrames = 60,
  draw: (video: HTMLVideoElement, timestampSec: number) => string | null = drawTimestampedFrame,
): Promise<{ durationSec: number; frames: SampledFrame[]; requestBytes: number }> {
  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('video_not_ready');

  const prevTime = video.currentTime;
  const wasPlaying = !video.paused;
  if (wasPlaying) video.pause();

  const count = Math.max(2, Math.min(Math.floor(maxFrames), Math.max(2, Math.floor(durationSec))));
  const frames: SampledFrame[] = [];

  try {
    for (let i = 0; i < count; i++) {
      const t = Math.min(i + 0.5, Math.max(0, durationSec - 0.05));
      await seekVideo(video, t);
      const dataUrl = draw(video, t);
      if (dataUrl) frames.push({ timestampSec: Math.round(t * 100) / 100, dataUrl });
    }
  } finally {
    try {
      await seekVideo(video, prevTime);
    } catch {
      /* ignore restore seek error */
    }
  }

  if (frames.length < 2) throw new Error('insufficient_frames');
  const requestBytes = JSON.stringify({ durationSec, language: 'ar', frames }).length;
  return { durationSec: Math.round(durationSec * 100) / 100, frames, requestBytes };
}

/**
 * The study title a saved study should carry after a draft is approved, e.g.
 * "تجهيز ماكينة غسيل: فتح الباب ٢٫٤ ث، شيك ٤٫١ ث، قفل ١٫٨ ث".
 * When the model could not name the operation there is nothing honest to put before the colon,
 * so the study keeps the name it already had.
 */
export function composeStudyTitle(
  operationName: string,
  elements: Array<{ name: string; durationSec: number }>,
): string | undefined {
  const operation = operationName.trim();
  if (!operation || !elements.length) return undefined;
  const ar = (value: number) => (Math.round(value * 10) / 10).toLocaleString('ar-EG');
  const parts = elements.map((item) => `${item.name} ${ar(item.durationSec)} ث`);
  return `${operation}: ${parts.join('، ')}`.slice(0, 200);
}

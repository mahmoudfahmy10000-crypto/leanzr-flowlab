/**
 * Browser-only Video Time Study helpers.
 * Keeps video files local (ObjectURL) and persists only cycle durations,
 * lightweight timestamps, and downscaled JPEG frames for SOP sheets.
 */
import type { StudyElementPayload, VideoMark } from '../api.ts';
import { PHOTO_MAX_PX, PHOTO_QUALITY } from './photo.ts';

/** Matches server/http.ts (6_000_000 bytes) with a safety margin for JSON overhead. */
export const STUDY_PAYLOAD_WARN_BYTES = 5_200_000;
export const MIN_CUT_SECONDS = 0.05;

export interface CutResult {
  durationSec: number;
  mark: VideoMark;
}

export function roundSeconds(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Validates and computes a single video cut [startSec, endSec].
 * Returns null if timestamps are invalid or shorter than MIN_CUT_SECONDS.
 */
export function computeVideoCut(
  startSec: number,
  endSec: number,
  nextCycleIndex: number,
): CutResult | null {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) return null;
  if (startSec < 0 || endSec <= startSec) return null;
  const durationSec = roundSeconds(endSec - startSec);
  if (durationSec < MIN_CUT_SECONDS) return null;
  return {
    durationSec,
    mark: {
      startSec: roundSeconds(startSec),
      endSec: roundSeconds(endSec),
      cycleIndex: nextCycleIndex,
    },
  };
}

/**
 * Appends a video-timed cycle to the target element without mutating input arrays.
 */
export function appendVideoCut(
  elements: StudyElementPayload[],
  elementId: string,
  startSec: number,
  endSec: number,
): { elements: StudyElementPayload[]; cut: CutResult } | null {
  const target = elements.find((el) => el.id === elementId);
  if (!target) return null;
  const cut = computeVideoCut(startSec, endSec, target.cycles.length);
  if (!cut) return null;

  const next = elements.map((el) =>
    el.id === elementId
      ? {
          ...el,
          cycles: [...el.cycles, cut.durationSec],
          videoMarks: [...(el.videoMarks ?? []), cut.mark],
        }
      : el,
  );
  return { elements: next, cut };
}

/**
 * Picks the next element ID in sequence (wraps around) for continuous-flow cutting.
 */
export function nextElementId(elements: StudyElementPayload[], currentId: string | null): string | null {
  if (!elements.length) return null;
  if (!currentId) return elements[0].id;
  const idx = elements.findIndex((el) => el.id === currentId);
  if (idx < 0) return elements[0].id;
  return elements[(idx + 1) % elements.length].id;
}

/**
 * Estimates serialized JSON byte size so the UI can lower JPEG quality
 * before hitting the 6 MB limit enforced in server/http.ts.
 */
export function estimateElementsBytes(elements: StudyElementPayload[]): number {
  return JSON.stringify(elements).length;
}

export function adaptiveFrameQuality(elements: StudyElementPayload[]): number {
  const photosCount = elements.filter((el) => Boolean(el.photo)).length;
  if (estimateElementsBytes(elements) > STUDY_PAYLOAD_WARN_BYTES || photosCount >= 25) {
    return 0.48;
  }
  return PHOTO_QUALITY;
}

export function formatVideoClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const hundredths = Math.floor((seconds - Math.floor(seconds)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

/**
 * Captures the current frame from an HTMLVideoElement into a downscaled JPEG data URL.
 * Works fully offline inside the browser; returns null if video metadata is not ready.
 */
export function captureVideoFrame(
  video: HTMLVideoElement,
  maxPx = PHOTO_MAX_PX,
  quality = PHOTO_QUALITY,
): string | null {
  const width = video.videoWidth;
  const height = video.videoHeight;
  if (!width || !height || video.readyState < 2) return null;

  const scale = Math.min(1, maxPx / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));

  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Turning a video file into a motion signal, in the browser.
 *
 * The file never leaves the engineer's device: it is decoded by the video element the screen already
 * plays, drawn into a small canvas, and reduced to one number per sampled frame. Everything after
 * that is arithmetic in `cycle-detection.ts`.
 *
 * The sampling rate adapts to the length of the clip, so a ten-minute video does not mean ten
 * thousand seeks. Ten samples a second is plenty for a work cycle of a second or more, and the
 * detector interpolates the period between samples.
 */
import { motionSignalFromFrames, type MotionSignal } from './cycle-detection.ts';

/** Frames a second to sample, and the ceiling on total samples for a long clip. */
export const SAMPLE_FPS = 10;
export const MAX_SAMPLES = 1800;
/** The picture is reduced to this width before differencing: 64 px is enough to see motion. */
export const SIGNAL_WIDTH = 64;

export interface ExtractOptions {
  fps?: number;
  width?: number;
  onProgress?: (fraction: number, frameIndex: number, total: number) => void;
  /** Checked between frames so a long extraction can be abandoned. */
  shouldStop?: () => boolean;
}

function seekTo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSeeked = () => { cleanup(); resolve(); };
    const onError = () => { cleanup(); reject(new Error('video_seek_failed')); };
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
 * Greyscale frames from a video: one small Uint8Array per sample, in order.
 *
 * Exported separately so a test can feed frames in without a video element.
 */
export function greyscaleFromImageData(data: Uint8ClampedArray): Uint8Array {
  const pixels = Math.floor(data.length / 4);
  const out = new Uint8Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const offset = i * 4;
    // Rec. 601 luma, the cheap version: the eye's weighting, integer arithmetic.
    out[i] = (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8;
  }
  return out;
}

/** Samples the video into greyscale frames, then differences them into the motion signal. */
export async function extractMotionSignal(video: HTMLVideoElement, options: ExtractOptions = {}): Promise<MotionSignal> {
  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('video_not_ready');
  const width = Math.max(16, Math.round(options.width ?? SIGNAL_WIDTH));
  const height = Math.max(12, Math.round((width * (video.videoHeight || 9)) / (video.videoWidth || 16)));
  const fps = Math.max(1, Math.min(options.fps ?? SAMPLE_FPS, MAX_SAMPLES / durationSec));
  const total = Math.max(2, Math.floor(durationSec * fps) + 1);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('canvas_unavailable');

  const previousTime = video.currentTime;
  const wasPlaying = !video.paused;
  if (wasPlaying) video.pause();

  const frames: Uint8Array[] = [];
  try {
    for (let index = 0; index < total; index++) {
      if (options.shouldStop?.()) throw new Error('extraction_stopped');
      const timeSec = Math.min(durationSec - 0.001, index / fps);
      await seekTo(video, Math.max(0, timeSec));
      context.drawImage(video, 0, 0, width, height);
      frames.push(greyscaleFromImageData(context.getImageData(0, 0, width, height).data));
      options.onProgress?.(Math.min(1, (index + 1) / total), index + 1, total);
    }
  } finally {
    try { await seekTo(video, previousTime); } catch { /* restoring the playhead is best effort */ }
  }

  const signal = motionSignalFromFrames(frames, fps, 0);
  return signal;
}

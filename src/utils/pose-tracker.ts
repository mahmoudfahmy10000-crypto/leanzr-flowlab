/**
 * Pose tracking in the browser: where the operator's hands are, frame by frame, with no server,
 * no key and no quota.
 *
 * MediaPipe Tasks Vision (PoseLandmarker, lite float16 model) runs on WebAssembly/WebGL in the tab.
 * The model and the runtime are served from this app's own origin and cached by the service worker,
 * so after the first load the whole thing works with the network off.
 *
 * A wrist path is a better cycle signal than whole-frame difference when the camera drifts or
 * somebody walks through the shot: the frame difference sees the camera move, the wrist does not.
 * The frame-difference detector stays as the fallback for when no person is found.
 */
import { FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision';
import type { MotionSignal } from './cycle-detection.ts';

/** Landmark indices we use. MediaPipe's 33-point body model. */
export const LEFT_WRIST = 15;
export const RIGHT_WRIST = 16;
export const POSE_CONNECTIONS: [number, number][] = [
  [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24],
];

export interface PosePoint { x: number; y: number; visibility: number }

export interface PoseTrack {
  fps: number;
  /** Normalized landmarks per sampled frame; null where no person was found. */
  samples: { atSec: number; landmarks: PosePoint[] | null }[];
  detectedFrames: number;
  totalFrames: number;
  width: number;
  height: number;
  /** Which wrist moved more over the clip: that is the working hand. */
  workingWrist: 'left' | 'right' | null;
}

export interface ReachStats {
  /** How far the working wrist travelled at its widest, in pixels of the video frame. */
  reachPx: number;
  /** Share of the window where the hand was moving, 0..1. */
  movingShare: number;
  movingSeconds: number;
  stillSeconds: number;
  /** False when too few frames in the window had a detected hand. */
  reliable: boolean;
}

const baseOf = () => (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

/**
 * Loads the landmarker from our own origin. Returns the landmarker and how long the load took, so
 * the screen can show the real cost instead of a guess.
 */
export async function loadPoseLandmarker(options: { delegate?: 'GPU' | 'CPU' } = {}): Promise<{ landmarker: PoseLandmarker; loadMs: number }> {
  const started = performance.now();
  const base = baseOf();
  const fileset = await FilesetResolver.forVisionTasks(`${base}wasm`);
  const create = (delegate: 'GPU' | 'CPU') => PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: `${base}models/pose_landmarker_lite.task`, delegate },
    runningMode: 'VIDEO',
    numPoses: 1,
    minPoseDetectionConfidence: 0.4,
    minPosePresenceConfidence: 0.4,
    minTrackingConfidence: 0.4,
  });
  let landmarker: PoseLandmarker;
  try {
    landmarker = await create(options.delegate ?? 'GPU');
  } catch {
    // A device without WebGL still gets the CPU path rather than nothing at all.
    landmarker = await create('CPU');
  }
  return { landmarker, loadMs: Math.round(performance.now() - started) };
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
 * Walks the clip frame by frame and records the landmarks. Ten samples a second matches the cycle
 * detector's sampling, and seeking is what makes the result deterministic: the same clip gives the
 * same track every time, which a live playback loop cannot promise.
 */
export async function trackPose(
  video: HTMLVideoElement,
  landmarker: PoseLandmarker,
  options: { fps?: number; maxSamples?: number; onProgress?: (fraction: number) => void; shouldStop?: () => boolean } = {},
): Promise<PoseTrack> {
  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new Error('video_not_ready');
  const fps = Math.max(1, Math.min(options.fps ?? 10, (options.maxSamples ?? 900) / durationSec));
  const total = Math.max(2, Math.floor(durationSec * fps) + 1);
  const previousTime = video.currentTime;
  const wasPlaying = !video.paused;
  if (wasPlaying) video.pause();

  const samples: PoseTrack['samples'] = [];
  let detected = 0;
  try {
    for (let index = 0; index < total; index++) {
      if (options.shouldStop?.()) throw new Error('tracking_stopped');
      const timeSec = Math.min(durationSec - 0.001, index / fps);
      await seekTo(video, Math.max(0, timeSec));
      const result = landmarker.detectForVideo(video, Math.round(timeSec * 1000) + 1);
      const landmarks = result.landmarks?.[0];
      if (landmarks && landmarks.length > RIGHT_WRIST) {
        detected += 1;
        samples.push({
          atSec: Math.round(timeSec * 100) / 100,
          landmarks: landmarks.map((point) => ({ x: point.x, y: point.y, visibility: point.visibility ?? 1 })),
        });
      } else {
        samples.push({ atSec: Math.round(timeSec * 100) / 100, landmarks: null });
      }
      options.onProgress?.(Math.min(1, (index + 1) / total));
    }
  } finally {
    try { await seekTo(video, previousTime); } catch { /* best effort */ }
  }

  const width = video.videoWidth || 1;
  const height = video.videoHeight || 1;
  const track: PoseTrack = { fps, samples, detectedFrames: detected, totalFrames: total, width, height, workingWrist: null };
  track.workingWrist = workingWristOf(track);
  return track;
}

/** Which wrist covers more ground, in pixels, over the whole clip. */
export function workingWristOf(track: PoseTrack): 'left' | 'right' | null {
  const path = (index: number) => {
    let travelled = 0;
    let previous: PosePoint | null = null;
    for (const sample of track.samples) {
      const point = sample.landmarks?.[index] ?? null;
      if (point && previous) {
        travelled += Math.hypot((point.x - previous.x) * track.width, (point.y - previous.y) * track.height);
      }
      previous = point;
    }
    return travelled;
  };
  const left = path(LEFT_WRIST);
  const right = path(RIGHT_WRIST);
  if (left === 0 && right === 0) return null;
  return left >= right ? 'left' : 'right';
}

/**
 * The motion signal from the working wrist: how far it moved between consecutive samples, divided by
 * the frame diagonal so the numbers sit in the same 0..1 range as the frame-difference signal.
 */
export function wristMotionSignal(track: PoseTrack, wrist: 'left' | 'right' | null = track.workingWrist): MotionSignal | null {
  if (!wrist) return null;
  const index = wrist === 'left' ? LEFT_WRIST : RIGHT_WRIST;
  const diagonal = Math.hypot(track.width, track.height) || 1;
  const values: number[] = [];
  let previous: PosePoint | null = null;
  for (const sample of track.samples) {
    const point = sample.landmarks?.[index] ?? null;
    if (point && previous) {
      values.push(Math.hypot((point.x - previous.x) * track.width, (point.y - previous.y) * track.height) / diagonal);
    } else {
      values.push(0);
    }
    previous = point;
  }
  return { values, fps: track.fps, startSec: 0 };
}

/** Below this much travel per sample the hand is counted as in place: 0.4% of the frame diagonal. */
export const STILL_FRACTION = 0.004;

/**
 * What can honestly be said about one span from the wrist path: how far the hand reached, in
 * pixels, and how much of the time it was moving rather than in place. There is no calibration, so
 * there are no millimetres here and no motion codes.
 */
export function reachStats(track: PoseTrack, fromSec: number, toSec: number, wrist: 'left' | 'right' | null = track.workingWrist): ReachStats | null {
  if (!wrist || toSec <= fromSec) return null;
  const index = wrist === 'left' ? LEFT_WRIST : RIGHT_WRIST;
  const diagonal = Math.hypot(track.width, track.height) || 1;
  const points = track.samples
    .filter((sample) => sample.atSec >= fromSec - 0.001 && sample.atSec <= toSec + 0.001)
    .map((sample) => sample.landmarks?.[index] ?? null);
  const found = points.filter((point): point is PosePoint => Boolean(point));
  if (found.length < 2) return null;

  let reach = 0;
  for (let i = 0; i < found.length; i++) {
    for (let j = i + 1; j < found.length; j++) {
      const distance = Math.hypot((found[i].x - found[j].x) * track.width, (found[i].y - found[j].y) * track.height);
      if (distance > reach) reach = distance;
    }
  }

  let moving = 0;
  let intervals = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (!a || !b) continue;
    intervals += 1;
    const travel = Math.hypot((b.x - a.x) * track.width, (b.y - a.y) * track.height) / diagonal;
    if (travel > STILL_FRACTION) moving += 1;
  }
  const share = intervals ? moving / intervals : 0;
  const span = toSec - fromSec;
  return {
    reachPx: Math.round(reach),
    movingShare: Math.round(share * 100) / 100,
    movingSeconds: Math.round(span * share * 100) / 100,
    stillSeconds: Math.round(span * (1 - share) * 100) / 100,
    reliable: found.length / points.length >= 0.6,
  };
}

/** Draws the skeleton and the two wrists on an overlay canvas sized to the video. */
export function drawPose(
  context: CanvasRenderingContext2D,
  landmarks: PosePoint[] | null,
  width: number,
  height: number,
): void {
  context.clearRect(0, 0, width, height);
  if (!landmarks) return;
  context.lineWidth = 2;
  context.strokeStyle = 'rgba(56, 189, 248, 0.9)';
  for (const [from, to] of POSE_CONNECTIONS) {
    const a = landmarks[from];
    const b = landmarks[to];
    if (!a || !b) continue;
    context.beginPath();
    context.moveTo(a.x * width, a.y * height);
    context.lineTo(b.x * width, b.y * height);
    context.stroke();
  }
  for (const [index, colour] of [[LEFT_WRIST, '#f59e0b'], [RIGHT_WRIST, '#22d3ee']] as const) {
    const point = landmarks[index];
    if (!point) continue;
    context.beginPath();
    context.arc(point.x * width, point.y * height, 6, 0, Math.PI * 2);
    context.fillStyle = colour;
    context.fill();
  }
}

/** A wrist jump bigger than this share of the frame width is a tracking glitch, not a movement. */
export const JUMP_FRACTION = 0.08;
/** A wrist path has to hold together this long before anything is timed from it. */
export const MIN_STABLE_RUN_SEC = 1;

export interface TrackQuality {
  /** Share of sampled frames where the wrist was part of a continuous, jump-free path. */
  stableShare: number;
  /** The longest continuous stable stretch, in seconds. */
  longestRunSec: number;
  /** Frames the model found a body in, out of the frames sampled. */
  detectedFrames: number;
  totalFrames: number;
  /** True only when a wrist path holds together long enough to time work from. */
  usable: boolean;
  /** Which frames belong to a stable run, so nothing is drawn where the model is guessing. */
  stableMask: boolean[];
}

/**
 * How much the tracking can be trusted, measured rather than assumed.
 *
 * Finding a body is not tracking it: on close-up footage the model keeps finding a person while the
 * wrist jumps around, and a jump read as movement would invent a fast motion that never happened.
 * So a frame counts only if the wrist moved no more than 8% of the frame width since the previous
 * stable frame, and the path only counts if it holds together for at least a second.
 */
export function trackQuality(track: PoseTrack, wrist: 'left' | 'right' | null = track.workingWrist): TrackQuality {
  const index = wrist === 'left' ? LEFT_WRIST : RIGHT_WRIST;
  const stableMask: boolean[] = [];
  let previous: PosePoint | null = null;
  let run = 0;
  let longest = 0;
  let stable = 0;
  for (const sample of track.samples) {
    const point = sample.landmarks?.[index] ?? null;
    const jump: number | null = point && previous
      ? Math.hypot((point.x - previous.x) * track.width, (point.y - previous.y) * track.height) / (track.width || 1)
      : null;
    const ok = Boolean(point) && (jump === null || jump <= JUMP_FRACTION);
    stableMask.push(ok);
    if (ok) {
      stable += 1;
      run += 1;
      longest = Math.max(longest, run);
      previous = point;
    } else {
      run = 0;
      previous = point && jump !== null && jump <= JUMP_FRACTION ? point : null;
    }
  }
  const total = track.samples.length || 1;
  const longestRunSec = Math.round((longest / track.fps) * 100) / 100;
  return {
    stableShare: Math.round((stable / total) * 100) / 100,
    longestRunSec,
    detectedFrames: track.detectedFrames,
    totalFrames: track.totalFrames,
    usable: longestRunSec >= MIN_STABLE_RUN_SEC,
    stableMask,
  };
}

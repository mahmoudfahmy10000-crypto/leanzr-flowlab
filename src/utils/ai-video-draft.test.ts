import assert from 'node:assert/strict';
import test from 'node:test';
import { buildElementsFromAiDraft, composeStudyTitle, sampleFramesOnePerSecond, type AiDraftElement, type SampledFrame } from './ai-video-draft.ts';

/** A video element stand-in: seeking fires 'seeked' on the next microtask, like a real decoder. */
function fakeVideo(duration: number) {
  let time = 0;
  const listeners: Record<string, Array<() => void>> = {};
  const fire = (type: string) => queueMicrotask(() => (listeners[type] ?? []).forEach((fn) => fn()));
  return {
    duration,
    videoWidth: 1280,
    videoHeight: 720,
    paused: true,
    get currentTime() {
      return time;
    },
    set currentTime(value: number) {
      time = value;
      fire('seeked');
    },
    addEventListener(type: string, fn: () => void) {
      (listeners[type] ??= []).push(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      listeners[type] = (listeners[type] ?? []).filter((item) => item !== fn);
    },
  } as unknown as HTMLVideoElement;
}

const frames: SampledFrame[] = [
  { timestampSec: 0, dataUrl: 'data:image/jpeg;base64,AAAA' },
  { timestampSec: 3, dataUrl: 'data:image/jpeg;base64,BBBB' },
  { timestampSec: 6, dataUrl: 'data:image/jpeg;base64,CCCC' },
];

const suggestions: AiDraftElement[] = [
  { name: 'تمد للقطعة', startSec: 0.2, endSec: 1.4, durationSec: 1.2, classification: 'VA' },
  { name: 'مشي للصندوق', startSec: 1.4, endSec: 4.9, durationSec: 3.5, classification: 'walk', notes: 'خطوتين' },
];

test('an approved AI draft becomes study elements with the cycle time the video gave', () => {
  let n = 0;
  const elements = buildElementsFromAiDraft(suggestions, frames, () => `id-${++n}`);
  assert.equal(elements.length, 2);
  assert.deepEqual(elements.map((el) => el.id), ['id-1', 'id-2']);
  assert.deepEqual(elements[0].cycles, [1.2], 'one cycle, the length the draft measured');
  assert.deepEqual(elements[1].cycles, [3.5]);
  assert.equal(elements[1].classification, 'walk');
  assert.equal(elements[0].rating, 100, 'the draft is not rated; the engineer rates it');
  assert.equal(elements[0].allowance, 12);
  assert.equal(elements[1].notes, 'AI Draft: خطوتين');
  assert.equal(elements[0].notes, 'AI Draft');
});

test('each element carries the video mark of its own span and the nearest keyframe as its SOP photo', () => {
  const elements = buildElementsFromAiDraft(suggestions, frames, () => 'x');
  assert.deepEqual(elements[0].videoMarks, [{ startSec: 0.2, endSec: 1.4, cycleIndex: 0 }]);
  assert.deepEqual(elements[1].videoMarks, [{ startSec: 1.4, endSec: 4.9, cycleIndex: 0 }]);
  // 0.8 s is nearest the frame at 0; 3.15 s is nearest the frame at 3.
  assert.equal(elements[0].photo, frames[0].dataUrl);
  assert.equal(elements[1].photo, frames[1].dataUrl);
  assert.equal(elements[0].taskId, null);
});

test('a draft with no frames still produces elements, without a photo', () => {
  const elements = buildElementsFromAiDraft([suggestions[0]], [], () => 'y');
  assert.equal(elements.length, 1);
  assert.equal(elements[0].photo, undefined);
});

test('a span that lands on a float artefact is stored to two places, not seventeen digits', () => {
  const elements = buildElementsFromAiDraft(
    [{ name: 'قفل المسمار', startSec: 3.4, endSec: 5.1, durationSec: 5.1 - 3.4, classification: 'VA' }],
    [],
    () => 'z',
  );
  assert.deepEqual(elements[0].cycles, [1.7]);
  assert.deepEqual(elements[0].videoMarks, [{ startSec: 3.4, endSec: 5.1, cycleIndex: 0 }]);
});

test('frames are sampled one per second, not spread evenly, and the clip is capped at 60', async () => {
  const seen: number[] = [];
  const draw = (_video: HTMLVideoElement, t: number) => {
    seen.push(t);
    return 'data:image/jpeg;base64,AAAA';
  };
  const clip = await sampleFramesOnePerSecond(fakeVideo(12.13), 60, draw);
  assert.equal(clip.frames.length, 12, 'a 12 s clip gives 12 frames, one per second');
  assert.deepEqual(seen.slice(0, 3), [0.5, 1.5, 2.5], 'each frame sits at the middle of its own second');
  assert.equal(clip.frames.at(-1)?.timestampSec, 11.5, 'the last frame is inside the clip, not past its end');
  assert.ok(clip.requestBytes > 0, 'the request size is measured, so the screen can show the cost');

  const long = await sampleFramesOnePerSecond(fakeVideo(300), 60, () => 'data:image/jpeg;base64,AAAA');
  assert.equal(long.frames.length, 60, 'a five-minute clip is capped at 60 frames');
  assert.equal(long.durationSec, 300, 'the real duration is still reported');
});

test('the operation name and the element times become the study title, and an unnamed operation leaves it alone', () => {
  const title = composeStudyTitle('تجهيز ماكينة غسيل', [
    { name: 'فتح الباب', durationSec: 2.4 },
    { name: 'شيك', durationSec: 4.1 },
    { name: 'قفل', durationSec: 1.8 },
  ]);
  assert.equal(title, 'تجهيز ماكينة غسيل: فتح الباب ٢٫٤ ث، شيك ٤٫١ ث، قفل ١٫٨ ث');
  assert.equal(composeStudyTitle('', [{ name: 'فتح الباب', durationSec: 2.4 }]), undefined, 'no invented operation name');
  assert.equal(composeStudyTitle('تجهيز ماكينة غسيل', []), undefined, 'no title from an empty element list');
});

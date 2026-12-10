import assert from 'node:assert/strict';
import test from 'node:test';
import { buildElementsFromAiDraft, type AiDraftElement, type SampledFrame } from './ai-video-draft.ts';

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

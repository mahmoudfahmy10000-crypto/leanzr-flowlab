import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiDraftError,
  sanitizeDraftElements,
  validateVideoDraftRequest,
} from './ai-draft.ts';

const tinyJpeg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

test('validateVideoDraftRequest accepts valid frame batches and sorts by timestamp', () => {
  const req = validateVideoDraftRequest({
    durationSec: 20,
    language: 'ar',
    frames: [
      { timestampSec: 12.5, dataUrl: tinyJpeg },
      { timestampSec: 0, dataUrl: tinyJpeg },
    ],
  });
  assert.equal(req.frames[0].timestampSec, 0);
  assert.equal(req.frames[1].timestampSec, 12.5);
});

test('validateVideoDraftRequest rejects non-JPEG, out-of-range duration, or too few frames', () => {
  assert.throws(
    () => validateVideoDraftRequest({ durationSec: 999, frames: [{ timestampSec: 0, dataUrl: tinyJpeg }, { timestampSec: 5, dataUrl: tinyJpeg }] }),
    (err: unknown) => err instanceof AiDraftError && err.code === 'ai_draft_duration_invalid',
  );
  assert.throws(
    () => validateVideoDraftRequest({ durationSec: 10, frames: [{ timestampSec: 0, dataUrl: tinyJpeg }] }),
    (err: unknown) => err instanceof AiDraftError && err.code === 'ai_draft_frames_count_invalid',
  );
  assert.throws(
    () => validateVideoDraftRequest({ durationSec: 10, frames: [{ timestampSec: 0, dataUrl: 'data:image/png;base64,abc' }, { timestampSec: 5, dataUrl: tinyJpeg }] }),
    (err: unknown) => err instanceof AiDraftError && err.code === 'ai_draft_frame_data_invalid',
  );
});

test('sanitizeDraftElements clamps timestamps, validates classification, and drops invalid cuts', () => {
  const out = sanitizeDraftElements([
    { name: 'تثبيت الغطاء', startSec: -2, endSec: 6.5, classification: 'VA', notes: 'يدوي' },
    { name: 'مشي لجلب أداة', startSec: 6.5, endSec: 25, classification: 'walk' },
    { name: 'مقطوع صفر', startSec: 5, endSec: 5, classification: 'NVA' },
    { name: 'تصنيف غير معروف', startSec: 1, endSec: 3, classification: 'INVALID' },
  ], 15);

  assert.equal(out.length, 3);
  assert.equal(out[0].startSec, 0);
  assert.equal(out[0].endSec, 6.5);
  assert.equal(out[1].classification, 'VA');
  assert.equal(out[2].endSec, 15);
  assert.equal(out[2].durationSec, 8.5);
});

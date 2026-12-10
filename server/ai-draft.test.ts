import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AiDraftError,
  geminiAiDraftGateway,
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

const gatewayInput = {
  durationSec: 12,
  language: 'ar' as const,
  frames: [
    { timestampSec: 0, dataUrl: tinyJpeg },
    { timestampSec: 6, dataUrl: tinyJpeg },
  ],
};

/** Runs the gateway with a stand-in fetch, so the provider's answer can be chosen exactly. */
async function withFetch<T>(impl: (url: string, init: RequestInit) => Promise<Response>, run: () => Promise<T>): Promise<T> {
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string, init: RequestInit) => impl(String(url), init)) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = original;
  }
}

const gateway = () => geminiAiDraftGateway({ apiKey: 'test-key-not-real' });

test('a key the provider rejects is reported as a rejected key, not as a generic failure', async () => {
  await withFetch(
    async () => new Response(JSON.stringify({ error: { message: 'API key not valid. Please pass a valid API key.' } }), { status: 400 }),
    async () => {
      await assert.rejects(gateway().suggestElements(gatewayInput), (err: unknown) => {
        assert.ok(err instanceof AiDraftError);
        assert.equal(err.code, 'ai_key_rejected');
        assert.equal(err.status, 502);
        return true;
      });
    },
  );
});

test('a rate limit, a provider fault and an unreachable provider each keep their own code', async () => {
  await withFetch(async () => new Response('quota', { status: 429 }), async () => {
    await assert.rejects(gateway().suggestElements(gatewayInput), (err: unknown) => (err as AiDraftError).code === 'ai_rate_limited');
  });
  await withFetch(async () => new Response('boom', { status: 500 }), async () => {
    await assert.rejects(gateway().suggestElements(gatewayInput), (err: unknown) => (err as AiDraftError).code === 'ai_provider_failed');
  });
  await withFetch(async () => { throw new Error('dns'); }, async () => {
    await assert.rejects(gateway().suggestElements(gatewayInput), (err: unknown) => (err as AiDraftError).code === 'ai_provider_unreachable');
  });
});

test('a real answer is validated and clamped before it reaches the study', async () => {
  const answer = {
    elements: [
      { name: 'قفل الغطا', startSec: 0, endSec: 5.5, classification: 'VA', notes: 'يدوي' },
      { name: 'مشي', startSec: 5.5, endSec: 99, classification: 'walk' },
      { name: '', startSec: 1, endSec: 2, classification: 'VA' },
    ],
  };
  const result = await withFetch(
    async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(answer) }] } }] }), { status: 200 }),
    async () => gateway().suggestElements(gatewayInput),
  );
  assert.equal(result.length, 2, 'the unnamed element is dropped');
  assert.equal(result[0].durationSec, 5.5);
  assert.equal(result[1].endSec, 12, 'the end is clamped to the video length');
});

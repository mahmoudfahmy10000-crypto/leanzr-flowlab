/**
 * AI Video Draft Study gateway — analyzes sampled keyframes from a shop-floor video
 * to propose time-study elements (name, startSec, endSec, VA/NVAR/NVA/walk/wait).
 *
 * Security & privacy design:
 * - Only low-res sampled JPEG keyframes (max 16) are accepted, never raw video uploads.
 * - API key stays strictly on the server (GEMINI_API_KEY); when absent, returns 503 ai_not_configured.
 * - Every model output is strictly validated and clamped to [0, durationSec].
 */

export type DraftClassification = 'VA' | 'NVAR' | 'NVA' | 'walk' | 'wait';

export interface VideoDraftFrame {
  timestampSec: number;
  dataUrl: string;
}

export interface VideoDraftRequest {
  durationSec: number;
  language?: 'ar' | 'en';
  frames: VideoDraftFrame[];
}

export interface SuggestedDraftElement {
  name: string;
  startSec: number;
  endSec: number;
  durationSec: number;
  classification: DraftClassification;
  notes?: string;
}

/**
 * The model reads the whole clip as one operation, so its answer names the operation as well as
 * listing the elements. An empty operationName means the model could not tell what the operation
 * was; the screen says so instead of inventing a name.
 */
export interface VideoDraftResult {
  operationName: string;
  summary: string;
  totalSeconds: number | null;
  elements: SuggestedDraftElement[];
}

export interface AiDraftGateway {
  suggestElements(input: VideoDraftRequest): Promise<VideoDraftResult>;
}

export class AiDraftError extends Error {
  constructor(public status: number, public code: string) {
    super(code);
  }
}

const VALID_CLASSES = new Set<DraftClassification>(['VA', 'NVAR', 'NVA', 'walk', 'wait']);
const MAX_DURATION_SEC = 600;
const MIN_FRAMES = 2;
const MAX_FRAMES = 60;
const MAX_FRAME_DATA_CHARS = 260_000;
/** Whole-request ceiling for the frames themselves, well under the 8 MB server body limit. */
const MAX_TOTAL_FRAME_CHARS = 7_000_000;
const JPEG_PREFIX = 'data:image/jpeg;base64,';

export function validateVideoDraftRequest(body: unknown): VideoDraftRequest {
  if (!body || typeof body !== 'object') {
    throw new AiDraftError(400, 'ai_draft_payload_invalid');
  }
  const obj = body as Record<string, unknown>;
  const durationSec = Number(obj.durationSec);
  if (!Number.isFinite(durationSec) || durationSec <= 0 || durationSec > MAX_DURATION_SEC) {
    throw new AiDraftError(400, 'ai_draft_duration_invalid');
  }

  const language = obj.language === 'en' ? 'en' : 'ar';
  if (!Array.isArray(obj.frames) || obj.frames.length < MIN_FRAMES || obj.frames.length > MAX_FRAMES) {
    throw new AiDraftError(400, 'ai_draft_frames_count_invalid');
  }

  const frames: VideoDraftFrame[] = obj.frames.map((item) => {
    if (!item || typeof item !== 'object') {
      throw new AiDraftError(400, 'ai_draft_frame_invalid');
    }
    const f = item as Record<string, unknown>;
    const timestampSec = Number(f.timestampSec);
    const dataUrl = typeof f.dataUrl === 'string' ? f.dataUrl : '';
    if (!Number.isFinite(timestampSec) || timestampSec < 0 || timestampSec > durationSec + 1) {
      throw new AiDraftError(400, 'ai_draft_timestamp_invalid');
    }
    if (!dataUrl.startsWith(JPEG_PREFIX) || dataUrl.length > MAX_FRAME_DATA_CHARS) {
      throw new AiDraftError(400, 'ai_draft_frame_data_invalid');
    }
    return { timestampSec: Math.round(timestampSec * 100) / 100, dataUrl };
  });

  const totalChars = frames.reduce((sum, f) => sum + f.dataUrl.length, 0);
  if (totalChars > MAX_TOTAL_FRAME_CHARS) {
    throw new AiDraftError(413, 'ai_draft_frames_too_large');
  }

  frames.sort((a, b) => a.timestampSec - b.timestampSec);
  return { durationSec: Math.round(durationSec * 100) / 100, language, frames };
}

export function sanitizeDraftElements(raw: unknown, durationSec: number): SuggestedDraftElement[] {
  if (!Array.isArray(raw)) return [];
  const out: SuggestedDraftElement[] = [];

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 120) : '';
    if (!name) continue;

    const rawStart = Number(rec.startSec ?? rec.start_seconds);
    const rawEnd = Number(rec.endSec ?? rec.end_seconds);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;

    const startSec = Math.round(Math.max(0, Math.min(durationSec, rawStart)) * 100) / 100;
    const endSec = Math.round(Math.max(0, Math.min(durationSec, rawEnd)) * 100) / 100;
    const duration = Math.round((endSec - startSec) * 100) / 100;
    if (duration < 0.05) continue;

    const cls = typeof rec.classification === 'string' && VALID_CLASSES.has(rec.classification as DraftClassification)
      ? (rec.classification as DraftClassification)
      : 'VA';
    const noteText = typeof rec.notes === 'string' ? rec.notes : (typeof rec.description === 'string' ? rec.description : '');
    const notes = noteText.trim() ? noteText.trim().slice(0, 200) : undefined;

    out.push({ name, startSec, endSec, durationSec: duration, classification: cls, notes });
    if (out.length >= 30) break;
  }

  return out.sort((a, b) => a.startSec - b.startSec);
}

/**
 * Gemini REST API gateway using Node 22 built-in fetch (zero extra npm dependencies).
 */
export function geminiAiDraftGateway(config: { apiKey: string; model?: string }): AiDraftGateway {
  const model = config.model || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;

  return {
    async suggestElements(input: VideoDraftRequest): Promise<SuggestedDraftElement[]> {
      const langInstruction = input.language === 'en'
        ? 'Write element names and notes in concise English.'
        : 'Write element names and notes in concise Egyptian/Modern Standard Arabic suitable for factory engineers.';

      const prompt = [
        `You are an Industrial Engineering Time & Motion Study specialist watching a workstation video.`,
        `Below are ${input.frames.length} ordered keyframes sampled one per second from a ${input.durationSec}s video. Each frame is labelled with its own timestamp.`,
        `First decide what the operation as a whole is, then split it into the worker's distinct elements.`,
        `If the same work cycle repeats, segment ONE complete cycle only; otherwise cover 0 to ${input.durationSec} seconds.`,
        langInstruction,
        `Name the operation in Egyptian Arabic (for example "تجهيز ماكينة غسيل"), not a generic phrase.`,
        `If the frames do not show enough to tell what the operation is, return an empty string for operation_name rather than guessing.`,
        `Return ONLY a JSON object, no prose and no markdown, exactly this shape:`,
        `{ "operation_name": string, "summary": string, "total_seconds": number, "elements": [ { "name": string, "start_seconds": number, "end_seconds": number, "description": string, "classification": "VA"|"NVAR"|"NVA"|"walk"|"wait" } ] }`,
        `"summary" is one short line describing what the worker is doing. "description" is one short line per element.`,
        `Every start_seconds and end_seconds must be a number of seconds inside the video, and the elements must not overlap.`,
      ].join('\n');

      const parts: Array<Record<string, unknown>> = [{ text: prompt }];
      for (const frame of input.frames) {
        parts.push({ text: `Frame at t=${frame.timestampSec}s:` });
        parts.push({
          inline_data: {
            mime_type: 'image/jpeg',
            data: frame.dataUrl.slice(JPEG_PREFIX.length),
          },
        });
      }

      let response: Response;
      try {
        response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: {
              temperature: 0.2,
              responseMimeType: 'application/json',
            },
          }),
        });
      } catch {
        // The request never reached Google: that is a network fact, not a bad key.
        throw new AiDraftError(502, 'ai_provider_unreachable');
      }

      if (!response.ok) {
        // A rejected key, a rate limit and a provider fault are three different things to the person
        // on the screen, so they do not collapse into one message. The provider's text is read only to
        // tell a bad key from a bad request; it is never sent back to the browser.
        const detail = await response.text().catch(() => '');
        if (response.status === 401 || response.status === 403 || /api[ _-]?key/i.test(detail)) {
          throw new AiDraftError(502, 'ai_key_rejected');
        }
        if (response.status === 429) throw new AiDraftError(502, 'ai_rate_limited');
        if (response.status === 400) throw new AiDraftError(502, 'ai_request_rejected');
        throw new AiDraftError(502, 'ai_provider_failed');
      }

      const payload = (await response.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const rawText = payload.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
      let parsed: unknown;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        throw new AiDraftError(502, 'ai_response_unparseable');
      }

      const obj = (Array.isArray(parsed) ? {} : (parsed as Record<string, unknown>)) || {};
      const list = Array.isArray(parsed) ? parsed : obj.elements;
      const elements = sanitizeDraftElements(list, input.durationSec);
      const operationName = typeof obj.operation_name === 'string' ? obj.operation_name.trim().slice(0, 120) : '';
      const summary = typeof obj.summary === 'string' ? obj.summary.trim().slice(0, 300) : '';
      const rawTotal = Number(obj.total_seconds);
      const totalSeconds = Number.isFinite(rawTotal) && rawTotal > 0
        ? Math.round(Math.min(input.durationSec, rawTotal) * 100) / 100
        : null;
      return { operationName, summary, totalSeconds, elements };
    },
  };
}

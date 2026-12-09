/**
 * What every route checks before it touches the database: may this write come from where it
 * says, and is the payload the shape it claims. Kept apart from the routes so the rules are
 * readable in one place instead of repeated inline.
 */

export class PayloadError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const validEmail = (value: string): boolean => EMAIL.test(value);

/**
 * A cross-site form post still carries the session cookie, even httpOnly and SameSite, so a
 * write is refused when the browser tells us the request came from another host. A request
 * with no Origin header (curl, the smoke tests, a native app) is not that case and is allowed.
 */
export function crossOriginWrite(origin: string | undefined, host: string | undefined): boolean {
  if (!origin) return false;
  try {
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}

/** The plan is a document, not a script: an object whose big collections are arrays. */
export function projectData(data: unknown): Record<string, unknown> {
  if (data === undefined || data === null) return {};
  if (typeof data !== 'object' || Array.isArray(data)) throw new PayloadError('project_data_invalid');
  const record = data as Record<string, unknown>;
  for (const key of ['tasks', 'stations', 'workers', 'models', 'scenarios'] as const) {
    const value = record[key];
    if (value !== undefined && !Array.isArray(value)) throw new PayloadError(`project_${key}_invalid`);
  }
  if (JSON.stringify(record).length > 4_000_000) throw new PayloadError('project_data_too_large');
  return record;
}

/** Measured cycles are non-negative finite numbers; a blank or a dash is not a measurement. */
export function studyElements(elements: unknown): unknown[] {
  if (elements === undefined || elements === null) return [];
  if (!Array.isArray(elements)) throw new PayloadError('study_elements_invalid');
  if (elements.length > 500) throw new PayloadError('study_elements_too_many');
  for (const element of elements) {
    if (typeof element !== 'object' || element === null) throw new PayloadError('study_elements_invalid');
    const cycles = (element as { cycles?: unknown }).cycles;
    if (cycles === undefined) continue;
    if (!Array.isArray(cycles)) throw new PayloadError('study_cycles_invalid');
    for (const cycle of cycles) {
      if (typeof cycle !== 'number' || !Number.isFinite(cycle) || cycle < 0) throw new PayloadError('study_cycles_invalid');
    }
  }
  if (JSON.stringify(elements).length > 6_000_000) throw new PayloadError('study_elements_too_large');
  return elements;
}

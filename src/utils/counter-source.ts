/**
 * The boundary a machine-counter feed plugs into.
 *
 * Nothing here talks to a protocol. The plant has not said how its counters surface yet, so this
 * module defines the shape a source has to satisfy and refuses to invent one: the registry is
 * empty, and a reading that does not match the shape is rejected with its reason instead of being
 * half-applied. When the plant's route is known, one implementation of CounterSource is added and
 * nothing above it changes.
 *
 * See docs/counter-adapter.md for the three routes and what each needs from the plant.
 */
import type { Workstation } from '../types/flowlab.ts';

/** One counter reading: a station's count at a moment, or the count for a whole shift. */
export interface CounterReading {
  /** The station code as the line records it, e.g. ST-01. */
  stationCode: string;
  /** Pieces counted. A whole number, never negative. */
  count: number;
  /** When the count was taken, ISO 8601. */
  at: string;
  /** The shift the count belongs to, when the source knows it. */
  shiftId?: string;
}

export interface CounterSource {
  id: string;
  name: string;
  /** What this source needs from the plant, in one sentence, for the settings screen. */
  requirement: string;
  /** Read the readings recorded since a moment. A source that cannot answer says why by throwing. */
  read(since: string): Promise<CounterReading[]>;
}

/**
 * The sources this build can read. Empty on purpose: an empty list is the honest answer until the
 * plant says how its counters reach us, and the screen says so rather than showing a dead button.
 */
export const COUNTER_SOURCES: CounterSource[] = [];

/** The routes a plant's counters usually take, described so the conversation can be specific. */
export const COUNTER_ROUTES: { id: string; name: string; needs: string }[] = [
  { id: 'file-drop', name: 'A file the counter software writes', needs: 'A folder or an upload, and the column layout of the file.' },
  { id: 'http', name: 'An HTTP endpoint on the plant network', needs: 'The URL, the auth method, and the JSON shape it returns.' },
  { id: 'opcua-mqtt', name: 'OPC-UA or MQTT from the PLC or a gateway', needs: 'The gateway host, the tag names per station, and who runs it.' },
];

/** Readings checked against the shape the rest of the app expects, with every bad one named. */
export function normalizeCounts(
  raw: unknown,
  stations: Workstation[],
): { readings: CounterReading[]; errors: string[] } {
  const codes = new Set(stations.map((station) => station.code));
  const errors: string[] = [];
  const readings: CounterReading[] = [];
  if (!Array.isArray(raw)) return { readings: [], errors: ['The source returned something that is not a list of readings.'] };

  raw.forEach((entry, index) => {
    const position = index + 1;
    if (!entry || typeof entry !== 'object') {
      errors.push(`Reading ${position}: not an object.`);
      return;
    }
    const record = entry as Record<string, unknown>;
    const stationCode = typeof record.stationCode === 'string' ? record.stationCode.trim() : '';
    const count = record.count;
    const at = typeof record.at === 'string' ? record.at : '';
    if (!stationCode || !codes.has(stationCode)) {
      errors.push(`Reading ${position}: the station "${stationCode || '(blank)'}" is not one of this line's stations.`);
      return;
    }
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
      errors.push(`Reading ${position}: the count must be a whole number of pieces, not ${JSON.stringify(count)}.`);
      return;
    }
    if (!at || Number.isNaN(Date.parse(at))) {
      errors.push(`Reading ${position}: the time "${at}" is not an ISO date and time.`);
      return;
    }
    readings.push({
      stationCode,
      count,
      at,
      ...(typeof record.shiftId === 'string' && record.shiftId ? { shiftId: record.shiftId } : {}),
    });
  });

  return { readings: errors.length ? [] : readings, errors };
}

/**
 * Opt-in HTTP JSON / ESP32 line-end counter connector.
 * Expects GET `${endpointUrl}?since=<ISO>` returning `{ readings: CounterReading[] }`.
 * Keeps COUNTER_SOURCES empty by default until a plant configures its endpoint.
 */
export function createWebhookCounterSource(endpointUrl: string, apiKey?: string): CounterSource {
  const cleanUrl = endpointUrl.replace(/\/+$/, '');
  return {
    id: `webhook:${cleanUrl}`,
    name: 'HTTP / ESP32 Line Counter',
    requirement: 'JSON endpoint returning { readings: [{ stationCode, count, at }] }',
    async read(since: string): Promise<CounterReading[]> {
      const url = `${cleanUrl}?since=${encodeURIComponent(since)}`;
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
      const res = await fetch(url, { headers });
      if (!res.ok) throw new Error(`counter_http_${res.status}`);
      const body = (await res.json()) as { readings?: unknown };
      if (!body || !Array.isArray(body.readings)) throw new Error('counter_payload_invalid');
      return body.readings.filter((r): r is CounterReading => {
        if (!r || typeof r !== 'object') return false;
        const item = r as Partial<CounterReading>;
        return (
          typeof item.stationCode === 'string' && item.stationCode.length > 0 &&
          typeof item.count === 'number' && Number.isInteger(item.count) && item.count >= 0 &&
          typeof item.at === 'string' && item.at.length > 0
        );
      });
    },
  };
}

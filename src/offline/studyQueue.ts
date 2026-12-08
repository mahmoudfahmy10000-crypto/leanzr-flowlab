/**
 * The offline queue, and it holds time studies only.
 *
 * A time study is the one thing recorded standing at the machine, stopwatch in hand, where a
 * dropped connection would cost the engineer the measurement itself. So a study that cannot
 * reach the server is queued here, in IndexedDB, and replayed when the connection returns.
 * Everything else in the app refuses a write visibly instead of queueing it: a plan that
 * silently changes later is worse than a plan that says it was not saved.
 */
import type { StudyElementPayload } from '../api.ts';

export interface QueuedStudy {
  studyId: string;
  name: string;
  elements: StudyElementPayload[];
  queuedAt: string;
  attempts: number;
  /** The revision the engineer was looking at when the study was queued. */
  revision?: number;
}

const DB_NAME = 'leanzr-offline';
const STORE = 'study-queue';
const VERSION = 1;

export interface StudyQueueStore {
  put(entry: QueuedStudy): Promise<void>;
  all(): Promise<QueuedStudy[]>;
  remove(studyId: string): Promise<void>;
}

/** The store the tests use: the same contract, no browser. */
export function memoryStore(seed: QueuedStudy[] = []): StudyQueueStore & { entries: Map<string, QueuedStudy> } {
  const entries = new Map(seed.map((entry) => [entry.studyId, entry]));
  return {
    entries,
    async put(entry) { entries.set(entry.studyId, entry); },
    async all() { return [...entries.values()]; },
    async remove(studyId) { entries.delete(studyId); },
  };
}

function available(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'studyId' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      request.onsuccess = () => resolve(request.result as T);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

/** IndexedDB, the one that survives a reload. */
export function browserStore(): StudyQueueStore {
  return {
    async put(entry) {
      if (!available()) return;
      try { await withStore('readwrite', (store) => store.put(entry)); } catch { /* the draft in localStorage still holds it */ }
    },
    async all() {
      if (!available()) return [];
      try { return await withStore<QueuedStudy[]>('readonly', (store) => store.getAll()); } catch { return []; }
    },
    async remove(studyId) {
      if (!available()) return;
      try { await withStore('readwrite', (store) => store.delete(studyId)); } catch { /* replay retries next time */ }
    },
  };
}

const defaultStore = browserStore();

export const queueStudy = (entry: QueuedStudy, store: StudyQueueStore = defaultStore) => store.put(entry);

export const queuedStudies = (store: StudyQueueStore = defaultStore) => store.all();

export const dropQueuedStudy = (studyId: string, store: StudyQueueStore = defaultStore) => store.remove(studyId);

export interface FlushResult {
  synced: number;
  pending: number;
  conflictStudyId: string | null;
  reason: string | null;
}

/**
 * Push everything the queue holds. A push that cannot go through stays in the queue with its
 * reason: the study never disappears because the network or the server said no.
 */
export async function flushQueuedStudies(
  save: (entry: QueuedStudy) => Promise<'saved' | 'conflict' | 'retry'>,
  store: StudyQueueStore = defaultStore,
): Promise<FlushResult> {
  const queued = await store.all();
  const result: FlushResult = { synced: 0, pending: 0, conflictStudyId: null, reason: null };
  for (const entry of queued) {
    const outcome = await save(entry);
    if (outcome === 'saved') {
      await store.remove(entry.studyId);
      result.synced += 1;
    } else {
      result.pending += 1;
      if (outcome === 'conflict' && !result.conflictStudyId) result.conflictStudyId = entry.studyId;
    }
  }
  return result;
}

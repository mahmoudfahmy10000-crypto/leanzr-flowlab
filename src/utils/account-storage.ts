/**
 * What the browser keeps between visits belongs to one person.
 *
 * A line engineer's machine is often a shared factory PC. Everything this app writes to the
 * browser is a cache of what the server already holds, so the safe rule is: one account at a
 * time, and nothing left behind when the account changes. The offline draft queue is the one
 * exception worth protecting, because it can hold field work that has not reached the server
 * yet, so it survives its own owner signing back in and is dropped when somebody else does.
 */
const OWNER_KEY = 'leanzr_session_owner';
const APP_PREFIXES = ['leanzr_', 'leanzr:'];
const OFFLINE_DB = 'leanzr-offline';

const storage = (): Storage | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

const appKeys = (store: Storage): string[] => {
  const keys: string[] = [];
  for (let index = 0; index < store.length; index += 1) {
    const key = store.key(index);
    if (key && APP_PREFIXES.some((prefix) => key.startsWith(prefix))) keys.push(key);
  }
  return keys;
};

export function storageOwner(): string | null {
  const store = storage();
  return store ? store.getItem(OWNER_KEY) : null;
}

/** Everything except the owner marker, which the caller decides about. */
function wipeLocal(store: Storage) {
  for (const key of appKeys(store)) if (key !== OWNER_KEY) store.removeItem(key);
}

export function dropOfflineQueue(): void {
  try { indexedDB?.deleteDatabase(OFFLINE_DB); } catch { /* nothing stored, nothing to drop */ }
}

/**
 * Called whenever the app learns who is signed in. A different person on the same browser
 * starts from an empty workspace instead of reading the last person's work.
 */
export function claimStorageFor(userId: string): 'kept' | 'cleared' {
  const store = storage();
  if (!store) return 'kept';
  const owner = store.getItem(OWNER_KEY);
  if (owner === userId) return 'kept';
  wipeLocal(store);
  dropOfflineQueue();
  store.setItem(OWNER_KEY, userId);
  return 'cleared';
}

/**
 * Called on sign-out. The cached workspace always goes. The offline queue only goes when it is
 * empty: unsent field work is not thrown away on the way out, and the next person to sign in
 * on this browser clears it.
 */
export async function releaseStorage(): Promise<void> {
  const store = storage();
  if (!store) return;
  wipeLocal(store);
  let pending = 0;
  try {
    const { queuedStudies } = await import('../offline/studyQueue.ts');
    pending = (await queuedStudies()).length;
  } catch { pending = 0; }
  if (pending === 0) {
    dropOfflineQueue();
    store.removeItem(OWNER_KEY);
  }
}

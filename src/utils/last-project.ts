/** Remembers the line he works on, so opening the app lands on the morning screen. */
const KEY = 'leanzr_last_project';
const OWNER_KEY = 'leanzr_last_project_user';

export function rememberProject(id: string, userId?: string) {
  try {
    localStorage.setItem(KEY, id);
    if (userId) localStorage.setItem(OWNER_KEY, userId); else localStorage.removeItem(OWNER_KEY);
  } catch { /* storage blocked: the app still works */ }
}

/**
 * The line to reopen. It is only remembered for the person who opened it: on a shared browser the
 * next account must land on its own list, not on a line it cannot read.
 */
export function lastProject(userId?: string): string | null {
  try {
    const id = localStorage.getItem(KEY);
    if (!id) return null;
    if (!userId) return id;
    const owner = localStorage.getItem(OWNER_KEY);
    // No recorded owner means the line was opened before this was tracked; the signed-in person
    // claims it. An owner who is somebody else means the line is not theirs: do not reopen it.
    return !owner || owner === userId ? id : null;
  } catch { return null; }
}

/**
 * Ties the remembered line to the person signed in. A different account on the same browser drops
 * it, so nobody is dropped onto a line they cannot read.
 */
export function claimLastProject(userId: string) {
  try {
    if (!localStorage.getItem(KEY)) return;
    const owner = localStorage.getItem(OWNER_KEY);
    if (owner && owner !== userId) { forgetProject(); return; }
    localStorage.setItem(OWNER_KEY, userId);
  } catch { /* storage blocked: the app still works */ }
}

export function forgetProject() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

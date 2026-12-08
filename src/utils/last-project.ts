/** Remembers the line he works on, so opening the app lands on the morning screen. */
const KEY = 'leanzr_last_project';

export function rememberProject(id: string) {
  try { localStorage.setItem(KEY, id); } catch { /* storage blocked: the app still works */ }
}

export function lastProject(): string | null {
  try { return localStorage.getItem(KEY) || null; } catch { return null; }
}

export function forgetProject() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}

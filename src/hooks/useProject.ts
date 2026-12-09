/** Project loading, saving and the offline copy that keeps a shift from being lost. */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiRequestError, type ProjectMeta } from '../api.ts';
import type { FlowProject } from '../types/flowlab.ts';
import { withDefaults } from '../utils/project-defaults.ts';
import { connectionSignalFor, nextOnlineState } from '../utils/connection.ts';

export interface ProjectState {
  status: 'loading' | 'ready' | 'error';
  project: FlowProject | null;
  meta: ProjectMeta | null;
  error: string | null;
  /** The failure that produced `error`, so the screen can turn it into a sentence. */
  problem?: unknown;
  offline: boolean;
  cachedAt: string | null;
}

export type SaveOutcome =
  | { ok: true; revision: number }
  | { ok: false; conflict: true; server: { revision: number; data: FlowProject; updatedAt: string } }
  | { ok: false; conflict: false; error: string; problem: unknown };

const cacheKey = (id: string) => `leanzr_plan_${id}`;

export function readCachedPlan(projectId: string): { savedAt: string; data: FlowProject; meta: ProjectMeta } | null {
  try {
    const raw = localStorage.getItem(cacheKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt: string; data: FlowProject; meta: ProjectMeta };
    return parsed?.data ? parsed : null;
  } catch { return null; }
}

function writeCache(projectId: string, data: FlowProject, meta: ProjectMeta) {
  try {
    localStorage.setItem(cacheKey(projectId), JSON.stringify({ savedAt: new Date().toISOString(), data, meta }));
  } catch { /* storage full or blocked: the server copy is still the record */ }
}

export function useProject(projectId: string) {
  // The connection is tracked separately from the load result: a line engineer can lose
  // the network after the project is open, and a save then has to say so instead of hanging.
  // It starts optimistic and only a request that failed at the network layer turns it off, so a
  // wrong navigator.onLine can never block an edit the server would have accepted.
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const up = () => setOnline((current) => nextOnlineState(current, 'hint_online'));
    const down = () => setOnline((current) => nextOnlineState(current, 'hint_offline'));
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);

  const [state, setState] = useState<ProjectState>({
    status: 'loading', project: null, meta: null, error: null, offline: false, cachedAt: null,
  });

  const load = useCallback(async () => {
    try {
      const result = await api.project(projectId);
      const project = withDefaults(result.data as FlowProject);
      setOnline((current) => nextOnlineState(current, 'request_answered'));
      writeCache(projectId, project, result.project);
      setState({ status: 'ready', project, meta: result.project, error: null, offline: false, cachedAt: null });
    } catch (problem) {
      // An answer with an error code still proves the server is reachable.
      setOnline((current) => nextOnlineState(current, connectionSignalFor(problem)));
      // A cached copy stands in only when the network failed. A 401 or a 404 is an answer, and
      // showing a stale copy instead would hide "your session ended" or "this line is gone".
      const cached = connectionSignalFor(problem) === 'request_failed' ? readCachedPlan(projectId) : null;
      if (cached) {
        setState({
          status: 'ready', project: withDefaults(cached.data), meta: cached.meta, error: null,
          offline: true, cachedAt: cached.savedAt,
        });
      } else {
        setState({
          status: 'error', project: null, meta: null, offline: false, cachedAt: null,
          error: problem instanceof ApiRequestError ? problem.code : 'network_unreachable',
          problem,
        });
      }
    }
  }, [projectId]);

  useEffect(() => { void load(); }, [load]);

  /**
   * `revision` overrides the revision this save is based on. It exists for one case: keeping my
   * work after a conflict, where the base is the revision the server actually holds, not the one
   * this tab loaded. Without it the retry re-sends the same stale number and conflicts forever.
   */
  const save = useCallback(async (candidate: FlowProject, note?: string, options: { revision?: number } = {}): Promise<SaveOutcome> => {
    const meta = state.meta;
    if (!meta) return { ok: false, conflict: false, error: 'no_project', problem: null };
    // No connection gate here: the request is the test. A save the server accepts is proof the
    // line is reachable, whatever the device's network flag says.
    try {
      const result = await api.saveProject(projectId, candidate, options.revision ?? meta.revision, note);
      const saved = withDefaults(result.data as FlowProject);
      const nextMeta: ProjectMeta = { ...meta, revision: result.project.revision, updatedAt: result.project.updatedAt };
      setOnline((current) => nextOnlineState(current, 'request_answered'));
      writeCache(projectId, saved, nextMeta);
      setState({ status: 'ready', project: saved, meta: nextMeta, error: null, offline: false, cachedAt: null });
      return { ok: true, revision: result.project.revision };
    } catch (problem) {
      setOnline((current) => nextOnlineState(current, connectionSignalFor(problem)));
      if (problem instanceof ApiRequestError && problem.status === 409) {
        const body = problem.body as { current: { revision: number; data: FlowProject; updatedAt: string } };
        return { ok: false, conflict: true, server: body.current };
      }
      writeCache(projectId, candidate, meta);
      return {
        ok: false, conflict: false,
        error: problem instanceof ApiRequestError ? problem.code : 'network_unreachable',
        problem,
      };
    }
  }, [projectId, state.meta]);

  /** Accept a value already held on the client (after a conflict resolution). */
  const adopt = useCallback((project: FlowProject, meta: ProjectMeta) => {
    writeCache(projectId, project, meta);
    setState({ status: 'ready', project, meta, error: null, offline: false, cachedAt: null });
  }, [projectId]);

  return { state, load, save, adopt, online };
}

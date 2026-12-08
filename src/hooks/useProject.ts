/** Project loading, saving and the offline copy that keeps a shift from being lost. */
import { useCallback, useEffect, useState } from 'react';
import { api, ApiRequestError, type ProjectMeta } from '../api.ts';
import type { FlowProject } from '../types/flowlab.ts';
import { withDefaults } from '../utils/project-defaults.ts';

export interface ProjectState {
  status: 'loading' | 'ready' | 'error';
  project: FlowProject | null;
  meta: ProjectMeta | null;
  error: string | null;
  offline: boolean;
  cachedAt: string | null;
}

export type SaveOutcome =
  | { ok: true; revision: number }
  | { ok: false; conflict: true; server: { revision: number; data: FlowProject; updatedAt: string } }
  | { ok: false; conflict: false; error: string };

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
  const [online, setOnline] = useState<boolean>(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true);
    const down = () => setOnline(false);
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
      writeCache(projectId, project, result.project);
      setState({ status: 'ready', project, meta: result.project, error: null, offline: false, cachedAt: null });
    } catch (problem) {
      const cached = readCachedPlan(projectId);
      if (cached) {
        setState({
          status: 'ready', project: withDefaults(cached.data), meta: cached.meta, error: null,
          offline: true, cachedAt: cached.savedAt,
        });
      } else {
        setState({
          status: 'error', project: null, meta: null, offline: false, cachedAt: null,
          error: problem instanceof ApiRequestError ? problem.code : 'network',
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
    if (!meta) return { ok: false, conflict: false, error: 'no_project' };
    if (!online) return { ok: false, conflict: false, error: 'offline' };
    try {
      const result = await api.saveProject(projectId, candidate, options.revision ?? meta.revision, note);
      const saved = withDefaults(result.data as FlowProject);
      const nextMeta: ProjectMeta = { ...meta, revision: result.project.revision, updatedAt: result.project.updatedAt };
      writeCache(projectId, saved, nextMeta);
      setState({ status: 'ready', project: saved, meta: nextMeta, error: null, offline: false, cachedAt: null });
      return { ok: true, revision: result.project.revision };
    } catch (problem) {
      if (problem instanceof ApiRequestError && problem.status === 409) {
        const body = problem.body as { current: { revision: number; data: FlowProject; updatedAt: string } };
        return { ok: false, conflict: true, server: body.current };
      }
      writeCache(projectId, candidate, meta);
      return { ok: false, conflict: false, error: problem instanceof ApiRequestError ? problem.code : 'network' };
    }
  }, [projectId, state.meta, online]);

  /** Accept a value already held on the client (after a conflict resolution). */
  const adopt = useCallback((project: FlowProject, meta: ProjectMeta) => {
    writeCache(projectId, project, meta);
    setState({ status: 'ready', project, meta, error: null, offline: false, cachedAt: null });
  }, [projectId]);

  return { state, load, save, adopt, online };
}

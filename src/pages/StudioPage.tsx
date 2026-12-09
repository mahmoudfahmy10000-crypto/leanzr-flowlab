import React, { useState } from 'react';
import { api, type OrgInfo, type RevisionEntry, type SessionUser } from '../api.ts';
import { useProject } from '../hooks/useProject.ts';
import type { FlowProject } from '../types/flowlab.ts';
import { StudioWorkspace } from '../studio/StudioWorkspace.tsx';
import { Banner, buttonClass, ghostButtonClass, Spinner } from '../components/Shell.tsx';
import { useI18n } from '../i18n/index.tsx';
import { navigate } from '../router.ts';
import { apiErrorMessage } from '../api-errors.ts';

export function StudioPage({ projectId, onSignOut, onOpenStudy, onOpenReport }: {
  projectId: string;
  user: SessionUser;
  org: OrgInfo | null;
  onSignOut: () => void;
  onOpenStudy: () => void;
  onOpenReport: () => void;
}) {
  const { t, formatNumber } = useI18n();
  const { state, load, save, adopt, online } = useProject(projectId);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ revision: number; data: FlowProject } | null>(null);
  const [history, setHistory] = useState<RevisionEntry[] | null>(null);

  if (state.status === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-slate-950"><Spinner label={t('Loading')} /></div>;
  }
  if (state.status === 'error' || !state.project || !state.meta) {
    return (
      <div className="mx-auto max-w-lg space-y-3 p-6">
        <Banner tone="danger">{apiErrorMessage(state.problem ?? { code: state.error }, t)}</Banner>
        <button type="button" className={buttonClass} onClick={() => void load()}>{t('Retry')}</button>
      </div>
    );
  }

  const commit = async (candidate: FlowProject, note?: string): Promise<boolean> => {
    // The save is attempted even when the device reports no network: the request is the test,
    // and the message comes from what actually happened.
    setSaving(true);
    setSaveError(null);
    const outcome = await save(candidate, note);
    setSaving(false);
    if (outcome.ok) return true;
    if (outcome.conflict) {
      setConflict({ revision: outcome.server.revision, data: outcome.server.data });
      return false;
    }
    setSaveError(apiErrorMessage(outcome.problem ?? { code: outcome.error }, t));
    return false;
  };

  const openHistory = async () => {
    try {
      const result = await api.revisions(projectId);
      setHistory(result.revisions);
    } catch (problem) {
      setSaveError(apiErrorMessage(problem, t));
    }
  };

  return (
    <>
      {!online && (
        <Banner tone="warn">{t('No connection to the server. Saving is paused until the connection is back.')}</Banner>
      )}
      {state.offline && (
        <div className="bg-amber-500/15 px-4 py-2 text-center text-xs text-amber-200">
          {t('Showing the last plan saved on this device')} · {state.cachedAt ? new Date(state.cachedAt).toLocaleString() : '—'}
        </div>
      )}
      <StudioWorkspace
        project={state.project}
        revision={state.meta.revision}
        access={state.meta.access ?? 'read'}
        saving={saving}
        saveError={saveError}
        offline={!online}
        onCommit={commit}
        onOpenReport={onOpenReport}
        onOpenStudy={onOpenStudy}
        onShowHistory={() => void openHistory()}
        onBack={() => navigate('/projects')}
        onSignOut={onSignOut}
      />

      {conflict && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div className="w-full max-w-lg space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5">
            <h2 className="text-lg font-semibold">{t('Conflicting save')}</h2>
            <p className="text-sm text-slate-300">
              {t('Someone else saved this line while you were editing. Your changes are still here.')}{' '}
              {t('Revision')} {formatNumber(conflict.revision, 0)}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={buttonClass}
                onClick={async () => {
                  // Rebase onto the revision the server holds, then save my work as the next one.
                  const outcome = await save(state.project!, t('Kept my changes over a concurrent save'), { revision: conflict.revision });
                  if (outcome.ok) setConflict(null);
                }}
              >
                {t('Keep mine')}
              </button>
              <button
                type="button"
                className={ghostButtonClass}
                onClick={() => {
                  adopt(conflict.data, { ...state.meta!, revision: conflict.revision });
                  setConflict(null);
                }}
              >
                {t('Take theirs')}
              </button>
            </div>
          </div>
        </div>
      )}

      {history && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div className="w-full max-w-2xl space-y-3 rounded-2xl border border-slate-700 bg-slate-900 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{t('History')}</h2>
              <button type="button" className={ghostButtonClass} onClick={() => setHistory(null)}>{t('Close')}</button>
            </div>
            <p className="text-xs text-slate-400">{t('Every save keeps the previous revision, so nothing is lost.')}</p>
            <ul className="max-h-[60vh] divide-y divide-slate-800 overflow-y-auto text-sm">
              {history.map((entry) => (
                <li key={entry.revision} className="flex items-center justify-between gap-2 py-2">
                  <div>
                    <div className="font-medium">{t('Revision')} {formatNumber(entry.revision, 0)} · {entry.createdByName}</div>
                    <div className="text-xs text-slate-400">{new Date(entry.createdAt).toLocaleString()} {entry.note && `· ${entry.note}`}</div>
                  </div>
                  <button
                    type="button"
                    className="text-xs text-cyan-300 underline"
                    onClick={async () => {
                      await api.restoreRevision(projectId, entry.revision);
                      await load();
                      setHistory(null);
                      setSaveError(null);
                    }}
                  >
                    {t('Restore this revision')}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

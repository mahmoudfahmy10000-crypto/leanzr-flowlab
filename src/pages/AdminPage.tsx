import React, { useEffect, useState } from 'react';
import { api, ApiRequestError, type AdminOrgDetail, type AdminOrgRow, type SessionUser } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, ghostButtonClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { navigate } from '../router.ts';
import { PLAN_WORDS, STATUS_WORDS } from '../utils/plan-labels.ts';

/**
 * The view across factories. It is read-only on purpose: seeing every factory is a different
 * power from changing one, and the second one should never be one click away from the first.
 */
export function AdminPage({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const [orgs, setOrgs] = useState<AdminOrgRow[] | null>(null);
  const [open, setOpen] = useState<AdminOrgDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try { setOrgs(await api.adminOrgs()); }
      catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
    };
    void load();
  }, []);

  const openOrg = async (id: string) => {
    try { setOpen(await api.adminOrg(id)); }
    catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('Factories')}</div>
            <div className="text-xs text-slate-400">{t('Signed in as')} {user.name}</div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <button type="button" className={ghostButtonClass} onClick={() => navigate('/projects')}>{t('Back to projects')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-4 px-4 py-6">
        {error && <Banner tone="danger">{error}</Banner>}
        {orgs === null && <Spinner label={t('Loading')} />}
        {orgs?.length === 0 && <Banner tone="info">{t('No factories yet.')}</Banner>}
        {orgs && orgs.length > 0 && (
          <table className="w-full text-sm">
            <thead className="text-xs text-slate-400">
              <tr>
                <th className="p-2 text-start">{t('Factory')}</th>
                <th className="p-2 text-start">{t('Current plan')}</th>
                <th className="p-2 text-start">{t('Status')}</th>
                <th className="p-2 text-start">{t('Members')}</th>
                <th className="p-2 text-start">{t('Lines')}</th>
                <th className="p-2 text-start">{t('Last saved')}</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {orgs.map((org) => (
                <tr key={org.id}>
                  <td className="p-2">{org.name}</td>
                  <td className="p-2">{t(PLAN_WORDS[org.plan] ?? 'Current plan')}</td>
                  <td className="p-2">{t(STATUS_WORDS[org.subscription_status] ?? 'Status')}</td>
                  <td className="p-2 tabular-nums">{formatNumber(Number(org.members), 0)}</td>
                  <td className="p-2 tabular-nums">{formatNumber(Number(org.projects), 0)}</td>
                  <td className="p-2 text-xs text-slate-400">{org.last_activity ? new Date(org.last_activity).toLocaleString() : '—'}</td>
                  <td className="p-2 text-end">
                    <button type="button" className="text-xs text-cyan-300 underline" onClick={() => void openOrg(org.id)}>{t('Open')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {open && (
          <section className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{open.org.name}</h2>
              <button type="button" className={ghostButtonClass} onClick={() => setOpen(null)}>{t('Close')}</button>
            </div>
            <div className="text-xs text-slate-400">{t(PLAN_WORDS[open.org.plan] ?? 'Current plan')} · {t(STATUS_WORDS[open.org.subscription_status] ?? 'Status')}</div>
            <div>
              <div className="text-sm font-medium">{t('Team')}</div>
              <ul className="mt-1 divide-y divide-slate-800 text-sm">
                {open.members.map((member) => (
                  <li key={member.email} className="flex items-center justify-between py-1">
                    <span>{member.name} <span className="text-xs text-slate-500">{member.email}</span></span>
                    <span className="text-xs text-slate-400">{member.role}{member.disabled_at ? ` · ${t('Turned off')}` : ''}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <div className="text-sm font-medium">{t('Projects')}</div>
              <ul className="mt-1 divide-y divide-slate-800 text-sm">
                {open.projects.length === 0 && <li className="py-1 text-slate-400">{t('No projects yet. Create the first line.')}</li>}
                {open.projects.map((project) => (
                  <li key={project.id} className="flex items-center justify-between py-1">
                    <span>{project.name}</span>
                    <span className="text-xs text-slate-400">{t('Revision')} {formatNumber(project.revision, 0)}</span>
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-slate-500">{t('This view is read-only: it can look at a factory, not change it.')}</p>
          </section>
        )}
      </main>
    </div>
  );
}

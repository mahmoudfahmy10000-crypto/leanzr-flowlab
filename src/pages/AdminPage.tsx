import React, { useEffect, useState } from 'react';
import { api, ApiRequestError, type AdminOrgDetail, type AdminOrgRow, type SessionUser } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, ghostButtonClass, inputClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { navigate } from '../router.ts';
import { PLAN_WORDS, STATUS_WORDS } from '../utils/plan-labels.ts';

const PLANS = ['trial', 'starter', 'pro', 'past_due', 'canceled'] as const;
const STATUSES = ['trialing', 'active', 'past_due', 'canceled'] as const;

/**
 * The view across factories. Read-only by default, with explicit manual B2B plan activation
 * inside the opened factory detail panel for invoice / bank-transfer contracts.
 */
export function AdminPage({ user, onSignOut }: { user: SessionUser; onSignOut: () => void }) {
  const { t, formatNumber } = useI18n();
  const [orgs, setOrgs] = useState<AdminOrgRow[] | null>(null);
  const [open, setOpen] = useState<AdminOrgDetail | null>(null);
  const [planDraft, setPlanDraft] = useState<string>('pro');
  const [statusDraft, setStatusDraft] = useState<string>('active');
  const [savingPlan, setSavingPlan] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      try { setOrgs(await api.adminOrgs()); }
      catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
    };
    void load();
  }, []);

  const openOrg = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      const detail = await api.adminOrg(id);
      setOpen(detail);
      setPlanDraft(detail.org.plan);
      setStatusDraft(detail.org.subscription_status);
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    }
  };

  const savePlan = async () => {
    if (!open) return;
    setSavingPlan(true);
    setError(null);
    setNotice(null);
    try {
      const { org } = await api.adminSetOrgPlan(open.org.id, planDraft, statusDraft);
      setOpen({ ...open, org });
      setOrgs((prev) => prev ? prev.map((row) => (row.id === org.id ? { ...row, plan: org.plan, subscription_status: org.subscription_status } : row)) : prev);
      setNotice(t('Saved'));
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    } finally {
      setSavingPlan(false);
    }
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
        {notice && <Banner tone="info">{notice}</Banner>}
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

            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <label className="text-xs text-slate-300">
                <div className="mb-1">{t('Current plan')}</div>
                <select className={inputClass} value={planDraft} onChange={(e) => setPlanDraft(e.target.value)}>
                  {PLANS.map((p) => <option key={p} value={p}>{t(PLAN_WORDS[p] ?? p)}</option>)}
                </select>
              </label>
              <label className="text-xs text-slate-300">
                <div className="mb-1">{t('Status')}</div>
                <select className={inputClass} value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)}>
                  {STATUSES.map((s) => <option key={s} value={s}>{t(STATUS_WORDS[s] ?? s)}</option>)}
                </select>
              </label>
              <button type="button" className={buttonClass} disabled={savingPlan} onClick={() => void savePlan()}>
                {savingPlan ? t('Saving') : t('Save plan')}
              </button>
            </div>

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
          </section>
        )}
      </main>
    </div>
  );
}

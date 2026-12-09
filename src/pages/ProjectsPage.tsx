import React, { useEffect, useState } from 'react';
import { api, ApiRequestError, type FactorySummary, type OrgInfo, type OrgMember, type ProjectMeta, type SessionUser } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, Field, ghostButtonClass, inputClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { BackupPanel } from '../components/BackupPanel.tsx';
import { lastProject, rememberProject } from '../utils/last-project.ts';
import { navigate } from '../router.ts';
import { emptyProject, starterProject } from '../utils/project-defaults.ts';
import { findSector, projectForSector, sectorTemplates } from '../utils/sector-templates.ts';


function SharePanel({ projectId, onError }: { projectId: string; onError: (message: string) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<{ user_id: string; name: string; email: string; access: string }[]>([]);
  const [email, setEmail] = useState('');
  const [access, setAccess] = useState<'read' | 'write'>('read');
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try { setShares(await api.shares(projectId)); }
    catch { /* the panel simply stays empty */ }
  };

  const add = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try { await api.share(projectId, email.trim(), access); setEmail(''); await load(); }
    catch (problem) {
      const known: Record<string, string> = {
        user_not_found: t('No account with that address yet.'),
        already_in_factory: t('That person already works in this factory.'),
        not_your_project: t('Only the factory that owns this line can share it.'),
      };
      onError(problem instanceof ApiRequestError ? (known[problem.code] ?? problem.code) : t('Something went wrong. Nothing was saved.'));
    } finally { setBusy(false); }
  };

  return (
    <div className="mt-2 text-xs">
      <button
        type="button"
        className="text-slate-400 underline hover:text-cyan-300"
        onClick={async () => { const next = !open; setOpen(next); if (next) await load(); }}
      >
        {t('Share with somebody outside this factory')}
      </button>
      {open && (
        <div className="mt-2 space-y-2 rounded-lg border border-slate-800 p-2">
          <form onSubmit={add} className="flex flex-wrap items-center gap-2">
            <input className="rounded border border-slate-700 bg-slate-900 px-2 py-1" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder={t('Email')} required />
            <select className="rounded border border-slate-700 bg-slate-900 px-2 py-1" value={access} onChange={(event) => setAccess(event.target.value as 'read' | 'write')}>
              <option value="read">{t('Can read')}</option>
              <option value="write">{t('Can edit')}</option>
            </select>
            <button type="submit" className="text-cyan-300 underline" disabled={busy}>{t('Share')}</button>
          </form>
          {shares.length === 0 && <div className="text-slate-500">{t('Not shared with anyone.')}</div>}
          {shares.map((share) => (
            <div key={share.user_id} className="flex items-center justify-between gap-2">
              <span>{share.name} <span className="text-slate-500">{share.email}</span> · {share.access === 'write' ? t('Can edit') : t('Can read')}</span>
              <button
                type="button"
                className="text-rose-300 underline"
                onClick={async () => { try { await api.unshare(projectId, share.user_id); await load(); } catch { onError(t('Something went wrong. Nothing was saved.')); } }}
              >
                {t('Stop sharing')}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ProjectsPage({ user, org, onSignOut, onChangePassword }: {
  user: SessionUser;
  org: OrgInfo | null;
  onSignOut: () => void;
  onChangePassword: () => void;
}) {
  const { t, formatNumber, locale } = useI18n();
  const [projects, setProjects] = useState<ProjectMeta[] | null>(null);
  const [members, setMembers] = useState<OrgMember[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  // The factory's own sector, when it gave one at sign-up, is the natural default here.
  const [startFrom, setStartFrom] = useState<string>(org?.sector && findSector(org.sector) ? org.sector : 'sample');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<'engineer' | 'viewer'>('engineer');
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [orgs, setOrgs] = useState<FactorySummary[]>([]);
  const [factoryName, setFactoryName] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const load = async () => {
    try {
      const [list, organisation, factories] = await Promise.all([api.projects(), api.org(), api.factories()]);
      setProjects(list.projects);
      setMembers(organisation.members);
      setOrgs(factories);
      setFactoryName((current) => current || organisation.org?.name || '');
      // One line and nothing remembered yet: open it, so the first screen is the morning answer.
      if (!lastProject() && list.projects.length === 1) {
        rememberProject(list.projects[0].id);
        navigate(`/p/${list.projects[0].id}`);
      }
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    }
  };

  useEffect(() => { void load(); }, []);

  const create = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = startFrom === 'sample'
        ? starterProject(name.trim() || undefined)
        : startFrom === 'empty'
          ? emptyProject(name.trim() || 'خط جديد')
          : projectForSector(startFrom) ?? starterProject(name.trim() || undefined);
      const result = await api.createProject({ ...data, name: name.trim() || data.name });
      navigate(`/p/${result.project.id}`);
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    } finally {
      setBusy(false);
    }
  };

  const invite = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await api.addMember({ email: inviteEmail.trim(), name: inviteName.trim(), role: inviteRole });
      // An existing account joins with its own password: there is nothing to hand over.
      setTempPassword(result.temporaryPassword);
      setNote(result.existingAccount ? t('That address already has an account. It now belongs to this factory with the role you chose, and keeps its own password.') : null);
      setInviteEmail('');
      setInviteName('');
      await load();
    } catch (problem) {
      setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/50">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div>
            <div className="text-lg font-bold">{t('LEANZR FlowLab')}</div>
            <div className="text-xs text-slate-400">
              {org?.name} · {t('Signed in as')} {user.name}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            {user.isSuperAdmin && (
              <button type="button" className={ghostButtonClass} onClick={() => navigate('/admin')}>{t('Factories')}</button>
            )}
            {org?.role === 'owner' && (
              <button type="button" className={ghostButtonClass} onClick={() => navigate('/billing')}>{t('Subscription')}</button>
            )}
            <button type="button" className={ghostButtonClass} onClick={onChangePassword}>{t('Change password')}</button>
            <button type="button" className={ghostButtonClass} onClick={onSignOut}>{t('Sign out')}</button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        {error && <Banner tone="danger">{error}</Banner>}

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h1 className="text-xl font-semibold">{t('Projects')}</h1>
            <button type="button" className={buttonClass} onClick={() => setCreating((open) => !open)}>
              {t('New project')}
            </button>
          </div>

          {creating && (
            <form onSubmit={create} className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
              <Field label={t('Project name')}>
                <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
              </Field>
              <Field label={t('Start the line from')}>
                <select className={inputClass} value={startFrom} onChange={(event) => setStartFrom(event.target.value)}>
                  <optgroup label={t('Sector templates')}>
                    {sectorTemplates.map((template) => (
                      <option key={template.id} value={template.id}>
                        {locale === 'ar' ? template.nameAr : template.nameEn} · {template.product}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={t('Other starting points')}>
                    <option value="sample">{t('Start from the sample line')}</option>
                    <option value="empty">{t('General blank line')}</option>
                  </optgroup>
                </select>
              </Field>
              <p className="text-xs text-slate-400">
                {t('Every template loads fully editable: rename the operations, change the times, add or delete a station. Nothing about it stays locked.')}
              </p>
              <button type="submit" className={buttonClass} disabled={busy}>{busy ? t('Working') : t('Create project')}</button>
            </form>
          )}

          <BackupPanel onRestored={() => { void load(); }} />

          {projects === null && <Spinner label={t('Loading')} />}
          {projects?.length === 0 && <Banner tone="info">{t('No projects yet. Create the first line.')}</Banner>}
          <ul className="grid gap-3 sm:grid-cols-2">
            {projects?.map((project) => (
              <li key={project.id} className="rounded-xl border border-slate-800 bg-slate-900/40 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <button type="button" className="text-start text-base font-semibold hover:text-cyan-300" onClick={() => navigate(`/p/${project.id}`)}>
                      {project.name}
                    </button>
                    <div className="text-xs text-slate-400">
                      {project.partNumber || '—'} · {t('Revision')} {formatNumber(project.revision, 0)}
                      {project.shared && <> · {t('Shared')}</>}
                    </div>
                    <div className="text-xs text-slate-500">
                      {t('Last saved')}: {new Date(project.updatedAt).toLocaleString()} {t('by')} {project.updatedByName || '—'}
                    </div>
                  </div>
                  <button type="button" className={ghostButtonClass} onClick={() => navigate(`/p/${project.id}`)}>{t('Open')}</button>
                </div>
                {(org?.role === 'owner' || org?.role === 'engineer') && !project.shared && (
                  <SharePanel projectId={project.id} onError={setError} />
                )}
                <div className="mt-3 flex gap-2 text-xs">
                  <button
                    type="button"
                    className="text-slate-400 underline hover:text-white"
                    onClick={async () => {
                      await api.duplicateProject(project.id, `${project.name} (copy)`);
                      await load();
                    }}
                  >
                    {t('Duplicate')}
                  </button>
                  <button
                    type="button"
                    className="text-slate-400 underline hover:text-rose-300"
                    onClick={async () => {
                      await api.archiveProject(project.id);
                      await load();
                    }}
                  >
                    {t('Archive')}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>

        <section className="space-y-3">
          <h2 className="text-lg font-semibold">{t('Team')}</h2>
          <ul className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/40 text-sm">
            {members.map((member) => {
              const isSelf = member.id === user.id;
              const canManage = org?.role === 'owner' && !isSelf && member.role !== 'owner';
              return (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                  <span>
                    {member.name} <span className="text-xs text-slate-500">{member.email}</span>
                    {member.disabled_at && <span className="ms-2 rounded-full bg-rose-500/20 px-2 py-0.5 text-xs text-rose-200">{t('Turned off')}</span>}
                  </span>
                  <span className="flex items-center gap-2">
                    {canManage ? (
                      <select
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs"
                        value={member.role}
                        onChange={async (event) => {
                          const role = event.target.value as 'engineer' | 'viewer';
                          try { await api.setMemberRole(member.id, role); await load(); }
                          catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
                        }}
                      >
                        <option value="engineer">{t('Engineer')}</option>
                        <option value="viewer">{t('Viewer')}</option>
                      </select>
                    ) : (
                      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-xs">
                        {member.role === 'owner' ? t('Owner') : member.role === 'engineer' ? t('Engineer') : t('Viewer')}
                      </span>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        className="text-xs text-slate-400 underline hover:text-rose-300"
                        onClick={async () => {
                          try { await (member.disabled_at ? api.enableMember(member.id) : api.disableMember(member.id)); await load(); }
                          catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
                        }}
                      >
                        {member.disabled_at ? t('Turn back on') : t('Turn off')}
                      </button>
                    )}
                    {canManage && (
                      <button
                        type="button"
                        className="text-xs text-slate-400 underline hover:text-cyan-300"
                        onClick={async () => {
                          if (!window.confirm(t('Hand the factory over to {name}? You become an engineer and lose the owner controls.', { name: member.name }))) return;
                          try { await api.transferOwnership(member.id); await load(); }
                          catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
                        }}
                      >
                        {t('Make owner')}
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
          {org?.role === 'owner' && (
            <form
              className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-800 bg-slate-900/40 p-4"
              onSubmit={async (event) => {
                event.preventDefault();
                try { await api.renameOrg(factoryName); setNote(t('Factory name saved.')); await load(); }
                catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
              }}
            >
              <Field label={t('Factory name')}>
                <input className={inputClass} value={factoryName} onChange={(event) => setFactoryName(event.target.value)} required />
              </Field>
              <button type="submit" className={ghostButtonClass}>{t('Save the name')}</button>
            </form>
          )}
          {orgs.length > 1 && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/40 p-4">
              <span className="text-sm text-slate-300">{t('This account belongs to more than one factory')}</span>
              <select
                className={inputClass}
                value={org?.id ?? ''}
                onChange={async (event) => {
                  const target = event.target.value;
                  if (!target || target === org?.id) return;
                  try { await api.switchOrg(target); window.location.reload(); }
                  catch (problem) { setError(problem instanceof ApiRequestError ? problem.code : t('Something went wrong. Nothing was saved.')); }
                }}
              >
                {orgs.map((factory) => <option key={factory.id} value={factory.id}>{factory.name}</option>)}
              </select>
            </div>
          )}
          {note && <Banner tone="ok">{note}</Banner>}
          {org?.role === 'owner' && (
            <form onSubmit={invite} className="grid gap-2 rounded-xl border border-slate-800 bg-slate-900/40 p-4 sm:grid-cols-4">
              <Field label={t('Add a team member')}>
                <input className={inputClass} value={inviteName} onChange={(event) => setInviteName(event.target.value)} required />
              </Field>
              <Field label={t('Email')}>
                <input className={inputClass} type="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} required />
              </Field>
              <Field label={t('Role')}>
                <select className={inputClass} value={inviteRole} onChange={(event) => setInviteRole(event.target.value as 'engineer' | 'viewer')}>
                  <option value="engineer">{t('Engineer')}</option>
                  <option value="viewer">{t('Viewer')}</option>
                </select>
              </Field>
              <div className="flex items-end">
                <button type="submit" className={buttonClass} disabled={busy}>{t('Invite')}</button>
              </div>
            </form>
          )}
          {tempPassword && (
            <Banner tone="warn" title={t('Temporary password (shown once, they change it on first sign-in)')}>
              <code className="text-lg font-bold tracking-wider">{tempPassword}</code>
            </Banner>
          )}
        </section>
      </main>
    </div>
  );
}

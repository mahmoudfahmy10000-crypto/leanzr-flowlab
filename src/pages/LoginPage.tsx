import React, { useState } from 'react';
import { api, ApiRequestError, type OrgInfo, type SessionUser } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, Field, inputClass, LanguageToggle } from '../components/Shell.tsx';
import { GENERAL_TEMPLATE_ID, projectForSector, sectorTemplates } from '../utils/sector-templates.ts';
import { emptyProject } from '../utils/project-defaults.ts';

export function LoginPage({ onSignedIn }: { onSignedIn: (user: SessionUser, org: OrgInfo | null) => void }) {
  const { t, locale } = useI18n();
  const [mode, setMode] = useState<'signin' | 'register' | 'forgot'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [orgName, setOrgName] = useState('');
  const [sector, setSector] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  /**
   * A new factory opens on its sector's line instead of an empty screen. The line it gets is an
   * ordinary project: the studio edits it like any other. If this fails the account is still
   * made and the projects screen offers the same choice again.
   */
  const seedFirstLine = async (chosen: string) => {
    if (!chosen) return;
    const project = chosen === GENERAL_TEMPLATE_ID ? emptyProject('خط جديد') : projectForSector(chosen);
    if (!project) return;
    try { await api.createProject(project); } catch { /* nothing was lost: the picker is on the projects screen */ }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      if (mode === 'forgot') {
        await api.forgotPassword(email.trim());
        setNotice(t('If that address has an account, a reset link is on its way.'));
        return;
      }
      const result = mode === 'signin'
        ? await api.login(email.trim(), password)
        : await api.register({ email: email.trim(), name: name.trim(), password, orgName: orgName.trim(), sector: sector || null });
      if (mode === 'register') await seedFirstLine(sector);
      onSignedIn(result.user, result.org);
    } catch (problem) {
      if (problem instanceof ApiRequestError) {
        const known: Record<string, string> = {
          invalid_credentials: t('Wrong email or password.'),
          email_already_registered: t('That email already has an account. Sign in instead.'),
          password_too_short: t('Password must be at least 8 characters.'),
          name_too_short: t('Enter your name and the factory name.'),
          too_many_attempts: t('Too many attempts. Wait a few minutes.'),
          invalid_email: t('Enter a valid email address.'),
          mail_not_configured: t('This installation cannot send email yet, so a reset link cannot be delivered. Ask the factory owner to set the mail settings.'),
          token_invalid: t('That link has expired or was already used. Ask for a new one.'),
          network_unreachable: t('The server could not be reached. Check that it is running, then try again.'),
          credentials_invalid: t('Wrong email or password.'),
          email_taken: t('That email already has an account. Sign in instead.'),
        };
        setError(known[problem.code] ?? `${t('Something went wrong. Nothing was saved.')} (${problem.code})`);
      } else {
        setError(t('The server could not be reached. Your work stays on this screen; do not close the tab.'));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-between">
          <div>
            <div className="text-2xl font-bold tracking-tight">{t('LEANZR FlowLab')}</div>
            <div className="text-sm text-slate-400">{t('Line balancing studio')}</div>
          </div>
          <LanguageToggle />
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <h1 className="text-lg font-semibold">
            {mode === 'signin' ? t('Sign in to your factory workspace') : mode === 'register' ? t('Create the factory account') : t('Reset your password')}
          </h1>
          {mode === 'register' && (
            <p className="text-xs text-slate-400">
              {t('First account in a factory is the owner: it can add the rest of the team.')}
            </p>
          )}
          {mode === 'forgot' && (
            <p className="text-xs text-slate-400">{t('Enter your email and we will send a link to set a new password.')}</p>
          )}
          {mode === 'register' && (
            <>
              <Field label={t('Full name')}>
                <input className={inputClass} value={name} onChange={(event) => setName(event.target.value)} required />
              </Field>
              <Field label={t('Factory name')}>
                <input className={inputClass} value={orgName} onChange={(event) => setOrgName(event.target.value)} required />
              </Field>
              <Field label={t('Your sector')}>
                <select className={inputClass} value={sector} onChange={(event) => setSector(event.target.value)}>
                  <option value="">{t('Not now, I will pick later')}</option>
                  {sectorTemplates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {locale === 'ar' ? template.nameAr : template.nameEn}
                    </option>
                  ))}
                  <option value={GENERAL_TEMPLATE_ID}>{t('General blank line')}</option>
                </select>
              </Field>
              <p className="text-xs text-slate-400">
                {t('We open your first line from your sector, ready to edit. Pick a sector and you land on a working line, not an empty page.')}
              </p>
            </>
          )}
          <Field label={t('Email')}>
            <input className={inputClass} type="email" value={email} onChange={(event) => setEmail(event.target.value)} required autoComplete="email" />
          </Field>
          {mode !== 'forgot' && <Field label={t('Password')}>
            <input
              className={inputClass}
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={8}
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
            />
          </Field>}
          {notice && <Banner tone="ok">{notice}</Banner>}
          {error && <Banner tone="danger">{error}</Banner>}
          <button type="submit" className={buttonClass} disabled={busy}>
            {busy ? t('Working') : mode === 'signin' ? t('Sign in') : mode === 'register' ? t('Create account') : t('Send the link')}
          </button>
          {mode === 'signin' && (
            <button type="button" className="text-xs text-cyan-300 underline" onClick={() => { setMode('forgot'); setError(null); setNotice(null); }}>
              {t('Forgot your password?')}
            </button>
          )}
          <button
            type="button"
            className="text-xs text-cyan-300 underline"
            onClick={() => { setMode(mode === 'signin' ? 'register' : 'signin'); setError(null); setNotice(null); }}
          >
            {mode === 'signin' ? t('No account yet? Create the factory account') : t('Already have an account? Sign in')}
          </button>
        </form>
      </div>
    </div>
  );
}

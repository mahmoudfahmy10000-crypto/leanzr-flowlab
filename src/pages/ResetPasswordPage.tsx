import React, { useState } from 'react';
import { api, ApiRequestError } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, Field, inputClass, LanguageToggle } from '../components/Shell.tsx';
import { navigate } from '../router.ts';

/** The page the emailed reset link opens. It works without a session, which is the point. */
export function ResetPasswordPage() {
  const { t } = useI18n();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const token = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('token') ?? '';

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (password !== confirm) { setError(t('The two passwords are not the same.')); return; }
    setBusy(true);
    try {
      await api.resetPassword(token, password);
      setDone(true);
    } catch (problem) {
      setError(problem instanceof ApiRequestError && problem.code === 'token_invalid'
        ? t('That link has expired or was already used. Ask for a new one.')
        : t('Something went wrong. Nothing was saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="w-full max-w-md">
        <div className="mb-6 flex items-center justify-between">
          <div className="text-2xl font-bold tracking-tight">{t('LEANZR FlowLab')}</div>
          <LanguageToggle />
        </div>
        <form onSubmit={submit} className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <h1 className="text-lg font-semibold">{t('Set a new password')}</h1>
          {!token && <Banner tone="danger">{t('This link is missing its code. Ask for a new one.')}</Banner>}
          {done ? (
            <>
              <Banner tone="ok">{t('Your password is set. You can sign in now.')}</Banner>
              <button type="button" className={buttonClass} onClick={() => navigate('/projects')}>{t('Sign in')}</button>
            </>
          ) : (
            <>
              <Field label={t('New password')}>
                <input className={inputClass} type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} autoComplete="new-password" />
              </Field>
              <Field label={t('Repeat the new password')}>
                <input className={inputClass} type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} required minLength={8} autoComplete="new-password" />
              </Field>
              {error && <Banner tone="danger">{error}</Banner>}
              <button type="submit" className={buttonClass} disabled={busy || !token}>
                {busy ? t('Working') : t('Set the password')}
              </button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}

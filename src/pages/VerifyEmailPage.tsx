import React, { useEffect, useState } from 'react';
import { api, ApiRequestError } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, LanguageToggle, Spinner } from '../components/Shell.tsx';
import { navigate } from '../router.ts';

/** Confirms an address from the emailed link. No session needed. */
export function VerifyEmailPage() {
  const { t } = useI18n();
  const [state, setState] = useState<'working' | 'done' | 'failed'>('working');
  const token = new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('token') ?? '';

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (!token) { setState('failed'); return; }
      try {
        await api.verifyEmail(token);
        if (!cancelled) setState('done');
      } catch (problem) {
        if (!cancelled) setState('failed');
        if (!(problem instanceof ApiRequestError)) throw problem;
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [token]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">{t('Confirm your email')}</h1>
          <LanguageToggle />
        </div>
        {state === 'working' && <Spinner />}
        {state === 'done' && <Banner tone="ok">{t('Your email is confirmed.')}</Banner>}
        {state === 'failed' && <Banner tone="danger">{t('That link has expired or was already used. Ask for a new one.')}</Banner>}
        <button type="button" className={buttonClass} onClick={() => navigate('/projects')}>{t('Continue')}</button>
      </div>
    </div>
  );
}

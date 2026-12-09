import React, { useState } from 'react';
import { api, ApiRequestError } from '../api.ts';
import { useI18n } from '../i18n/index.tsx';
import { Banner, buttonClass, Field, inputClass, LanguageToggle } from '../components/Shell.tsx';
import { apiErrorMessage } from '../api-errors.ts';

export function ChangePasswordPage({ forced, onDone, onCancel }: { forced: boolean; onDone: () => void; onCancel?: () => void }) {
  const { t } = useI18n();
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNew] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      onDone();
    } catch (problem) {
      const code = apiErrorMessage(problem, t);
      setError(code === 'current_password_wrong' ? t('Current password is wrong.') : t('Password must be at least 8 characters.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
      <form onSubmit={submit} className="w-full max-w-md space-y-4 rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">{t('Change password')}</h1>
          <LanguageToggle />
        </div>
        {forced && <Banner tone="warn">{t('Your account was created by the factory owner. Set your own password now.')}</Banner>}
        {!forced && (
          <Field label={t('Current password')}>
            <input className={inputClass} type="password" value={currentPassword} onChange={(event) => setCurrent(event.target.value)} required />
          </Field>
        )}
        <Field label={t('New password')}>
          <input className={inputClass} type="password" minLength={8} value={newPassword} onChange={(event) => setNew(event.target.value)} required autoComplete="new-password" />
        </Field>
        {error && <Banner tone="danger">{error}</Banner>}
        <div className="flex gap-2">
          <button className={buttonClass} type="submit" disabled={busy}>{busy ? t('Working') : t('Save')}</button>
          {onCancel && <button type="button" className="text-sm text-slate-400 underline" onClick={onCancel}>{t('Cancel')}</button>}
        </div>
      </form>
    </div>
  );
}

/** Shared chrome: brand header, language switch, account actions. */
import React from 'react';
import { useI18n } from '../i18n/index.tsx';

export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  return (
    <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-xs" role="group" aria-label={t('Language')}>
      {(['ar', 'en'] as const).map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => setLocale(value)}
          aria-pressed={locale === value}
          className={`rounded-md px-2.5 py-1 font-medium transition ${
            locale === value ? 'bg-cyan-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          {value === 'ar' ? 'العربية' : 'English'}
        </button>
      ))}
    </div>
  );
}

export function Banner({ tone = 'info', title, children, action }: {
  tone?: 'info' | 'warn' | 'danger' | 'ok';
  title?: string;
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const tones: Record<string, string> = {
    info: 'border-slate-700 bg-slate-900/70 text-slate-200',
    warn: 'border-amber-600/60 bg-amber-950/40 text-amber-100',
    danger: 'border-rose-700/60 bg-rose-950/40 text-rose-100',
    ok: 'border-emerald-700/60 bg-emerald-950/40 text-emerald-100',
  };
  return (
    <div className={`rounded-xl border p-3 text-sm ${tones[tone]}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {title && <div className="mb-1 font-semibold">{title}</div>}
      {children}
      {action && <div className="mt-2 flex flex-wrap gap-2">{action}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-3 text-sm text-slate-400">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-cyan-400" />
      {label}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="text-slate-300">{label}</span>
      {children}
      {hint && <span className="text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 outline-none focus:border-cyan-500 focus:ring-1 focus:ring-cyan-500/40';

export const buttonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-500 px-3 py-2 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50';

export const ghostButtonClass =
  'inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 transition hover:border-slate-500 hover:text-white disabled:opacity-50';

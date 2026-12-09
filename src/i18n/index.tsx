/** Locale context. English is the source language; Arabic overrides string by string. */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ar } from './messages.ts';

export type Locale = 'ar' | 'en';
export type Translate = (key: string, params?: Record<string, string | number>) => string;

const STORAGE_KEY = 'leanzr_locale';

/** The currency as the reader writes it. An unknown code is shown as the code, never guessed. */
export function currencyLabel(code: string, locale: Locale): string {
  const key = (code || 'EGP').toUpperCase();
  const labels: Record<string, { ar: string; en: string }> = {
    EGP: { ar: 'ج.م', en: 'EGP' },
    USD: { ar: 'دولار', en: 'USD' },
    EUR: { ar: 'يورو', en: 'EUR' },
    SAR: { ar: 'ر.س', en: 'SAR' },
    AED: { ar: 'د.إ', en: 'AED' },
    GBP: { ar: 'ج.إ', en: 'GBP' },
  };
  return labels[key] ? labels[key][locale] : key;
}

/**
 * Locale for text produced outside React (validation and optimizer messages).
 * It stays English until a provider mounts, so pure functions and tests keep
 * their English contract.
 */
let activeLocale: Locale = 'en';

export function setActiveLocale(locale: Locale) { activeLocale = locale; }

/** Translate a message produced outside a component. Falls back to English. */
export function tr(key: string, params?: Record<string, string | number>): string {
  const text = activeLocale === 'ar' ? (ar[key] ?? key) : key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match));
}

export const CURRENCIES = ['EGP', 'USD', 'EUR', 'SAR', 'AED', 'GBP'];

/** A number as the reader writes it, for sentences built outside a component. */
export function localeNumber(value: number, digits = 0): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString(activeLocale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

interface I18nValue {
  locale: Locale;
  dir: 'rtl' | 'ltr';
  setLocale: (locale: Locale) => void;
  t: Translate;
  formatNumber: (value: number | null | undefined, digits?: number) => string;
  formatMoney: (value: number | null | undefined, digits?: number, currency?: string) => string;
}

const fallbackT: Translate = (key, params) => {
  if (!params) return key;
  return key.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match));
};

const I18nContext = createContext<I18nValue>({
  locale: 'en',
  dir: 'ltr',
  setLocale: () => {},
  t: fallbackT,
  formatNumber: (value, digits = 1) => (value === null || value === undefined ? '—' : value.toFixed(digits)),
  formatMoney: (value, digits = 2, currency = 'EGP') => (value === null || value === undefined ? '—' : `${value.toFixed(digits)} ${currency}`),
});

function readStoredLocale(): Locale {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'ar' || stored === 'en') return stored;
  } catch { /* storage blocked: keep the default */ }
  return 'ar';
}

export function I18nProvider({ children, initialLocale }: { children: React.ReactNode; initialLocale?: Locale }) {
  const [locale, setLocaleState] = useState<Locale>(() => initialLocale ?? readStoredLocale());
  const dir = locale === 'ar' ? 'rtl' : 'ltr';
  setActiveLocale(locale);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = dir;
  }, [locale, dir]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* ignore */ }
  }, []);

  const t = useCallback<Translate>((key, params) => {
    const template = locale === 'ar' ? ar[key] ?? key : key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name) => (params[name] !== undefined ? String(params[name]) : match));
  }, [locale]);

  const value = useMemo<I18nValue>(() => ({
    locale,
    dir,
    setLocale,
    t,
    formatNumber: (input, digits = 1) => (input === null || input === undefined || !Number.isFinite(input)
      ? '—'
      : input.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })),
    formatMoney: (input, digits = 2, currency = 'EGP') => (input === null || input === undefined || !Number.isFinite(input)
      ? '—'
      : `${input.toLocaleString(locale === 'ar' ? 'ar-EG' : 'en-GB', { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${currencyLabel(currency, locale)}`),
  }), [locale, dir, setLocale, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue { return useContext(I18nContext); }

export function useT(): Translate { return useContext(I18nContext).t; }

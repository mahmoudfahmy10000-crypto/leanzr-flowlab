/**
 * Dates as the screen says them. The morning header used to print an Arabic date whatever the
 * language was, so an English user read "الأربعاء، ٩ ديسمبر" on an otherwise English screen.
 */
export type DateLocale = 'ar' | 'en';

export function formatLongDate(date: Date, locale: DateLocale, withYear = false): string {
  return date.toLocaleDateString(locale === 'ar' ? 'ar-EG' : 'en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', ...(withYear ? { year: 'numeric' } : {}),
  });
}

export function formatShortTime(date: Date, locale: DateLocale): string {
  return date.toLocaleTimeString(locale === 'ar' ? 'ar-EG' : 'en-GB');
}

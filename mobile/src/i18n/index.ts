import { useMemo } from 'react';
import { useSettingsStore } from '@/store/settings';
import { detectLocale, makeT, translate } from './locales';
import type { Locale, TFn, TranslationKey } from './locales';

export { LOCALES, LOCALE_LABELS, detectLocale, resolveLocale, translate, makeT } from './locales';
export type { LanguageSetting, Locale, TFn, TranslationKey } from './locales';

/** React dışı çağıranlar için modül locale'i (App bunu store'dan senkronlar). */
let current: Locale = 'tr';

export function setLocale(locale: Locale): void {
  current = locale;
  if (typeof document !== 'undefined') document.documentElement.lang = locale;
}

export function t(key: TranslationKey, params?: Record<string, string | number>): string {
  return translate(current, key, params);
}

export function useLocale(): Locale {
  const setting = useSettingsStore((s) => s.language);
  return setting === 'auto' ? detectLocale() : setting;
}

export function useT(): TFn {
  const locale = useLocale();
  return useMemo(() => makeT(locale), [locale]);
}

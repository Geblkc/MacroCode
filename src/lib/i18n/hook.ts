import { useMemo } from 'react';
import { useSettingsStore } from '../../store/settings';
import { resolveLocale, translate } from './core';
import type { TFn } from './core';
import type { TranslateParams, Locale } from './types';
import type { TranslationKey } from './locales/tr';

/** Store'daki dil ayarına çözülmüş aktif locale (Intl biçimlendirmeleri için). */
export function useLocale(): Locale {
  const setting = useSettingsStore((s) => s.language);
  return resolveLocale(setting);
}

/**
 * Store'daki dil ayarına bağlı çeviri fonksiyonu.
 * Dil değişince yeniden render olur (locale `useMemo` bağımlılığı).
 */
export function useT(): TFn {
  const locale = useLocale();
  return useMemo(
    () => (key: TranslationKey, params?: TranslateParams) => translate(key, locale, params),
    [locale],
  );
}

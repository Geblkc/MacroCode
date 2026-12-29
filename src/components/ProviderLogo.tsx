import type { Provider } from '../types';
import {
  APP_LOGO_MARK,
  APP_LOGO_PROVIDERS,
  PROVIDER_LOGOS,
  PROVIDER_WORDMARKS,
  type ProviderLogoMark,
} from './providerLogoPaths';

interface Props {
  provider: Provider;
  size?: 'sm' | 'md';
  className?: string;
}

const APP_LOGO_SET: ReadonlySet<string> = new Set(APP_LOGO_PROVIDERS);

/**
 * Sağlayıcı marka işareti (tek renk, `currentColor`).
 *
 * Öncelik sırası: gerçek marka yolu (`PROVIDER_LOGOS`) → uygulama logosu
 * (`APP_LOGO_MARK`, amblemi olmayan sağlayıcılar için) → kısa metin
 * wordmark'ı (`PROVIDER_WORDMARKS`, ör. EVREN). Logonun yanında her zaman
 * sağlayıcı adı metni bulunduğundan dekoratiftir (`aria-hidden`).
 */
export default function ProviderLogo({ provider, size = 'sm', className }: Props) {
  const cls = ['provider-logo', `provider-logo-${size}`, className].filter(Boolean).join(' ');

  const mark: ProviderLogoMark | undefined =
    PROVIDER_LOGOS[provider] ?? (APP_LOGO_SET.has(provider) ? APP_LOGO_MARK : undefined);

  if (mark) {
    return (
      <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        {mark.stroke ? (
          <path
            d={mark.path}
            fill="none"
            stroke="currentColor"
            strokeWidth={mark.strokeWidth ?? 2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path d={mark.path} fillRule={mark.fillRule} fill="currentColor" />
        )}
      </svg>
    );
  }

  const wordmark = PROVIDER_WORDMARKS[provider];
  if (!wordmark) return null;

  return (
    <span className={`${cls} provider-wordmark`} aria-hidden="true">
      {wordmark}
    </span>
  );
}

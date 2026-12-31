import type { Provider } from '../types';
import { PROVIDER_LOGOS, PROVIDER_WORDMARKS } from './providerLogoPaths';

interface Props {
  provider: Provider;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Sağlayıcı marka işareti (tek renk, `currentColor`).
 *
 * Amblemi olan sağlayıcılar SVG yolunu (`PROVIDER_LOGOS`), amblemi
 * olmayanlar ise kısa metin wordmark'ını (`PROVIDER_WORDMARKS`, ör. EVREN)
 * gösterir. Logonun yanında her zaman sağlayıcı adı metni bulunduğundan
 * dekoratiftir (`aria-hidden`).
 */
export default function ProviderLogo({ provider, size = 'sm', className }: Props) {
  const cls = ['provider-logo', `provider-logo-${size}`, className].filter(Boolean).join(' ');

  const mark = PROVIDER_LOGOS[provider];
  if (mark) {
    return (
      <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={mark.path} fillRule={mark.fillRule} fill="currentColor" />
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

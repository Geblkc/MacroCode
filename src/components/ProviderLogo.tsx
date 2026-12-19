import type { Provider } from '../types';
import { PROVIDER_LOGOS } from './providerLogoPaths';

interface Props {
  provider: Provider;
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Sağlayıcı marka işareti (tek renk, `currentColor`).
 *
 * EVREN'in ayrı bir amblemi yoktur; yalnızca "EVREN" metin wordmark'ı
 * gösterilir. Logonun yanında her zaman sağlayıcı adı metni bulunduğundan
 * dekoratiftir (`aria-hidden`).
 */
export default function ProviderLogo({ provider, size = 'sm', className }: Props) {
  const cls = ['provider-logo', `provider-logo-${size}`, className].filter(Boolean).join(' ');

  if (provider === 'evren') {
    return (
      <span className={`${cls} provider-wordmark`} aria-hidden="true">
        EVREN
      </span>
    );
  }

  const mark = PROVIDER_LOGOS[provider];
  if (!mark) return null;

  return (
    <svg className={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={mark.path} fillRule={mark.fillRule} fill="currentColor" />
    </svg>
  );
}

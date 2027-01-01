import type { TFn } from '@/i18n';

/** Mesajdaki hata kodunu kullanıcıya yerelleştirilmiş metne çevirir. */
export function formatChatError(error: string, t: TFn): string {
  if (error === 'empty') return t('errors.emptyResponse');
  if (error === 'no-key') return t('errors.noKey');
  if (error === 'timeout') return t('errors.timeout');
  if (error === 'stream-lost') return t('errors.streamLost');
  if (error === 'insecure-url' || error === 'invalid-url') return t('errors.insecureUrl');
  if (
    error === 'network' ||
    /failed to fetch|networkerror|load failed|network request failed/i.test(error)
  ) {
    return t('errors.network');
  }
  const http = /^HTTP (\d{3})(?::\s*(.*))?$/i.exec(error);
  if (http) {
    const status = http[1];
    const detail = http[2]?.trim();
    return detail ? `${t('errors.http', { status })}: ${detail}` : t('errors.http', { status });
  }
  return error || t('errors.unknown');
}

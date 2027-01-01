import { describe, expect, it } from 'vitest';
import { ProviderError } from '@/types';
import {
  PROVIDER_IDS,
  buildProviderRequest,
  isRetryable,
  PROVIDERS,
  allModels,
  createLineParser,
  createSSEParser,
  defaultModelFor,
  extractErrorMessage,
  findModel,
  normalizeBaseUrl,
} from './providers';

describe('provider registry', () => {
  it('her sağlayıcının en az bir modeli vardır ve kimlikler benzersizdir', () => {
    const ids = allModels().map((m) => `${m.provider}:${m.id}`);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of PROVIDER_IDS) {
      expect(PROVIDERS[id].models.length).toBeGreaterThan(0);
      expect(defaultModelFor(id)).toBe(PROVIDERS[id].models[0].id);
      expect(findModel(defaultModelFor(id))?.provider).toBe(id);
    }
  });

  it('findModel bilinmeyen kimlik için null döner', () => {
    expect(findModel('does-not-exist')).toBeNull();
  });

  it('normalizeBaseUrl boşsa varsayılanı, doluysa kırpılmış özel URL’yi döner', () => {
    expect(normalizeBaseUrl('openai', '')).toBe('https://api.openai.com/v1');
    expect(normalizeBaseUrl('openai', ' https://proxy.example.com/v1/// ')).toBe(
      'https://proxy.example.com/v1',
    );
  });
});

describe('createSSEParser', () => {
  it('parçalara bölünmüş olayları birleştirir', () => {
    const events: Array<[string, string]> = [];
    const feed = createSSEParser((event, data) => events.push([event, data]));
    feed('event: content_block_delta\ndata: {"delta":');
    feed('{"text":"merhaba"}}\n\ndata: [DONE]\n\n');
    expect(events).toEqual([
      ['content_block_delta', '{"delta":{"text":"merhaba"}}'],
      ['', '[DONE]'],
    ]);
  });

  it('CRLF satır sonlarını ve çok satırlı data alanlarını destekler', () => {
    const events: Array<[string, string]> = [];
    const feed = createSSEParser((event, data) => events.push([event, data]));
    feed('data: satır 1\r\ndata: satır 2\r\n\r\n');
    expect(events).toEqual([['', 'satır 1\nsatır 2']]);
  });
});

describe('createLineParser', () => {
  it('NDJSON satırlarını parçalardan ayırır', () => {
    const lines: string[] = [];
    const feed = createLineParser((line) => lines.push(line));
    feed('{"a":1}\n{"b":');
    feed('2}\n');
    expect(lines).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('kalan tamponu yeni satır gelince boşaltır', () => {
    const lines: string[] = [];
    const feed = createLineParser((line) => lines.push(line));
    feed('{"done":true}');
    expect(lines).toEqual([]);
    feed('\n');
    expect(lines).toEqual(['{"done":true}']);
  });
});

describe('extractErrorMessage', () => {
  it('OpenAI/Anthropic hata gövdesinden mesajı çıkarır', () => {
    expect(extractErrorMessage('{"error":{"message":"invalid api key"}}')).toBe('invalid api key');
    expect(extractErrorMessage('{"error":"rate limited"}')).toBe('rate limited');
    expect(extractErrorMessage('{"message":"bad request"}')).toBe('bad request');
  });

  it('JSON olmayan gövdeyi kırparak döndürür', () => {
    expect(extractErrorMessage('<html>Bad Gateway</html>')).toBe('<html>Bad Gateway</html>');
    expect(extractErrorMessage('x'.repeat(500)).length).toBe(300);
  });
});

describe('buildProviderRequest', () => {
  const base = {
    model: 'm1',
    baseUrl: '',
    systemPrompt: 'sys',
    messages: [{ role: 'user' as const, content: 'hi' }],
    onDelta: () => {},
  };

  it('openai uyumlu sağlayıcılar bearer auth ve chat/completions kullanır', () => {
    for (const provider of ['openai', 'openrouter', 'deepseek', 'xai'] as const) {
      const spec = buildProviderRequest(provider, { ...base, provider });
      expect(spec.auth).toBe('bearer');
      expect(spec.url.endsWith('/chat/completions')).toBe(true);
      expect(spec.body).toContain('"stream":true');
      expect(spec.body).not.toContain('apiKey');
    }
  });

  it('anthropic x-api-key akışı ve system alanı', () => {
    const spec = buildProviderRequest('anthropic', { ...base, provider: 'anthropic' });
    expect(spec.auth).toBe('anthropic');
    expect(spec.url).toBe('https://api.anthropic.com/v1/messages');
    const body = JSON.parse(spec.body);
    expect(body.system).toBe('sys');
    expect(body.stream).toBe(true);
  });

  it('gemini anahtarı URL’ye koymaz, query auth işaretler', () => {
    const spec = buildProviderRequest('gemini', { ...base, provider: 'gemini' });
    expect(spec.auth).toBe('gemini-query');
    expect(spec.url).toContain(':streamGenerateContent?alt=sse');
    expect(spec.url).not.toContain('key=');
  });

  it('ollama anahtarsız ve yerel adresle çalışır', () => {
    const spec = buildProviderRequest('ollama', { ...base, provider: 'ollama' });
    expect(spec.auth).toBe('none');
    expect(spec.url).toBe('http://localhost:11434/api/chat');
  });
});

describe('isRetryable', () => {
  it('yalnızca geçici hataları yeniden dener', () => {
    const p = (m: string, status?: number, kind?: any) => new ProviderError(m, status, kind);
    expect(isRetryable(p('network', undefined, 'network'))).toBe(true);
    expect(isRetryable(p('timeout', undefined, 'timeout'))).toBe(true);
    expect(isRetryable(p('stream-lost', undefined, 'stream'))).toBe(true);
    expect(isRetryable(p('HTTP 503: x', 503, 'http'))).toBe(true);
    expect(isRetryable(p('HTTP 429: x', 429, 'http'))).toBe(false);
    expect(isRetryable(p('HTTP 401: x', 401, 'http'))).toBe(false);
    expect(isRetryable(p('no-key', undefined, 'noKey'))).toBe(false);
  });
});

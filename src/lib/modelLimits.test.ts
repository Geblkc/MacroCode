import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONTEXT_WINDOW,
  DEFAULT_MAX_OUTPUT_TOKENS,
  MAX_OUTPUT_TOKEN_CAP,
  capMaxOutputTokens,
  resolveContextWindow,
  resolveMaxOutputTokens,
} from './modelLimits';
import {
  anthropicMessagesUrl,
  geminiApiBase,
  geminiModelsUrl,
  geminiStreamUrl,
  openaiChatUrl,
  openaiModelsUrl,
} from './providers/endpoint';

describe('modelLimits — öncelik sırası ve varsayılanlar', () => {
  it('bilinmeyen model varsayılanları 128.000 / 8.192', () => {
    expect(DEFAULT_CONTEXT_WINDOW).toBe(128_000);
    expect(DEFAULT_MAX_OUTPUT_TOKENS).toBe(8_192);
    expect(resolveContextWindow({})).toBe(128_000);
    expect(resolveMaxOutputTokens({})).toBe(8_192);
  });

  it('öncelik: açık → model → katalog → sağlayıcı → varsayılan', () => {
    expect(resolveContextWindow({ explicitContextWindow: 64000, modelContextWindow: 32000 })).toBe(
      64000,
    );
    expect(resolveContextWindow({ modelContextWindow: 32000, catalogContextWindow: 16000 })).toBe(
      32000,
    );
    expect(resolveContextWindow({ catalogContextWindow: 16000 })).toBe(16000);

    expect(
      resolveMaxOutputTokens({
        explicitMaxOutputTokens: 40000,
        modelMaxOutput: 32000,
      }),
    ).toBe(40000);
    expect(resolveMaxOutputTokens({ modelMaxOutput: 32000, catalogMaxOutput: 16000 })).toBe(32000);
    expect(resolveMaxOutputTokens({ catalogMaxOutput: 16000 })).toBe(16000);
    expect(resolveMaxOutputTokens({ providerDefaultMaxOutput: 4096 })).toBe(4096);
  });

  it('açık değer 16k’ya kırpılmaz; yalnızca 2M güvenlik tavanı', () => {
    expect(MAX_OUTPUT_TOKEN_CAP).toBe(2_000_000);
    expect(resolveMaxOutputTokens({ explicitMaxOutputTokens: 32768 })).toBe(32768);
    expect(resolveMaxOutputTokens({ explicitMaxOutputTokens: 128000 })).toBe(128000);
    expect(resolveMaxOutputTokens({ explicitMaxOutputTokens: 5_000_000 })).toBe(2_000_000);
    expect(capMaxOutputTokens(999999)).toBe(999999);
    expect(capMaxOutputTokens(undefined)).toBe(8_192);
    expect(capMaxOutputTokens('bozuk')).toBe(8_192);
  });
});

describe('endpoint — API biçimi başına URL kuralları', () => {
  it('openai chat/models', () => {
    expect(openaiChatUrl('http://proxy:8080/v1')).toBe('http://proxy:8080/v1/chat/completions');
    expect(openaiChatUrl('http://proxy:8080/v1/')).toBe('http://proxy:8080/v1/chat/completions');
    expect(openaiChatUrl('http://proxy:8080/v1/chat/completions')).toBe(
      'http://proxy:8080/v1/chat/completions',
    );
    expect(openaiModelsUrl('http://proxy:8080/v1')).toBe('http://proxy:8080/v1/models');
  });

  it('anthropic messages', () => {
    expect(anthropicMessagesUrl('http://proxy:8080/v1')).toBe('http://proxy:8080/v1/messages');
    expect(anthropicMessagesUrl('http://proxy:8080')).toBe('http://proxy:8080/v1/messages');
    expect(anthropicMessagesUrl('http://proxy:8080/v1/messages')).toBe(
      'http://proxy:8080/v1/messages',
    );
  });

  it('gemini stream/models', () => {
    expect(geminiApiBase('http://proxy:8080')).toBe('http://proxy:8080/v1beta');
    expect(geminiApiBase('http://proxy:8080/v1beta')).toBe('http://proxy:8080/v1beta');
    expect(geminiStreamUrl('http://proxy:8080', 'gemini-x', 'k')).toBe(
      'http://proxy:8080/v1beta/models/gemini-x:streamGenerateContent?key=k&alt=sse',
    );
    expect(geminiModelsUrl('http://proxy:8080/v1beta', 'k')).toBe(
      'http://proxy:8080/v1beta/models?key=k',
    );
  });
});

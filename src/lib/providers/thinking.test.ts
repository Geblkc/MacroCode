import { describe, expect, it, vi } from 'vitest';
import type { Model } from '../../types';
import {
  clampThinkingLevel,
  DEFAULT_THINKING_BUDGETS,
  geminiThinkingConfig,
  geminiThinkingLevel,
  normalizeThinkingLevel,
  parseThinkingCommand,
  resolveThinkingLevel,
  supportedThinkingLevels,
  thinkingBudgetFor,
  thinkingBudgets,
  thinkingKey,
  thinkingRequestFor,
} from './thinking';
import { anthropicProvider } from './anthropic';
import { geminiProvider } from './gemini';
import { createOpenAICompatibleProvider } from './openaiCompatible';
import type { StreamChunk } from './common';

function model(over: Partial<Model> = {}): Model {
  return {
    id: 'test-model',
    name: 'Test',
    provider: 'openai',
    contextWindow: 128000,
    supportsVision: false,
    maxOutput: 8192,
    capabilities: { tools: true, vision: false, reasoning: true },
    ...over,
  };
}

function sseResponse(): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode('data: [DONE]\n'));
      c.close();
    },
  });
  return new Response(body, { status: 200 });
}

function bodyOf(fetchImpl: ReturnType<typeof vi.fn>): Record<string, unknown> {
  const [, opts] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
  return JSON.parse(String(opts.body)) as Record<string, unknown>;
}

describe('düşünme düzeyi yardımcıları', () => {
  it('normalizeThinkingLevel kırpar, küçültür, geçersizi atar', () => {
    expect(normalizeThinkingLevel(' HIGH ')).toBe('high');
    expect(normalizeThinkingLevel('xhigh')).toBe('xhigh');
    expect(normalizeThinkingLevel('none')).toBe('off');
    expect(normalizeThinkingLevel('auto')).toBeUndefined();
    expect(normalizeThinkingLevel('')).toBeUndefined();
    expect(normalizeThinkingLevel(42)).toBeUndefined();
    expect(normalizeThinkingLevel('x'.repeat(33))).toBeUndefined();
  });

  it('desteklenen seviyeler katalog seçeneklerinden türetilir', () => {
    const effort = model({
      reasoningOptions: [{ type: 'effort', values: ['low', 'HIGH', 'low', 'max'] }],
    });
    expect(supportedThinkingLevels(effort)).toEqual(['off', 'low', 'high', 'max']);
    const toggle = model({ reasoningOptions: [{ type: 'toggle' }] });
    expect(supportedThinkingLevels(toggle)).toEqual(['off', 'medium']);
    expect(supportedThinkingLevels(model())).toEqual(['off', 'minimal', 'low', 'medium', 'high']);
  });

  it('reasoning kapalı ve Ollama yalnız off', () => {
    expect(
      supportedThinkingLevels(
        model({ capabilities: { tools: true, vision: false, reasoning: false } }),
      ),
    ).toEqual(['off']);
    expect(supportedThinkingLevels(model({ provider: 'ollama' }))).toEqual(['off']);
  });

  it('thinkingLevelMap xhigh/max yalnız açıkça eşlenirse sunulur', () => {
    const m = model({ thinkingLevelMap: { low: 'low', high: 'high', max: 'max' } });
    const levels = supportedThinkingLevels(m);
    expect(levels).toContain('max');
    expect(levels).not.toContain('xhigh');
  });

  it('clampThinkingLevel en yakın desteklenen seviyeye kırpar', () => {
    const toggle = model({ reasoningOptions: [{ type: 'toggle' }] });
    expect(clampThinkingLevel(toggle, 'high')).toBe('medium');
    expect(clampThinkingLevel(toggle, 'off')).toBe('off');
    const m = model({ reasoningOptions: [{ type: 'effort', values: ['low', 'high'] }] });
    expect(clampThinkingLevel(m, 'minimal')).toBe('low');
    expect(clampThinkingLevel(m, 'max')).toBe('high');
    expect(clampThinkingLevel(m, undefined)).toBe('high');
  });

  it('resolveThinkingLevel: oturum > model > global > medium', () => {
    const m = model({ id: 'm1', provider: 'openai' });
    const defaults = {
      modelThinkingLevels: { [thinkingKey(m)]: 'high' as const },
      defaultThinkingLevel: 'low' as const,
    };
    expect(resolveThinkingLevel(m, 'minimal', defaults)).toBe('minimal');
    expect(resolveThinkingLevel(m, undefined, defaults)).toBe('high');
    expect(resolveThinkingLevel(model({ id: 'baska' }), undefined, defaults)).toBe('low');
    expect(resolveThinkingLevel(m, undefined, {})).toBe('medium');
  });

  it('bütçeler override edilebilir', () => {
    expect(DEFAULT_THINKING_BUDGETS.medium).toBe(8192);
    expect(thinkingBudgets({ low: 4096 })).toMatchObject({ low: 4096, medium: 8192 });
    expect(thinkingBudgetFor('low')).toBe(2048);
    expect(thinkingBudgetFor('low', { low: 4096 })).toBe(4096);
    expect(thinkingBudgetFor('low', { low: 4096 }, 1234)).toBe(1234);
    expect(thinkingBudgetFor('off')).toBe(0);
  });

  it('thinkingRequestFor model eşlemesini ve bütçeyi birleştirir', () => {
    const m = model({ thinkingLevelMap: { high: 'sert' } });
    expect(thinkingRequestFor(m, 'high', { budgets: { high: 9999 } })).toEqual({
      level: 'high',
      effort: 'sert',
      budget: 9999,
    });
    expect(thinkingRequestFor(m, 'off')).toEqual({ level: 'off', budget: 0 });
  });

  it('slash komutları: /thinking birincil, /effort takma ad', () => {
    expect(parseThinkingCommand('/thinking')).toEqual({ name: 'thinking', arg: '' });
    expect(parseThinkingCommand('/thinking high')).toEqual({ name: 'thinking', arg: 'high' });
    expect(parseThinkingCommand('  /EFFORT   low  ')).toEqual({ name: 'effort', arg: 'low' });
    expect(parseThinkingCommand('/efforts')).toEqual({ name: 'efforts', arg: '' });
    expect(parseThinkingCommand('/effors medium')).toEqual({ name: 'effors', arg: 'medium' });
    expect(parseThinkingCommand('/effor')).toBeNull();
    expect(parseThinkingCommand('/model')).toBeNull();
    expect(parseThinkingCommand('thinking')).toBeNull();
  });

  it('Gemini seviye ve bütçe eşlemesi', () => {
    expect(geminiThinkingLevel('low')).toBe('low');
    expect(geminiThinkingLevel('medium')).toBe('medium');
    expect(geminiThinkingLevel('minimal')).toBe('low');
    expect(geminiThinkingLevel('xhigh')).toBe('high');
    expect(geminiThinkingConfig('gemini-2.5-pro', undefined, 'medium')).toEqual({
      thinkingBudget: 8192,
    });
    expect(geminiThinkingConfig('gemini-3-pro', undefined, 'off')).toEqual({
      thinkingLevel: 'minimal',
    });
  });
});

describe('düşünme düzeyi istek gövdesine yansır', () => {
  it('OpenAI-uyumlu reasoning_effort gönderir', async () => {
    const prov = createOpenAICompatibleProvider({
      name: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      models: [],
    });
    const fetchImpl = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'm',
      messages: [],
      thinkingLevel: 'high',
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = bodyOf(fetchImpl);
    expect(body.reasoning_effort).toBe('high');
    expect(body.reasoning).toBeUndefined();
  });

  it('düzey verilmeyen doğrudan çağrıda düşünme alanı gönderilmez', async () => {
    const prov = createOpenAICompatibleProvider({
      name: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      models: [],
    });
    const fetchImpl = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'm',
      messages: [],
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = bodyOf(fetchImpl);
    expect(body.reasoning_effort).toBeUndefined();
    expect(body.thinking).toBeUndefined();
  });

  it('OpenRouter birleşik reasoning nesnesi gönderir', async () => {
    const prov = createOpenAICompatibleProvider({
      name: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      models: [],
    });
    const fetchImpl = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'm',
      messages: [],
      thinkingLevel: 'medium',
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = bodyOf(fetchImpl);
    expect(body.reasoning).toEqual({ effort: 'medium' });
    expect(body.reasoning_effort).toBeUndefined();
  });

  it('toggle modeli off/medium gönderir, yüksek düzey medium’a kırpılır', async () => {
    const toggleModel = model({
      id: 'toggle-m',
      reasoningOptions: [{ type: 'toggle' }],
    });
    const prov = createOpenAICompatibleProvider({
      name: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      models: [],
    });
    const offFetch = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'toggle-m',
      messages: [],
      thinkingLevel: 'off',
      registry: [toggleModel],
      onChunk: () => {},
      fetchImpl: offFetch as unknown as typeof fetch,
    });
    expect(bodyOf(offFetch).thinking).toEqual({ type: 'disabled' });

    const onFetch = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'toggle-m',
      messages: [],
      thinkingLevel: 'high',
      registry: [toggleModel],
      onChunk: () => {},
      fetchImpl: onFetch as unknown as typeof fetch,
    });
    expect(bodyOf(onFetch).thinking).toEqual({ type: 'enabled' });
  });

  it('Ollama ve reasoning kapalı modellere düşünme alanı gönderilmez', async () => {
    const prov = createOpenAICompatibleProvider({
      name: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      models: [],
    });
    const ollamaModel = model({ id: 'llama', provider: 'ollama' });
    const fetchImpl = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'llama',
      messages: [],
      thinkingLevel: 'high',
      registry: [ollamaModel],
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(bodyOf(fetchImpl).reasoning_effort).toBeUndefined();
    expect(bodyOf(fetchImpl).thinking).toBeUndefined();

    const plain = model({
      id: 'plain',
      capabilities: { tools: true, vision: false, reasoning: false },
    });
    const fetch2 = vi.fn(async () => sseResponse());
    await prov.stream({
      apiKey: 'k',
      model: 'plain',
      messages: [],
      thinkingLevel: 'high',
      registry: [plain],
      onChunk: () => {},
      fetchImpl: fetch2 as unknown as typeof fetch,
    });
    expect(bodyOf(fetch2).reasoning_effort).toBeUndefined();
    expect(bodyOf(fetch2).thinking).toBeUndefined();
  });

  it('Anthropic effort modelinde output_config.effort gönderir', async () => {
    const fetchImpl = vi.fn(async () => sseResponse());
    const chunks: StreamChunk[] = [];
    await anthropicProvider.stream({
      apiKey: 'k',
      model: 'claude-opus-5-5',
      messages: [{ role: 'user', content: 'selam' }],
      thinkingLevel: 'high',
      onChunk: (c) => chunks.push(c),
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = bodyOf(fetchImpl);
    expect(body.output_config).toEqual({ effort: 'high' });
    expect(body.thinking).toBeUndefined();
  });

  it('Anthropic thinkingLevelMap değerini kullanır', async () => {
    const custom = model({
      id: 'effort-m',
      provider: 'anthropic',
      thinkingLevelMap: { xhigh: 'cok-yuksek' },
    });
    const fetchImpl = vi.fn(async () => sseResponse());
    await anthropicProvider.stream({
      apiKey: 'k',
      model: 'effort-m',
      messages: [],
      thinkingLevel: 'xhigh',
      registry: [custom],
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(bodyOf(fetchImpl).output_config).toEqual({ effort: 'cok-yuksek' });
  });

  it('Anthropic bütçe modeli seviye bütçesi ve elle override kullanır', async () => {
    const custom = model({
      id: 'budget-m',
      provider: 'anthropic',
      reasoningOptions: [{ type: 'budget_tokens', min: 1024, max: 32768 }],
    });
    const fetchImpl = vi.fn(async () => sseResponse());
    await anthropicProvider.stream({
      apiKey: 'k',
      model: 'budget-m',
      messages: [],
      thinkingLevel: 'medium',
      thinkingBudgets: { medium: 5000 },
      registry: [custom],
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(bodyOf(fetchImpl).thinking).toEqual({ type: 'enabled', budget_tokens: 5000 });

    const fetch2 = vi.fn(async () => sseResponse());
    await anthropicProvider.stream({
      apiKey: 'k',
      model: 'budget-m',
      messages: [],
      thinkingLevel: 'medium',
      params: { thinkingBudget: 2048 },
      registry: [custom],
      onChunk: () => {},
      fetchImpl: fetch2 as unknown as typeof fetch,
    });
    expect(bodyOf(fetch2).thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
  });

  it('Gemini 3 thinkingLevel, Gemini 2.5 thinkingBudget gönderir', async () => {
    const fetchImpl = vi.fn(async () => sseResponse());
    await geminiProvider.stream({
      apiKey: 'k',
      model: 'gemini-3-pro',
      messages: [{ role: 'user', content: 'selam' }],
      thinkingLevel: 'low',
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = bodyOf(fetchImpl) as {
      generationConfig?: { thinkingConfig?: Record<string, unknown> };
    };
    expect(body.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'low' });

    const fetch2 = vi.fn(async () => sseResponse());
    await geminiProvider.stream({
      apiKey: 'k',
      model: 'gemini-2.5-flash-image',
      messages: [{ role: 'user', content: 'selam' }],
      thinkingLevel: 'low',
      onChunk: () => {},
      fetchImpl: fetch2 as unknown as typeof fetch,
    });
    const body2 = bodyOf(fetch2) as {
      generationConfig?: { thinkingConfig?: Record<string, unknown> };
    };
    expect(body2.generationConfig?.thinkingConfig).toEqual({ thinkingBudget: 2048 });
  });
});

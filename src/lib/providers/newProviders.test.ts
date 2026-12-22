import { describe, expect, it, vi } from 'vitest';
import {
  ALL_MODELS,
  PROVIDER_DEFS,
  PROVIDER_IDS,
  PROVIDERS,
  resolveModels,
  getProviderForModel,
} from './index';
import { discoverProviderModels } from './discovery';
import { validateDetailed } from './validate';
import type { Model, Provider } from '../../types';

/** 13 yeni sağlayıcı (OpenAI uyumlu fabrikadan üretilir). */
const NEW_PROVIDERS: Provider[] = [
  'githubcopilot',
  'abacus',
  'alibaba',
  'bedrock',
  'cloudflare',
  'commandcode',
  'deepinfra',
  'huggingface',
  'kilogateway',
  'meta',
  'mistral',
  'vercel',
  'opencode',
];

function sseResponse(lines: string[]): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      for (const l of lines) c.enqueue(enc.encode(l + '\n'));
      c.close();
    },
  });
  return new Response(body, { status: 200 });
}

describe('yeni sağlayıcı kayıtları', () => {
  it('13 sağlayıcı PROVIDER_IDS içinde', () => {
    for (const p of NEW_PROVIDERS) {
      expect(PROVIDER_IDS, p).toContain(p);
    }
    expect(PROVIDER_IDS).toHaveLength(25);
  });

  it('her yeni sağlayıcının def, provider ve modeli var', () => {
    for (const p of NEW_PROVIDERS) {
      const def = PROVIDER_DEFS[p];
      expect(def, p).toBeDefined();
      expect(def.label, p).toBeTruthy();
      expect(def.defaultBaseUrl, p).toBeTruthy();
      expect(def.needsKey, p).toBe(true);
      expect(def.openAICompatible, p).toBe(true);
      expect(def.keyUrl, p).toMatch(/^https:\/\//);

      const prov = PROVIDERS[p];
      expect(prov, p).toBeDefined();
      expect(prov.name, p).toBe(p);
      expect(prov.models.length, p).toBeGreaterThan(0);
      expect(
        prov.models.some((m) => m.id === def.defaultModel),
        `${p} default model`,
      ).toBe(true);
    }
  });

  it('modeller adaptör meta verisiyle tutarlı', () => {
    for (const p of NEW_PROVIDERS) {
      for (const m of PROVIDERS[p].models) {
        expect(m.provider, m.id).toBe(p);
        expect(m.supportsVision, m.id).toBe(m.capabilities.vision);
        expect(m.maxOutput, m.id).toBeGreaterThan(0);
        expect(m.contextWindow, m.id).toBeGreaterThan(0);
      }
    }
  });

  it('modeller resolveModels içinde çözülüyor', () => {
    const resolved = resolveModels();
    for (const p of NEW_PROVIDERS) {
      const first = PROVIDERS[p].models[0];
      expect(
        resolved.some((m) => m.id === first.id),
        `${p}: ${first.id}`,
      ).toBe(true);
      expect(getProviderForModel(first.id), first.id).toBe(p);
    }
  });

  it('ALL_MODELS tüm yeni sağlayıcıları kapsar', () => {
    for (const p of NEW_PROVIDERS) {
      const fromAll = ALL_MODELS.filter((m: Model) => m.provider === p);
      expect(fromAll.length, p).toBe(PROVIDERS[p].models.length);
    }
  });
});

describe('yeni sağlayıcı akış istekleri', () => {
  it('her sağlayıcı OpenAI-uyumlu gövdeyle POST eder', async () => {
    for (const p of NEW_PROVIDERS) {
      const fetchImpl = vi.fn(async () => sseResponse(['data: [DONE]']));
      const model = PROVIDER_DEFS[p].defaultModel;
      await PROVIDERS[p].stream({
        apiKey: 'test-key',
        model,
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'merhaba' }],
        onChunk: () => {},
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      expect(fetchImpl, p).toHaveBeenCalledTimes(1);
      const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      expect(url, p).toBe(`${PROVIDER_DEFS[p].defaultBaseUrl}/chat/completions`);
      const body = JSON.parse(String(init.body)) as { model: string; stream: boolean };
      expect(body.model, p).toBe(model.replace(new RegExp(`^${p}/`), ''));
      expect(body.stream, p).toBe(true);
    }
  });

  it('GitHub Copilot zorunlu entegrasyon başlıklarını gönderir', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['data: [DONE]']));
    await PROVIDERS.githubcopilot.stream({
      apiKey: 'ghu_test',
      model: PROVIDER_DEFS.githubcopilot.defaultModel,
      systemPrompt: 'sys',
      messages: [],
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers['Editor-Version']).toBeTruthy();
    expect(headers['Copilot-Integration-Id']).toBeTruthy();
    expect(headers.authorization).toBe('Bearer ghu_test');
  });

  it('özel taban URL akışta uygulanır', async () => {
    const fetchImpl = vi.fn(async () => sseResponse(['data: [DONE]']));
    await PROVIDERS.bedrock.stream({
      apiKey: 'ABSKtest',
      model: PROVIDER_DEFS.bedrock.defaultModel,
      systemPrompt: 'sys',
      messages: [],
      baseUrl: 'https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1',
      onChunk: () => {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const [url] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(
      'https://bedrock-runtime.eu-central-1.amazonaws.com/openai/v1/chat/completions',
    );
  });
});

describe('yeni sağlayıcı keşif ve doğrulama', () => {
  it('discoverProviderModels her yeni sağlayıcı için /models ucunu çağırır', async () => {
    for (const p of NEW_PROVIDERS) {
      const fetchImpl = vi.fn(async () => ({ ok: true, json: async () => ({ data: [] }) }));
      await discoverProviderModels(p, {
        apiKey: 'k',
        baseUrl: PROVIDER_DEFS[p].defaultBaseUrl,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      const [url] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      expect(url, p).toBe(`${PROVIDER_DEFS[p].defaultBaseUrl}/models`);
    }
  });

  it('validateDetailed her yeni sağlayıcı için ok döner', async () => {
    for (const p of NEW_PROVIDERS) {
      const fetchImpl = vi.fn(async () => ({ ok: true, status: 200, text: async () => '' }));
      const result = await validateDetailed(p, 'k', {
        baseUrl: PROVIDER_DEFS[p].defaultBaseUrl,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      });
      expect(result, p).toBe('ok');
    }
  });

  it('validateDetailed anahtar boşsa invalid döner', async () => {
    for (const p of NEW_PROVIDERS) {
      const result = await validateDetailed(p, '   ');
      expect(result, p).toBe('invalid');
    }
  });
});

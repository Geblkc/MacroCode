import { afterEach, describe, expect, it, vi } from 'vitest';
import { useSettingsStore } from './settings';
import { setActiveCatalog } from '../lib/providers/catalog';
import { setActiveLiveCatalog } from '../lib/providers/liveCatalog';
import { resolveModels } from '../lib/providers';
import { parseModelsDev } from '../lib/providers/modelsDev';
import type { ModelsDevCatalog } from '../types';

/** models.dev biçiminde küçük katalog (2 model). */
const RAW = {
  anthropic: {
    models: {
      'claude-opus-5-5': {
        id: 'claude-opus-5-5',
        name: 'Claude Opus 5.5',
        description: 'd',
        reasoning: true,
        tool_call: true,
        temperature: false,
        release_date: '2026-09-22',
        modalities: { input: ['text', 'image'], output: ['text'] },
        open_weights: false,
        limit: { context: 1000000, output: 128000 },
        cost: { input: 4, output: 20, cache_read: 0.2, cache_write: 5 },
      },
    },
  },
  openai: {
    models: {
      'gpt-6.1-sol': {
        id: 'gpt-6.1-sol',
        name: 'GPT-6.1 Sol',
        description: 'd',
        reasoning: true,
        tool_call: true,
        temperature: true,
        release_date: '2026-09-29',
        modalities: { input: ['text'], output: ['text'] },
        open_weights: false,
        limit: { context: 1050000, output: 128000 },
        cost: { input: 2, output: 10, cache_read: 0.1 },
      },
    },
  },
};

const catalog: ModelsDevCatalog = parseModelsDev(RAW);

afterEach(() => {
  useSettingsStore.setState({ prices: {}, modelsDevCatalog: null });
  setActiveCatalog(null);
});

describe('settings — sağlayıcı aç/kapa (disabledProviders)', () => {
  it('varsayılan olarak hiçbir sağlayıcı kapalı değildir', () => {
    expect(useSettingsStore.getState().disabledProviders).toEqual([]);
  });

  it('setProviderEnabled(false) listeye ekler, (true) çıkarır (idempotent)', () => {
    const s = useSettingsStore.getState();
    s.setProviderEnabled('openai', false);
    expect(useSettingsStore.getState().disabledProviders).toEqual(['openai']);
    s.setProviderEnabled('openai', false);
    expect(useSettingsStore.getState().disabledProviders).toEqual(['openai']);
    s.setProviderEnabled('openai', true);
    expect(useSettingsStore.getState().disabledProviders).toEqual([]);
    s.setProviderEnabled('openai', true);
    expect(useSettingsStore.getState().disabledProviders).toEqual([]);
  });

  it('aktif sağlayıcı kapatılınca modeli kullanılabilir sağlayıcıya taşınır', () => {
    const before = useSettingsStore.getState().currentProvider;
    useSettingsStore.getState().setProviderEnabled(before, false);
    const after = useSettingsStore.getState().currentProvider;
    expect(after).not.toBe(before);
    expect(useSettingsStore.getState().currentModel).toBeTruthy();
    // Temizlik: eski duruma dön.
    useSettingsStore.getState().setProviderEnabled(before, true);
    useSettingsStore.getState().setProvider(before);
  });
});

describe('settings — models.dev kataloğu', () => {
  it('katalog yüklenince fiyatlar otomatik dolar', () => {
    useSettingsStore.getState().setModelsDevCatalog(catalog);
    const prices = useSettingsStore.getState().prices;
    expect(prices['claude-opus-5-5']).toEqual({
      input: 4,
      output: 20,
      cacheRead: 0.2,
      cacheWrite: 5,
    });
    expect(prices['gpt-6.1-sol']).toEqual({ input: 2, output: 10, cacheRead: 0.1 });
  });

  it('elle girilen fiyat katalog tarafından ezilmez', () => {
    useSettingsStore.getState().setPrice('claude-opus-5-5', { input: 99, output: 99 });
    useSettingsStore.getState().setModelsDevCatalog(catalog);
    const prices = useSettingsStore.getState().prices;
    expect(prices['claude-opus-5-5']).toEqual({ input: 99, output: 99 });
    // Diğer modeller yine katalogdan dolar.
    expect(prices['gpt-6.1-sol']?.input).toBe(2);
  });

  it('katalog global olarak yayınlanır (registry zenginleşir)', () => {
    useSettingsStore.getState().setModelsDevCatalog(catalog);
    expect(useSettingsStore.getState().modelsDevCatalog).not.toBeNull();
    const m = resolveModels([]).find((x) => x.id === 'claude-opus-5-5');
    expect(m?.catalogPrice?.input).toBe(4);
    expect(m?.description).toBe('d');
  });

  it('katalog temizlenince global katalog da sıfırlanır', () => {
    useSettingsStore.getState().setModelsDevCatalog(catalog);
    useSettingsStore.getState().setModelsDevCatalog(null);
    expect(useSettingsStore.getState().modelsDevCatalog).toBeNull();
  });

  it('cache fiyatı elle girilebilir ve korunur', () => {
    useSettingsStore.getState().setPrice('gpt-6.1-sol', {
      input: 1,
      output: 2,
      cacheRead: 0.5,
      cacheWrite: 1.5,
    });
    const p = useSettingsStore.getState().prices['gpt-6.1-sol'];
    expect(p?.cacheRead).toBe(0.5);
    expect(p?.cacheWrite).toBe(1.5);
  });
});

describe('settings — canlı API kataloğu', () => {
  const baseKeys = { ...useSettingsStore.getState().apiKeys };

  afterEach(() => {
    useSettingsStore.setState({
      apiKeys: baseKeys,
      liveCatalog: null,
      liveErrors: {},
      liveBusy: {},
    });
    setActiveLiveCatalog(null);
    vi.unstubAllGlobals();
  });

  it('API listesini çeker ve global kataloğa yayınlar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ data: [{ id: 'live-1' }, { id: 'text-embedding-3-small' }] }),
            { status: 200 },
          ),
      ),
    );
    useSettingsStore.setState({
      apiKeys: { ...baseKeys, openai: 'sk-test' },
      liveCatalog: null,
      liveErrors: {},
    });

    await useSettingsStore.getState().refreshLiveCatalog('openai', true);

    const state = useSettingsStore.getState();
    expect(state.liveCatalog?.openai?.models.map((m) => m.id)).toEqual(['live-1']);
    expect(state.liveErrors.openai).toBeUndefined();
    expect(state.liveBusy.openai).toBe(false);
  });

  it('API hatasında önceki başarılı listeyi korur', async () => {
    const seeded = {
      openai: { fetchedAt: 123, models: [{ id: 'eski-model' }] },
    };
    useSettingsStore.setState({
      apiKeys: { ...baseKeys, openai: 'sk-test' },
      liveCatalog: seeded,
      liveErrors: {},
    });
    setActiveLiveCatalog(seeded);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('hata', { status: 500 })),
    );

    await useSettingsStore.getState().refreshLiveCatalog('openai', true);

    const state = useSettingsStore.getState();
    expect(state.liveCatalog?.openai?.models.map((m) => m.id)).toEqual(['eski-model']);
    expect(state.liveErrors.openai).toBeTruthy();
  });

  it('boş API listesini hata sayar ve eski listeyi korur', async () => {
    const seeded = {
      openai: { fetchedAt: 123, models: [{ id: 'eski-model' }] },
    };
    useSettingsStore.setState({
      apiKeys: { ...baseKeys, openai: 'sk-test' },
      liveCatalog: seeded,
      liveErrors: {},
    });
    setActiveLiveCatalog(seeded);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })),
    );

    await useSettingsStore.getState().refreshLiveCatalog('openai', true);

    expect(useSettingsStore.getState().liveCatalog?.openai?.models[0].id).toBe('eski-model');
    expect(useSettingsStore.getState().liveErrors.openai).toBeTruthy();
  });

  it('anahtar silinince canlı liste temizlenir', async () => {
    const seeded = {
      openai: { fetchedAt: 123, models: [{ id: 'eski-model' }] },
    };
    useSettingsStore.setState({
      apiKeys: { ...baseKeys, openai: '' },
      liveCatalog: seeded,
      liveErrors: {},
    });
    setActiveLiveCatalog(seeded);

    await useSettingsStore.getState().refreshLiveCatalog('openai', true);

    expect(useSettingsStore.getState().liveCatalog?.openai).toBeUndefined();
  });

  it('clearLiveCatalog kaydı ve hatayı siler', () => {
    useSettingsStore.setState({
      liveCatalog: { openai: { fetchedAt: 1, models: [{ id: 'm1' }] } },
      liveErrors: { openai: 'hata' },
    });
    useSettingsStore.getState().clearLiveCatalog('openai');
    expect(useSettingsStore.getState().liveCatalog?.openai).toBeUndefined();
    expect(useSettingsStore.getState().liveErrors.openai).toBeUndefined();
  });
});

describe('settings — ACP secret kalıcılığı', () => {
  const originalWindow = globalThis.window;

  afterEach(() => {
    if (originalWindow === undefined) {
      // @ts-expect-error test ortamında window olmayabilir
      delete globalThis.window;
    } else {
      globalThis.window = originalWindow;
    }
  });

  it('Tauri dalında acpSecrets sıfırlanır, acpAgents korunur', async () => {
    // `isTauri()` window.__TAURI_INTERNALS__ arar.
    // @ts-expect-error test ortamı için sahte pencere
    globalThis.window = { __TAURI_INTERNALS__: {} };

    useSettingsStore.setState({
      acpAgents: [
        {
          id: 'acp_test',
          name: 'Test',
          command: '/bin/true',
          args: [],
          envKeys: ['FOO'],
          enabled: true,
        },
      ],
      acpSecrets: { acp_test: { FOO: 'gizli-deger' } },
    });

    // persist middleware'in partialize'ını doğrudan tetikle.
    const opts = (
      useSettingsStore as unknown as {
        persist: { getOptions: () => { partialize?: (s: unknown) => Record<string, unknown> } };
      }
    ).persist.getOptions();
    const state = useSettingsStore.getState();
    const persisted = opts.partialize?.(state) ?? {};

    expect(persisted.acpSecrets).toEqual({});
    expect(persisted.acpAgents).toEqual(state.acpAgents);
    // Secret değeri hiçbir alanda sızmamalı.
    expect(JSON.stringify(persisted)).not.toContain('gizli-deger');
  });
});

describe('settings — MCP timeout', () => {
  it('varsayılan 120 sn, aralık 5–600 sn', () => {
    const s = useSettingsStore.getState();
    s.setMcpTimeoutMs(0);
    expect(useSettingsStore.getState().mcpTimeoutMs).toBe(120_000);
    s.setMcpTimeoutMs(1_000);
    expect(useSettingsStore.getState().mcpTimeoutMs).toBe(5_000);
    s.setMcpTimeoutMs(9_000_000);
    expect(useSettingsStore.getState().mcpTimeoutMs).toBe(600_000);
    s.setMcpTimeoutMs(120_000);
  });
});

describe('settings — sağ panel sekmeleri', () => {
  afterEach(() => {
    useSettingsStore.getState().setHiddenDockTabs([]);
  });

  it('varsayılan olarak hiçbir sekme gizli değildir', () => {
    expect(useSettingsStore.getState().hiddenDockTabs).toEqual([]);
  });

  it('setHiddenDockTabs bilinmeyen değerleri ayıklar ve sıraya sokar', () => {
    useSettingsStore.getState().setHiddenDockTabs(['context', 'artifacts'] as never);
    expect(useSettingsStore.getState().hiddenDockTabs).toEqual(['artifacts', 'context']);
    useSettingsStore.getState().setHiddenDockTabs(['yok'] as never);
    expect(useSettingsStore.getState().hiddenDockTabs).toEqual([]);
  });

  it('toggleDockTab sekmeyi gizler ve tekrar açtırır', () => {
    useSettingsStore.getState().toggleDockTab('team');
    expect(useSettingsStore.getState().hiddenDockTabs).toEqual(['team']);
    useSettingsStore.getState().toggleDockTab('team');
    expect(useSettingsStore.getState().hiddenDockTabs).toEqual([]);
  });

  it('hiddenDockTabs persist edilir', () => {
    useSettingsStore.getState().setHiddenDockTabs(['browser']);
    const opts = (
      useSettingsStore as unknown as {
        persist: { getOptions: () => { partialize?: (s: unknown) => Record<string, unknown> } };
      }
    ).persist.getOptions();
    const persisted = opts.partialize?.(useSettingsStore.getState()) ?? {};
    expect(persisted.hiddenDockTabs).toEqual(['browser']);
  });
});

describe('settings — sohbet arka planı ve hareket', () => {
  afterEach(() => {
    const s = useSettingsStore.getState();
    s.setChatBackground('none');
    s.setChatBackgroundColor('accent');
    s.setChatBackgroundOpacity(55);
    s.setChatBackgroundBlur(6);
    s.setBackgroundImage('');
    s.setMotionLevel('full');
    s.setMessageAnimation('rise');
  });

  it('varsayılanlar mevcut görünümü korur', () => {
    const s = useSettingsStore.getState();
    expect(s.chatBackground).toBe('none');
    expect(s.chatBackgroundColor).toBe('accent');
    expect(s.chatBackgroundOpacity).toBe(55);
    expect(s.chatBackgroundBlur).toBe(6);
    expect(s.backgroundImage).toBe('');
    expect(s.motionLevel).toBe('full');
    expect(s.messageAnimation).toBe('rise');
  });

  it('setter’lar değerleri sınırlar ve doğrular', () => {
    const s = useSettingsStore.getState();
    s.setChatBackground('neon');
    s.setChatBackgroundColor('magenta');
    s.setChatBackgroundOpacity(250);
    s.setChatBackgroundBlur(-3);
    s.setMotionLevel('subtle');
    s.setMessageAnimation('slide');
    const next = useSettingsStore.getState();
    expect(next.chatBackground).toBe('neon');
    expect(next.chatBackgroundColor).toBe('magenta');
    expect(next.chatBackgroundOpacity).toBe(100);
    expect(next.chatBackgroundBlur).toBe(0);
    expect(next.motionLevel).toBe('subtle');
    expect(next.messageAnimation).toBe('slide');

    s.setChatBackground('yok' as never);
    s.setMotionLevel('turbo' as never);
    s.setMessageAnimation('spin' as never);
    expect(useSettingsStore.getState().chatBackground).toBe('none');
    expect(useSettingsStore.getState().motionLevel).toBe('full');
    expect(useSettingsStore.getState().messageAnimation).toBe('rise');
  });

  it('görsel yalnız güvenli data URL ise kabul edilir', () => {
    const s = useSettingsStore.getState();
    const ok = 'data:image/webp;base64,UklGRhIAAABXRUJQ';
    s.setBackgroundImage(ok);
    expect(useSettingsStore.getState().backgroundImage).toBe(ok);
    s.setBackgroundImage('javascript:alert(1)');
    expect(useSettingsStore.getState().backgroundImage).toBe('');
  });

  it('görünüm alanları persist edilir', () => {
    const s = useSettingsStore.getState();
    s.setChatBackground('grid');
    s.setChatBackgroundColor('cyan');
    s.setChatBackgroundOpacity(30);
    s.setChatBackgroundBlur(12);
    s.setMotionLevel('off');
    s.setMessageAnimation('fade');
    const opts = (
      useSettingsStore as unknown as {
        persist: { getOptions: () => { partialize?: (s: unknown) => Record<string, unknown> } };
      }
    ).persist.getOptions();
    const persisted = opts.partialize?.(useSettingsStore.getState()) ?? {};
    expect(persisted.chatBackground).toBe('grid');
    expect(persisted.chatBackgroundColor).toBe('cyan');
    expect(persisted.chatBackgroundOpacity).toBe(30);
    expect(persisted.chatBackgroundBlur).toBe(12);
    expect(persisted.motionLevel).toBe('off');
    expect(persisted.messageAnimation).toBe('fade');
  });

  it('eski/bozuk persist kaydı merge sırasında normalize edilir', () => {
    const opts = (
      useSettingsStore as unknown as {
        persist: {
          getOptions: () => {
            merge?: (
              persisted: unknown,
              current: ReturnType<typeof useSettingsStore.getState>,
            ) => ReturnType<typeof useSettingsStore.getState>;
          };
        };
      }
    ).persist.getOptions();
    const current = useSettingsStore.getState();
    const merged = opts.merge?.(
      {
        chatBackground: 'neon',
        chatBackgroundColor: 'bozuk',
        motionLevel: 'yok',
        backgroundImage: 'javascript:alert(1)',
        chatBackgroundOpacity: 900,
      },
      current,
    );
    expect(merged?.chatBackground).toBe('neon');
    expect(merged?.chatBackgroundColor).toBe('accent');
    expect(merged?.motionLevel).toBe('full');
    expect(merged?.messageAnimation).toBe('rise');
    expect(merged?.backgroundImage).toBe('');
    expect(merged?.chatBackgroundOpacity).toBe(100);
  });
});

describe('settings — komut kademesi (commandPolicy)', () => {
  it('varsayılan kademe ask (bugünkü davranış)', () => {
    expect(useSettingsStore.getState().commandPolicy).toBe('ask');
  });

  it('setCommandPolicy geçerli değeri yazar', () => {
    useSettingsStore.getState().setCommandPolicy('off');
    expect(useSettingsStore.getState().commandPolicy).toBe('off');
    useSettingsStore.getState().setCommandPolicy('readonly');
    expect(useSettingsStore.getState().commandPolicy).toBe('readonly');
    useSettingsStore.getState().setCommandPolicy('auto-allowlist');
    expect(useSettingsStore.getState().commandPolicy).toBe('auto-allowlist');
    useSettingsStore.getState().setCommandPolicy('full-access');
    expect(useSettingsStore.getState().commandPolicy).toBe('full-access');
    useSettingsStore.getState().setCommandPolicy('ask');
    expect(useSettingsStore.getState().commandPolicy).toBe('ask');
  });

  it('setCommandPolicy geçersiz değeri güvenli varsayılana (ask) normalize eder', () => {
    useSettingsStore.getState().setCommandPolicy('off');
    useSettingsStore.getState().setCommandPolicy('auto-edit' as never);
    expect(useSettingsStore.getState().commandPolicy).toBe('ask');
    useSettingsStore.setState({ commandPolicy: 'ask' });
  });

  it('merge: eski/bozuk commandPolicy güvenli varsayılana düşer', () => {
    const opts = (
      useSettingsStore as unknown as {
        persist: {
          getOptions: () => {
            merge?: (
              persisted: unknown,
              current: ReturnType<typeof useSettingsStore.getState>,
            ) => ReturnType<typeof useSettingsStore.getState>;
          };
        };
      }
    ).persist.getOptions();
    const current = useSettingsStore.getState();
    expect(opts.merge?.({ commandPolicy: 'bozuk' }, current)?.commandPolicy).toBe('ask');
    expect(opts.merge?.({ commandPolicy: 42 }, current)?.commandPolicy).toBe('ask');
    expect(opts.merge?.({}, current)?.commandPolicy).toBe('ask');
    expect(opts.merge?.({ commandPolicy: 'off' }, current)?.commandPolicy).toBe('off');
    expect(opts.merge?.({ commandPolicy: 'READONLY' }, current)?.commandPolicy).toBe('readonly');
  });
});

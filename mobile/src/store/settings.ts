import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { LanguageSetting } from '@/i18n';
import type { ProviderId } from '@/types';
import { PROVIDERS, defaultModelFor } from '@/lib/providers';
import { clearSecret, getSecret, setSecret } from '@/platform/secureStore';

export type ThemeMode = 'dark' | 'light';

const KEY_PROVIDERS: ProviderId[] = [
  'anthropic',
  'openai',
  'gemini',
  'openrouter',
  'deepseek',
  'xai',
  'ollama',
];

interface SettingsState {
  provider: ProviderId;
  model: string;
  systemPrompt: string;
  language: LanguageSetting;
  theme: ThemeMode;
  fontSize: number;
  baseUrls: Partial<Record<ProviderId, string>>;
  /** Yalnızca bellek — kalıcı depoya asla yazılmaz. */
  keys: Partial<Record<ProviderId, string>>;
  keysLoaded: boolean;

  setProvider: (provider: ProviderId) => void;
  setModel: (model: string, provider?: ProviderId) => void;
  setSystemPrompt: (text: string) => void;
  setLanguage: (language: LanguageSetting) => void;
  setTheme: (theme: ThemeMode) => void;
  setFontSize: (size: number) => void;
  setBaseUrl: (provider: ProviderId, url: string) => void;
  saveKey: (provider: ProviderId, key: string) => Promise<void>;
  removeKey: (provider: ProviderId) => Promise<void>;
  loadKeys: () => Promise<void>;
  hasKey: (provider: ProviderId) => boolean;
}

function providerHas(provider: ProviderId, model: string): boolean {
  return PROVIDERS[provider].models.some((m) => m.id === model);
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set, get) => ({
      provider: 'anthropic',
      model: defaultModelFor('anthropic'),
      systemPrompt: '',
      language: 'auto',
      theme: 'dark',
      fontSize: 15,
      baseUrls: {},
      keys: {},
      keysLoaded: false,

      setProvider: (provider) =>
        set((s) => ({
          provider,
          model: providerHas(provider, s.model) ? s.model : defaultModelFor(provider),
        })),
      setModel: (model, provider) => set((s) => ({ model, provider: provider ?? s.provider })),
      setSystemPrompt: (systemPrompt) => set({ systemPrompt }),
      setLanguage: (language) => set({ language }),
      setTheme: (theme) => set({ theme }),
      setFontSize: (fontSize) => set({ fontSize: Math.min(20, Math.max(12, fontSize)) }),
      setBaseUrl: (provider, url) =>
        set((s) => {
          const baseUrls = { ...s.baseUrls };
          if (url.trim()) baseUrls[provider] = url.trim();
          else delete baseUrls[provider];
          return { baseUrls };
        }),
      saveKey: async (provider, key) => {
        const value = key.trim();
        if (value) await setSecret(provider, value);
        else await clearSecret(provider);
        set((s) => {
          const keys = { ...s.keys };
          if (value) keys[provider] = value;
          else delete keys[provider];
          return { keys };
        });
      },
      removeKey: async (provider) => {
        await clearSecret(provider);
        set((s) => {
          const keys = { ...s.keys };
          delete keys[provider];
          return { keys };
        });
      },
      loadKeys: async () => {
        const entries = await Promise.all(
          KEY_PROVIDERS.map(async (p) => [p, await getSecret(p)] as const),
        );
        const keys: Partial<Record<ProviderId, string>> = {};
        for (const [p, v] of entries) if (v) keys[p] = v;
        set({ keys, keysLoaded: true });
      },
      hasKey: (provider) => provider === 'ollama' || Boolean(get().keys[provider]),
    }),
    {
      name: 'macrocode-mobile-settings',
      version: 1,
      partialize: (s) => ({
        provider: s.provider,
        model: s.model,
        systemPrompt: s.systemPrompt,
        language: s.language,
        theme: s.theme,
        fontSize: s.fontSize,
        baseUrls: s.baseUrls,
      }),
    },
  ),
);

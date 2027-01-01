import { create } from 'zustand';
import type { LanguageSetting } from '@/i18n';
import type { ProviderId } from '@/types';
import { PROVIDERS, defaultModelFor } from '@/lib/providers';
import { clearSecret, secretStatus, setSecret } from '@/platform/secureStore';

export type ThemeMode = 'dark' | 'light';

/** SQLite'a yazılan hassas olmayan ayar alanları (anahtarlar dahil değil). */
export interface PersistedSettings {
  provider: ProviderId;
  model: string;
  systemPrompt: string;
  language: LanguageSetting;
  theme: ThemeMode;
  fontSize: number;
  baseUrls: Partial<Record<ProviderId, string>>;
}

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
  /**
   * Yalnızca "anahtar kayıtlı mı" bilgisi. Anahtar değerleri frontend'e hiç
   * yüklenmez; Rust güvenli deposunda kalır ve isteklere Rust tarafında eklenir.
   */
  configured: Partial<Record<ProviderId, boolean>>;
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
  hydrate: (data: PersistedSettings) => void;
  persisted: () => PersistedSettings;
  resetLocal: () => void;
}

function providerHas(provider: ProviderId, model: string): boolean {
  return PROVIDERS[provider].models.some((m) => m.id === model);
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  provider: 'anthropic',
  model: defaultModelFor('anthropic'),
  systemPrompt: '',
  language: 'auto',
  theme: 'dark',
  fontSize: 15,
  baseUrls: {},
  configured: {},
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
      const configured = { ...s.configured };
      if (value) configured[provider] = true;
      else delete configured[provider];
      return { configured };
    });
  },
  removeKey: async (provider) => {
    await clearSecret(provider);
    set((s) => {
      const configured = { ...s.configured };
      delete configured[provider];
      return { configured };
    });
  },
  loadKeys: async () => {
    const ids = await secretStatus();
    const configured: Partial<Record<ProviderId, boolean>> = {};
    for (const p of ids) {
      if ((KEY_PROVIDERS as string[]).includes(p)) configured[p] = true;
    }
    set({ configured, keysLoaded: true });
  },
  hasKey: (provider) => provider === 'ollama' || Boolean(get().configured[provider]),
  hydrate: (data) =>
    set({
      provider: data.provider,
      model: data.model || defaultModelFor(data.provider),
      systemPrompt: data.systemPrompt,
      language: data.language,
      theme: data.theme,
      fontSize: Math.min(20, Math.max(12, data.fontSize)),
      baseUrls: data.baseUrls ?? {},
    }),
  resetLocal: () =>
    set({
      provider: 'anthropic',
      model: defaultModelFor('anthropic'),
      systemPrompt: '',
      language: 'auto',
      theme: 'dark',
      fontSize: 15,
      baseUrls: {},
      configured: {},
    }),
  persisted: () => {
    const s = get();
    return {
      provider: s.provider,
      model: s.model,
      systemPrompt: s.systemPrompt,
      language: s.language,
      theme: s.theme,
      fontSize: s.fontSize,
      baseUrls: s.baseUrls,
    };
  },
}));

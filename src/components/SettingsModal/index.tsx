import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { invoke } from '@tauri-apps/api/core';
import { ALL_MODELS, PROVIDER_IDS } from '../../lib/providers';
import { listOllamaModels, DEFAULT_OLLAMA_URL } from '../../lib/providers/ollama';
import { validateDetailed } from '../../lib/providers/validate';
import {
  SOURCE_PROVIDER,
  discoverGemini,
  discoverOllama as discoverOllamaModels,
  discoverOpenAI,
  discoverOpenRouter,
} from '../../lib/providers/discovery';
import { makeEndpointId, parseEndpointModels } from '../../lib/providers/custom';
import { catalogPriceOf } from '../../lib/providers/catalog';
import type {
  AcpAgentConfig,
  CustomEndpoint,
  CustomModel,
  DiscoveredModel,
  McpServerConfig,
  Provider,
} from '../../types';
import { fieldOf, isTauri, useSettingsStore } from '../../store/settings';
import { useT } from '../../lib/i18n';
import ProvidersTab from './ProvidersTab';
import ModelsTab from './ModelsTab';
import ParamsTab from './ParamsTab';
import ChatTab from './ChatTab';
import McpTab from './McpTab';
import AcpTab from './AcpTab';
import AdvancedTab from './AdvancedTab';
import AppearanceTab from './AppearanceTab';
import AboutTab from './AboutTab';
import { searchSettings, type SettingEntry } from './search';
import { applyAppearance, pickAppearance } from '../../lib/appearance';
import { Icon } from '../icons';
import type {
  AcpDraft,
  CustomDraft,
  Draft,
  McpDiscovery,
  McpDraft,
  SecretDraft,
  TabId,
  TestConn,
} from './types';
import {
  SETTINGS_FOCUS_EVENT,
  TABS,
  dirtyTabs,
  emptySecret,
  loadLastTab,
  maskLast4,
  mergeVisited,
  nextTabIndex,
  parseEnvText,
  saveLastTab,
  serializeEnv,
  type SettingsFocusDetail,
} from './types';
import ConfirmDialog from '../ConfirmDialog';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { McpClient } from '../../lib/engine/mcp/client';
import { createHttpTransport } from '../../lib/engine/mcp/transports/http';
import { createStdioTransport } from '../../lib/engine/mcp/transports/stdio';
import { toolSchemaBudget, toolSchemaTokens } from '../../lib/engine/toolBudget';
import { toToolDefinitions } from '../../lib/engine/mcp/registry';
import { makeMcpServerId } from '../../lib/engine/mcp/registry';
import { makeAcpAgentId } from '../../lib/engine/acp/protocol';
import { toast } from '../../lib/toast';

interface Props {
  open: boolean;
  onClose: () => void;
}

/**
 * Sekme paneli sarmalayıcısı.
 *
 * Ziyaret edilen sekmeler mount'ta kalır ve `hidden` ile gizlenir —
 * böylece arama metni, süzgeç ve keşif sonuçları sekme değiştirince kaybolmaz.
 */
function TabPanel({ id, active, children }: { id: TabId; active: boolean; children: ReactNode }) {
  return (
    <div
      className="tab-panel"
      role="tabpanel"
      id={`settings-panel-${id}`}
      aria-labelledby={`settings-tab-${id}`}
      hidden={!active}
    >
      {children}
    </div>
  );
}

function blankDraft(): Draft {
  const secrets: Record<string, SecretDraft> = {};
  for (const p of PROVIDER_IDS) {
    if (p === 'ollama') continue;
    secrets[p] = emptySecret();
  }
  return {
    secrets,
    ollamaUrl: DEFAULT_OLLAMA_URL,
    baseUrlOverride: {},
    customs: [],
    activeEndpointId: null,
    currentModel: '',
    customModels: [],
    disabledModels: [],
    modelParams: {},
    fallbackModel: '',
    prices: {},
    systemPrompt: '',
    fontSize: 13,
    summarizerProvider: '',
    summarizerModel: '',
    showThinking: true,
    cachePrompts: true,
    mcps: [],
    acps: [],
    customAllowList: [],
    execTimeoutMs: 300_000,
    mcpTimeoutMs: 120_000,
    agentMaxSteps: 0,
    auditEnabled: true,
    // Store varsayılanlarıyla aynı: normal kontrast + Inter arayüz fontu açık.
    contrast: 'normal',
    uiFont: 'inter',
    clockFormat: '24h',
    showTimestamps: true,
    hiddenDockTabs: [],
    chatBackground: 'neon',
    chatBackgroundColor: 'accent',
    chatBackgroundOpacity: 55,
    chatBackgroundBlur: 6,
    backgroundImage: '',
    motionLevel: 'full',
    messageAnimation: 'rise',
    language: 'auto',
  };
}

export default function SettingsModal({ open, onClose }: Props) {
  const t = useT();
  const [tab, setTab] = useState<TabId>(loadLastTab);
  const [tabQuery, setTabQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [initial, setInitial] = useState<Draft>(blankDraft);
  const [show, setShow] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestConn>>({});
  const [ollamaFound, setOllamaFound] = useState<string[] | null>(null);
  const [ollamaErr, setOllamaErr] = useState<string | null>(null);
  const [ollamaBusy, setOllamaBusy] = useState(false);
  const [found, setFound] = useState<DiscoveredModel[] | null>(null);
  const [foundErr, setFoundErr] = useState<string | null>(null);
  const [foundBusy, setFoundBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [mcpFound, setMcpFound] = useState<Record<string, McpDiscovery>>({});
  /** Kaydedilmemiş değişiklikle kapatma onayı açık mı? */
  const [confirmClose, setConfirmClose] = useState(false);
  /**
   * Ziyaret edilmiş sekmeler. Sekmeler bir kez mount olup gizlenir — arama
   * metni, süzgeç ve keşif sonuçları sekme değiştirince kaybolmaz.
   */
  const [visited, setVisited] = useState<TabId[]>([tab]);
  const modalRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const onTrapKeyDown = useFocusTrap(modalRef, open);
  // models.dev kataloğu yüklü mü (fiyat/metadata zenginleşmesi).
  const catalog = useSettingsStore((s) => s.modelsDevCatalog);
  // Canlı API listeleri değişince model görünümü yeniden hesaplansın.
  useSettingsStore((s) => s.liveCatalog);

  const patch = (p: Partial<Draft>) => {
    setDraft((d) => ({ ...d, ...p }));
    setFormError(null);
  };
  const setSecret = (id: string, p: Partial<SecretDraft>) =>
    setDraft((d) => ({ ...d, secrets: { ...d.secrets, [id]: { ...d.secrets[id], ...p } } }));
  const patchCustom = (key: string, p: Partial<CustomDraft>) =>
    setDraft((d) => ({
      ...d,
      customs: d.customs.map((c) => (c.key === key ? { ...c, ...p } : c)),
    }));
  const patchMcp = (key: string, p: Partial<McpDraft>) =>
    setDraft((d) => ({
      ...d,
      mcps: d.mcps.map((c) => (c.key === key ? { ...c, ...p } : c)),
    }));
  const patchAcp = (key: string, p: Partial<AcpDraft>) =>
    setDraft((d) => ({
      ...d,
      acps: d.acps.map((c) => (c.key === key ? { ...c, ...p } : c)),
    }));

  // Açılışta taslağı kur: secret'lar için yalnızca maskeli ipucu çekilir.
  useEffect(() => {
    if (!open) return;
    const s = useSettingsStore.getState();
    const next = blankDraft();
    next.ollamaUrl = s.apiKeys.ollamaUrl || DEFAULT_OLLAMA_URL;
    next.baseUrlOverride = { ...s.baseUrlOverride };
    next.activeEndpointId = s.activeEndpointId;
    next.currentModel = s.currentModel;
    next.customModels = s.customModels.map((m) => ({ ...m, capabilities: { ...m.capabilities } }));
    next.disabledModels = [...s.disabledModels];
    next.modelParams = JSON.parse(JSON.stringify(s.modelParams)) as Draft['modelParams'];
    next.fallbackModel = s.fallbackModel;
    next.prices = JSON.parse(JSON.stringify(s.prices)) as Draft['prices'];
    next.systemPrompt = s.systemPrompt;
    next.fontSize = s.fontSize;
    next.summarizerProvider = s.summarizerProvider;
    next.summarizerModel = s.summarizerModel;
    next.showThinking = s.showThinking;
    next.cachePrompts = s.cachePrompts;
    next.customAllowList = [...s.customAllowList];
    next.execTimeoutMs = s.execTimeoutMs;
    next.mcpTimeoutMs = s.mcpTimeoutMs;
    next.agentMaxSteps = s.agentMaxSteps;
    next.auditEnabled = s.auditEnabled;
    next.contrast = s.contrast;
    next.uiFont = s.uiFont;
    next.clockFormat = s.clockFormat;
    next.showTimestamps = s.showTimestamps;
    next.hiddenDockTabs = [...s.hiddenDockTabs];
    next.chatBackground = s.chatBackground;
    next.chatBackgroundColor = s.chatBackgroundColor;
    next.chatBackgroundOpacity = s.chatBackgroundOpacity;
    next.chatBackgroundBlur = s.chatBackgroundBlur;
    next.backgroundImage = s.backgroundImage;
    next.motionLevel = s.motionLevel;
    next.messageAnimation = s.messageAnimation;
    next.language = s.language;
    next.mcps = s.mcpServers.map((m) => ({
      key: m.id,
      id: m.id,
      isNew: false,
      name: m.name,
      transport: m.transport,
      url: m.url ?? '',
      command: m.command ?? '',
      argsText: (m.args ?? []).join('\n'),
      envText: serializeEnv(m.envKeys ?? [], s.mcpSecrets[m.id] ?? {}),
      enabled: m.enabled,
      allowedText: (m.allowedTools ?? []).join(', '),
      removed: false,
    }));
    next.acps = s.acpAgents.map((a) => ({
      key: a.id,
      id: a.id,
      isNew: false,
      name: a.name,
      command: a.command,
      argsText: a.args.join('\n'),
      envText: serializeEnv(a.envKeys ?? [], s.acpSecrets[a.id] ?? {}),
      enabled: a.enabled,
      removed: false,
    }));
    next.customs = s.customEndpoints.map((e) => ({
      key: e.id,
      id: e.id,
      isNew: false,
      name: e.name,
      baseUrl: e.baseUrl,
      modelsText: e.models.join('\n'),
      secret: emptySecret(),
      removed: false,
    }));
    const memorySecrets: Record<string, string> = {};
    for (const p of PROVIDER_IDS) {
      if (p === 'ollama') continue;
      memorySecrets[p] = s.apiKeys[fieldOf(p)] ?? '';
    }
    for (const e of s.customEndpoints) {
      memorySecrets[e.id] = s.customSecrets[e.id] ?? '';
    }
    setDraft(next);
    setInitial(JSON.parse(JSON.stringify(next)) as Draft);
    // Sekme SIFIRLANMAZ — kullanıcı kaldığı yerden devam eder (odak da
    // tutarlı kalsın diye odaklama sırasında karışıklık olmasın).
    setTabQuery('');
    setTests({});
    setShow({});
    setOllamaFound(null);
    setOllamaErr(null);
    setFound(null);
    setFoundErr(null);
    setFoundBusy(null);
    setMcpFound({});
    setFormError(null);
    setConfirmClose(false);
    setSaving(false);
    void (async () => {
      // Tauri'de ipucu keystore'dan (`key_hint` tam değeri dönmez);
      // tarayıcı-dev'de bellekten maskelenir.
      const ids = [
        ...PROVIDER_IDS.filter((p) => p !== 'ollama'),
        ...s.customEndpoints.map((e) => e.id),
      ];
      const hints: Record<string, string> = {};
      await Promise.all(
        ids.map(async (id) => {
          try {
            hints[id] = isTauri()
              ? await invoke<string>('key_hint', { provider: id })
              : maskLast4(memorySecrets[id] ?? '');
          } catch {
            hints[id] = '';
          }
        }),
      );
      setDraft((d) => {
        const secrets = { ...d.secrets };
        for (const [id, hint] of Object.entries(hints)) {
          if (id in secrets) secrets[id] = { ...secrets[id], hint };
        }
        const customs = d.customs.map((c) =>
          hints[c.id] !== undefined ? { ...c, secret: { ...c.secret, hint: hints[c.id] } } : c,
        );
        return { ...d, secrets, customs };
      });
      setInitial((prev) => {
        const secrets = { ...prev.secrets };
        for (const [id, hint] of Object.entries(hints)) {
          if (id in secrets) secrets[id] = { ...secrets[id], hint };
        }
        const customs = prev.customs.map((c) =>
          hints[c.id] !== undefined ? { ...c, secret: { ...c.secret, hint: hints[c.id] } } : c,
        );
        return { ...prev, secrets, customs };
      });
    })();
  }, [open]);

  // Sekme değişince içerik kaydırması başa döner (panel başlığı görünür kalsın).
  useEffect(() => {
    if (!open) return;
    contentRef.current?.scrollTo({ top: 0 });
  }, [open, tab]);

  // Görünüm ayarları için canlı önizleme: taslak değiştikçe CSS değişkenleri
  // anında uygulanır; kapatma/iptalde store'daki kayıtlı değerlere dönülür.
  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    return () => {
      const s = useSettingsStore.getState();
      root.style.setProperty('--font-size', `${s.fontSize}px`);
      root.setAttribute('data-contrast', s.contrast);
      root.setAttribute('data-uifont', s.uiFont);
      applyAppearance(root, s);
    };
  }, [open]);

  // Taslaktaki görünüm alanları — önizleme efektini yalnız bunlar değişince
  // çalıştırır (diğer sekmelerde yazarken gereksiz kök güncellemesi olmaz).
  const draftAppearance = useMemo(() => pickAppearance(draft), [draft]);

  useEffect(() => {
    if (!open) return;
    const root = document.documentElement;
    root.style.setProperty('--font-size', `${draft.fontSize}px`);
    root.setAttribute('data-contrast', draft.contrast);
    root.setAttribute('data-uifont', draft.uiFont);
    applyAppearance(root, draftAppearance);
  }, [open, draft.fontSize, draft.contrast, draft.uiFont, draftAppearance]);

  const changedTabs = useMemo(() => dirtyTabs(draft, initial), [draft, initial]);
  const searchHits = useMemo(
    () => (tabQuery.trim() ? searchSettings(tabQuery, t) : []),
    [tabQuery, t],
  );

  if (!open) return null;

  const changedSet = new Set(changedTabs);
  const dirty = changedTabs.length > 0;

  /** Kaydedilmemiş değişiklik varsa onay ister, yoksa doğrudan kapatır. */
  const requestClose = () => {
    if (saving) return;
    if (dirty) setConfirmClose(true);
    else onClose();
  };

  /** Sekmeye geçer ve paneli kalıcı olarak mount eder (state korunur). */
  const selectTab = (id: TabId) => {
    setTab(id);
    setVisited((v) => mergeVisited(v, id));
    saveLastTab(id);
  };

  /** Footer için sekme etiketi. */
  const tabLabel = (id: TabId) => {
    const tb = TABS.find((x) => x.id === id);
    return tb ? t(tb.labelKey) : id;
  };

  /** Arama sonucuna tıkla: sekmeye geç, kaydır ve alanı kısa süre vurgula. */
  const goToResult = (hit: SettingEntry) => {
    selectTab(hit.tab);
    setTabQuery('');
    window.requestAnimationFrame(() => {
      // Alt sekmeli paneller (Modeller, Parametreler) hedefi görünür yapsın.
      const detail: SettingsFocusDetail = { tab: hit.tab, id: hit.id };
      window.dispatchEvent(new CustomEvent<SettingsFocusDetail>(SETTINGS_FOCUS_EVENT, { detail }));
      window.requestAnimationFrame(() => {
        const el = document.getElementById(hit.anchor);
        if (!el) return;
        el.scrollIntoView({ block: 'start', behavior: 'smooth' });
        el.classList.add('setting-hit');
        window.setTimeout(() => el.classList.remove('setting-hit'), 1400);
      });
    });
  };

  /** Taslaktaki tüm değişiklikleri geri alır (canlı önizleme de eski haline döner). */
  const resetChanges = () => {
    setDraft(JSON.parse(JSON.stringify(initial)) as Draft);
    setFormError(null);
  };

  const searching = tabQuery.trim().length > 0;

  /** Arama süzgeci sekmeleri gizliyorsa aktif sekme her zaman görünür kalır. */
  const visibleTabs = TABS.filter((tb) => {
    const label = t(tb.labelKey);
    const q = tabQuery.trim().toLocaleLowerCase();
    return !q || label.toLocaleLowerCase().includes(q);
  });
  if (!visibleTabs.some((tb) => tb.id === tab)) {
    const active = TABS.find((tb) => tb.id === tab);
    if (active) visibleTabs.unshift(active);
  }

  /** Sekme rayında klavye navigasyonu (↑↓ ←→ Home End). */
  const handleTabKeyDown = (e: ReactKeyboardEvent, id: TabId) => {
    const idx = visibleTabs.findIndex((tb) => tb.id === id);
    const next = nextTabIndex(e.key, idx, visibleTabs.length);
    if (next < 0) return;
    e.preventDefault();
    const target = visibleTabs[next];
    selectTab(target.id);
    document.getElementById(`settings-tab-${target.id}`)?.focus();
  };

  const memoryValue = (id: string): string => {
    const s = useSettingsStore.getState();
    if ((PROVIDER_IDS as string[]).includes(id) && id !== 'ollama') {
      return s.apiKeys[fieldOf(id as Provider)] ?? '';
    }
    return s.customSecrets[id] ?? '';
  };

  const testKey = async (id: string) => {
    setTests((prev) => ({ ...prev, [id]: 'testing' }));
    setFormError(null);
    try {
      if (id === 'ollama') {
        const r = await validateDetailed('ollama', draft.ollamaUrl);
        setTests((prev) => ({ ...prev, [id]: r }));
        return;
      }
      if ((PROVIDER_IDS as string[]).includes(id)) {
        const p = id as Provider;
        const sec = draft.secrets[id];
        const value = sec?.value || memoryValue(id);
        if (!value.trim()) {
          setTests((prev) => ({ ...prev, [id]: 'idle' }));
          setFormError(t('settings.providers.error.keyFirst'));
          return;
        }
        const r = await validateDetailed(p, value, {
          baseUrl: draft.baseUrlOverride[p]?.trim() || undefined,
          onNetworkError: (e) =>
            setFormError(
              `${t('settings.providers.state.network')}: ${
                e instanceof Error ? e.message : String(e)
              }`,
            ),
        });
        setTests((prev) => ({ ...prev, [id]: r }));
        return;
      }
      const card = draft.customs.find((c) => c.key === id);
      if (!card) return;
      const value = card.secret.value || memoryValue(card.id);
      if (!value.trim() || !card.baseUrl.trim()) {
        setTests((prev) => ({ ...prev, [id]: 'idle' }));
        setFormError(t('settings.providers.error.urlFirst'));
        return;
      }
      const r = await validateDetailed('openai', value, { baseUrl: card.baseUrl.trim() });
      setTests((prev) => ({ ...prev, [id]: r }));
    } catch (e) {
      setFormError(
        `${t('settings.providers.state.network')}: ${e instanceof Error ? e.message : String(e)}`,
      );
      setTests((prev) => ({ ...prev, [id]: 'network' }));
    }
  };

  /** Tüm sağlayıcıları sırayla test eder (ağ istekleri teker teker). */
  const testAll = async () => {
    setFormError(null);
    for (const p of PROVIDER_IDS) {
      await testKey(p);
    }
  };

  const clearSecret = (id: string) => setSecret(id, { value: '', deleted: true });

  const discoverOllama = () => {
    setOllamaBusy(true);
    setOllamaErr(null);
    void (async () => {
      try {
        setOllamaFound(await listOllamaModels(draft.ollamaUrl));
      } catch (e) {
        setOllamaFound(null);
        setOllamaErr(e instanceof Error ? e.message : t('settings.models.error.listFailed'));
      } finally {
        setOllamaBusy(false);
      }
    })();
  };

  const addEndpoint = () =>
    setDraft((d) => ({
      ...d,
      customs: [
        ...d.customs,
        {
          key: `new-${Date.now()}`,
          isNew: true,
          id: '',
          name: '',
          baseUrl: '',
          modelsText: '',
          secret: emptySecret(),
          removed: false,
        },
      ],
    }));

  const removeEndpoint = (key: string) => patchCustom(key, { removed: true });

  const addMcp = () =>
    setDraft((d) => ({
      ...d,
      mcps: [
        ...d.mcps,
        {
          key: `new-${Date.now()}`,
          isNew: true,
          id: '',
          name: '',
          transport: 'http' as const,
          url: '',
          command: '',
          argsText: '',
          envText: '',
          enabled: true,
          allowedText: '',
          removed: false,
        },
      ],
    }));

  const removeMcp = (key: string) => patchMcp(key, { removed: true });

  const addAcp = () =>
    setDraft((d) => ({
      ...d,
      acps: [
        ...d.acps,
        {
          key: `new-acp-${Date.now()}`,
          isNew: true,
          id: '',
          name: '',
          command: '',
          argsText: '',
          envText: '',
          enabled: true,
          removed: false,
        },
      ],
    }));

  const removeAcp = (key: string) => patchAcp(key, { removed: true });

  const discoverMcp = (key: string) => {
    const card = draft.mcps.find((c) => c.key === key);
    if (!card) return;
    setMcpFound((m) => ({ ...m, [key]: { count: 0, error: null, busy: true, tools: [] } }));
    void (async () => {
      const fail = (msg: string) =>
        setMcpFound((m) => ({ ...m, [key]: { count: 0, error: msg, busy: false, tools: [] } }));
      try {
        const transport =
          card.transport === 'stdio'
            ? (() => {
                if (!isTauri()) throw new Error(t('settings.mcp.error.stdioTauriOnly'));
                if (!card.command.trim()) throw new Error(t('settings.mcp.error.commandFirst'));
                const { values } = parseEnvText(card.envText);
                return createStdioTransport({
                  serverId: card.id || 'kesif',
                  command: card.command.trim(),
                  args: card.argsText
                    .split('\n')
                    .map((s) => s.trim())
                    .filter(Boolean),
                  env: values,
                });
              })()
            : (() => {
                if (!/^https?:\/\/.+/.test(card.url.trim()))
                  throw new Error(t('settings.mcp.error.urlFirst'));
                return createHttpTransport({ url: card.url.trim() });
              })();
        const client = new McpClient(transport);
        try {
          await client.initialize();
          const tools = await client.listTools();
          // Faz A: şema maliyeti de raporlanır — kullanıcı "bu sunucu her
          // istekte ne kadar bağlam yiyor" bilgisini kaydetmeden görsün.
          const defs = toToolDefinitions(card.id || 'kesif', tools);
          const perTool = new Map(defs.map((d, i) => [i, toolSchemaTokens(d)]));
          const total = toolSchemaBudget(defs).total;
          setMcpFound((m) => ({
            ...m,
            [key]: {
              count: tools.length,
              error: null,
              busy: false,
              tokens: total,
              tools: tools.map((tool, i) => ({
                name: tool.name,
                ...(tool.description ? { description: tool.description } : {}),
                tokens: perTool.get(i) ?? 0,
              })),
            },
          }));
        } finally {
          await client.close().catch(() => {});
        }
      } catch (e) {
        fail(e instanceof Error ? e.message : t('settings.mcp.error.discoveryFailed'));
      }
    })();
  };

  const useEndpointModel = (endpointId: string, model: string) =>
    patch({ activeEndpointId: endpointId, currentModel: model });

  const backToBuiltin = () => patch({ activeEndpointId: null });

  const refreshModels = (source: DiscoveredModel['source']) => {
    setFoundBusy(source);
    setFoundErr(null);
    void (async () => {
      try {
        const st = useSettingsStore.getState();
        let models: DiscoveredModel[];
        if (source === 'modelsDev') {
          // models.dev kataloğu: 9 sağlayıcıya kırpılmış ~500 model.
          const catalog = await st.refreshModelsDevCatalog();
          const fetchedAt = catalog.fetchedAt;
          models = Object.entries(catalog.providers).flatMap(([, entries]) =>
            entries.map((e) => ({
              id: e.id,
              source: 'modelsDev' as const,
              contextWindow: e.contextLimit || undefined,
              fetchedAt,
              catalog: e,
            })),
          );
        } else if (source === 'openrouter') {
          models = await discoverOpenRouter();
        } else if (source === 'ollama') {
          models = await discoverOllamaModels(draft.ollamaUrl);
        } else if (source === 'openai') {
          if (!st.apiKeys.openai.trim())
            throw new Error(t('settings.models.error.keyFirst', { provider: 'openai' }));
          models = await discoverOpenAI(st.apiKeys.openai, draft.baseUrlOverride.openai ?? '');
        } else {
          if (!st.apiKeys.gemini.trim())
            throw new Error(t('settings.models.error.keyFirst', { provider: 'gemini' }));
          models = await discoverGemini(st.apiKeys.gemini);
        }
        setFound(models);
        // models.dev sonucu kalıcı yazılmaz (yüzlerce kayıt + kendi önbelleği var).
        if (source !== 'modelsDev') st.setDiscovered(models);
      } catch (e) {
        setFound(null);
        setFoundErr(e instanceof Error ? e.message : t('settings.models.error.listFailed'));
      } finally {
        setFoundBusy(null);
      }
    })();
  };

  const addCustomModel = (m: CustomModel) =>
    setDraft((d) => ({
      ...d,
      customModels: d.customModels.some((c) => c.id === m.id)
        ? d.customModels.map((c) => (c.id === m.id ? m : c))
        : [...d.customModels, m],
    }));

  const addDiscovered = (m: DiscoveredModel) => {
    // models.dev kaydı: sağlayıcı eşlemesi + katalog metadata'sı taşınır.
    if (m.source === 'modelsDev') {
      const c = m.catalog;
      const provider = (c?.provider as Provider) ?? 'openai';
      addCustomModel({
        id: m.id,
        provider,
        name: c?.name ?? m.id,
        capabilities: {
          tools: c?.toolCall ?? true,
          vision: c?.modalities.input.includes('image') ?? false,
          reasoning: c?.reasoning ?? false,
        },
        ...(c?.contextLimit ? { contextWindow: c.contextLimit } : {}),
        ...(c?.outputLimit ? { maxOutput: c.outputLimit } : {}),
        ...(c?.description ? { description: c.description } : {}),
        ...(c?.family ? { family: c.family } : {}),
        ...(catalogPriceOf(c) ? { catalogPrice: catalogPriceOf(c) } : {}),
      });
      return;
    }
    addCustomModel({
      id: m.id,
      provider: SOURCE_PROVIDER[m.source],
      name: m.id,
      capabilities: { tools: true, vision: false, reasoning: false },
      ...(m.contextWindow ? { contextWindow: m.contextWindow } : {}),
    });
  };

  const removeCustomModel = (id: string) =>
    setDraft((d) => ({ ...d, customModels: d.customModels.filter((c) => c.id !== id) }));

  /** Katalog fiyatlarını uygular (elle girilenler korunur). */
  const applyCatalogPrices = () => {
    const st = useSettingsStore.getState();
    if (!st.modelsDevCatalog) return;
    st.setModelsDevCatalog(st.modelsDevCatalog);
  };

  const persistDraft = async () => {
    // Doğrulama hatası, hatanın olduğu sekmeye götürür (kullanıcı hatayı görür).
    const failOn = (tabId: TabId, msg: string) => {
      selectTab(tabId);
      setFormError(msg);
    };
    // MCP doğrulama (id'ler keystore kuralına uymalı: mcp_<slug>).
    const keptMcps = draft.mcps.filter((c) => !c.removed);
    const usedMcpIds = new Set<string>();
    const mcpFinals: {
      card: McpDraft;
      id: string;
      config: McpServerConfig;
      env: Record<string, string>;
    }[] = [];
    for (const c of keptMcps) {
      const name = c.name.trim();
      if (!name) {
        failOn('mcp', t('settings.mcp.error.nameEmpty'));
        return;
      }
      let id = c.isNew ? makeMcpServerId(name) : c.id;
      let n = 2;
      while (usedMcpIds.has(id)) id = `${c.isNew ? makeMcpServerId(name) : c.id}-${n++}`;
      usedMcpIds.add(id);
      const allowed = c.allowedText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (c.transport === 'http') {
        if (!/^https?:\/\/.+/.test(c.url.trim())) {
          failOn('mcp', t('settings.mcp.error.urlScheme', { name }));
          return;
        }
        mcpFinals.push({
          card: c,
          id,
          config: {
            id,
            name,
            transport: 'http',
            url: c.url.trim(),
            enabled: c.enabled,
            allowedTools: allowed.length > 0 ? allowed : null,
          },
          env: {},
        });
      } else {
        if (!c.command.trim()) {
          failOn('mcp', t('settings.mcp.error.commandEmpty', { name }));
          return;
        }
        const { keys, values } = parseEnvText(c.envText);
        mcpFinals.push({
          card: c,
          id,
          config: {
            id,
            name,
            transport: 'stdio',
            command: c.command.trim(),
            args: c.argsText
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean),
            envKeys: keys,
            enabled: c.enabled,
            allowedTools: allowed.length > 0 ? allowed : null,
          },
          env: values,
        });
      }
    }

    // ACP ajan doğrulama (id'ler keystore kuralına uymalı: acp_<slug>).
    const keptAcps = draft.acps.filter((c) => !c.removed);
    const usedAcpIds = new Set<string>();
    const acpFinals: {
      card: AcpDraft;
      id: string;
      config: AcpAgentConfig;
      env: Record<string, string>;
    }[] = [];
    for (const c of keptAcps) {
      const name = c.name.trim();
      if (!name) {
        failOn('acp', t('settings.acp.error.nameEmpty'));
        return;
      }
      if (!c.command.trim()) {
        failOn('acp', t('settings.acp.error.commandEmpty', { name }));
        return;
      }
      let id = c.isNew ? makeAcpAgentId(name) : c.id;
      let n = 2;
      while (usedAcpIds.has(id)) id = `${c.isNew ? makeAcpAgentId(name) : c.id}-${n++}`;
      usedAcpIds.add(id);
      const { keys, values } = parseEnvText(c.envText);
      acpFinals.push({
        card: c,
        id,
        config: {
          id,
          name,
          command: c.command.trim(),
          args: c.argsText
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean),
          envKeys: keys,
          enabled: c.enabled,
        },
        env: values,
      });
    }

    // Özel uç doğrulama (id'ler keystore kuralına uymalı).
    const kept = draft.customs.filter((c) => !c.removed);
    const usedIds = new Set<string>();
    const finals: { card: CustomDraft; id: string; models: string[] }[] = [];
    for (const c of kept) {
      const name = c.name.trim();
      if (!name) {
        failOn('providers', t('settings.providers.error.nameEmpty'));
        return;
      }
      if (!/^https?:\/\/.+/.test(c.baseUrl.trim())) {
        failOn('providers', t('settings.providers.error.baseUrlScheme', { name }));
        return;
      }
      const models = parseEndpointModels(c.modelsText);
      if (models.length === 0) {
        failOn('providers', t('settings.providers.error.modelsEmpty', { name }));
        return;
      }
      let id = c.isNew ? makeEndpointId(name) : c.id;
      let n = 2;
      while (usedIds.has(id)) id = `${c.isNew ? makeEndpointId(name) : c.id}-${n++}`;
      usedIds.add(id);
      finals.push({ card: c, id, models });
    }

    const st = useSettingsStore.getState();
    const prevKeys = { ...st.apiKeys };
    const prevBaseUrls = { ...st.baseUrlOverride };
    const apiKeys = { ...st.apiKeys };
    for (const p of PROVIDER_IDS) {
      if (p === 'ollama') continue;
      const sec = draft.secrets[p];
      if (!sec) continue;
      if (sec.deleted) apiKeys[fieldOf(p)] = '';
      else if (sec.value.trim()) apiKeys[fieldOf(p)] = sec.value;
    }
    apiKeys.ollamaUrl = draft.ollamaUrl.trim() || DEFAULT_OLLAMA_URL;
    const baseUrlOverride = { ...draft.baseUrlOverride };
    for (const k of Object.keys(baseUrlOverride) as Provider[]) {
      if (!baseUrlOverride[k]?.trim()) delete baseUrlOverride[k];
      else baseUrlOverride[k] = baseUrlOverride[k].trim();
    }
    const endpoints: CustomEndpoint[] = finals.map((f) => ({
      id: f.id,
      name: f.card.name.trim(),
      baseUrl: f.card.baseUrl.trim().replace(/\/+$/, ''),
      models: f.models,
    }));
    const mcpServers: McpServerConfig[] = mcpFinals.map((f) => f.config);
    const acpAgents: AcpAgentConfig[] = acpFinals.map((f) => f.config);
    const activeEndpointId =
      draft.activeEndpointId && endpoints.some((e) => e.id === draft.activeEndpointId)
        ? draft.activeEndpointId
        : null;

    useSettingsStore.setState({
      apiKeys,
      baseUrlOverride,
      customEndpoints: endpoints,
      activeEndpointId,
      customModels: draft.customModels,
      disabledModels: draft.disabledModels,
      modelParams: draft.modelParams,
      fallbackModel: draft.fallbackModel,
      prices: draft.prices,
      mcpServers,
      acpAgents,
    });
    const s = useSettingsStore.getState();
    s.setSystemPrompt(draft.systemPrompt);
    s.setSummarizerProvider(draft.summarizerProvider);
    s.setSummarizerModel(draft.summarizerModel.trim());
    s.setShowThinking(draft.showThinking);
    s.setCachePrompts(draft.cachePrompts);
    s.setCustomAllowList(draft.customAllowList);
    s.setExecTimeoutMs(draft.execTimeoutMs);
    s.setMcpTimeoutMs(draft.mcpTimeoutMs);
    s.setAgentMaxSteps(draft.agentMaxSteps);
    s.setAuditEnabled(draft.auditEnabled);
    s.setContrast(draft.contrast);
    s.setUiFont(draft.uiFont);
    s.setClockFormat(draft.clockFormat);
    s.setShowTimestamps(draft.showTimestamps);
    s.setHiddenDockTabs(draft.hiddenDockTabs);
    s.setChatBackground(draft.chatBackground);
    s.setChatBackgroundColor(draft.chatBackgroundColor);
    s.setChatBackgroundOpacity(draft.chatBackgroundOpacity);
    s.setChatBackgroundBlur(draft.chatBackgroundBlur);
    s.setBackgroundImage(draft.backgroundImage);
    s.setMotionLevel(draft.motionLevel);
    s.setMessageAnimation(draft.messageAnimation);
    s.setLanguage(draft.language);
    const known = ALL_MODELS.find((m) => m.id === draft.currentModel);
    if (known) {
      s.setProvider(known.provider);
      s.setModel(known.id);
    } else if (draft.currentModel.trim()) {
      s.setModel(draft.currentModel.trim());
    }
    s.setFontSize(draft.fontSize);

    // MCP env bellek senkronu (değerler keystore'a ayrıca yazılır).
    for (const f of mcpFinals) {
      if (Object.keys(f.env).length > 0) s.setMcpEnv(f.id, f.env);
      else s.clearMcpEnv(f.id);
    }
    for (const c of draft.mcps) {
      if (c.removed && !c.isNew) s.clearMcpEnv(c.id);
    }

    // ACP env bellek senkronu (değerler keystore'a ayrıca yazılır).
    for (const f of acpFinals) {
      if (Object.keys(f.env).length > 0) s.setAcpEnv(f.id, f.env);
      else s.clearAcpEnv(f.id);
    }
    for (const c of draft.acps) {
      if (c.removed && !c.isNew && c.id) s.clearAcpEnv(c.id);
    }

    // Secret bellek senkronu.
    for (const f of finals) {
      if (f.card.secret.deleted) s.clearCustomSecret(f.id);
      else if (f.card.secret.value.trim()) s.setCustomSecret(f.id, f.card.secret.value);
    }
    for (const c of draft.customs) {
      if (c.removed && !c.isNew) s.clearCustomSecret(c.id);
    }

    // Keystore senkronu (Tauri).
    //
    // **Hatalar yutulmaz:** API anahtarı yazılamazsa kullanıcı "kaydettim"
    // sanıp anahtarı kaybetmiş olur. Başarısız işler toplanır ve toast ile
    // bildirilir (modal açık kalır → tekrar deneyebilir).
    if (isTauri()) {
      const jobs: { label: string; promise: Promise<unknown> }[] = [];
      for (const p of PROVIDER_IDS) {
        if (p === 'ollama') {
          jobs.push({
            label: 'ollamaUrl',
            promise: invoke('set_api_key', { provider: 'ollamaUrl', key: apiKeys.ollamaUrl }),
          });
          continue;
        }
        const sec = draft.secrets[p];
        if (!sec) continue;
        if (sec.deleted) {
          jobs.push({ label: p, promise: invoke('delete_api_key', { provider: p }) });
        } else if (sec.value.trim()) {
          jobs.push({ label: p, promise: invoke('set_api_key', { provider: p, key: sec.value }) });
        }
      }
      for (const f of finals) {
        if (f.card.secret.deleted) {
          jobs.push({ label: f.id, promise: invoke('delete_api_key', { provider: f.id }) });
        } else if (f.card.secret.value.trim()) {
          jobs.push({
            label: f.id,
            promise: invoke('set_api_key', { provider: f.id, key: f.card.secret.value }),
          });
        }
      }
      for (const f of mcpFinals) {
        if (Object.keys(f.env).length > 0) {
          jobs.push({
            label: `custom_${f.id}`,
            promise: invoke('set_api_key', {
              provider: `custom_${f.id}`,
              key: JSON.stringify(f.env),
            }),
          });
        } else {
          jobs.push({
            label: `custom_${f.id}`,
            promise: invoke('delete_api_key', { provider: `custom_${f.id}` }),
          });
        }
      }
      for (const c of draft.customs) {
        if (c.removed && !c.isNew && c.id) {
          jobs.push({ label: c.id, promise: invoke('delete_api_key', { provider: c.id }) });
        }
      }
      for (const c of draft.mcps) {
        if (c.removed && !c.isNew && c.id) {
          jobs.push({
            label: `custom_${c.id}`,
            promise: invoke('delete_api_key', { provider: `custom_${c.id}` }),
          });
        }
      }
      for (const f of acpFinals) {
        if (Object.keys(f.env).length > 0) {
          jobs.push({
            label: `custom_${f.id}`,
            promise: invoke('set_api_key', {
              provider: `custom_${f.id}`,
              key: JSON.stringify(f.env),
            }),
          });
        } else {
          jobs.push({
            label: `custom_${f.id}`,
            promise: invoke('delete_api_key', { provider: `custom_${f.id}` }),
          });
        }
      }
      for (const c of draft.acps) {
        if (c.removed && !c.isNew && c.id) {
          jobs.push({
            label: `custom_${c.id}`,
            promise: invoke('delete_api_key', { provider: `custom_${c.id}` }),
          });
        }
      }

      const settled = await Promise.allSettled(jobs.map((j) => j.promise));
      const failed = settled
        .map((r, i) => ({ r, label: jobs[i].label }))
        .filter((x) => x.r.status === 'rejected');
      if (failed.length > 0) {
        const first = failed[0].r as PromiseRejectedResult;
        const reason =
          first.reason instanceof Error ? first.reason.message : String(first.reason ?? '');
        toast.err(
          t('settings.save.failed', {
            count: failed.length,
            label: failed[0].label,
            message: reason.slice(0, 120),
          }),
          9000,
        );
        // Modal AÇIK kalır — kullanıcı tekrar deneyebilir.
        return;
      }
    }

    useSettingsStore.setState({
      keyStatus: Object.fromEntries(
        PROVIDER_IDS.map((p) => {
          if (p === 'ollama') return [p, true];
          const sec = draft.secrets[p];
          if (!sec) return [p, false];
          if (sec.deleted) return [p, false];
          if (sec.value.trim()) return [p, true];
          return [p, sec.hint.length > 0];
        }),
      ) as Record<Provider, boolean>,
    });
    // Anahtarı/URL'si değişen sağlayıcılar için canlı model listesini yenile.
    const liveChanged = PROVIDER_IDS.filter(
      (p) =>
        prevKeys[fieldOf(p)] !== apiKeys[fieldOf(p)] ||
        (prevBaseUrls[p] ?? '') !== (baseUrlOverride[p] ?? ''),
    );
    for (const p of liveChanged) void s.refreshLiveCatalog(p, true);
    toast.ok(t('settings.save.ok'));
    onClose();
  };

  /**
   * Kaydetme sarmalayıcısı — çift tıklamayı engeller, buton metnini
   * "Kaydediliyor…" durumuna geçirir. Hata durumunda modal açık kalır.
   */
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await persistDraft();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={requestClose}>
      <div
        className="modal modal-wide"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
        ref={modalRef}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          // Escape → kapat (kaydedilmemiş değişiklik varsa onay ister).
          if (e.key === 'Escape') {
            e.preventDefault();
            requestClose();
            return;
          }
          // Tab → modal içinde odak döngüsü.
          onTrapKeyDown(e);
        }}
      >
        <div className="modal-head">
          <Icon name="settings" className="head-icon" />
          <span className="modal-title">{t('settings.title')}</span>
          <div className="head-right">
            {dirty ? (
              <span className="dirty" title={t('settings.unsavedChanges')}>
                <span className="dot" />
                {t('settings.dirtyBadge')}
              </span>
            ) : null}
            <button
              className="modal-close"
              onClick={requestClose}
              disabled={saving}
              aria-label={t('common.close')}
              title={t('common.close')}
            >
              <Icon name="x" size="sm" />
            </button>
          </div>
        </div>
        <div className="modal-body">
          <div className="modal-tabs">
            <div className="side-search">
              <Icon name="search" size="sm" />
              <input
                value={tabQuery}
                onChange={(e) => setTabQuery(e.target.value)}
                placeholder={t('settings.searchTabs')}
                aria-label={t('settings.searchTabs')}
                spellCheck={false}
                autoComplete="off"
              />
            </div>
            {searching ? (
              <div className="side-results" aria-live="polite">
                {searchHits.length === 0 ? (
                  <div className="side-empty">{t('settings.searchEmpty')}</div>
                ) : (
                  searchHits.map((hit) => {
                    const tabDef = TABS.find((tb) => tb.id === hit.tab);
                    return (
                      <button
                        key={hit.id}
                        className="search-hit"
                        onClick={() => goToResult(hit)}
                        title={tabDef ? t(tabDef.labelKey) : undefined}
                      >
                        <Icon name={tabDef?.icon ?? 'search'} size="sm" />
                        <span className="search-hit-label">{t(hit.labelKey)}</span>
                        <span className="search-hit-tab">
                          {tabDef ? t(tabDef.labelKey) : hit.tab}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="side-tabs" role="tablist" aria-label={t('settings.title')}>
                {visibleTabs.map((tb) => (
                  <button
                    key={tb.id}
                    id={`settings-tab-${tb.id}`}
                    role="tab"
                    aria-controls={`settings-panel-${tb.id}`}
                    aria-selected={tab === tb.id}
                    tabIndex={tab === tb.id ? 0 : -1}
                    data-autofocus={tab === tb.id ? '' : undefined}
                    className={`tab-btn${tab === tb.id ? ' active' : ''}`}
                    onClick={() => selectTab(tb.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, tb.id)}
                  >
                    <Icon name={tb.icon} size="sm" />
                    <span className="tab-btn-label">{t(tb.labelKey)}</span>
                    {tb.id !== 'about' && changedSet.has(tb.id) ? (
                      <span
                        className="tab-dirty"
                        title={t('settings.unsavedChanges')}
                        aria-label={t('settings.unsavedChanges')}
                      />
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="modal-content" ref={contentRef}>
            {visited.includes('providers') && (
              <TabPanel id="providers" active={tab === 'providers'}>
                <ProvidersTab
                  draft={draft}
                  patch={patch}
                  setSecret={setSecret}
                  show={show}
                  toggleShow={(id) => setShow((m) => ({ ...m, [id]: !m[id] }))}
                  tests={tests}
                  onTest={(id) => void testKey(id)}
                  onTestAll={() => void testAll()}
                  onClearSecret={clearSecret}
                  ollamaFound={ollamaFound}
                  ollamaErr={ollamaErr}
                  ollamaBusy={ollamaBusy}
                  onDiscoverOllama={discoverOllama}
                  onAddEndpoint={addEndpoint}
                  onRemoveEndpoint={removeEndpoint}
                  onPatchCustom={patchCustom}
                  onUseEndpointModel={useEndpointModel}
                  onBackToBuiltin={backToBuiltin}
                  formError={formError}
                />
              </TabPanel>
            )}
            {visited.includes('models') && (
              <TabPanel id="models" active={tab === 'models'}>
                <ModelsTab
                  draft={draft}
                  patch={patch}
                  onToggleModel={(id) =>
                    patch({
                      disabledModels: draft.disabledModels.includes(id)
                        ? draft.disabledModels.filter((m) => m !== id)
                        : [...draft.disabledModels, id],
                    })
                  }
                  found={found}
                  foundErr={foundErr}
                  foundBusy={foundBusy}
                  onRefresh={refreshModels}
                  onAddDiscovered={addDiscovered}
                  onAddCustom={addCustomModel}
                  onRemoveCustom={removeCustomModel}
                  onOpenProviders={() => selectTab('providers')}
                  formError={formError}
                />
              </TabPanel>
            )}
            {visited.includes('params') && (
              <TabPanel id="params" active={tab === 'params'}>
                <ParamsTab
                  draft={draft}
                  patch={patch}
                  catalogLoaded={catalog !== null}
                  onApplyCatalogPrices={applyCatalogPrices}
                />
              </TabPanel>
            )}
            {visited.includes('chat') && (
              <TabPanel id="chat" active={tab === 'chat'}>
                <ChatTab
                  draft={draft}
                  patch={patch}
                  onOpenProviders={() => selectTab('providers')}
                />
              </TabPanel>
            )}
            {visited.includes('appearance') && (
              <TabPanel id="appearance" active={tab === 'appearance'}>
                <AppearanceTab draft={draft} patch={patch} />
              </TabPanel>
            )}
            {visited.includes('mcp') && (
              <TabPanel id="mcp" active={tab === 'mcp'}>
                <McpTab
                  mcps={draft.mcps}
                  mcpTimeoutMs={draft.mcpTimeoutMs}
                  onPatch={patch}
                  onPatchMcp={patchMcp}
                  onAddMcp={addMcp}
                  onRemoveMcp={removeMcp}
                  onDiscoverMcp={discoverMcp}
                  discovered={mcpFound}
                  formError={formError}
                />
              </TabPanel>
            )}
            {visited.includes('acp') && (
              <TabPanel id="acp" active={tab === 'acp'}>
                <AcpTab
                  acps={draft.acps}
                  onPatchAcp={patchAcp}
                  onAddAcp={addAcp}
                  onRemoveAcp={removeAcp}
                  formError={formError}
                />
              </TabPanel>
            )}
            {visited.includes('advanced') && (
              <TabPanel id="advanced" active={tab === 'advanced'}>
                <AdvancedTab draft={draft} patch={patch} />
              </TabPanel>
            )}
            {visited.includes('about') && (
              <TabPanel id="about" active={tab === 'about'}>
                <AboutTab />
              </TabPanel>
            )}
          </div>
        </div>
        <div className="modal-foot">
          {dirty ? (
            <span className="hint" title={t('settings.unsavedChanges')}>
              <span className="dot" />
              <span className="hint-text">
                {t('settings.unsavedChanges')}
                {changedTabs.length > 0 ? ` · ${changedTabs.map(tabLabel).join(', ')}` : ''}
              </span>
            </span>
          ) : (
            <span className="hint">{t('settings.allSaved')}</span>
          )}
          <span className="sp" />
          {dirty ? (
            <button className="mini-btn" onClick={resetChanges} disabled={saving}>
              {t('settings.resetChanges')}
            </button>
          ) : null}
          <button className="btn" onClick={requestClose} disabled={saving}>
            {t('common.cancel')}
          </button>
          <button
            className="btn btn-primary"
            disabled={!dirty || saving}
            onClick={() => void save()}
          >
            {saving ? t('settings.saving') : t('common.save')}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClose}
        title={t('settings.discard.title')}
        message={t('settings.discard.message')}
        confirmLabel={t('settings.discard.save')}
        cancelLabel={t('settings.discard.discard')}
        initialFocus="cancel"
        onConfirm={() => {
          setConfirmClose(false);
          void save();
        }}
        onCancel={() => {
          setConfirmClose(false);
          setTabQuery('');
          onClose();
        }}
      />
    </div>
  );
}

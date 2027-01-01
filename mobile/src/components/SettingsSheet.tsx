import { useEffect, useRef, useState } from 'react';
import { LOCALES, LOCALE_LABELS, useT } from '@/i18n';
import type { LanguageSetting } from '@/i18n';
import { PROVIDER_IDS, PROVIDERS } from '@/lib/providers';
import { decryptBackup, encryptBackup } from '@/lib/backup';
import type { BackupPayload } from '@/lib/backup';
import { clearStoredData, replaceAllData } from '@/lib/persistence';
import { clearAllSecrets, getSecretBackend } from '@/platform/secureStore';
import type { SecretBackend } from '@/platform/secureStore';
import { isTauri } from '@/platform/tauri';
import { useSessionStore } from '@/store/session';
import { useSettingsStore } from '@/store/settings';
import { useUiStore } from '@/store/ui';
import type { ProviderId } from '@/types';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

type SettingsTab = 'general' | 'providers' | 'appearance' | 'about';

const APP_VERSION = '0.1.0';

export function SettingsSheet() {
  const t = useT();
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const showToast = useUiStore((s) => s.showToast);

  const [tab, setTab] = useState<SettingsTab>('general');

  return (
    <Sheet open={open} onClose={() => setOpen(false)} title={t('settings.title')} full>
      <nav className="settings-tabs" aria-label={t('settings.title')}>
        {(
          [
            ['general', 'sliders', t('settings.general')],
            ['providers', 'key', t('settings.providers')],
            ['appearance', 'palette', t('settings.appearance')],
            ['about', 'info', t('settings.about')],
          ] as const
        ).map(([id, icon, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`settings-tab${tab === id ? ' is-active' : ''}`}
            onClick={() => setTab(id)}
          >
            <Icon name={icon} size={17} />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      <div className="settings-content">
        {tab === 'general' && (
          <GeneralTab
            onLanguageSaved={() => showToast(t('common.save') + ' ✓')}
            onPromptSaved={() => showToast(t('common.save') + ' ✓')}
          />
        )}
        {tab === 'providers' && (
          <ProvidersTab
            onSaved={(cleared) =>
              showToast(cleared ? t('settings.keyCleared') : t('settings.keySaved'))
            }
          />
        )}
        {tab === 'appearance' && <AppearanceTab />}
        {tab === 'about' && <AboutTab />}
      </div>
    </Sheet>
  );
}

function GeneralTab({
  onLanguageSaved,
  onPromptSaved,
}: {
  onLanguageSaved: () => void;
  onPromptSaved: () => void;
}) {
  const t = useT();
  const language = useSettingsStore((s) => s.language);
  const systemPrompt = useSettingsStore((s) => s.systemPrompt);
  const setLanguage = useSettingsStore((s) => s.setLanguage);
  const setSystemPrompt = useSettingsStore((s) => s.setSystemPrompt);

  return (
    <div className="settings-stack">
      <section className="setting-card">
        <div className="setting-head">
          <Icon name="globe" size={18} />
          <label htmlFor="lang-select">{t('settings.language')}</label>
        </div>
        <select
          id="lang-select"
          className="field"
          value={language}
          onChange={(e) => {
            setLanguage(e.target.value as LanguageSetting);
            onLanguageSaved();
          }}
        >
          <option value="auto">{t('settings.languageAuto')}</option>
          {LOCALES.map((l) => (
            <option key={l} value={l}>
              {LOCALE_LABELS[l]}
            </option>
          ))}
        </select>
      </section>

      <section className="setting-card">
        <div className="setting-head">
          <Icon name="spark" size={18} />
          <label htmlFor="sys-prompt">{t('settings.systemPrompt')}</label>
        </div>
        <textarea
          id="sys-prompt"
          className="field field--area"
          rows={4}
          value={systemPrompt}
          placeholder={t('settings.systemPromptPlaceholder')}
          onChange={(e) => setSystemPrompt(e.target.value)}
          onBlur={onPromptSaved}
        />
        <p className="hint">{t('settings.systemPromptPlaceholder')}</p>
      </section>
      <DataCard />
    </div>
  );
}

function DataCard() {
  const t = useT();
  const showToast = useUiStore((s) => s.showToast);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [backend, setBackend] = useState<SecretBackend>('browser');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void getSecretBackend().then(setBackend);
  }, []);

  const handleExport = async () => {
    if (!password) {
      showToast(t('data.passwordRequired'));
      return;
    }
    setBusy(true);
    try {
      const payload: BackupPayload = {
        sessions: useSessionStore.getState().sessions,
        settings: useSettingsStore.getState().persisted(),
        exportedAt: Date.now(),
      };
      const enc = await encryptBackup(payload, password);
      const blob = new Blob([JSON.stringify(enc, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `macrocode-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast(t('data.exported'));
    } catch {
      showToast(t('data.failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File) => {
    if (!password) {
      showToast(t('data.passwordRequired'));
      return;
    }
    setBusy(true);
    try {
      const payload = await decryptBackup(await file.text(), password);
      await replaceAllData({ sessions: payload.sessions, settings: payload.settings });
      showToast(t('data.imported'));
    } catch {
      showToast(t('data.failed'));
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleClearAll = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setBusy(true);
    try {
      await clearAllSecrets();
      await clearStoredData();
      useSessionStore.getState().resetAll();
      useSettingsStore.getState().resetLocal();
      setConfirmClear(false);
      showToast(t('data.clearDone'));
    } finally {
      setBusy(false);
    }
  };

  const securityText =
    backend === 'android-keystore'
      ? t('data.secureKeystore')
      : backend === 'file'
        ? t('data.secureFile')
        : t('data.secureBrowser');

  return (
    <section className="setting-card">
      <div className="setting-head">
        <Icon name="key" size={18} />
        <h3>{t('data.title')}</h3>
      </div>
      <p className="hint">{t('data.hint')}</p>
      <p className="hint">{securityText}</p>
      <label className="field-label" htmlFor="backup-password">
        {t('data.password')}
      </label>
      <input
        id="backup-password"
        className="field"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
      />
      <div className="setting-actions">
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => void handleExport()}
          disabled={busy}
        >
          <Icon name="check" size={16} />
          {t('data.export')}
        </button>
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          <Icon name="spark" size={16} />
          {t('data.import')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleImportFile(file);
          }}
        />
      </div>
      <p className="hint">{t('data.clearHint')}</p>
      <div className="setting-actions">
        <button
          type="button"
          className="btn btn--ghost"
          onClick={() => void handleClearAll()}
          disabled={busy}
        >
          <Icon name="trash" size={16} />
          {confirmClear ? t('data.clearConfirm') : t('data.clear')}
        </button>
        {confirmClear && (
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setConfirmClear(false)}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
        )}
      </div>
    </section>
  );
}

function ProvidersTab({ onSaved }: { onSaved: (cleared: boolean) => void }) {
  const t = useT();
  const defaultProvider = useSettingsStore((s) => s.provider);
  const setProvider = useSettingsStore((s) => s.setProvider);
  const configured = useSettingsStore((s) => s.configured);
  const baseUrls = useSettingsStore((s) => s.baseUrls);
  const setBaseUrl = useSettingsStore((s) => s.setBaseUrl);
  const saveKey = useSettingsStore((s) => s.saveKey);

  const [selected, setSelected] = useState<ProviderId>(defaultProvider);
  const [keyDraft, setKeyDraft] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [baseDraft, setBaseDraft] = useState('');
  const [saving, setSaving] = useState(false);

  // Panel açıldığında seçili sağlayıcının değerlerini yükle.
  // Dilim/baseUrls yalnızca seçim değişince okunur; kayıt sonrası taslağı sıfırlamamak için dep dışı.
  // Anahtar değerleri frontend'e hiç yüklenmez — kayıtlıysa alan boş kalır, yer tutucu gösterilir.
  useEffect(() => {
    setKeyDraft('');
    setBaseDraft(baseUrls[selected] ?? '');
    setShowKey(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const def = PROVIDERS[selected];
  const isOllama = selected === 'ollama';

  const selectProvider = (p: ProviderId) => {
    setSelected(p);
    setProvider(p);
    // Mesajsız aktif oturum varsa varsayılanı hemen yansıt
    const active = useSessionStore.getState().activeSession();
    if (active && active.messages.length === 0) {
      useSessionStore.getState().updateSessionModel(active.id, p, PROVIDERS[p].models[0].id);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      // Boş taslak kayıtlı anahtarı silmez; yalnızca yeni değer girildiyse yazar.
      const draft = keyDraft.trim();
      if (draft || !configured[selected]) await saveKey(selected, draft);
      setBaseUrl(selected, baseDraft);
      setKeyDraft('');
      onSaved(!draft && !configured[selected]);
    } catch {
      useUiStore.getState().showToast(t('errors.unknown'));
    } finally {
      setSaving(false);
    }
  };

  const handleClear = async () => {
    setKeyDraft('');
    await saveKey(selected, '');
    setKeyDraft('');
    onSaved(true);
  };

  return (
    <div className="settings-stack">
      <section className="setting-card">
        <div className="setting-head">
          <Icon name="sliders" size={18} />
          <span>{t('settings.provider')}</span>
        </div>
        <div className="provider-grid">
          {PROVIDER_IDS.map((p) => {
            const hasKey = p === 'ollama' || Boolean(configured[p]);
            return (
              <button
                key={p}
                type="button"
                className={`provider-pill${selected === p ? ' is-active' : ''}`}
                onClick={() => selectProvider(p)}
              >
                <span className="model-dot" data-provider={p} />
                <span>{PROVIDERS[p].label}</span>
                {p !== 'ollama' && (
                  <span className={`key-dot${hasKey ? ' is-on' : ''}`} aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section className="setting-card">
        <div className="setting-head">
          <span className="model-dot" data-provider={selected} />
          <h3>{def.label}</h3>
          {isOllama ? (
            <span className="tag">{t('settings.noKey')}</span>
          ) : configured[selected] ? (
            <span className="tag tag--ok">
              <Icon name="check" size={12} />
              {t('settings.apiKey')}
            </span>
          ) : (
            <span className="tag tag--warn">
              <Icon name="key" size={12} />
              {t('settings.noKey')}
            </span>
          )}
        </div>

        <label className="field-label" htmlFor="key-input">
          {isOllama ? 'Ollama URL' : t('settings.apiKey')}
        </label>
        {!isOllama ? (
          <div className="field-row">
            <input
              id="key-input"
              className="field"
              type={showKey ? 'text' : 'password'}
              value={keyDraft}
              onChange={(e) => setKeyDraft(e.target.value)}
              placeholder={
                configured[selected] ? `••••••••  (${t('settings.keyStored')})` : def.keyPlaceholder
              }
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button
              type="button"
              className="icon-button"
              onClick={() => setShowKey((v) => !v)}
              aria-label={showKey ? 'Gizle' : 'Göster'}
            >
              <Icon name={showKey ? 'eye-off' : 'eye'} size={18} />
            </button>
          </div>
        ) : (
          <p className="hint">
            {t('settings.baseUrlHint')} ({def.baseUrl})
          </p>
        )}

        <label className="field-label" htmlFor="base-input">
          {t('settings.baseUrl')}
        </label>
        <input
          id="base-input"
          className="field"
          type="url"
          inputMode="url"
          value={baseDraft}
          onChange={(e) => setBaseDraft(e.target.value)}
          placeholder={def.baseUrl}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
        />
        <p className="hint">{t('settings.baseUrlHint')}</p>

        <div className="setting-actions">
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => void handleSave()}
            disabled={saving}
          >
            <Icon name="check" size={16} />
            {t('common.save')}
          </button>
          {!isOllama && configured[selected] && (
            <button type="button" className="btn btn--ghost" onClick={() => void handleClear()}>
              <Icon name="trash" size={16} />
              {t('common.delete')}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}

function AppearanceTab() {
  const t = useT();
  const theme = useSettingsStore((s) => s.theme);
  const fontSize = useSettingsStore((s) => s.fontSize);
  const setTheme = useSettingsStore((s) => s.setTheme);
  const setFontSize = useSettingsStore((s) => s.setFontSize);

  return (
    <div className="settings-stack">
      <section className="setting-card">
        <div className="setting-head">
          <Icon name="palette" size={18} />
          <span>{t('settings.theme')}</span>
        </div>
        <div className="segmented" role="group" aria-label={t('settings.theme')}>
          <button
            type="button"
            className={theme === 'dark' ? 'is-active' : ''}
            aria-pressed={theme === 'dark'}
            onClick={() => setTheme('dark')}
          >
            {t('settings.themeDark')}
          </button>
          <button
            type="button"
            className={theme === 'light' ? 'is-active' : ''}
            aria-pressed={theme === 'light'}
            onClick={() => setTheme('light')}
          >
            {t('settings.themeLight')}
          </button>
        </div>
      </section>

      <section className="setting-card">
        <div className="setting-head">
          <Icon name="sliders" size={18} />
          <span>{t('settings.fontSize')}</span>
          <span className="setting-value">{fontSize}px</span>
        </div>
        <div className="stepper">
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setFontSize(fontSize - 1)}
            disabled={fontSize <= 12}
            aria-label="-"
          >
            −
          </button>
          <input
            type="range"
            min={12}
            max={20}
            step={1}
            value={fontSize}
            onChange={(e) => setFontSize(Number(e.target.value))}
            aria-label={t('settings.fontSize')}
          />
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => setFontSize(fontSize + 1)}
            disabled={fontSize >= 20}
            aria-label="+"
          >
            +
          </button>
        </div>
      </section>
    </div>
  );
}

function AboutTab() {
  const t = useT();
  return (
    <div className="settings-stack">
      <section className="setting-card about-card">
        <img src="/macrocode-logo.svg" alt="" width={64} height={64} className="about-logo" />
        <div>
          <h3 className="about-name">MacroCode Mobile</h3>
          <p className="hint">
            {t('settings.version')} {APP_VERSION}
          </p>
        </div>
      </section>
      <section className="setting-card">
        <div className="setting-head">
          <Icon name="key" size={18} />
          <span>{t('settings.apiKey')}</span>
        </div>
        <p className="hint">{t('settings.privacyNote')}</p>
        {!isTauri() && (
          <div className="callout callout--warn">
            <Icon name="alert" size={16} />
            <span>{t('settings.browserWarning')}</span>
          </div>
        )}
      </section>
      <p className="about-foot">GPL-2.0-only · © 2026 MacroCode</p>
    </div>
  );
}

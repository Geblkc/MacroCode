import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { PROVIDER_IDS, PROVIDERS, allModels } from '@/lib/providers';
import { useSessionStore } from '@/store/session';
import { useSettingsStore } from '@/store/settings';
import { useUiStore } from '@/store/ui';
import type { ProviderId } from '@/types';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

export function ModelSheet() {
  const t = useT();
  const open = useUiStore((s) => s.modelPickerOpen);
  const setOpen = useUiStore((s) => s.setModelPickerOpen);
  const [query, setQuery] = useState('');

  const sessions = useSessionStore((s) => s.sessions);
  const activeId = useSessionStore((s) => s.activeId);
  const session = sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null;
  const configured = useSettingsStore((s) => s.configured);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PROVIDER_IDS.map((provider) => {
      const def = PROVIDERS[provider];
      const models = allModels().filter(
        (m) =>
          m.provider === provider &&
          (!q ||
            m.name.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q) ||
            def.label.toLowerCase().includes(q)),
      );
      return { provider, def, models };
    }).filter((g) => g.models.length > 0);
  }, [query]);

  const select = (provider: ProviderId, modelId: string) => {
    useSettingsStore.getState().setModel(modelId, provider);
    const current = useSessionStore.getState().activeSession();
    if (current) useSessionStore.getState().updateSessionModel(current.id, provider, modelId);
    setOpen(false);
  };

  return (
    <Sheet open={open} onClose={() => setOpen(false)} title={t('models.title')}>
      <div className="search-box">
        <Icon name="search" size={18} />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('models.search')}
          aria-label={t('models.search')}
          data-autofocus
        />
      </div>

      {groups.length === 0 && <p className="sheet-empty">{t('models.empty')}</p>}

      {groups.map(({ provider, def, models }) => (
        <section key={provider} className="model-group">
          <header className="model-group-header">
            <span className="model-dot" data-provider={provider} />
            <span>{def.label}</span>
            {provider !== 'ollama' && !configured[provider] && (
              <span className="tag tag--warn">
                <Icon name="key" size={12} />
                {t('settings.noKey')}
              </span>
            )}
          </header>
          <div className="model-list">
            {models.map((m) => {
              const selected = session
                ? session.provider === provider && session.model === m.id
                : false;
              return (
                <button
                  key={`${provider}:${m.id}`}
                  type="button"
                  className={`model-item${selected ? ' is-selected' : ''}`}
                  onClick={() => select(provider, m.id)}
                >
                  <span className="model-item-text">
                    <span className="model-item-name">{m.name}</span>
                    <span className="model-item-id">{m.id}</span>
                  </span>
                  {m.tag && <span className="tag">{m.tag}</span>}
                  {selected && (
                    <span className="model-check" aria-label={t('models.current')}>
                      <Icon name="check" size={16} />
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      ))}
    </Sheet>
  );
}

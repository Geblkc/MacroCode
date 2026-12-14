import { useMemo } from 'react';
import { PROVIDER_DEFS, PROVIDER_IDS } from '../../lib/providers';
import { useT } from '../../lib/i18n';
import type { Provider } from '../../types';
import Switch from '../Switch';
import ModelPicker from '../ModelPicker';
import type { Draft } from './types';
import { modelView } from './modelList';

interface Props {
  draft: Draft;
  patch: (p: Partial<Draft>) => void;
  /** "anahtar ekle" satırı → sağlayıcılar sekmesi. */
  onOpenProviders: () => void;
}

/**
 * Sohbet davranışı: system prompt, özetleyici model, düşünme bloğu,
 * prompt önbelleği.
 *
 * Görünüm ayarları `AppearanceTab`'e, araç/güvenlik ayarları (shell
 * allowlist, timeout, denetim) `AdvancedTab`'e taşındı.
 */
export default function ChatTab({ draft, patch, onOpenProviders }: Props) {
  const t = useT();
  // API anahtarı olmayan sağlayıcının modelleri listelenmez.
  const view = useMemo(() => modelView(draft), [draft]);
  const summarizerKnown =
    !draft.summarizerModel || view.all.some((m) => m.id === draft.summarizerModel);

  return (
    <div>
      <div className="sec" id="setting-behavior">
        <div className="sec-title">{t('settings.chat.behaviorSection')}</div>

        <div className="field" id="setting-systemPrompt">
          <label className="field-label">{t('settings.chat.systemPrompt')}</label>
          <textarea
            className="input input-area-lg"
            value={draft.systemPrompt}
            spellCheck={false}
            rows={3}
            placeholder={t('settings.chat.systemPromptPlaceholder')}
            onChange={(e) => patch({ systemPrompt: e.target.value })}
          />
          <div className="field-row mt-1">
            <span className="status-dim">
              {t('settings.chat.systemPromptCount', { count: draft.systemPrompt.length })}
            </span>
            <span className="sp" />
            <button
              className="mini-btn"
              disabled={!draft.systemPrompt}
              onClick={() => patch({ systemPrompt: '' })}
            >
              {t('settings.chat.systemPromptReset')}
            </button>
          </div>
        </div>

        <div className="field">
          <label className="field-label">{t('settings.chat.summarizerProvider')}</label>
          <select
            className="input"
            value={draft.summarizerProvider}
            onChange={(e) => patch({ summarizerProvider: e.target.value as Provider | '' })}
          >
            <option value="">{t('settings.chat.useActiveModel')}</option>
            {PROVIDER_IDS.map((p) => (
              <option key={p} value={p}>
                {PROVIDER_DEFS[p]?.label ?? p}
              </option>
            ))}
          </select>
        </div>

        <div className="field" id="setting-summarizer">
          <label className="field-label">{t('settings.chat.summarizerModel')}</label>
          {/* Faz 7: native <select> yerine Titlebar ile aynı model dropdown'ı. */}
          <ModelPicker
            value={draft.summarizerModel}
            models={view.visible}
            locked={view.locked}
            extraValue={!summarizerKnown ? draft.summarizerModel : undefined}
            extraLabel={t('settings.chat.customModel', { model: draft.summarizerModel })}
            placeholder={t('settings.chat.useActiveModel')}
            emptyLabel={t('settings.chat.useActiveModel')}
            onChange={(v) => patch({ summarizerModel: v })}
            onOpenSettings={onOpenProviders}
          />
          <span className="field-note">{t('settings.chat.summarizerNote')}</span>
        </div>
      </div>

      <div className="sec" id="setting-answer">
        <div className="sec-title">{t('settings.chat.answerSection')}</div>

        <div className="checkrow" id="setting-thinking">
          <Switch
            checked={draft.showThinking}
            onChange={(v) => patch({ showThinking: v })}
            label={t('settings.chat.thinkingBlock')}
          />
          <span>{t('settings.chat.thinkingBlockNote')}</span>
        </div>

        <div className="checkrow" id="setting-cache">
          <Switch
            checked={draft.cachePrompts}
            onChange={(v) => patch({ cachePrompts: v })}
            label={t('settings.chat.cachePrompts')}
          />
          <span>{t('settings.chat.cachePromptsNote')}</span>
        </div>
      </div>
    </div>
  );
}

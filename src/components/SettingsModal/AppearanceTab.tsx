import { useRef, useState, type ChangeEvent } from 'react';
import { LOCALES, LOCALE_META } from '../../lib/i18n/types';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n/locales/tr';
import {
  CHAT_BACKGROUND_COLORS,
  CHAT_BACKGROUND_IDS,
  MESSAGE_ANIMATIONS,
  MOTION_LEVELS,
  type ChatBackgroundColor,
  type ChatBackgroundId,
  type MessageAnimation,
  type MotionLevel,
} from '../../lib/appearance';
import {
  BackgroundImageLoadError,
  readBackgroundImage,
  type BackgroundImageError,
} from '../../lib/backgroundImage';
import { toast } from '../../lib/toast';
import { DOCK_TABS, DOCK_TAB_META } from '../../store/dock';
import Switch from '../Switch';
import type { Draft } from './types';

interface Props {
  draft: Draft;
  patch: (p: Partial<Draft>) => void;
}

const BG_LABEL_KEYS: Record<ChatBackgroundId, TranslationKey> = {
  none: 'settings.appearance.bg.none',
  grid: 'settings.appearance.bg.grid',
  dots: 'settings.appearance.bg.dots',
  scanlines: 'settings.appearance.bg.scanlines',
  gradient: 'settings.appearance.bg.gradient',
  aurora: 'settings.appearance.bg.aurora',
  neon: 'settings.appearance.bg.neon',
  waves: 'settings.appearance.bg.waves',
  rain: 'settings.appearance.bg.rain',
  spotlight: 'settings.appearance.bg.spotlight',
  image: 'settings.appearance.bg.image',
};

const BG_COLOR_KEYS: Record<ChatBackgroundColor, TranslationKey> = {
  accent: 'settings.appearance.bgColor.accent',
  cyan: 'settings.appearance.bgColor.cyan',
  violet: 'settings.appearance.bgColor.violet',
  magenta: 'settings.appearance.bgColor.magenta',
  amber: 'settings.appearance.bgColor.amber',
};

const MOTION_KEYS: Record<MotionLevel, TranslationKey> = {
  full: 'settings.appearance.motion.full',
  subtle: 'settings.appearance.motion.subtle',
  off: 'settings.appearance.motion.off',
};

const MSG_ANIM_KEYS: Record<MessageAnimation, TranslationKey> = {
  rise: 'settings.appearance.msgAnim.rise',
  fade: 'settings.appearance.msgAnim.fade',
  slide: 'settings.appearance.msgAnim.slide',
  blur: 'settings.appearance.msgAnim.blur',
  none: 'settings.appearance.msgAnim.none',
};

const IMAGE_ERROR_KEYS: Record<BackgroundImageError, TranslationKey> = {
  type: 'settings.appearance.bgImageUnsupported',
  'input-size': 'settings.appearance.bgImageInputTooLarge',
  decode: 'settings.appearance.bgImageDecode',
  'too-large': 'settings.appearance.bgImageTooLarge',
  'no-canvas': 'settings.appearance.bgImageNoCanvas',
};

/**
 * Görünüm & Dil ayarları.
 *
 * Önceden iki sekmede dağınık duruyordu (ChatTab "Görünüm" + LangTab):
 * yüksek kontrast ve saat biçimi **iki yerde** tanımlıydı. Artık tek yerde.
 */
export default function AppearanceTab({ draft, patch }: Props) {
  const t = useT();
  const fileRef = useRef<HTMLInputElement>(null);
  const [imageBusy, setImageBusy] = useState(false);

  const onPickImage = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImageBusy(true);
    try {
      const dataUrl = await readBackgroundImage(file);
      patch({ backgroundImage: dataUrl, chatBackground: 'image' });
      toast.ok(t('settings.appearance.bgImageLoaded'));
    } catch (err) {
      const code = err instanceof BackgroundImageLoadError ? err.code : 'decode';
      toast.err(t(IMAGE_ERROR_KEYS[code]));
    } finally {
      setImageBusy(false);
    }
  };

  const usesColor = draft.chatBackground !== 'none' && draft.chatBackground !== 'image';

  return (
    <div>
      <div className="sec" id="setting-appearance-view">
        <div className="sec-title">{t('settings.appearance.viewSection')}</div>

        <div className="field">
          <label className="field-label">
            {t('settings.appearance.fontSize', { size: draft.fontSize })}
          </label>
          <input
            className="slider"
            type="range"
            min={11}
            max={20}
            value={draft.fontSize}
            onChange={(e) => patch({ fontSize: Number(e.target.value) })}
          />
          <div className="slider-scale">
            <span>11px</span>
            <span>20px</span>
          </div>
        </div>

        <div className="checkrow" id="setting-contrast">
          <Switch
            checked={draft.contrast === 'high'}
            onChange={(v) => patch({ contrast: v ? 'high' : 'normal' })}
            label={t('settings.appearance.highContrast')}
          />
          <span>{t('settings.appearance.highContrastNote')}</span>
        </div>

        <div className="checkrow" id="setting-uifont">
          <Switch
            checked={draft.uiFont === 'inter'}
            onChange={(v) => patch({ uiFont: v ? 'inter' : 'mono' })}
            label={t('settings.appearance.uiFont')}
          />
          <span>
            {t('settings.appearance.uiFontValue', {
              font: draft.uiFont === 'inter' ? 'Inter' : 'JetBrains Mono',
            })}
          </span>
        </div>

        <div className="checkrow" id="setting-clock">
          <Switch
            checked={draft.clockFormat === '12h'}
            onChange={(v) => patch({ clockFormat: v ? '12h' : '24h' })}
            label={t('settings.appearance.clockFormat')}
          />
          <span>
            {t('settings.appearance.clockFormatValue', {
              format:
                draft.clockFormat === '12h'
                  ? t('settings.appearance.clock12')
                  : t('settings.appearance.clock24'),
            })}
          </span>
        </div>

        <div className="checkrow" id="setting-timestamps">
          <Switch
            checked={draft.showTimestamps}
            onChange={(v) => patch({ showTimestamps: v })}
            label={t('settings.appearance.timestamps')}
          />
          <span>{t('settings.appearance.timestampsNote')}</span>
        </div>
      </div>

      <div className="sec" id="setting-chat-background">
        <div className="sec-title">{t('settings.appearance.backgroundSection')}</div>
        <span className="field-note">{t('settings.appearance.backgroundNote')}</span>

        <div
          className="bg-grid"
          role="radiogroup"
          aria-label={t('settings.appearance.backgroundSection')}
        >
          {CHAT_BACKGROUND_IDS.map((id) => {
            const active = draft.chatBackground === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                className={`bg-card${active ? ' active' : ''}`}
                onClick={() => patch({ chatBackground: id })}
              >
                <span className={`bg-swatch bg-swatch-${id}`} aria-hidden="true" />
                <span className="bg-card-label">{t(BG_LABEL_KEYS[id])}</span>
              </button>
            );
          })}
        </div>

        {usesColor ? (
          <div className="field">
            <label className="field-label">{t('settings.appearance.bgColor')}</label>
            <div
              className="bg-colors"
              role="radiogroup"
              aria-label={t('settings.appearance.bgColor')}
            >
              {CHAT_BACKGROUND_COLORS.map((c) => {
                const active = draft.chatBackgroundColor === c;
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={t(BG_COLOR_KEYS[c])}
                    aria-label={t(BG_COLOR_KEYS[c])}
                    className={`bg-color${active ? ' active' : ''}`}
                    data-color={c}
                    onClick={() => patch({ chatBackgroundColor: c })}
                  />
                );
              })}
            </div>
          </div>
        ) : null}

        {draft.chatBackground !== 'none' ? (
          <div className="field">
            <label className="field-label">
              {t('settings.appearance.bgOpacity', { value: draft.chatBackgroundOpacity })}
            </label>
            <input
              className="slider"
              type="range"
              min={0}
              max={100}
              value={draft.chatBackgroundOpacity}
              onChange={(e) => patch({ chatBackgroundOpacity: Number(e.target.value) })}
            />
            <div className="slider-scale">
              <span>0%</span>
              <span>100%</span>
            </div>
          </div>
        ) : null}

        {draft.chatBackground === 'image' ? (
          <>
            <div className="field">
              <label className="field-label">
                {t('settings.appearance.bgBlur', { value: draft.chatBackgroundBlur })}
              </label>
              <input
                className="slider"
                type="range"
                min={0}
                max={24}
                value={draft.chatBackgroundBlur}
                onChange={(e) => patch({ chatBackgroundBlur: Number(e.target.value) })}
              />
              <div className="slider-scale">
                <span>0px</span>
                <span>24px</span>
              </div>
            </div>
            <div className="bg-upload" id="setting-bg-image">
              {draft.backgroundImage ? (
                <img
                  className="bg-upload-preview"
                  src={draft.backgroundImage}
                  alt={t('settings.appearance.bgImagePreview')}
                />
              ) : (
                <span className="bg-upload-empty">{t('settings.appearance.bgImageEmpty')}</span>
              )}
              <div className="bg-upload-actions">
                <input
                  ref={fileRef}
                  className="sr-only"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/*"
                  onChange={(e) => void onPickImage(e)}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={imageBusy}
                  onClick={() => fileRef.current?.click()}
                >
                  {imageBusy
                    ? t('settings.appearance.bgImageBusy')
                    : draft.backgroundImage
                      ? t('settings.appearance.bgImageReplace')
                      : t('settings.appearance.bgImageUpload')}
                </button>
                {draft.backgroundImage ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => patch({ backgroundImage: '', chatBackground: 'none' })}
                  >
                    {t('settings.appearance.bgImageRemove')}
                  </button>
                ) : null}
              </div>
              <span className="field-note">{t('settings.appearance.bgImageHint')}</span>
            </div>
          </>
        ) : null}
      </div>

      <div className="sec" id="setting-motion">
        <div className="sec-title">{t('settings.appearance.motionSection')}</div>
        <span className="field-note">{t('settings.appearance.motionNote')}</span>

        <div className="field">
          <label className="field-label">{t('settings.appearance.motionLevel')}</label>
          <div
            className="segmented"
            role="radiogroup"
            aria-label={t('settings.appearance.motionLevel')}
          >
            {MOTION_LEVELS.map((v) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={draft.motionLevel === v}
                className={`seg-btn${draft.motionLevel === v ? ' active' : ''}`}
                onClick={() => patch({ motionLevel: v })}
              >
                {t(MOTION_KEYS[v])}
              </button>
            ))}
          </div>
        </div>

        <div className="field">
          <label className="field-label" htmlFor="setting-msg-anim">
            {t('settings.appearance.msgAnim')}
          </label>
          <select
            id="setting-msg-anim"
            className="input"
            value={draft.messageAnimation}
            onChange={(e) => patch({ messageAnimation: e.target.value as MessageAnimation })}
          >
            {MESSAGE_ANIMATIONS.map((v) => (
              <option key={v} value={v}>
                {t(MSG_ANIM_KEYS[v])}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="sec" id="setting-dock-tabs">
        <div className="sec-title">{t('settings.appearance.dockSection')}</div>
        <span className="field-note">{t('settings.appearance.dockSectionNote')}</span>

        {DOCK_TABS.map((id) => {
          const visible = !draft.hiddenDockTabs.includes(id);
          return (
            <div className="checkrow" key={id} id={`setting-dock-tab-${id}`}>
              <Switch
                checked={visible}
                onChange={(v) =>
                  patch({
                    hiddenDockTabs: v
                      ? draft.hiddenDockTabs.filter((x) => x !== id)
                      : [...draft.hiddenDockTabs, id],
                  })
                }
                label={t(DOCK_TAB_META[id].labelKey)}
              />
              <span>{t(DOCK_TAB_META[id].labelKey)}</span>
            </div>
          );
        })}
      </div>

      <div className="sec" id="setting-language">
        <div className="sec-title">{t('settings.appearance.langSection')}</div>

        <div className="field">
          <label className="field-label">{t('settings.appearance.interface')}</label>
          <select
            className="input"
            value={draft.language}
            onChange={(e) => patch({ language: e.target.value as Draft['language'] })}
          >
            <option value="auto">{t('settings.appearance.system')}</option>
            {LOCALES.map((l) => (
              <option key={l} value={l}>
                {LOCALE_META[l].label}
              </option>
            ))}
          </select>
          <span className="field-note">{t('settings.appearance.interfaceNote')}</span>
        </div>

        <div className="field">
          <label className="field-label">{t('settings.appearance.numberFormat')}</label>
          <span className="field-note">{t('settings.appearance.numberFormatNote')}</span>
        </div>
      </div>
    </div>
  );
}

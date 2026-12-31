import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../store/session';
import { useSettingsStore } from '../store/settings';
import { getModel } from '../lib/providers';
import { resolveThinkingLevel, supportedThinkingLevels } from '../lib/providers/thinking';
import type { ThinkingLevel } from '../types';
import { useT } from '../lib/i18n';
import type { TranslationKey } from '../lib/i18n/locales/tr';
import { Icon } from './icons';

/** Kanonik düşünme seviyelerinin görünen adları. */
const LEVEL_LABEL_KEYS: Record<ThinkingLevel, TranslationKey> = {
  off: 'effort.off',
  minimal: 'effort.value.minimal',
  low: 'effort.value.low',
  medium: 'effort.value.medium',
  high: 'effort.value.high',
  xhigh: 'effort.value.xhigh',
  max: 'effort.value.max',
};

/** Seviyenin hız/maliyet etkisi — gönderilen değer değişmez, yalnız ipucu. */
const LEVEL_HINT_KEYS: Partial<Record<ThinkingLevel, TranslationKey>> = {
  minimal: 'effort.hint.minimal',
  low: 'effort.hint.low',
  medium: 'effort.hint.medium',
  high: 'effort.hint.high',
  xhigh: 'effort.hint.xhigh',
  max: 'effort.hint.max',
};

interface Props {
  /** Kontrollü açılış (InputBar `/thinking` komutundan açar). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Menü kapandıktan sonra odağı geri vermek için (giriş alanı). */
  onDone?: () => void;
  disabled?: boolean;
}

/**
 * Düşünme düzeyi rozeti — build/plan/ask mod rozetinin solunda durur.
 * Seçim oturumun `thinkingLevel` alanında saklanır; model değişince yeni
 * modele göre kırpılır. Yeni oturumların varsayılanını değiştirmez.
 */
export default function EffortSelector({ open: openProp, onOpenChange, onDone, disabled }: Props) {
  const t = useT();
  const sessionId = useSessionStore((s) => s.activeSessionId);
  // Yalnız aktif oturumun model/düzey alanlarına abone ol.
  const sessionModel = useSessionStore(
    (s) => s.sessions.find((x) => x.id === s.activeSessionId)?.model ?? '',
  );
  const sessionThinkingLevel = useSessionStore(
    (s) => s.sessions.find((x) => x.id === s.activeSessionId)?.thinkingLevel,
  );
  const setSessionThinkingLevel = useSessionStore((s) => s.setSessionThinkingLevel);
  const currentModel = useSettingsStore((s) => s.currentModel);
  const customModels = useSettingsStore((s) => s.customModels);
  const modelThinkingLevels = useSettingsStore((s) => s.modelThinkingLevels);
  const defaultThinkingLevel = useSettingsStore((s) => s.defaultThinkingLevel);

  const [innerOpen, setInnerOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : innerOpen;

  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const model = sessionModel || currentModel;
  const meta = useMemo(() => getModel(model, customModels), [model, customModels]);
  const levels = useMemo(() => supportedThinkingLevels(meta), [meta]);
  const selected = useMemo(
    () =>
      resolveThinkingLevel(meta, sessionThinkingLevel, {
        modelThinkingLevels,
        defaultThinkingLevel,
      }),
    [meta, sessionThinkingLevel, modelThinkingLevels, defaultThinkingLevel],
  );

  const setOpen = useCallback(
    (next: boolean) => {
      if (!controlled) setInnerOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange],
  );

  const choose = useCallback(
    (level: ThinkingLevel) => {
      if (sessionId) setSessionThinkingLevel(sessionId, level);
      setOpen(false);
      if (onDone) onDone();
      else triggerRef.current?.focus();
    },
    [sessionId, setSessionThinkingLevel, setOpen, onDone],
  );

  // Dış tıklama + Esc: menüyü kapat (Esc'te giriş alanına odak döner).
  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        if (onDone) onDone();
        else triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, setOpen, onDone]);

  // Açılınca seçili satıra (yoksa ilk satıra) odaklan.
  useEffect(() => {
    if (!open) return;
    const idx = levels.indexOf(selected);
    optionRefs.current[idx >= 0 ? idx : 0]?.focus();
    // Yalnız açılışta odaklan; seçim/odak değişiminde yeniden zorlamayız.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onOptionKey = (e: React.KeyboardEvent, index: number, total: number) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      optionRefs.current[Math.min(index + 1, total - 1)]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      optionRefs.current[Math.max(index - 1, 0)]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      optionRefs.current[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      optionRefs.current[total - 1]?.focus();
    }
  };

  const levelText = (level: ThinkingLevel): string => t(LEVEL_LABEL_KEYS[level]);
  const levelHint = (level: ThinkingLevel): string | null => {
    const key = LEVEL_HINT_KEYS[level];
    return key ? t(key) : null;
  };

  const label = levelText(selected);
  const title = t('effort.title');

  return (
    <div className="effort-selector-anchor" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className={`effort-badge${selected && selected !== 'off' ? ' effort-set' : ''}${
          open ? ' open' : ''
        }`}
        onClick={() => !disabled && setOpen(!open)}
        disabled={disabled}
        title={title}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${title}: ${label}`}
      >
        <Icon name="spark" size="sm" />
        <span className="effort-badge-label">{label}</span>
        <Icon name="chevron-down" size="sm" />
      </button>

      {open && (
        <div className="effort-dropdown" role="listbox" aria-label={title}>
          <div className="effort-dropdown-header">{title}</div>
          {levels.map((level, i) => {
            const isActive = level === selected;
            const hint = levelHint(level);
            return (
              <button
                key={level}
                ref={(el) => {
                  optionRefs.current[i] = el;
                }}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`effort-option${isActive ? ' active' : ''}`}
                onClick={() => choose(level)}
                onKeyDown={(e) => onOptionKey(e, i, levels.length)}
              >
                <span className="effort-option-icon">
                  <Icon name={level === 'off' ? 'activity' : 'spark'} size="sm" />
                </span>
                <span className="effort-option-text">
                  <span className="effort-option-title">{levelText(level)}</span>
                  {hint ? <span className="effort-option-hint">{hint}</span> : null}
                </span>
                {isActive && (
                  <span className="effort-option-check">
                    <Icon name="check" size="sm" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

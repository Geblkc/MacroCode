import { useState, useRef, useEffect } from 'react';
import type { AgentMode } from '../types';
import { useT } from '../lib/i18n';
import { Icon, type IconName } from './icons';

interface Props {
  mode: AgentMode;
  onChange: (mode: AgentMode) => void;
  disabled?: boolean;
}

const MODES: Array<{
  id: AgentMode;
  labelKey: 'mode.build' | 'mode.plan' | 'mode.ask';
  descKey: 'mode.buildDesc' | 'mode.planDesc' | 'mode.askDesc';
  icon: IconName;
}> = [
  { id: 'build', labelKey: 'mode.build', descKey: 'mode.buildDesc', icon: 'wrench' },
  { id: 'plan', labelKey: 'mode.plan', descKey: 'mode.planDesc', icon: 'list-checks' },
  { id: 'ask', labelKey: 'mode.ask', descKey: 'mode.askDesc', icon: 'message' },
];

export default function ModeSelector({ mode, onChange, disabled }: Props) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const active = MODES.find((m) => m.id === mode) ?? MODES[0];

  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Açılışta seçili moda odaklan (diğer seçicilerle aynı desen).
  useEffect(() => {
    if (!open) return;
    const idx = Math.max(
      0,
      MODES.findIndex((m) => m.id === mode),
    );
    optionRefs.current[idx]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const onOptionKey = (e: React.KeyboardEvent, index: number) => {
    const total = MODES.length;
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

  return (
    <div className="mode-selector-anchor" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className={`mode-badge mode-${active.id}${open ? ' open' : ''}`}
        onClick={() => !disabled && setOpen((v) => !v)}
        disabled={disabled}
        title={t(active.descKey)}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <Icon name={active.icon} size="sm" />
        <span className="mode-badge-label">{t(active.labelKey)}</span>
        <Icon name="chevron-down" size="sm" />
      </button>

      {open && (
        <div className="mode-dropdown" role="listbox">
          <div className="mode-dropdown-header">{t('commands.desc.mode')}</div>
          {MODES.map((item, i) => (
            <button
              key={item.id}
              ref={(el) => {
                optionRefs.current[i] = el;
              }}
              type="button"
              role="option"
              aria-selected={item.id === mode}
              className={`mode-option${item.id === mode ? ' active' : ''}`}
              onKeyDown={(e) => onOptionKey(e, i)}
              onClick={() => {
                onChange(item.id);
                close(true);
              }}
            >
              <span className={`mode-option-icon mode-${item.id}`}>
                <Icon name={item.icon} size="sm" />
              </span>
              <div className="mode-option-text">
                <span className="mode-option-title">{t(item.labelKey)}</span>
                <span className="mode-option-desc">{t(item.descKey)}</span>
              </div>
              {item.id === mode && (
                <span className="mode-option-check">
                  <Icon name="check" size="sm" />
                </span>
              )}
            </button>
          ))}
          <div className="mode-dropdown-foot" aria-hidden="true">
            {t('mode.cycleHint')}
          </div>
        </div>
      )}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import {
  COMMAND_POLICIES,
  commandPolicyDescKey,
  commandPolicyLabelKey,
  isCommandPolicyLoosening,
  normalizeCommandPolicy,
} from '../lib/engine/commandPolicy';
import type { CommandPolicy } from '../lib/engine/types';
import { useSettingsStore } from '../store/settings';
import { Icon, type IconName } from './icons';
import ConfirmDialog from './ConfirmDialog';

interface Option {
  id: CommandPolicy;
  icon: IconName;
}

/** Görünen sıra: dar → geniş (`COMMAND_POLICIES` ile aynı). */
const OPTIONS: Option[] = COMMAND_POLICIES.map((id) => ({
  id,
  icon:
    id === 'off'
      ? 'square'
      : id === 'readonly'
        ? 'eye'
        : id === 'ask'
          ? 'alert-triangle'
          : 'wrench',
}));

interface Props {
  disabled?: boolean;
}

/**
 * Komut kademesi seçici — composer'da mod rozetinin yanında.
 *
 * `ApprovalMode`'dan (yazma onayı) bağımsız bir eksendir: kabuk komutu
 * çalıştırma yetkisini kademelendirir (`off` → `auto-allowlist`).
 *
 * - Kademe **daraltmak** her zaman serbest (güvenli taraf).
 * - Kademe **gevşetmek** (yetkiyi büyütmek) onay kutusu ister: kullanıcı
 *   `off`'tan çıkarken neyi açtığını bilerek onaylar.
 * - `off` kademesinde rozet kalıcı bir uyarı işareti taşır: kullanıcı
 *   "ajan neden komut çalıştırmıyor?" durumuna düşmez.
 */
export default function CommandPolicySelector({ disabled }: Props) {
  const t = useT();
  const policy = useSettingsStore((s) => normalizeCommandPolicy(s.commandPolicy));
  const setCommandPolicy = useSettingsStore((s) => s.setCommandPolicy);

  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<CommandPolicy | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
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

  useEffect(() => {
    if (!open) return;
    const idx = Math.max(
      0,
      OPTIONS.findIndex((o) => o.id === policy),
    );
    optionRefs.current[idx]?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /** Bir kademeyi seç: gevşetiyorsa onay kutusu, daraltıyorsa doğrudan. */
  const choose = (next: CommandPolicy) => {
    setOpen(false);
    if (next === policy) return;
    if (isCommandPolicyLoosening(policy, next)) {
      setPending(next);
      return;
    }
    setCommandPolicy(next);
  };

  const onOptionKey = (e: React.KeyboardEvent, index: number) => {
    const total = OPTIONS.length;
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

  const off = policy === 'off';

  return (
    <div className="policy-selector-anchor" ref={ref}>
      <button
        ref={triggerRef}
        type="button"
        className={`policy-badge policy-${policy.replace('auto-allowlist', 'auto')}${open ? ' open' : ''}${off ? ' policy-locked' : ''}`}
        onClick={() => !disabled && setOpen((v) => !v)}
        disabled={disabled}
        title={`${t('commandPolicy.title')}: ${t(commandPolicyLabelKey(policy))} — ${t(commandPolicyDescKey(policy))}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('commandPolicy.title')}: ${t(commandPolicyLabelKey(policy))}`}
      >
        <Icon name={off ? 'square' : 'terminal'} size="sm" />
        <span className="policy-badge-label">{t(commandPolicyLabelKey(policy))}</span>
        <Icon name="chevron-down" size="sm" />
      </button>

      {open && (
        <div className="mode-dropdown policy-dropdown" role="listbox">
          <div className="mode-dropdown-header">{t('commandPolicy.title')}</div>
          {OPTIONS.map((item, i) => (
            <button
              key={item.id}
              ref={(el) => {
                optionRefs.current[i] = el;
              }}
              type="button"
              role="option"
              aria-selected={item.id === policy}
              className={`mode-option policy-option${item.id === policy ? ' active' : ''}`}
              onKeyDown={(e) => onOptionKey(e, i)}
              onClick={() => choose(item.id)}
            >
              <span
                className={`mode-option-icon policy-icon-${item.id.replace('auto-allowlist', 'auto')}`}
              >
                <Icon name={item.icon} size="sm" />
              </span>
              <div className="mode-option-text">
                <span className="mode-option-title">{t(commandPolicyLabelKey(item.id))}</span>
                <span className="mode-option-desc">{t(commandPolicyDescKey(item.id))}</span>
              </div>
              {item.id === policy && (
                <span className="mode-option-check">
                  <Icon name="check" size="sm" />
                </span>
              )}
            </button>
          ))}
          <div className="mode-dropdown-foot" aria-hidden="true">
            {t('commandPolicy.footHint')}
          </div>
        </div>
      )}

      {/* Gevşetme onayı: yetkiyi büyütmek sessizce olmaz. */}
      <ConfirmDialog
        open={pending !== null}
        title={t('commandPolicy.loosen.title')}
        message={
          pending
            ? t('commandPolicy.loosen.message', {
                from: t(commandPolicyLabelKey(policy)),
                to: t(commandPolicyLabelKey(pending)),
              })
            : ''
        }
        confirmLabel={t('commandPolicy.loosen.confirm')}
        cancelLabel={t('common.cancel')}
        danger={pending === 'auto-allowlist'}
        initialFocus="cancel"
        onConfirm={() => {
          if (pending) setCommandPolicy(pending);
          setPending(null);
          triggerRef.current?.focus();
        }}
        onCancel={() => {
          setPending(null);
          triggerRef.current?.focus();
        }}
      />
    </div>
  );
}

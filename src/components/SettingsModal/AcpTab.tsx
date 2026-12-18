import { useState } from 'react';
import { useT } from '../../lib/i18n';
import Switch from '../Switch';
import { Icon } from '../icons';
import type { AcpDraft } from './types';
import { maskEnvText } from './types';

interface Props {
  acps: AcpDraft[];
  onPatchAcp: (key: string, p: Partial<AcpDraft>) => void;
  onAddAcp: () => void;
  onRemoveAcp: (key: string) => void;
  formError: string | null;
}

/**
 * ACP (Agent Client Protocol) ajanları — harici kodlama ajanı süreçleri.
 *
 * MCP sekmesiyle aynı desen: ad + stdio komutu + argümanlar + env. Farkı,
 * bunlar araç sunucusu değil **ajan**dır: sağ dock'un ACP panelinden seçilir,
 * kendi oturumunu açar ve dosya/terminal/izin isteklerini MacroCode'un onay
 * politikasından geçirir.
 */
export default function AcpTab(props: Props) {
  const t = useT();
  const [envVisible, setEnvVisible] = useState<Record<string, boolean>>({});
  const live = props.acps.filter((c) => !c.removed);

  return (
    <div id="setting-acp">
      <div className="sec-title">{t('settings.acp.section')}</div>
      <div className="field-note mb-2">{t('settings.acp.note')}</div>
      {live.length === 0 && <div className="field-note">{t('settings.acp.empty')}</div>}
      {live.map((c) => (
        <div key={c.key} className="endpoint-card">
          <span className="field-row">
            <input
              className="input"
              value={c.name}
              spellCheck={false}
              placeholder={t('settings.acp.name')}
              aria-label={t('settings.acp.name')}
              onChange={(e) => props.onPatchAcp(c.key, { name: e.target.value })}
            />
            <label className="field-row gap-1" title={t('settings.acp.active')}>
              <Switch
                checked={c.enabled}
                onChange={(v) => props.onPatchAcp(c.key, { enabled: v })}
                label={t('settings.acp.active')}
              />
              <span className="field-label m-0">{t('common.on')}</span>
            </label>
            <button className="mini-btn danger" onClick={() => props.onRemoveAcp(c.key)}>
              {t('settings.acp.remove')}
            </button>
          </span>
          <label className="field">
            <span className="field-label">{t('settings.acp.command')}</span>
            <input
              className="input"
              value={c.command}
              spellCheck={false}
              placeholder={t('settings.acp.commandPlaceholder')}
              onChange={(e) => props.onPatchAcp(c.key, { command: e.target.value })}
            />
          </label>
          <label className="field">
            <span className="field-label">{t('settings.acp.args')}</span>
            <textarea
              className="input input-area"
              value={c.argsText}
              spellCheck={false}
              rows={2}
              placeholder={t('settings.acp.argsPlaceholder')}
              onChange={(e) => props.onPatchAcp(c.key, { argsText: e.target.value })}
            />
          </label>
          <div className="field">
            <div className="field-row">
              <span className="field-label flex-1 m-0">{t('settings.acp.env')}</span>
              <button
                className="mini-btn"
                title={envVisible[c.key] ? t('settings.acp.envHide') : t('settings.acp.envShow')}
                onClick={() => setEnvVisible((m) => ({ ...m, [c.key]: !m[c.key] }))}
              >
                <Icon name={envVisible[c.key] ? 'eye-off' : 'eye'} size="sm" />
                {envVisible[c.key] ? t('settings.acp.envHide') : t('settings.acp.envShow')}
              </button>
            </div>
            <textarea
              className="input input-area"
              value={envVisible[c.key] ? c.envText : maskEnvText(c.envText)}
              spellCheck={false}
              rows={2}
              readOnly={!envVisible[c.key]}
              placeholder={t('settings.acp.envPlaceholder')}
              onChange={(e) => props.onPatchAcp(c.key, { envText: e.target.value })}
            />
            <span className="field-note">{t('settings.acp.envNote')}</span>
          </div>
        </div>
      ))}
      <span className="field-row mt-2">
        <button className="mini-btn" onClick={props.onAddAcp}>
          {t('settings.acp.add')}
        </button>
      </span>
      {props.formError ? <div className="form-err">{props.formError}</div> : null}
    </div>
  );
}

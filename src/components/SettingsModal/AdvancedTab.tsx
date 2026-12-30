import { useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import Switch from '../Switch';
import Segmented from '../Segmented';
import ConfirmDialog from '../ConfirmDialog';
import {
  COMMAND_POLICIES,
  commandPolicyDescKey,
  commandPolicyLabelKey,
  isCommandPolicyLoosening,
  normalizeCommandPolicy,
} from '../../lib/engine/commandPolicy';
import type { CommandPolicy } from '../../lib/engine/types';
import type { Draft } from './types';
import { allowListIssues } from './types';

interface Props {
  draft: Draft;
  patch: (p: Partial<Draft>) => void;
  /** Komut kademesi seçilir seçilmez uygulanır (Kaydet beklenmez). */
  onCommandPolicyChange: (policy: CommandPolicy) => void;
}

/**
 * Gelişmiş / araç ayarları.
 *
 * Shell allowlist, exec timeout, ajan adım sınırı ve denetim kaydı önceden
 * Sohbet sekmesinin altındaydı; günlük sohbet tercihlerinden ayrılıp buraya
 * taşındı. `McpTab` kendi timeout'unu korur.
 */
export default function AdvancedTab({ draft, patch, onCommandPolicyChange }: Props) {
  const t = useT();
  const [pendingPolicy, setPendingPolicy] = useState<CommandPolicy | null>(null);
  // Geçersiz allowlist satırları motor tarafında yok sayılır — kullanıcıya bildir.
  const badAllowLines = useMemo(
    () => allowListIssues(draft.customAllowList),
    [draft.customAllowList],
  );

  const choosePolicy = (next: CommandPolicy) => {
    const current = normalizeCommandPolicy(draft.commandPolicy);
    if (next === current) return;
    // Gevşetme (yetki büyütme) sessizce olmaz; daraltma anında uygulanır.
    if (isCommandPolicyLoosening(current, next)) {
      setPendingPolicy(next);
      return;
    }
    onCommandPolicyChange(next);
  };

  return (
    <div>
      <div className="sec" id="setting-tools">
        <div className="sec-title">{t('settings.chat.toolsSection')}</div>

        <div className="field" id="setting-commandPolicy">
          <label className="field-label">{t('commandPolicy.title')}</label>
          <Segmented
            ariaLabel={t('commandPolicy.title')}
            value={draft.commandPolicy}
            onChange={(id) => choosePolicy(normalizeCommandPolicy(id))}
            items={COMMAND_POLICIES.map((p) => ({
              id: p,
              label: t(commandPolicyLabelKey(p)),
            }))}
          />
          <span className="field-note">{t(commandPolicyDescKey(draft.commandPolicy))}</span>
        </div>

        <div className="field" id="setting-allowlist">
          <label className="field-label">{t('settings.chat.allowList')}</label>
          <textarea
            className="input input-area-md"
            value={draft.customAllowList.join('\n')}
            spellCheck={false}
            rows={2}
            placeholder={'docker ps\nhtop'}
            onChange={(e) => patch({ customAllowList: e.target.value.split('\n') })}
          />
          <span className="field-note">{t('settings.chat.allowListNote')}</span>
          {badAllowLines.length > 0 ? (
            <div className="form-err">
              {t('settings.chat.allowListInvalid', {
                count: badAllowLines.length,
                lines: badAllowLines.slice(0, 3).join(', '),
              })}
            </div>
          ) : null}
        </div>

        <div className="field" id="setting-execTimeout">
          <label className="field-label">{t('settings.chat.execTimeout')}</label>
          <input
            className="input"
            type="number"
            min={1}
            max={600}
            step={1}
            value={Math.round(draft.execTimeoutMs / 1000)}
            onChange={(e) =>
              patch({
                execTimeoutMs: Math.max(1, Math.min(600, Number(e.target.value) || 300)) * 1000,
              })
            }
          />
          <span className="field-note">{t('settings.chat.execTimeoutNote')}</span>
        </div>

        <div className="field" id="setting-maxSteps">
          <label className="field-label">{t('settings.chat.agentMaxSteps')}</label>
          <input
            className="input"
            type="number"
            min={0}
            max={200}
            step={1}
            value={draft.agentMaxSteps}
            onChange={(e) =>
              patch({
                agentMaxSteps: Math.max(0, Math.min(200, Math.round(Number(e.target.value) || 0))),
              })
            }
          />
          <span className="field-note">{t('settings.chat.agentMaxStepsNote')}</span>
        </div>

        <div className="field" id="setting-teamBudgetTokens">
          <label className="field-label">{t('settings.chat.teamBudgetTokens')}</label>
          <input
            className="input"
            type="number"
            min={0}
            max={1_000_000_000}
            step={1000}
            value={draft.teamBudgetTokens}
            onChange={(e) =>
              patch({
                teamBudgetTokens: Math.max(
                  0,
                  Math.min(1_000_000_000, Math.round(Number(e.target.value) || 0)),
                ),
              })
            }
          />
          <span className="field-note">{t('settings.chat.teamBudgetTokensNote')}</span>
        </div>

        <div className="field" id="setting-teamBudgetUsd">
          <label className="field-label">{t('settings.chat.teamBudgetUsd')}</label>
          <input
            className="input"
            type="number"
            min={0}
            max={10_000}
            step={0.01}
            value={draft.teamBudgetUsd}
            onChange={(e) =>
              patch({
                teamBudgetUsd: Math.max(0, Math.min(10_000, Number(e.target.value) || 0)),
              })
            }
          />
          <span className="field-note">{t('settings.chat.teamBudgetUsdNote')}</span>
        </div>

        <div className="checkrow" id="setting-audit">
          <Switch
            checked={draft.auditEnabled}
            onChange={(v) => patch({ auditEnabled: v })}
            label={t('settings.chat.audit')}
          />
          <span>{t('settings.chat.auditNote')}</span>
        </div>

        <div className="checkrow" id="setting-offlineMode">
          <Switch
            checked={draft.offlineMode}
            onChange={(v) => patch({ offlineMode: v })}
            label={t('settings.chat.offlineMode')}
          />
          <span>{t('settings.chat.offlineModeNote')}</span>
        </div>

        <div className="checkrow" id="setting-disableCatalogRefresh">
          <Switch
            checked={draft.disableCatalogRefresh}
            onChange={(v) => patch({ disableCatalogRefresh: v })}
            label={t('settings.chat.disableCatalogRefresh')}
          />
          <span>{t('settings.chat.disableCatalogRefreshNote')}</span>
        </div>
      </div>
      <ConfirmDialog
        open={pendingPolicy !== null}
        title={t('commandPolicy.loosen.title')}
        message={
          pendingPolicy
            ? t('commandPolicy.loosen.message', {
                from: t(commandPolicyLabelKey(normalizeCommandPolicy(draft.commandPolicy))),
                to: t(commandPolicyLabelKey(pendingPolicy)),
              })
            : ''
        }
        confirmLabel={t('commandPolicy.loosen.confirm')}
        cancelLabel={t('common.cancel')}
        danger={pendingPolicy === 'auto-allowlist'}
        initialFocus="cancel"
        onConfirm={() => {
          if (pendingPolicy) onCommandPolicyChange(pendingPolicy);
          setPendingPolicy(null);
        }}
        onCancel={() => setPendingPolicy(null)}
      />
    </div>
  );
}
